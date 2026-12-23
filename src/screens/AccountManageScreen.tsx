import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { useApp } from '../core/context';
import {
  BANK_NAME_SUGGESTIONS,
  CREATABLE_ACCOUNT_TYPES,
  accountTypeEmoji,
  accountTypeInfo,
  accountTypeLabel,
  type AccountTypeInfo,
} from '../constants/presets';
import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, RADIUS, SPACING, themedStyles, type ThemeColors } from '../constants/theme';
import { genUuid } from '../constants/uuid';
import { accountBalance } from '../domain/balance';
import { centsToYuanString, formatCents, parseYuanInput } from '../domain/money';
import { isFamilySplitAccount } from '../domain/split';
import type { Account, Transaction } from '../domain/types';

/** 账户名称上限：够写「招商银行信用卡（工资卡）」，再多在 chip 里显示不下 */
const MAX_NAME_LENGTH = 16;

/**
 * 账户管理：新增 / 改名 / 改类型 / 改初始余额 / 删除。
 *
 * 银行卡这类类型必须让用户自己填名字（银行名），且允许添加多张——
 * 所以这里不做「每种类型只能有一个」的限制，只在完全同名时给提示。
 *
 * 删除走软删除：已记的交易仍然引用这个 uuid，物理删除会让明细页显示不出账户名，
 * 同步时对端还会把它当成「从未存在」重新插回来。
 */
