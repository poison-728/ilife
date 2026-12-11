import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { useApp } from '../core/context';
import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, RADIUS, SPACING } from '../constants/theme';
import { addMonths, currentMonth, dateLabel, monthLabel } from '../domain/date';
import { formatCents } from '../domain/money';
import { groupByDay, monthlySummary, type DayGroup } from '../domain/stats';
import type { Account, Category, Transaction } from '../domain/types';

export interface LedgerScreenProps {
  /** 点击某笔账：进入编辑 */
  onEdit: (tx: Transaction) => void;
}

/**
 * 首页 = 账单明细。
 *
 * 顶部给当月收支汇总（与参考图一致），下方按日分组的流水。
 * 点击某笔进入编辑，长按删除——编辑走与记账相同的页面，
 * 所以「改一笔」和「记一笔」的心智模型是一致的。
 */
export function LedgerScreen({ onEdit }: LedgerScreenProps): React.JSX.Element {
  const { repos, ledgerUuid, member, refreshTick, notifyChanged } = useApp();

  const [month, setMonth] = useState(() => currentMonth());
  const [groups, setGroups] = useState<DayGroup[]>([]);
  const [allTransactions, setAllTransactions] = useState<Transaction[]>([]);
  const [categories, setCategories] = useState<Map<string, Category>>(new Map());
  const [accounts, setAccounts] = useState<Map<string, Account>>(new Map());

  useEffect(() => {
    if (repos === null || ledgerUuid === null) return;
    const txs = repos.listTransactions(ledgerUuid);
    setAllTransactions(txs);
    // 只展示选中月份的流水；汇总卡片同样按该月统计
    setGroups(groupByDay(txs.filter((t) => t.occurredOn.slice(0, 7) === month)));
    setCategories(new Map(repos.listCategories(ledgerUuid).map((c) => [c.uuid, c])));
    setAccounts(new Map(repos.listAccounts(ledgerUuid).map((a) => [a.uuid, a])));
  }, [repos, ledgerUuid, month, refreshTick]);

  const summary = useMemo(() => monthlySummary(allTransactions, month), [allTransactions, month]);

  const handleDelete = useCallback(
    (tx: Transaction) => {
      if (repos === null || member === null) return;
      Alert.alert('删除这笔账？', `${formatCents(tx.amount)} · ${tx.note || '无备注'}`, [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: () => {
            repos.softDeleteTransaction(tx.uuid, Date.now(), member.id);
            notifyChanged();
          },
        },
      ]);
    },
    [repos, member, notifyChanged],
  );

  const renderItem = useCallback(
    ({ item }: { item: DayGroup }) => (
      <View style={styles.dayGroup}>
        <View style={styles.dayHeader}>
          <Text style={styles.dayTitle}>{dateLabel(item.date)}</Text>
          <Text style={styles.dayTotal}>
            {item.expense > 0 && `支 ${formatCents(item.expense)}`}
            {item.expense > 0 && item.income > 0 && '  '}
            {item.income > 0 && `收 ${formatCents(item.income)}`}
          </Text>
        </View>
        {item.transactions.map((tx) => (
          <TransactionRow
            key={tx.uuid}
            tx={tx}
            category={tx.categoryUuid === null ? null : (categories.get(tx.categoryUuid) ?? null)}
            subCategory={
              tx.subCategoryUuid === null ? null : (categories.get(tx.subCategoryUuid) ?? null)
            }
            account={accounts.get(tx.accountUuid) ?? null}
            toAccount={tx.toAccountUuid === null ? null : (accounts.get(tx.toAccountUuid) ?? null)}
            onPress={() => onEdit(tx)}
            onLongPress={() => handleDelete(tx)}
          />
        ))}
      </View>
    ),
    [categories, accounts, handleDelete, onEdit],
  );

  return (
    <View style={styles.container}>
      {/* 顶部月度汇总 */}
      <View style={styles.header}>
        <View style={styles.monthRow}>
          <Pressable
            onPress={() => setMonth((m) => addMonths(m, -1))}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="上个月"
          >
            <Text style={styles.monthArrow}>‹</Text>
          </Pressable>
          <Text style={styles.monthTitle}>{monthLabel(month)}</Text>
          <Pressable
            onPress={() => setMonth((m) => addMonths(m, 1))}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="下个月"
          >
            <Text style={styles.monthArrow}>›</Text>
          </Pressable>
        </View>
        <View style={styles.summaryRow}>
          <View style={styles.summaryItem}>
            <Text style={styles.summaryLabel}>收入</Text>
            <Text style={[styles.summaryValue, styles.income]}>{formatCents(summary.income)}</Text>
          </View>
          <View style={styles.summaryDivider} />
          <View style={styles.summaryItem}>
            <Text style={styles.summaryLabel}>支出</Text>
            <Text style={[styles.summaryValue, styles.expense]}>{formatCents(summary.expense)}</Text>
          </View>
          <View style={styles.summaryDivider} />
          <View style={styles.summaryItem}>
            <Text style={styles.summaryLabel}>结余</Text>
            <Text style={styles.summaryValue}>{formatCents(summary.net)}</Text>
          </View>
        </View>
      </View>

      {groups.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyEmoji}>📝</Text>
          <Text style={styles.emptyTitle}>这个月还没有记账</Text>
          <Text style={styles.emptyHint}>点下方加号记第一笔</Text>
        </View>
      ) : (
        <FlatList
          data={groups}
          keyExtractor={(g) => g.date}
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
        />
      )}
    </View>
  );
}

