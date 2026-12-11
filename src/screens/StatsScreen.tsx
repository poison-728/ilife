import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useApp } from '../core/context';
import { COLORS, FONT_SIZE, RADIUS, SPACING } from '../constants/theme';
import { bySubCategory, subCategoriesOf } from '../domain/categories';
import { addMonths, currentMonth, monthLabel } from '../domain/date';
import { formatCents } from '../domain/money';
import { byCategory, monthlySummary } from '../domain/stats';
import type { Category, Transaction } from '../domain/types';

/** 统计：当月收支 + 分类占比（以主分类为主），点主分类可下钻看子分类。 */
export function StatsScreen(): React.JSX.Element {
  const { repos, ledgerUuid, refreshTick } = useApp();

  const [month, setMonth] = useState(() => currentMonth());
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  /** 当前下钻查看的主分类；null 表示未展开 */
  const [drillUuid, setDrillUuid] = useState<string | null>(null);

  useEffect(() => {
    if (repos === null || ledgerUuid === null) return;
    setTransactions(repos.listTransactionsInMonth(ledgerUuid, month));
    setCategories(repos.listCategories(ledgerUuid));
    // 换月份后原下钻的分类可能已无数据，收起以免显示空面板
    setDrillUuid(null);
  }, [repos, ledgerUuid, month, refreshTick]);

  const summary = useMemo(() => monthlySummary(transactions, month), [transactions, month]);
  const expenseStats = useMemo(() => byCategory(transactions, 'expense', month), [transactions, month]);
  const incomeStats = useMemo(() => byCategory(transactions, 'income', month), [transactions, month]);

  const drillStats = useMemo(
    () => (drillUuid === null ? [] : bySubCategory(transactions, drillUuid, month)),
    [transactions, drillUuid, month],
  );
  const drillCategory = useMemo(
    () => (drillUuid === null ? null : (categories.find((c) => c.uuid === drillUuid) ?? null)),
    [categories, drillUuid],
  );
  const drillSubNames = useMemo(
    () => new Map(subCategoriesOf(categories, drillUuid ?? '').map((s) => [s.uuid, s.name])),
    [categories, drillUuid],
  );

  const toggleDrill = (uuid: string) => {
    setDrillUuid((prev) => (prev === uuid ? null : uuid));
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* 月份切换 */}
      <View style={styles.monthBar}>
        <Pressable style={styles.monthArrow} onPress={() => setMonth((m) => addMonths(m, -1))}>
          <Text style={styles.monthArrowText}>‹</Text>
        </Pressable>
        <Text style={styles.monthTitle}>{monthLabel(month)}</Text>
        <Pressable style={styles.monthArrow} onPress={() => setMonth((m) => addMonths(m, 1))}>
          <Text style={styles.monthArrowText}>›</Text>
        </Pressable>
      </View>

      {/* 收支总览 */}
      <View style={styles.summaryCard}>
        <View style={styles.summaryItem}>
          <Text style={styles.summaryLabel}>支出</Text>
          <Text style={[styles.summaryValue, styles.expense]}>{formatCents(summary.expense)}</Text>
        </View>
        <View style={styles.summaryDivider} />
        <View style={styles.summaryItem}>
          <Text style={styles.summaryLabel}>收入</Text>
          <Text style={[styles.summaryValue, styles.income]}>{formatCents(summary.income)}</Text>
        </View>
        <View style={styles.summaryDivider} />
        <View style={styles.summaryItem}>
          <Text style={styles.summaryLabel}>结余</Text>
          <Text style={styles.summaryValue}>{formatCents(summary.net)}</Text>
        </View>
      </View>

      <CategorySection
        title="支出构成"
        stats={expenseStats}
        categories={categories}
        color={COLORS.expense}
        drillUuid={drillUuid}
        onToggleDrill={toggleDrill}
      />
      <CategorySection
        title="收入构成"
        stats={incomeStats}
        categories={categories}
        color={COLORS.income}
        drillUuid={drillUuid}
        onToggleDrill={toggleDrill}
      />

      {/* 下钻面板：主分类下的子分类明细 */}
      {drillCategory !== null && drillStats.length > 0 && (
        <View style={styles.drillPanel}>
          <View style={styles.drillHeader}>
            <Text style={styles.drillTitle}>
              {drillCategory.icon} {drillCategory.name} · 细分
            </Text>
            <Pressable onPress={() => setDrillUuid(null)} hitSlop={8}>
              <Text style={styles.drillClose}>收起</Text>
            </Pressable>
          </View>
          {drillStats.map((stat) => (
            <View key={stat.subCategoryUuid ?? '__none__'} style={styles.drillRow}>
              <Text style={styles.drillName}>
                {stat.subCategoryUuid === null
                  ? '未细分'
                  : (drillSubNames.get(stat.subCategoryUuid) ?? '未知')}
              </Text>
              <Text style={styles.drillMeta}>
                {stat.count} 笔 · {(stat.ratio * 100).toFixed(0)}%
              </Text>
              <Text style={styles.drillAmount}>{formatCents(stat.amount)}</Text>
            </View>
          ))}
        </View>
      )}

      {summary.count === 0 && (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>这个月还没有收支记录</Text>
        </View>
      )}
    </ScrollView>
  );
}

