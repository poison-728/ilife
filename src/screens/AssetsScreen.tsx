import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import {
  accountTypeEmoji,
  accountTypeLabel,
  isLiabilityAccount,
} from '../constants/presets';
import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, RADIUS, SPACING, themedStyles, type ThemeColors } from '../constants/theme';
import { useApp } from '../core/context';
import { accountBalance, netWorth } from '../domain/balance';
import { formatCents } from '../domain/money';
import { isFamilySplitAccount } from '../domain/split';
import type { Account, Transaction } from '../domain/types';
import { AccountManageScreen } from './AccountManageScreen';

/**
 * 独立资产页：净资产、资产账户与负债账户的余额明细。
 *
 * 这里展示的每个余额都由 `accountBalance` 从初始余额 + 未删除交易推导，
 * 不存冗余余额字段——否则资产页和明细页迟早会对不上。
 * 转账只改变两端账户余额，不计入收入/支出统计（balance.ts / stats.ts 的既有口径）。
 */
export function AssetsScreen({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { repos, ledgerUuid, refreshTick } = useApp();

  const [ledgerName, setLedgerName] = useState('');
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [managingAccounts, setManagingAccounts] = useState(false);

  useEffect(() => {
    if (repos === null || ledgerUuid === null) return;
    setLedgerName(repos.getLedger(ledgerUuid)?.name ?? '');
    setAccounts(repos.listAccounts(ledgerUuid));
    setTransactions(repos.listTransactions(ledgerUuid));
  }, [repos, ledgerUuid, refreshTick]);

  const worth = useMemo(() => netWorth(accounts, transactions), [accounts, transactions]);
  const assetAccounts = useMemo(
    () => accounts.filter((account) => !isLiabilityAccount(account.type)),
    [accounts],
  );
  const liabilityAccounts = useMemo(
    () => accounts.filter((account) => isLiabilityAccount(account.type)),
    [accounts],
  );
  const hasFamilySplitAccount = useMemo(
    () => accounts.some((account) => isFamilySplitAccount(account)),
    [accounts],
  );

  if (managingAccounts) {
    return <AccountManageScreen onClose={() => setManagingAccounts(false)} />;
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>资产</Text>
          <Text style={styles.subtitle}>{ledgerName || '当前账本'} · CNY</Text>
        </View>
        <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button">
          <Text style={styles.headerAction}>完成</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.hero}>
          <Text style={styles.heroLabel}>净资产</Text>
          <Text style={styles.heroValue}>{formatCents(worth.net)}</Text>
          <View style={styles.heroSplit}>
            <View style={styles.heroMetric}>
              <Text style={styles.heroMetricLabel}>总资产</Text>
              <Text style={[styles.heroMetricValue, { color: COLORS.income }]}>
                {formatCents(worth.assets)}
              </Text>
            </View>
            <View style={styles.heroDivider} />
            <View style={styles.heroMetric}>
              <Text style={styles.heroMetricLabel}>总负债</Text>
              <Text style={[styles.heroMetricValue, { color: COLORS.expense }]}>
                {formatCents(worth.liabilities)}
              </Text>
            </View>
          </View>
          <Text style={styles.heroHint}>净资产 = 资产 − 负债</Text>
        </View>

        {accounts.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>还没有账户</Text>
            <Text style={styles.emptyText}>添加现金、银行卡或信用卡后，资产会在这里自动汇总。</Text>
            <Pressable
              style={styles.addButton}
              onPress={() => setManagingAccounts(true)}
              accessibilityRole="button"
            >
              <Text style={styles.addButtonText}>＋ 添加账户</Text>
            </Pressable>
          </View>
        ) : (
          <>
            <AccountSection
              title="资产账户"
              totalLabel="资产合计"
              total={worth.assets}
              accounts={assetAccounts}
              transactions={transactions}
              empty="还没有资产类账户"
            />
            <AccountSection
              title="负债账户"
              totalLabel="负债合计"
              total={worth.liabilities}
              accounts={liabilityAccounts}
              transactions={transactions}
              empty="没有负债账户"
            />
          </>
        )}

        <Pressable
          style={styles.manageButton}
          onPress={() => setManagingAccounts(true)}
          accessibilityRole="button"
        >
          <Text style={styles.manageButtonText}>管理账户</Text>
          <Text style={styles.manageArrow}>›</Text>
        </Pressable>

        <Text style={styles.hint}>
          余额由初始余额和每笔账目自动计算。转账只改变账户之间的钱，不计入收入或支出统计。
        </Text>
        {hasFamilySplitAccount && (
          <Text style={styles.hint}>
            「家庭分摊」是你在家庭支出中承担的份额，由家庭账本自动汇总到个人账本，不需要手动维护，也不会出现在账户管理里。
          </Text>
        )}
      </ScrollView>
    </View>
  );
}