interface RowProps {
  tx: Transaction;
  category: Category | null;
  subCategory: Category | null;
  account: Account | null;
  toAccount: Account | null;
  onPress: () => void;
  onLongPress: () => void;
}

function TransactionRow({
  tx,
  category,
  subCategory,
  account,
  toAccount,
  onPress,
  onLongPress,
}: RowProps): React.JSX.Element {
  const sign = tx.type === 'income' ? '+' : tx.type === 'expense' ? '-' : '';
  const title =
    tx.type === 'transfer'
      ? `${account?.name ?? '账户'} → ${toAccount?.name ?? '账户'}`
      : (category?.name ?? '未分类');

  return (
    <Pressable
      style={styles.row}
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel={`${title} ${formatCents(tx.amount)}，点击编辑，长按删除`}
    >
      <View style={[styles.icon, { backgroundColor: (category?.color ?? COLORS.transfer) + '22' }]}>
        <Text style={styles.iconEmoji}>{category?.icon ?? (tx.type === 'transfer' ? '⇄' : '📌')}</Text>
      </View>
      <View style={styles.rowBody}>
        <View style={styles.rowTitleLine}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {title}
          </Text>
          {subCategory !== null && (
            <View style={styles.subTag}>
              <Text style={styles.subTagText}>{subCategory.name}</Text>
            </View>
          )}
        </View>
        <Text style={styles.rowSub} numberOfLines={1}>
          {tx.type === 'transfer' ? '转账' : (account?.name ?? '')}
          {tx.note !== '' && ` · ${tx.note}`}
        </Text>
      </View>
      <Text
        style={[
          styles.rowAmount,
          tx.type === 'income' && styles.amountIncome,
          tx.type === 'expense' && styles.amountExpense,
        ]}
      >
        {sign}
        {formatCents(tx.amount, { symbol: '' })}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },

  header: {
    backgroundColor: COLORS.surface,
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  monthRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACING.sm,
  },
  monthArrow: { fontSize: FONT_SIZE.xxl, color: COLORS.textSecondary, paddingHorizontal: SPACING.md },
  monthTitle: { fontSize: FONT_SIZE.lg, fontWeight: '500', color: COLORS.text },
  summaryRow: { flexDirection: 'row' },
  summaryItem: { flex: 1, alignItems: 'center' },
  summaryDivider: { width: 1, backgroundColor: COLORS.border },
  summaryLabel: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginBottom: 2 },
  summaryValue: { fontSize: FONT_SIZE.md, fontWeight: '500', color: COLORS.text },
  income: { color: COLORS.income },
  expense: { color: COLORS.expense },

  listContent: { padding: SPACING.md, paddingBottom: SPACING.xl },

  dayGroup: { marginBottom: SPACING.md },
  dayHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.xs,
    paddingHorizontal: SPACING.xs,
  },
  dayTitle: { fontSize: FONT_SIZE.sm, color: COLORS.textSecondary, fontWeight: '500' },
  dayTotal: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    padding: SPACING.sm,
    marginBottom: SPACING.xs,
    minHeight: MIN_TOUCH_SIZE + 8,
  },
  icon: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: SPACING.sm,
  },
  iconEmoji: { fontSize: 18 },
  rowBody: { flex: 1 },
  rowTitleLine: { flexDirection: 'row', alignItems: 'center', gap: SPACING.xs },
  rowTitle: { fontSize: FONT_SIZE.md, color: COLORS.text, flexShrink: 1 },
  subTag: {
    paddingHorizontal: SPACING.xs,
    paddingVertical: 1,
    borderRadius: RADIUS.xs,
    backgroundColor: COLORS.bgAlt,
  },
  subTagText: { fontSize: FONT_SIZE.xs, color: COLORS.textSecondary },
  rowSub: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 2 },
  rowAmount: { fontSize: FONT_SIZE.lg, fontWeight: '500', color: COLORS.transfer },
  amountIncome: { color: COLORS.income },
  amountExpense: { color: COLORS.expense },

  empty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  emptyEmoji: { fontSize: 48, marginBottom: SPACING.sm },
  emptyTitle: { fontSize: FONT_SIZE.md, color: COLORS.textSecondary, marginBottom: SPACING.xs },
  emptyHint: { fontSize: FONT_SIZE.sm, color: COLORS.textTertiary },
});
