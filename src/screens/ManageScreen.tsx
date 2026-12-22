import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { useApp } from '../core/context';
import { useSync } from '../core/sync';
import { accountTypeEmoji, accountTypeLabel } from '../constants/presets';
import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, RADIUS, SPACING } from '../constants/theme';
import { accountBalance, netWorth } from '../domain/balance';
import {
  DEFAULT_FAMILY_LEDGER_NAME,
  LEDGER_NAME_MAX,
  findFamilyLedger,
  normalizeLedgerName,
} from '../domain/ledger';
import { formatCents } from '../domain/money';
import type { Account, Budget, Ledger, Transaction } from '../domain/types';
import { AccountManageScreen } from './AccountManageScreen';
import { BackupScreen } from './BackupScreen';
import { BudgetSettingsScreen } from './BudgetSettingsScreen';
import { SubCategoryManageScreen } from './SubCategoryManageScreen';
import { SyncSettingsScreen } from './SyncSettingsScreen';

/**
 * 我的：成员信息 + 账户余额概览 + 账户/子分类管理入口 + 云同步入口 + 预算设置 + 导出备份。
 *
 * 这里只放已经可用的功能，不做占位按钮——点了没反应比不显示更糟。
 */
export function ManageScreen(): React.JSX.Element {
  const { repos, ledgerUuid, member, refreshTick, setLedgerUuid, createFamilyLedger } = useApp();
  const { credentialsLoaded, credentials, status } = useSync();
  const [managingSubs, setManagingSubs] = useState(false);
  const [managingAccounts, setManagingAccounts] = useState(false);
  const [managingSync, setManagingSync] = useState(false);
  const [managingBudget, setManagingBudget] = useState(false);
  const [managingBackup, setManagingBackup] = useState(false);
  const [pickingLedger, setPickingLedger] = useState(false);
  const [creatingFamily, setCreatingFamily] = useState(false);
  const [familyName, setFamilyName] = useState(DEFAULT_FAMILY_LEDGER_NAME);
  const [familyNameError, setFamilyNameError] = useState<string | null>(null);

  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [budget, setBudget] = useState<Budget | null>(null);

  useEffect(() => {
    if (repos === null || ledgerUuid === null) return;
    setLedger(repos.getLedger(ledgerUuid));
    // 同步会把对方的账本带进本地库，这里要能看到全部账本才能切换
    setLedgers(repos.listLedgers());
    setAccounts(repos.listAccounts(ledgerUuid));
    setTransactions(repos.listTransactions(ledgerUuid));
    setBudget(repos.getBudget(ledgerUuid));
  }, [repos, ledgerUuid, refreshTick]);

  const worth = netWorth(accounts, transactions);

  const familyLedger = findFamilyLedger(ledgers);

  const handleCreateFamily = () => {
    const normalized = normalizeLedgerName(familyName);
    if (normalized === null) {
      setFamilyNameError(
        familyName.trim() === '' ? '账本名不能为空' : `账本名最多 ${LEDGER_NAME_MAX} 个字`,
      );
      return;
    }
    createFamilyLedger(normalized);
    setCreatingFamily(false);
    setFamilyNameError(null);
  };

  const syncSummary = !credentialsLoaded
    ? '读取中…'
    : credentials === null
      ? '未配置，点这里填坚果云账号'
      : status === 'syncing'
        ? '正在同步…'
        : status === 'error'
          ? '上次同步失败，点进去看原因'
          : status === 'success'
            ? '上次同步成功'
            : '已配置';

  const budgetSummary =
    budget === null || (budget.dailyAmount === 0 && budget.monthlyAmount === 0)
      ? '未设置'
      : `每日 ${budget.dailyAmount === 0 ? '未设' : formatCents(budget.dailyAmount)} · 每月 ${
          budget.monthlyAmount === 0 ? '未设' : formatCents(budget.monthlyAmount)
        }`;

  if (managingSubs) {
    return <SubCategoryManageScreen onClose={() => setManagingSubs(false)} />;
  }

  if (managingAccounts) {
    return <AccountManageScreen onClose={() => setManagingAccounts(false)} />;
  }

  if (managingSync) {
    return <SyncSettingsScreen onClose={() => setManagingSync(false)} />;
  }

  if (managingBudget) {
    return <BudgetSettingsScreen onClose={() => setManagingBudget(false)} />;
  }

  if (managingBackup) {
    return <BackupScreen onClose={() => setManagingBackup(false)} />;
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* 成员 */}
      <View style={styles.card}>
        <View style={styles.memberRow}>
          <Text style={styles.avatar}>{member?.avatar ?? '🙂'}</Text>
          <View style={styles.memberInfo}>
            <Text style={styles.nickname}>{member?.nickname ?? '未命名'}</Text>
            <Text style={styles.memberSub}>记账人标识 · {member?.id.slice(0, 8) ?? '-'}</Text>
          </View>
        </View>
      </View>

      {/* 账本 */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>当前账本</Text>
        <View style={styles.card}>
          <Pressable
            onPress={() => setPickingLedger((v) => !v)}
            disabled={ledgers.length <= 1}
            accessibilityRole="button"
            accessibilityLabel="切换账本"
          >
            <Text style={styles.ledgerName}>{ledger?.name ?? '-'}</Text>
            <Text style={styles.ledgerSub}>
              {ledger?.type === 'family' ? '家庭账本' : '个人账本'} · 单币种 CNY
              {ledgers.length > 1 ? (pickingLedger ? ' · 收起' : ' · 点这里切换账本') : ''}
            </Text>
          </Pressable>

          {pickingLedger &&
            ledgers.map((l) => (
              <Pressable
                key={l.uuid}
                style={[styles.ledgerOption, l.uuid === ledgerUuid && styles.ledgerOptionActive]}
                onPress={() => {
                  setLedgerUuid(l.uuid);
                  setPickingLedger(false);
                }}
                accessibilityRole="button"
              >
                <Text style={styles.ledgerOptionName}>{l.name}</Text>
                <Text style={styles.ledgerOptionOwner}>
                  {l.type === 'family'
                    ? '两人共用'
                    : l.ownerMemberId === member?.id
                      ? '本机'
                      : '对方（同步而来）'}
                  {l.uuid === ledgerUuid ? ' · 当前' : ''}
                </Text>
              </Pressable>
            ))}

          {/* 没有家庭账本时才提供创建入口——已有就只该切换，再建一个会让两人各记各的 */}
          {familyLedger === null && !creatingFamily && (
            <Pressable
              style={[styles.entry, styles.entrySpacing]}
              onPress={() => {
                setFamilyName(DEFAULT_FAMILY_LEDGER_NAME);
                setCreatingFamily(true);
              }}
              accessibilityRole="button"
            >
              <View style={styles.entryBody}>
                <Text style={styles.entryText}>创建家庭账本</Text>
                <Text style={styles.entrySub}>两人共用同一个账本，不必再手动切换</Text>
              </View>
              <Text style={styles.entryArrow}>＋</Text>
            </Pressable>
          )}

          {creatingFamily && (
            <View style={styles.familyForm}>
              <TextInput
                style={styles.familyInput}
                value={familyName}
                onChangeText={setFamilyName}
                placeholder="账本名"
                placeholderTextColor={COLORS.textTertiary}
                maxLength={LEDGER_NAME_MAX}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={handleCreateFamily}
              />
              <Text style={styles.familyHint}>
                {familyNameError ?? `最多 ${LEDGER_NAME_MAX} 个字，创建后对方同步即可看到`}
              </Text>
              <View style={styles.familyActions}>
                <Pressable
                  style={[styles.familyBtn, styles.familyBtnGhost]}
                  onPress={() => {
                    setCreatingFamily(false);
                    setFamilyNameError(null);
                  }}
                  accessibilityRole="button"
                >
                  <Text style={styles.familyBtnGhostText}>取消</Text>
                </Pressable>
                <Pressable
                  style={[styles.familyBtn, styles.familyBtnPrimary]}
                  onPress={handleCreateFamily}
                  accessibilityRole="button"
                >
                  <Text style={styles.familyBtnPrimaryText}>创建并切换</Text>
                </Pressable>
              </View>
            </View>
          )}
        </View>
      </View>

      {/* 账户余额 */}
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>账户余额</Text>
          <Pressable onPress={() => setManagingAccounts(true)} hitSlop={8} accessibilityRole="button">
            <Text style={styles.sectionAction}>管理</Text>
          </Pressable>
        </View>
        <View style={styles.card}>
          {accounts.length === 0 ? (
            <Text style={styles.emptyText}>还没有账户，点「管理」添加</Text>
          ) : (
            accounts.map((acc, index) => (
              <View
                key={acc.uuid}
                style={[styles.accountRow, index > 0 && styles.accountRowBorder]}
              >
                <Text style={styles.accountEmoji}>{accountTypeEmoji(acc.type)}</Text>
                <View style={styles.accountInfo}>
                  <Text style={styles.accountName} numberOfLines={1}>
                    {acc.name}
                  </Text>
                  <Text style={styles.accountType}>{accountTypeLabel(acc.type)}</Text>
                </View>
                <Text style={styles.accountBalance}>
                  {formatCents(accountBalance(acc, transactions))}
                </Text>
              </View>
            ))
          )}
        </View>
      </View>

      {/* 净资产 */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>净资产</Text>
        <View style={styles.card}>
          <Text style={styles.netWorth}>{formatCents(worth.net)}</Text>
          <Text style={styles.netWorthSub}>
            资产 {formatCents(worth.assets)} · 负债 {formatCents(worth.liabilities)}
          </Text>
        </View>
      </View>

      {/* 设置入口 */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>设置</Text>
        <Pressable
          style={styles.entry}
          onPress={() => setManagingSync(true)}
          accessibilityRole="button"
        >
          <View style={styles.entryBody}>
            <Text style={styles.entryText}>云同步</Text>
            <Text style={styles.entrySub}>{syncSummary}</Text>
          </View>
          <Text style={styles.entryArrow}>›</Text>
        </Pressable>
        <Pressable
          style={[styles.entry, styles.entrySpacing]}
          onPress={() => setManagingBudget(true)}
          accessibilityRole="button"
        >
          <View style={styles.entryBody}>
            <Text style={styles.entryText}>预算设置</Text>
            <Text style={styles.entrySub}>{budgetSummary}</Text>
          </View>
          <Text style={styles.entryArrow}>›</Text>
        </Pressable>
        <Pressable
          style={[styles.entry, styles.entrySpacing]}
          onPress={() => setManagingAccounts(true)}
          accessibilityRole="button"
        >
          <Text style={styles.entryText}>账户管理</Text>
          <Text style={styles.entryArrow}>›</Text>
        </Pressable>
        <Pressable
          style={[styles.entry, styles.entrySpacing]}
          onPress={() => setManagingSubs(true)}
          accessibilityRole="button"
        >
          <Text style={styles.entryText}>子分类管理</Text>
          <Text style={styles.entryArrow}>›</Text>
        </Pressable>
        <Pressable
          style={[styles.entry, styles.entrySpacing]}
          onPress={() => setManagingBackup(true)}
          accessibilityRole="button"
        >
          <View style={styles.entryBody}>
            <Text style={styles.entryText}>导出与备份</Text>
            <Text style={styles.entrySub}>导出 CSV、完整备份，或从备份恢复</Text>
          </View>
          <Text style={styles.entryArrow}>›</Text>
        </Pressable>
      </View>

      <Text style={styles.footer}>
        本地优先 · 数据存在这台手机上{'\n'}配置云同步后会在打开 App 时自动同步一次
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  content: { padding: SPACING.md, paddingBottom: SPACING.xl },

  section: { marginBottom: SPACING.md },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.sm,
  },
  sectionTitle: {
    fontSize: FONT_SIZE.sm,
    color: COLORS.textSecondary,
    fontWeight: '500',
    marginBottom: SPACING.sm,
  },
  sectionAction: { fontSize: FONT_SIZE.sm, color: COLORS.accentDark, marginBottom: SPACING.sm },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.md,
  },

  memberRow: { flexDirection: 'row', alignItems: 'center' },
  avatar: { fontSize: 36, marginRight: SPACING.md },
  memberInfo: { flex: 1 },
  nickname: { fontSize: FONT_SIZE.xl, fontWeight: '500', color: COLORS.text },
  memberSub: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 2 },

  ledgerName: { fontSize: FONT_SIZE.lg, color: COLORS.text },
  ledgerSub: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 2 },
  ledgerOption: {
    marginTop: SPACING.sm,
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.bgAlt,
  },
  ledgerOptionActive: { backgroundColor: COLORS.surfaceAlt, borderWidth: 1, borderColor: COLORS.accent },
  ledgerOptionName: { fontSize: FONT_SIZE.md, color: COLORS.text },
  ledgerOptionOwner: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 2 },

  accountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: SPACING.sm,
  },
  accountRowBorder: { borderTopWidth: 1, borderTopColor: COLORS.border },
  accountEmoji: { fontSize: 20, marginRight: SPACING.sm },
  accountInfo: { flex: 1 },
  accountName: { fontSize: FONT_SIZE.md, color: COLORS.text },
  accountType: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 2 },
  accountBalance: { fontSize: FONT_SIZE.lg, fontWeight: '500', color: COLORS.text },

  netWorth: { fontSize: FONT_SIZE.xxl, fontWeight: '500', color: COLORS.text },
  netWorthSub: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: SPACING.xs },

  emptyText: { fontSize: FONT_SIZE.sm, color: COLORS.textTertiary },

  entry: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    paddingHorizontal: SPACING.md,
    minHeight: MIN_TOUCH_SIZE + 4,
  },
  entrySpacing: { marginTop: SPACING.xs },
  entryBody: { flex: 1 },
  entryText: { fontSize: FONT_SIZE.md, color: COLORS.text },
  entrySub: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 2 },
  entryArrow: { fontSize: FONT_SIZE.xl, color: COLORS.textTertiary },

  familyForm: { marginTop: SPACING.sm },
  familyInput: {
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.sm,
    height: MIN_TOUCH_SIZE,
    fontSize: FONT_SIZE.md,
    color: COLORS.text,
    backgroundColor: COLORS.background,
  },
  familyHint: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: SPACING.xs },
  familyActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: SPACING.sm,
    marginTop: SPACING.sm,
  },
  familyBtn: {
    height: MIN_TOUCH_SIZE,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  familyBtnGhost: { backgroundColor: COLORS.bgAlt },
  familyBtnGhostText: { fontSize: FONT_SIZE.sm, color: COLORS.textSecondary },
  familyBtnPrimary: { backgroundColor: COLORS.accent },
  familyBtnPrimaryText: { fontSize: FONT_SIZE.sm, color: COLORS.white, fontWeight: '500' },

  footer: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textTertiary,
    textAlign: 'center',
    lineHeight: 18,
    marginTop: SPACING.lg,
  },
});
