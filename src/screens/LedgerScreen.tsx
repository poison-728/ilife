import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { useApp } from '../core/context';
import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, RADIUS, SPACING } from '../constants/theme';
import { dateLabel } from '../domain/date';
import { formatCents } from '../domain/money';
import { groupByDay, type DayGroup } from '../domain/stats';
import type { Account, Category, Transaction } from '../domain/types';

/** 明细：按日分组，每组显示日合计；长按可删除。 */
export function LedgerScreen(): React.JSX.Element {
  const { repos, ledgerUuid, member, refreshTick, notifyChanged } = useApp();

  const [groups, setGroups] = useState<DayGroup[]>([]);
  const [categories, setCategories] = useState<Map<string, Category>>(new Map());
  const [accounts, setAccounts] = useState<Map<string, Account>>(new Map());

  useEffect(() => {
    if (repos === null || ledgerUuid === null) return;
    const txs = repos.listTransactions(ledgerUuid);
    setGroups(groupByDay(txs));
    setCategories(new Map(repos.listCategories(ledgerUuid).map((c) => [c.uuid, c])));
    setAccounts(new Map(repos.listAccounts(ledgerUuid).map((a) => [a.uuid, a])));
  }, [repos, ledgerUuid, refreshTick]);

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
            onLongPress={() => handleDelete(tx)}
          />
        ))}
      </View>
    ),
    [categories, accounts, handleDelete],
  );

  return (
    <View style={styles.container}>
      {groups.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyEmoji}>📝</Text>
          <Text style={styles.emptyTitle}>还没有记账</Text>
          <Text style={styles.emptyHint}>去「记账」页记第一笔吧</Text>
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
  onLongPress: () => void;
}

function TransactionRow({
  tx,
  category,
  subCategory,
  account,
  toAccount,
  onLongPress,
}: RowProps): React.JSX.Element {
  const sign = tx.type === 'income' ? '+' : tx.type === 'expense' ? '-' : '';
  const title =
    tx.type === 'transfer'
      ? `${account?.name ?? '账户'} → ${toAccount?.name ?? '账户'}`
      : (category?.name ?? '未分类');

  return (
    <Pressable style={styles.row} onLongPress={onLongPress} accessibilityRole="button">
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
  emptyTitle: { fontSize: FONT_SIZE.lg, color: COLORS.text, marginBottom: SPACING.xs },
  emptyHint: { fontSize: FONT_SIZE.sm, color: COLORS.textTertiary },
});
