import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { TransactionRow } from '../components/TransactionRow';
import { LedgerBar } from '../components/LedgerBar';
import { COLORS, FONT_SIZE, SPACING, themedStyles, type ThemeColors } from '../constants/theme';
import { useApp } from '../core/context';
import { addMonths, currentMonth, dateLabel, monthLabel } from '../domain/date';
import { memberShortName } from '../domain/members';
import { formatCents } from '../domain/money';
import { isDerivedSplitTransaction } from '../domain/split';
import { groupByDay, monthlySummary, type DayGroup } from '../domain/stats';
import type { Account, Category, MemberProfile, Transaction } from '../domain/types';
import { CalendarScreen } from './CalendarScreen';
import { SearchScreen } from './SearchScreen';

export interface LedgerScreenProps {
  /** 点击某笔账：进入编辑 */
  onEdit: (tx: Transaction) => void;
}

/** 明细页自己托管搜索与日历两个子页面（与「我的」页托管管理页同一套路） */
type Mode = 'list' | 'search' | 'calendar';

/**
 * 首页 = 账单明细。
 *
 * 顶部给当月收支汇总（与参考图一致），下方按日分组的流水；
 * 右上角是搜索与日历入口。点击某笔进入编辑，长按删除——编辑走与记账相同的页面，
 * 所以「改一笔」和「记一笔」的心智模型是一致的。
 */
