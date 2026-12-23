import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, RADIUS, SPACING, themedStyles, type ThemeColors } from '../constants/theme';
import { formatCents } from '../domain/money';
import { isDerivedSplitTransaction } from '../domain/split';
import type { Account, Category, Transaction } from '../domain/types';

export interface TransactionRowProps {
  tx: Transaction;
  category: Category | null;
  subCategory: Category | null;
  account: Account | null;
  toAccount: Account | null;
  /** 家庭账本里的记账人简写（“你”或对方昵称）；个人账本不传 */
  recorderName?: string | null;
  /** 家庭已分摊支出里的实际付款人；与记账人分开显示 */
  payerName?: string | null;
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
  payerName = null,
  onPress,
  onLongPress,
}: TransactionRowProps): React.JSX.Element {
  const sign = tx.type === 'income' ? '+' : tx.type === 'expense' ? '-' : '';
  const title =
    tx.type === 'transfer'
      ? `${account?.name ?? '账户'} → ${toAccount?.name ?? '账户'}`
      : (category?.name ?? '未分类');
  const derived = isDerivedSplitTransaction(tx);
  const isSplitSource =
    !derived &&
    tx.type === 'expense' &&
    Array.isArray(tx.splitShares) &&
    tx.splitShares.length > 0;
  const badge = derived ? '来自家庭' : isSplitSource ? '已分摊' : null;
  const actionHint = derived
    ? '，家庭账本自动生成的分摊记录，点击查看说明'
    : isSplitSource
      ? '，已设置家庭分摊，点击编辑，长按删除'
      : '，点击编辑，长按删除';

  return (
    <Pressable
      style={styles.row}
      onPress={onPress}
      onLongPress={onLongPress}
      accessibilityRole="button"
      accessibilityLabel={`${title} ${formatCents(tx.amount)}${
        recorderName !== null && recorderName !== '' ? `，由${recorderName}记账` : ''
      }${isSplitSource && payerName !== null && payerName !== '' ? `，由${payerName}付款` : ''}${
        actionHint
      }`}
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
          {badge !== null && (
            <View style={[styles.kindTag, derived && styles.kindTagFamily]}>
              <Text style={[styles.kindTagText, derived && styles.kindTagTextFamily]}>
                {badge}
              </Text>
            </View>
          )}
        </View>
        <View style={styles.rowMetaLine}>
          <Text style={styles.rowSub} numberOfLines={1}>
            {derived
              ? (tx.note || '家庭分摊')
              : tx.type === 'transfer'
                ? `转账${tx.note !== '' && ` · ${tx.note}`}`
                : `${account?.name ?? ''}${tx.note !== '' && ` · ${tx.note}`}`}
          </Text>
          {recorderName !== null && recorderName !== '' && (
            <View style={styles.recorderTag}>
              <Text style={styles.recorderTagText} numberOfLines={1}>
                👤 {recorderName}
              </Text>
            </View>
          )}
          {isSplitSource && payerName !== null && payerName !== '' && (
            <View style={styles.payerTag}>
              <Text style={styles.payerTagText} numberOfLines={1}>
                💸 {payerName}付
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

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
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
  kindTag: {
    flexShrink: 0,
    paddingHorizontal: SPACING.xs,
    paddingVertical: 1,
    borderRadius: RADIUS.xs,
    backgroundColor: COLORS.bgAlt,
  },
  kindTagFamily: { backgroundColor: COLORS.accent },
  kindTagText: { fontSize: FONT_SIZE.xs, color: COLORS.textSecondary },
  kindTagTextFamily: { color: COLORS.white, fontWeight: '500' },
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
  payerTag: {
    flexShrink: 0,
    paddingHorizontal: SPACING.xs,
    paddingVertical: 1,
    borderRadius: RADIUS.xs,
    backgroundColor: COLORS.bgAlt,
  },
  payerTagText: { fontSize: FONT_SIZE.xs, color: COLORS.expense },
  rowAmount: { fontSize: FONT_SIZE.lg, fontWeight: '500', color: COLORS.transfer },
  amountIncome: { color: COLORS.income },
  amountExpense: { color: COLORS.expense },
});

const styles = themedStyles(createThemedStyles);