export function AccountManageScreen({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { repos, ledgerUuid, refreshTick, notifyChanged } = useApp();

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  /** null 表示列表态；否则为正在编辑的账户 uuid，'new' 表示新增 */
  const [editing, setEditing] = useState<string | 'new' | null>(null);

  const [type, setType] = useState<AccountTypeInfo['key']>('cash');
  const [name, setName] = useState('');
  const [balanceText, setBalanceText] = useState('');

  useEffect(() => {
    if (repos === null || ledgerUuid === null) return;
    // 「家庭分摊」是个人账本里自动汇总的虚拟账户，不出现在账户管理，避免改名/删除。
    setAccounts(repos.listAccounts(ledgerUuid).filter((account) => !isFamilySplitAccount(account)));
    setTransactions(repos.listTransactions(ledgerUuid));
  }, [repos, ledgerUuid, refreshTick]);

  const typeInfo = useMemo(() => accountTypeInfo(type), [type]);

  /**
   * 可选类型：新建时排除仅供兼容的旧类型；
   * 编辑存量旧类型账户时把它的类型列出来，否则会出现「一个都没选中」的状态。
   */
  const typeOptions = useMemo(() => {
    const info = accountTypeInfo(type);
    if (info !== null && info.legacy && !CREATABLE_ACCOUNT_TYPES.some((t) => t.key === type)) {
      return [...CREATABLE_ACCOUNT_TYPES, info];
    }
    return CREATABLE_ACCOUNT_TYPES;
  }, [type]);

  const editingAccount = useMemo(
    () => (editing === null || editing === 'new' ? null : (accounts.find((a) => a.uuid === editing) ?? null)),
    [editing, accounts],
  );

  const startCreate = useCallback(() => {
    setEditing('new');
    setType('bank');
    setName('');
    setBalanceText('');
  }, []);

  const startEdit = useCallback((account: Account) => {
    setEditing(account.uuid);
    setType(account.type);
    setName(account.name);
    // 负债账户的初始余额存的是欠款（正数），这里原样回填，不做符号变换。
    // 用 centsToYuanString 而非 /100，避免 0.1+0.2 式浮点尾巴。
    setBalanceText(account.initialBalance === 0 ? '' : centsToYuanString(account.initialBalance));
  }, []);

  const parsedBalance = useMemo(() => {
    const trimmed = balanceText.trim();
    if (trimmed === '') return 0;
    const negative = trimmed.startsWith('-');
    const cents = parseYuanInput(negative ? trimmed.slice(1) : trimmed);
    if (cents === null) return null;
    return negative ? -cents : cents;
  }, [balanceText]);

  /** 名称默认填类型名；用户改过之后不再覆盖 */
  const effectiveName = name.trim() !== '' ? name.trim() : (typeInfo?.label ?? '');

  const duplicate = useMemo(
    () =>
      accounts.some(
        (a) => a.name === effectiveName && a.uuid !== editingAccount?.uuid,
      ),
    [accounts, effectiveName, editingAccount],
  );

  const canSave =
    effectiveName !== '' &&
    effectiveName.length <= MAX_NAME_LENGTH &&
    parsedBalance !== null;

  const handleSave = useCallback(() => {
    if (repos === null || ledgerUuid === null || !canSave || parsedBalance === null) return;

    const now = Date.now();
    const nextSort =
      editingAccount?.sortOrder ??
      (accounts.reduce((max, a) => Math.max(max, a.sortOrder), -1) + 1);

    repos.saveAccount({
      uuid: editingAccount?.uuid ?? genUuid(),
      updatedAt: now,
      // 编辑时保留原墓碑状态：已删除的账户不在列表里，本来也进不了编辑
      deletedAt: null,
      ledgerUuid,
      name: effectiveName,
      type,
      initialBalance: parsedBalance,
      sortOrder: nextSort,
    });

    setEditing(null);
    notifyChanged();
  }, [
    repos, ledgerUuid, canSave, parsedBalance, editingAccount, accounts,
    effectiveName, type, notifyChanged,
  ]);

  const handleDelete = useCallback(
    (account: Account) => {
      if (repos === null) return;
      const used = repos.countTransactionsForAccount(account.uuid);
      const message =
        used > 0
          ? `有 ${used} 笔账用到这个账户。删除后这些账仍然保留，但不再显示账户名。`
          : '这个账户还没有任何账目，可以放心删除。';

      Alert.alert(`删除「${account.name}」？`, message, [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: () => {
            repos.softDeleteAccount(account.uuid, Date.now());
            setEditing(null);
            notifyChanged();
          },
        },
      ]);
    },
    [repos, notifyChanged],
  );

  // ── 编辑态 ──────────────────────────────────────────────────────
  if (editing !== null) {
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <Pressable onPress={() => setEditing(null)} hitSlop={8} accessibilityRole="button">
            <Text style={styles.headerAction}>取消</Text>
          </Pressable>
          <Text style={styles.title}>{editingAccount === null ? '添加账户' : '编辑账户'}</Text>
          <Pressable onPress={handleSave} hitSlop={8} disabled={!canSave} accessibilityRole="button">
            <Text style={[styles.headerAction, !canSave && styles.headerActionDisabled]}>保存</Text>
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Text style={styles.label}>类型</Text>
          <View style={styles.chipRow}>
            {typeOptions.map((t) => (
              <Pressable
                key={t.key}
                style={[styles.chip, type === t.key && styles.chipActive]}
                onPress={() => setType(t.key)}
                accessibilityRole="button"
              >
                <Text style={[styles.chipText, type === t.key && styles.chipTextActive]}>
                  {t.emoji} {t.label}
                </Text>
              </Pressable>
            ))}
          </View>

          <Text style={styles.label}>
            名称{typeInfo?.customName === true ? '（可填银行名，可添加多张）' : ''}
          </Text>
          <TextInput
            style={styles.input}
            value={name}
            onChangeText={setName}
            placeholder={typeInfo?.customName === true ? '例如：招商银行' : (typeInfo?.label ?? '')}
            placeholderTextColor={COLORS.textTertiary}
            maxLength={MAX_NAME_LENGTH}
            returnKeyType="done"
          />
          {typeInfo?.customName === true && (
            <View style={styles.suggestRow}>
              {BANK_NAME_SUGGESTIONS.map((bank) => (
                <Pressable
                  key={bank}
                  style={styles.suggestChip}
                  onPress={() => setName(bank)}
                  accessibilityRole="button"
                >
                  <Text style={styles.suggestText}>{bank}</Text>
                </Pressable>
              ))}
            </View>
          )}
          {duplicate && (
            <Text style={styles.warn}>
              已经有同名账户了。确定要两个同名账户吗？（比如同一家银行的两张卡）
            </Text>
          )}

          <Text style={styles.label}>
            初始{typeInfo?.isLiability === true ? '欠款' : '余额'}（元，可留空）
          </Text>
          <TextInput
            style={styles.input}
            value={balanceText}
            onChangeText={setBalanceText}
            placeholder="0"
            placeholderTextColor={COLORS.textTertiary}
            keyboardType="numbers-and-punctuation"
            returnKeyType="done"
          />
          {parsedBalance === null && (
            <Text style={styles.warn}>金额格式不对，最多两位小数</Text>
          )}
          <Text style={styles.hint}>
            之后每笔账会在这个基础上增减。想改历史账目请去明细页。
          </Text>

          {editingAccount !== null && (
            <Pressable
              style={styles.deleteBtn}
              onPress={() => handleDelete(editingAccount)}
              accessibilityRole="button"
            >
              <Text style={styles.deleteText}>删除这个账户</Text>
            </Pressable>
          )}
        </ScrollView>
      </View>
    );
  }

  // ── 列表态 ──────────────────────────────────────────────────────
  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>账户管理</Text>
        <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button">
          <Text style={styles.headerAction}>完成</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {accounts.length === 0 ? (
          <Text style={styles.empty}>还没有账户，点下面添加一个</Text>
        ) : (
          accounts.map((acc) => (
            <Pressable
              key={acc.uuid}
              style={styles.row}
              onPress={() => startEdit(acc)}
              accessibilityRole="button"
              accessibilityLabel={`编辑 ${acc.name}`}
            >
              <Text style={styles.rowEmoji}>{accountTypeEmoji(acc.type)}</Text>
              <View style={styles.rowBody}>
                <Text style={styles.rowName} numberOfLines={1}>
                  {acc.name}
                </Text>
                <Text style={styles.rowType}>{accountTypeLabel(acc.type)}</Text>
              </View>
              <Text style={styles.rowBalance}>{formatCents(accountBalance(acc, transactions))}</Text>
              <Text style={styles.rowArrow}>›</Text>
            </Pressable>
          ))
        )}

        <Pressable style={styles.addBtn} onPress={startCreate} accessibilityRole="button">
          <Text style={styles.addBtnText}>＋ 添加账户</Text>
        </Pressable>

        <Text style={styles.hint}>
          银行卡可以添加多张，名字填银行名即可（如「招商银行」「工商银行」）。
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
  headerActionDisabled: { color: COLORS.textTertiary },

  content: { padding: SPACING.md, paddingBottom: SPACING.xl },
  label: {
    fontSize: FONT_SIZE.sm,
    color: COLORS.textSecondary,
    fontWeight: '500',
    marginTop: SPACING.md,
    marginBottom: SPACING.sm,
  },

  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
  chip: {
    paddingHorizontal: SPACING.md,
    height: 36,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  chipActive: { borderColor: COLORS.accent, backgroundColor: COLORS.surfaceAlt },
  chipText: { fontSize: FONT_SIZE.sm, color: COLORS.textSecondary },
  chipTextActive: { color: COLORS.accentDark, fontWeight: '500' },

  input: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.md,
    height: MIN_TOUCH_SIZE,
    fontSize: FONT_SIZE.md,
    color: COLORS.text,
  },

  suggestRow: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.xs, marginTop: SPACING.sm },
  suggestChip: {
    paddingHorizontal: SPACING.sm,
    height: 30,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  suggestText: { fontSize: FONT_SIZE.xs, color: COLORS.textSecondary },

  warn: { fontSize: FONT_SIZE.xs, color: COLORS.danger, marginTop: SPACING.xs },
  hint: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textTertiary,
    marginTop: SPACING.sm,
    lineHeight: 18,
  },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    minHeight: MIN_TOUCH_SIZE + 8,
    marginBottom: SPACING.xs,
  },
  rowEmoji: { fontSize: 22, marginRight: SPACING.sm },
  rowBody: { flex: 1 },
  rowName: { fontSize: FONT_SIZE.md, color: COLORS.text },
  rowType: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 2 },
  rowBalance: { fontSize: FONT_SIZE.md, fontWeight: '500', color: COLORS.text, marginRight: SPACING.xs },
  rowArrow: { fontSize: FONT_SIZE.xl, color: COLORS.textTertiary },

  empty: { fontSize: FONT_SIZE.sm, color: COLORS.textTertiary, paddingVertical: SPACING.lg },

  addBtn: {
    marginTop: SPACING.sm,
    height: MIN_TOUCH_SIZE + 4,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBtnText: { fontSize: FONT_SIZE.md, color: COLORS.accentDark },

  deleteBtn: {
    marginTop: SPACING.xl,
    height: MIN_TOUCH_SIZE,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteText: { fontSize: FONT_SIZE.md, color: COLORS.danger },
});

const styles = themedStyles(createThemedStyles);
