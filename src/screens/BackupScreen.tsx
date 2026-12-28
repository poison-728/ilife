import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, RADIUS, SPACING, themedStyles, type ThemeColors } from '../constants/theme';
import { useApp } from '../core/context';
import { BackupRepository, BackupVersionError } from '../db/backup';
import { SCHEMA_VERSION } from '../db/schema';
import { SyncMeta } from '../db/syncState';
import {
  describeBackupReminderSummary,
  formatLocalDateTime,
  type BackupReminderIntervalDays,
  type BackupReminderState,
} from '../domain/backupReminder';
import {
  CSV_HEADER,
  buildTransactionCsvRows,
  countBackupRecords,
  parseBackup,
  serializeBackup,
  toCsv,
  type CsvLookups,
} from '../domain/export';
import type { Account, Category } from '../domain/types';

const REMINDER_OPTIONS: { value: BackupReminderIntervalDays; label: string }[] = [
  { value: 7, label: '每 7 天' },
  { value: 14, label: '每 14 天' },
  { value: 30, label: '每 30 天' },
  { value: 0, label: '关闭' },
];

/** 文件名里的时间戳：一眼看出这份导出是哪天的 */
function stamp(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
}

/**
 * 导出与备份。
 *
 * 三个动作，风险从低到高：
 *   1. **导出 CSV**——只读，给 Excel 看，随时可做
 *   2. **导出备份**——只读，给恢复用
 *   3. **从备份恢复**——**会覆盖本机全部数据**，必须二次确认
 *
 * 恢复后调用 `reload()`：成员与账本可能整体换掉了，
 * 界面不能还停在恢复前的状态。
 */
