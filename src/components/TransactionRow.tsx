import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, RADIUS, SPACING } from '../constants/theme';
import { formatCents } from '../domain/money';
import type { Account, Category, Transaction } from '../domain/types';

export interface TransactionRowProps {
  tx: Transaction;
  category: Category | null;
  subCategory: Category | null;
  account: Account | null;
  toAccount: Account | null;
  /** 家庭账本里的记账人简写（“你”或对方昵称）；个人账本不传 */
  recorderName?: string | null;
  onPress: () => void;
  onLongPress: () => void;
}

/**
 * 一笔账的行：图标 + 分类名（+ 子标签）+ 账户 / 备注 + 金额。
 *
 * 明细页和搜索页共用这一份，保证两处的展示完全一致。
 */
export function TransactionRow({
  tx,
  category,
  subCategory,
  account,
  toAccount,
  recorderName = null,
  onPress,
  onLongPress,
}: TransactionRowProps): React.JSX.Element {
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
      accessibilityLabel={`${title} ${formatCents(tx.amount)}${
        recorderName !== null && recorderName !== '' ? `，由${recorderName}记账` : ''
      }，点击编辑，长按删除`}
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
        <View style={styles.rowMetaLine}>
          <Text style={styles.rowSub} numberOfLines={1}>
            {tx.type === 'transfer' ? '转账' : (account?.name ?? '')}
            {tx.note !== '' && ` · ${tx.note}`}
          </Text>
          {recorderName !== null && recorderName !== '' && (
            <View style={styles.recorderTag}>
              <Text style={styles.recorderTagText} numberOfLines={1}>
                👤 {recorderName}
              </Text>
            </View>
          )}
        </View>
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
  rowMetaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
    marginTop: 2,
  },
  rowSub: { flex: 1, fontSize: FONT_SIZE.xs, color: COLORS.textTertiary },
  recorderTag: {
    flexShrink: 0,
    paddingHorizontal: SPACING.xs,
    paddingVertical: 1,
    borderRadius: RADIUS.xs,
    backgroundColor: COLORS.bgAlt,
  },
  recorderTagText: { fontSize: FONT_SIZE.xs, color: COLORS.accentDark },
  rowAmount: { fontSize: FONT_SIZE.lg, fontWeight: '500', color: COLORS.transfer },
  amountIncome: { color: COLORS.income },
  amountExpense: { color: COLORS.expense },
});
