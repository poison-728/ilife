import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useApp } from '../core/context';
import { accountTypeEmoji, accountTypeLabel } from '../constants/presets';
import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, RADIUS, SPACING } from '../constants/theme';
import { accountBalance, netWorth } from '../domain/balance';
import { formatCents } from '../domain/money';
import type { Account, Ledger, Transaction } from '../domain/types';
import { AccountManageScreen } from './AccountManageScreen';
import { SubCategoryManageScreen } from './SubCategoryManageScreen';

/**
 * 我的：成员信息 + 账户余额概览 + 账户/子分类管理入口。
 *
 * M1 阶段云同步、家庭账本、资产页、目标页都还没做，
 * 这里只放已经可用的信息，不做占位按钮——点了没反应比不显示更糟。
 */
export function ManageScreen(): React.JSX.Element {
  const { repos, ledgerUuid, member, refreshTick } = useApp();
  const [managingSubs, setManagingSubs] = useState(false);
  const [managingAccounts, setManagingAccounts] = useState(false);

  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);

  useEffect(() => {
    if (repos === null || ledgerUuid === null) return;
    setLedger(repos.getLedger(ledgerUuid));
    setAccounts(repos.listAccounts(ledgerUuid));
    setTransactions(repos.listTransactions(ledgerUuid));
  }, [repos, ledgerUuid, refreshTick]);

  const worth = netWorth(accounts, transactions);

  if (managingSubs) {
    return <SubCategoryManageScreen onClose={() => setManagingSubs(false)} />;
  }

  if (managingAccounts) {
    return <AccountManageScreen onClose={() => setManagingAccounts(false)} />;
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
          <Text style={styles.ledgerName}>{ledger?.name ?? '-'}</Text>
          <Text style={styles.ledgerSub}>个人账本 · 单币种 CNY</Text>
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
      </View>

      <Text style={styles.footer}>
        本地优先 · 数据存在这台手机上{'\n'}云盘同步与家庭账本将在后续版本开放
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
  entryText: { fontSize: FONT_SIZE.md, color: COLORS.text },
  entryArrow: { fontSize: FONT_SIZE.xl, color: COLORS.textTertiary },

  footer: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textTertiary,
    textAlign: 'center',
    lineHeight: 18,
    marginTop: SPACING.lg,
  },
});