export function BackupScreen({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { repos, driver, ledgerUuid, member, refreshTick, reload } = useApp();

  const [ledgerName, setLedgerName] = useState('');
  const [txCount, setTxCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [reminderState, setReminderState] = useState<BackupReminderState | null>(null);

  useEffect(() => {
    if (repos === null || ledgerUuid === null) return;
    setLedgerName(repos.getLedger(ledgerUuid)?.name ?? '');
    setTxCount(repos.listTransactions(ledgerUuid).length);
  }, [repos, ledgerUuid, refreshTick]);

  useEffect(() => {
    if (driver === null) return;
    setReminderState(
      new SyncMeta(driver).getBackupReminderState(Date.now(), member?.createdAt),
    );
  }, [driver, member?.createdAt]);

  const handleChangeReminderInterval = useCallback(
    (intervalDays: BackupReminderIntervalDays) => {
      if (driver === null) return;
      setReminderState(
        new SyncMeta(driver).updateBackupReminderInterval(intervalDays, Date.now()),
      );
    },
    [driver],
  );

  /** 把当前账本的交易导出成 CSV 并拉起系统分享 */
  const handleExportCsv = useCallback(async () => {
    if (repos === null || ledgerUuid === null || busy) return;
    setBusy(true);
    setFeedback(null);

    try {
      const transactions = repos.listTransactions(ledgerUuid);
      const categories = new Map<string, Category>(
        repos.listCategories(ledgerUuid).map((c) => [c.uuid, c]),
      );
      const accounts = new Map<string, Account>(
        repos.listAccounts(ledgerUuid).map((a) => [a.uuid, a]),
      );
      // 成员资料来自同步：对端记的账也能显示昵称，而不是一串成员 ID
      const profiles = new Map<string, string>(
        repos.listMemberProfiles().map((p) => [p.memberId, p.nickname]),
      );

      const lookups: CsvLookups = {
        categoryName: (uuid) => (uuid === null ? null : (categories.get(uuid)?.name ?? null)),
        accountName: (uuid) => (uuid === null ? null : (accounts.get(uuid)?.name ?? null)),
        // 本机成员优先用本地记录（改名后立刻生效，不必等同步）
        memberName: (id) =>
          member !== null && id === member.id ? member.nickname : (profiles.get(id) ?? null),
      };

      const csv = toCsv(CSV_HEADER, buildTransactionCsvRows(transactions, lookups));
      const file = new File(Paths.cache, `ilife-${stamp()}.csv`);
      if (file.exists) file.delete();
      file.create();
      await file.write(csv);

      await Sharing.shareAsync(file.uri, {
        mimeType: 'text/csv',
        dialogTitle: '导出账单 CSV',
      });
      setFeedback({ ok: true, text: `已导出 ${transactions.length} 笔账目` });
    } catch (e) {
      setFeedback({ ok: false, text: `导出失败：${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(false);
    }
  }, [repos, ledgerUuid, member, busy]);

  /** 导出全部数据的 JSON 备份 */
  const handleExportBackup = useCallback(async () => {
    if (driver === null || busy) return;
    setBusy(true);
    setFeedback(null);

    try {
      const backup = new BackupRepository(driver).exportAll(Date.now(), SCHEMA_VERSION);
      const file = new File(Paths.cache, `ilife-backup-${stamp()}.json`);
      if (file.exists) file.delete();
      file.create();
      await file.write(serializeBackup(backup));

      await Sharing.shareAsync(file.uri, {
        mimeType: 'application/json',
        dialogTitle: '导出备份',
      });
      // 只有 JSON 完整备份导出流程成功返回才重置提醒计时；CSV 导出不算完整备份。
      // 注意：分享面板取消/结果由系统与目标 App 决定，仍提示用户确认文件已实际保存。
      const nextReminder = new SyncMeta(driver).markBackupReminderExported(Date.now());
      setReminderState(nextReminder);
      setFeedback({
        ok: true,
        text: `已导出备份，共 ${countBackupRecords(backup)} 条记录。请确认文件已保存到网盘或电脑（定期提醒计时已更新）。`,
      });
    } catch (e) {
      setFeedback({ ok: false, text: `导出失败：${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(false);
    }
  }, [driver, busy]);

  /** 选一个备份文件并恢复。覆盖本机数据，必须二次确认。 */
  const handleRestore = useCallback(async () => {
    if (driver === null || busy) return;

    const picked = await File.pickFileAsync({ mimeTypes: ['application/json', 'text/plain', '*/*'] });
    if (picked.canceled) return;

    let raw: string;
    try {
      raw = await picked.result.text();
    } catch (e) {
      setFeedback({ ok: false, text: `读取文件失败：${e instanceof Error ? e.message : String(e)}` });
      return;
    }

    // 先解析再确认：文件有问题就直接报错，不让用户白点一次「确认恢复」
    let backup;
    try {
      backup = parseBackup(raw);
    } catch (e) {
      setFeedback({ ok: false, text: `这份文件不是可用的备份：${e instanceof Error ? e.message : String(e)}` });
      return;
    }

    const records = countBackupRecords(backup);
    Alert.alert(
      '确认恢复？',
      `将用备份里的 ${records} 条记录覆盖本机全部数据。\n\n本机现有的账目会被替换，且无法撤销。\n\n建议先导出一份当前数据作为备份。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '覆盖并恢复',
          style: 'destructive',
          onPress: () => {
            setBusy(true);
            setFeedback(null);
            try {
              const result = new BackupRepository(driver).restore(backup, SCHEMA_VERSION);
              // 成员与账本可能整体换了，界面必须重新读一遍
              reload();
              setFeedback({
                ok: true,
                text: `已恢复 ${result.records} 条记录、${result.ledgers} 个账本。`,
              });
            } catch (e) {
              const text =
                e instanceof BackupVersionError
                  ? e.message
                  : `恢复失败，本机数据未改动：${e instanceof Error ? e.message : String(e)}`;
              setFeedback({ ok: false, text });
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    );
  }, [driver, busy, reload]);

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>导出与备份</Text>
        <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button">
          <Text style={styles.headerAction}>完成</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.card}>
          <Text style={styles.cardTitle}>导出账单（CSV）</Text>
          <Text style={styles.cardDesc}>
            把「{ledgerName || '当前账本'}」的 {txCount} 笔账目导出成表格，可用 Excel 打开。
            金额以元为单位，已删除的记录不会导出。
          </Text>
          <Pressable
            style={[styles.button, (busy || txCount === 0) && styles.buttonDisabled]}
            onPress={handleExportCsv}
            disabled={busy || txCount === 0}
            accessibilityRole="button"
          >
            <Text style={styles.buttonText}>{txCount === 0 ? '这个账本还没有账目' : '导出 CSV'}</Text>
          </Pressable>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>导出完整备份</Text>
          <Text style={styles.cardDesc}>
            导出全部账本的数据（含分类、账户、预算与已删除记录），用于换手机或数据出问题时恢复。
            建议存到网盘或电脑上，别只留在手机里。
          </Text>
          <Pressable
            style={[styles.button, busy && styles.buttonDisabled]}
            onPress={handleExportBackup}
            disabled={busy}
            accessibilityRole="button"
          >
            <Text style={styles.buttonText}>导出备份</Text>
          </Pressable>
        </View>

        {reminderState !== null && (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>定期备份提醒</Text>
            <Text style={styles.cardDesc}>
              按这台手机上的日期提醒你导出 JSON 完整备份；只在打开 App 或回到前台时检查，不推送系统通知。
            </Text>
            <Text style={styles.reminderSummary}>
              {describeBackupReminderSummary(reminderState, Date.now())}
            </Text>
            <View style={styles.reminderOptions}>
              {REMINDER_OPTIONS.map((option) => {
                const active = reminderState.intervalDays === option.value;
                return (
                  <Pressable
                    key={option.value}
                    style={[styles.reminderOption, active && styles.reminderOptionActive]}
                    onPress={() => handleChangeReminderInterval(option.value)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={`定期备份提醒：${option.label}`}
                  >
                    <Text
                      style={[
                        styles.reminderOptionText,
                        active && styles.reminderOptionTextActive,
                      ]}
                    >
                      {active ? '✓ ' : ''}
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <Text style={styles.cardDesc}>
              上次导出完整备份：{formatLocalDateTime(reminderState.lastExportedAt)}
              {reminderState.lastExportedAt === null ? '' : '（以导出流程完成返回为准，请确认文件已保存）'}
            </Text>
            <Text style={styles.cardDesc}>
              提醒设置只保存在这台手机，不同步给对象，也不写进备份文件；导出 CSV 不会重置提醒。
            </Text>
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>从备份恢复</Text>
          <Text style={[styles.cardDesc, styles.warnDesc]}>
            用备份文件覆盖本机全部数据，无法撤销。恢复前请先导出一份当前数据。
          </Text>
          <Pressable
            style={[styles.button, styles.buttonDanger, busy && styles.buttonDisabled]}
            onPress={handleRestore}
            disabled={busy}
            accessibilityRole="button"
          >
            <Text style={styles.buttonDangerText}>选择备份文件并恢复</Text>
          </Pressable>
        </View>

        {feedback !== null && (
          <Text style={feedback.ok ? styles.ok : styles.error}>{feedback.text}</Text>
        )}

        <Text style={styles.footer}>
          备份文件是标准 JSON，不含任何账号密码，可以放心存到网盘。{'\n'}
          恢复后云同步会重新对账，不会把旧数据当成新数据推上去。
        </Text>
      </ScrollView>
    </View>
  );
}

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  title: { fontSize: FONT_SIZE.lg, fontWeight: '500', color: COLORS.text },
  headerAction: { fontSize: FONT_SIZE.md, color: COLORS.accentDark, minWidth: 40 },

  content: { padding: SPACING.md, paddingBottom: SPACING.xl },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.md,
    marginBottom: SPACING.md,
  },
  cardTitle: { fontSize: FONT_SIZE.md, fontWeight: '500', color: COLORS.text },
  cardDesc: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textSecondary,
    marginTop: SPACING.xs,
    lineHeight: 18,
  },
  warnDesc: { color: COLORS.danger },
  reminderSummary: {
    fontSize: FONT_SIZE.sm,
    color: COLORS.accentDark,
    marginTop: SPACING.md,
    lineHeight: 20,
  },
  reminderOptions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
    marginTop: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  reminderOption: {
    minHeight: MIN_TOUCH_SIZE,
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  reminderOptionActive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  reminderOptionText: {
    fontSize: FONT_SIZE.sm,
    color: COLORS.textSecondary,
  },
  reminderOptionTextActive: {
    color: COLORS.white,
    fontWeight: '500',
  },

  button: {
    height: MIN_TOUCH_SIZE + 4,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: SPACING.md,
  },
  buttonDanger: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.danger },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: COLORS.white, fontSize: FONT_SIZE.md, fontWeight: '500' },
  buttonDangerText: { color: COLORS.danger, fontSize: FONT_SIZE.md, fontWeight: '500' },

  ok: { fontSize: FONT_SIZE.xs, color: COLORS.income, lineHeight: 18, marginBottom: SPACING.sm },
  error: { fontSize: FONT_SIZE.xs, color: COLORS.danger, lineHeight: 18, marginBottom: SPACING.sm },
  footer: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textTertiary,
    lineHeight: 18,
    marginTop: SPACING.sm,
  },
});

const styles = themedStyles(createThemedStyles);