export function LedgerScreen({ onEdit }: LedgerScreenProps): React.JSX.Element {
  const { repos, ledgerUuid, member, refreshTick, notifyChanged } = useApp();

  const [mode, setMode] = useState<Mode>('list');
  const [month, setMonth] = useState(() => currentMonth());
  /** 从日历跳过来的那天：用来滚动定位 */
  const [focusDate, setFocusDate] = useState<string | null>(null);
  const [groups, setGroups] = useState<DayGroup[]>([]);
  const [allTransactions, setAllTransactions] = useState<Transaction[]>([]);
  const [categories, setCategories] = useState<Map<string, Category>>(new Map());
  const [accounts, setAccounts] = useState<Map<string, Account>>(new Map());
  const [profiles, setProfiles] = useState<MemberProfile[]>([]);
  const [isFamilyLedger, setIsFamilyLedger] = useState(false);
  const listRef = useRef<FlatList<DayGroup>>(null);

  useEffect(() => {
    if (repos === null || ledgerUuid === null) return;
    const txs = repos.listTransactions(ledgerUuid);
    setAllTransactions(txs);
    // 只展示选中月份的流水；汇总卡片同样按该月统计
    setGroups(groupByDay(txs.filter((t) => t.occurredOn.slice(0, 7) === month)));
    setCategories(new Map(repos.listCategories(ledgerUuid).map((c) => [c.uuid, c])));
    setAccounts(new Map(repos.listAccounts(ledgerUuid).map((a) => [a.uuid, a])));
    setProfiles(repos.listMemberProfiles());
    setIsFamilyLedger(repos.getLedger(ledgerUuid)?.type === 'family');
  }, [repos, ledgerUuid, month, refreshTick]);

  const summary = useMemo(() => monthlySummary(allTransactions, month), [allTransactions, month]);

  // 从日历跳转：滚到那一天
  useEffect(() => {
    if (focusDate === null) return;
    const index = groups.findIndex((g) => g.date === focusDate);
    if (index < 0) return;
    requestAnimationFrame(() => {
      listRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0 });
    });
  }, [focusDate, groups]);

  const showDerivedNotice = useCallback(() => {
    Alert.alert(
      '家庭分摊记录',
      '这笔账由家庭支出自动生成。请切换到家庭账本修改或删除原支出，这里的记录会自动跟着更新。',
    );
  }, []);

  const handlePress = useCallback(
    (tx: Transaction) => {
      if (isDerivedSplitTransaction(tx)) {
        showDerivedNotice();
        return;
      }
      onEdit(tx);
    },
    [onEdit, showDerivedNotice],
  );

  const handleDelete = useCallback(
    (tx: Transaction) => {
      if (repos === null || member === null) return;
      if (isDerivedSplitTransaction(tx)) {
        showDerivedNotice();
        return;
      }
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
    [repos, member, notifyChanged, showDerivedNotice],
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
            recorderName={
              isFamilyLedger ? memberShortName(tx.createdBy, member, profiles) : null
            }
            payerName={
              isFamilyLedger && tx.paidByMemberId != null && tx.paidByMemberId !== ''
                ? memberShortName(tx.paidByMemberId, member, profiles)
                : null
            }
            onPress={() => handlePress(tx)}
            onLongPress={() => handleDelete(tx)}
          />
        ))}
      </View>
    ),
    [categories, accounts, isFamilyLedger, member, profiles, handleDelete, handlePress],
  );

  if (mode === 'search') {
    return <SearchScreen onClose={() => setMode('list')} onEdit={onEdit} />;
  }

  if (mode === 'calendar') {
    return (
      <CalendarScreen
        onClose={() => setMode('list')}
        onPickDate={(date) => {
          setMonth(date.slice(0, 7));
          setFocusDate(date);
          setMode('list');
        }}
      />
    );
  }

  const focusMissing = focusDate !== null && !groups.some((g) => g.date === focusDate);

  return (
    <View style={styles.container}>
      {/* 顶部月度汇总 */}
      <View style={styles.header}>
        <View style={styles.monthRow}>
          <View style={[styles.monthSide, styles.monthSideLeft]}>
            <LedgerBar compact />
          </View>
          <View style={styles.monthCenter}>
            <Pressable
              onPress={() => {
                setFocusDate(null);
                setMonth((m) => addMonths(m, -1));
              }}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="上个月"
            >
              <Text style={styles.monthArrow}>‹</Text>
            </Pressable>
            <Text style={styles.monthTitle}>{monthLabel(month)}</Text>
            <Pressable
              onPress={() => {
                setFocusDate(null);
                setMonth((m) => addMonths(m, 1));
              }}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="下个月"
            >
              <Text style={styles.monthArrow}>›</Text>
            </Pressable>
          </View>
          <View style={styles.monthSide}>
            <Pressable
              onPress={() => setMode('search')}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="搜索账单"
            >
              <Text style={styles.headerIcon}>🔍</Text>
            </Pressable>
            <Pressable
              onPress={() => setMode('calendar')}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="日历"
            >
              <Text style={styles.headerIcon}>📅</Text>
            </Pressable>
          </View>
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

      {focusMissing && focusDate !== null && (
        <View style={styles.jumpNote}>
          <Text style={styles.jumpNoteText}>{dateLabel(focusDate)} 没有记账记录</Text>
        </View>
      )}

      {groups.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyEmoji}>📝</Text>
          <Text style={styles.emptyTitle}>这个月还没有记账</Text>
          <Text style={styles.emptyHint}>点下方加号记第一笔</Text>
        </View>
      ) : (
        <FlatList
          ref={listRef}
          data={groups}
          keyExtractor={(g) => g.date}
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
          onScrollToIndexFailed={(info) => {
            // 行高不固定时 RN 没法一次定位：先按平均行高滚过去，再由下一次渲染接上
            setTimeout(() => {
              listRef.current?.scrollToOffset({
                offset: info.averageItemLength * info.index,
                animated: true,
              });
            }, 60);
          }}
        />
      )}
    </View>
  );
}

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },

  header: {
    backgroundColor: COLORS.surface,
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  monthRow: { flexDirection: 'row', alignItems: 'center', marginBottom: SPACING.sm },
  /** 左侧留白占位，让月份标题始终居中、右上角放两个入口 */
  monthSide: { width: 72, flexDirection: 'row', justifyContent: 'flex-end', gap: SPACING.sm },
  monthSideLeft: { justifyContent: 'flex-start' },
  monthCenter: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  monthArrow: { fontSize: FONT_SIZE.xxl, color: COLORS.textSecondary, paddingHorizontal: SPACING.md },
  monthTitle: { fontSize: FONT_SIZE.lg, fontWeight: '500', color: COLORS.text },
  headerIcon: { fontSize: 20 },
  summaryRow: { flexDirection: 'row' },
  summaryItem: { flex: 1, alignItems: 'center' },
  summaryDivider: { width: 1, backgroundColor: COLORS.border },
  summaryLabel: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginBottom: 2 },
  summaryValue: { fontSize: FONT_SIZE.md, fontWeight: '500', color: COLORS.text },
  income: { color: COLORS.income },
  expense: { color: COLORS.expense },

  jumpNote: {
    backgroundColor: COLORS.surfaceAlt,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  jumpNoteText: { fontSize: FONT_SIZE.xs, color: COLORS.textSecondary },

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

  empty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  emptyEmoji: { fontSize: 48, marginBottom: SPACING.sm },
  emptyTitle: { fontSize: FONT_SIZE.md, color: COLORS.textSecondary, marginBottom: SPACING.xs },
  emptyHint: { fontSize: FONT_SIZE.sm, color: COLORS.textTertiary },
});

const styles = themedStyles(createThemedStyles);