interface CategorySectionProps {
  title: string;
  stats: { categoryUuid: string; amount: number; count: number; ratio: number }[];
  categories: Category[];
  color: string;
  drillUuid: string | null;
  onToggleDrill: (uuid: string) => void;
}

function CategorySection({
  title,
  stats,
  categories,
  color,
  drillUuid,
  onToggleDrill,
}: CategorySectionProps): React.JSX.Element | null {
  if (stats.length === 0) return null;

  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {stats.map((stat) => {
        const category = categories.find((c) => c.uuid === stat.categoryUuid);
        const isDrilled = drillUuid === stat.categoryUuid;
        return (
          <Pressable
            key={stat.categoryUuid}
            style={[styles.statRow, isDrilled && styles.statRowActive]}
            onPress={() => onToggleDrill(stat.categoryUuid)}
            accessibilityRole="button"
            accessibilityLabel={`${category?.name ?? '未分类'}，点击查看细分`}
          >
            <Text style={styles.statEmoji}>{category?.icon ?? '📌'}</Text>
            <View style={styles.statBody}>
              <View style={styles.statHeader}>
                <Text style={styles.statName}>{category?.name ?? '未分类'}</Text>
                <Text style={styles.statAmount}>{formatCents(stat.amount)}</Text>
              </View>
              <View style={styles.barTrack}>
                <View
                  style={[
                    styles.barFill,
                    { width: `${Math.max(2, Math.round(stat.ratio * 100))}%`, backgroundColor: color },
                  ]}
                />
              </View>
              <Text style={styles.statMeta}>
                {stat.count} 笔 · 占 {(stat.ratio * 100).toFixed(1)}%
                {isDrilled ? ' · 已展开' : ' · 点此看细分'}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  content: { padding: SPACING.md, paddingBottom: SPACING.xl },

  monthBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACING.md,
  },
  monthArrow: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  monthArrowText: { fontSize: FONT_SIZE.xxl, color: COLORS.textSecondary },
  monthTitle: { fontSize: FONT_SIZE.lg, fontWeight: '500', color: COLORS.text, minWidth: 120, textAlign: 'center' },

  summaryCard: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.md,
    marginBottom: SPACING.md,
  },
  summaryItem: { flex: 1, alignItems: 'center' },
  summaryDivider: { width: 1, backgroundColor: COLORS.border },
  summaryLabel: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginBottom: SPACING.xs },
  summaryValue: { fontSize: FONT_SIZE.lg, fontWeight: '500', color: COLORS.text },
  expense: { color: COLORS.expense },
  income: { color: COLORS.income },

  section: { marginBottom: SPACING.lg },
  sectionTitle: {
    fontSize: FONT_SIZE.sm,
    color: COLORS.textSecondary,
    fontWeight: '500',
    marginBottom: SPACING.sm,
  },
  statRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    padding: SPACING.sm,
    marginBottom: SPACING.xs,
  },
  statRowActive: { backgroundColor: COLORS.surfaceAlt },
  statEmoji: { fontSize: 20, marginRight: SPACING.sm },
  statBody: { flex: 1 },
  statHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: SPACING.xs },
  statName: { fontSize: FONT_SIZE.md, color: COLORS.text },
  statAmount: { fontSize: FONT_SIZE.md, fontWeight: '500', color: COLORS.text },
  barTrack: { height: 6, borderRadius: 3, backgroundColor: COLORS.bgAlt, overflow: 'hidden' },
  barFill: { height: 6, borderRadius: 3 },
  statMeta: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: SPACING.xs },

  drillPanel: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.md,
    marginBottom: SPACING.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  drillHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.sm,
  },
  drillTitle: { fontSize: FONT_SIZE.md, fontWeight: '500', color: COLORS.text },
  drillClose: { fontSize: FONT_SIZE.sm, color: COLORS.accentDark },
  drillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: SPACING.xs,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  drillName: { flex: 1, fontSize: FONT_SIZE.sm, color: COLORS.text },
  drillMeta: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginRight: SPACING.sm },
  drillAmount: { fontSize: FONT_SIZE.sm, fontWeight: '500', color: COLORS.text },

  empty: { alignItems: 'center', paddingVertical: SPACING.xl },
  emptyText: { fontSize: FONT_SIZE.sm, color: COLORS.textTertiary },
});