interface AccountSectionProps {
  title: string;
  totalLabel: string;
  total: number;
  accounts: readonly Account[];
  transactions: readonly Transaction[];
  empty: string;
}

function AccountSection({
  title,
  totalLabel,
  total,
  accounts,
  transactions,
  empty,
}: AccountSectionProps): React.JSX.Element {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>{title}</Text>
        <Text style={styles.sectionTotal}>
          {totalLabel} {formatCents(total)}
        </Text>
      </View>
      <View style={styles.card}>
        {accounts.length === 0 ? (
          <Text style={styles.sectionEmpty}>{empty}</Text>
        ) : (
          accounts.map((account, index) => {
            const derivedAccount = isFamilySplitAccount(account);
            return (
              <View
                key={account.uuid}
                style={[styles.accountRow, index > 0 && styles.accountRowBorder]}
              >
                <Text style={styles.accountEmoji}>
                  {derivedAccount ? '🏠' : accountTypeEmoji(account.type)}
                </Text>
                <View style={styles.accountInfo}>
                  <Text style={styles.accountName} numberOfLines={1}>
                    {account.name}
                  </Text>
                  <Text style={styles.accountType}>
                    {derivedAccount ? '家庭账本自动汇总' : accountTypeLabel(account.type)}
                  </Text>
                </View>
                <Text style={styles.accountBalance}>
                  {formatCents(accountBalance(account, transactions))}
                </Text>
              </View>
            );
          })
        )}
      </View>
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
  subtitle: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 2 },
  headerAction: { fontSize: FONT_SIZE.md, color: COLORS.accentDark, minWidth: 40, textAlign: 'right' },
  content: { padding: SPACING.md, paddingBottom: SPACING.xl },

  hero: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    padding: SPACING.lg,
    marginBottom: SPACING.md,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  heroLabel: { fontSize: FONT_SIZE.sm, color: COLORS.textSecondary },
  heroValue: { fontSize: FONT_SIZE.xxxl, fontWeight: '600', color: COLORS.text, marginTop: SPACING.xs },
  heroSplit: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: SPACING.lg,
    backgroundColor: COLORS.bgAlt,
    borderRadius: RADIUS.md,
    paddingVertical: SPACING.sm,
  },
  heroMetric: { flex: 1, paddingHorizontal: SPACING.sm },
  heroMetricLabel: { fontSize: FONT_SIZE.xs, color: COLORS.textSecondary },
  heroMetricValue: {
    fontSize: FONT_SIZE.md,
    fontWeight: '500',
    marginTop: 2,
  },
  heroDivider: { width: 1, height: 30, backgroundColor: COLORS.border },
  heroHint: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: SPACING.sm },

  section: { marginBottom: SPACING.md },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.sm,
  },
  sectionTitle: { fontSize: FONT_SIZE.sm, color: COLORS.textSecondary, fontWeight: '500' },
  sectionTotal: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary },
  card: { backgroundColor: COLORS.surface, borderRadius: RADIUS.lg, padding: SPACING.md },
  sectionEmpty: { fontSize: FONT_SIZE.sm, color: COLORS.textTertiary },

  accountRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: SPACING.sm },
  accountRowBorder: { borderTopWidth: 1, borderTopColor: COLORS.border },
  accountEmoji: { fontSize: 22, marginRight: SPACING.sm },
  accountInfo: { flex: 1 },
  accountName: { fontSize: FONT_SIZE.md, color: COLORS.text },
  accountType: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 2 },
  accountBalance: { fontSize: FONT_SIZE.lg, fontWeight: '500', color: COLORS.text },

  emptyCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.lg,
    alignItems: 'center',
    marginBottom: SPACING.md,
  },
  emptyTitle: { fontSize: FONT_SIZE.md, color: COLORS.text, fontWeight: '500' },
  emptyText: {
    fontSize: FONT_SIZE.sm,
    color: COLORS.textTertiary,
    textAlign: 'center',
    lineHeight: 20,
    marginTop: SPACING.xs,
  },
  addButton: {
    height: MIN_TOUCH_SIZE,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: SPACING.md,
  },
  addButtonText: { fontSize: FONT_SIZE.sm, color: COLORS.white, fontWeight: '500' },

  manageButton: {
    height: MIN_TOUCH_SIZE + 4,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    paddingHorizontal: SPACING.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: SPACING.xs,
  },
  manageButtonText: { fontSize: FONT_SIZE.md, color: COLORS.accentDark },
  manageArrow: { fontSize: FONT_SIZE.xl, color: COLORS.textTertiary },
  hint: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textTertiary,
    lineHeight: 18,
    marginTop: SPACING.sm,
  },
});

const styles = themedStyles(createThemedStyles);
