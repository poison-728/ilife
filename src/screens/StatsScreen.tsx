import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useApp } from '../core/context';
import { PieChart } from '../components/PieChart';
import { COLORS, FONT_SIZE, RADIUS, SPACING } from '../constants/theme';
import { bySubCategoryInPeriod, subCategoriesOf } from '../domain/categories';
import { formatCents } from '../domain/money';
import {
  buildPieSlices,
  byCategoryInPeriod,
  convertPeriod,
  periodLabel,
  shiftPeriod,
  summaryInPeriod,
  type Period,
  type PeriodKind,
} from '../domain/stats';
import type { Category, Transaction } from '../domain/types';

const KIND_OPTIONS: { key: 'expense' | 'income'; label: string }[] = [
  { key: 'expense', label: '支出' },
  { key: 'income', label: '收入' },
];

const PERIOD_OPTIONS: { key: PeriodKind; label: string }[] = [
  { key: 'day', label: '日' },
  { key: 'month', label: '月' },
  { key: 'year', label: '年' },
];

function currentPeriod(kind: PeriodKind): Period {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  if (kind === 'year') return { kind, value: String(now.getFullYear()) };
  if (kind === 'month') return { kind, value: `${now.getFullYear()}-${pad(now.getMonth() + 1)}` };
  return { kind, value: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` };
}

/**
 * 图表：数据分析。
 *
 * 支持日 / 月 / 年三种粒度，可逐期回看；分类构成同时给饼图与排行榜——
 * 饼图看比例关系，排行榜看具体金额，两者互补（只给饼图看不出具体花了多少）。
 */
export function StatsScreen(): React.JSX.Element {
  const { repos, ledgerUuid, refreshTick } = useApp();

  const [kind, setKind] = useState<'expense' | 'income'>('expense');
  const [period, setPeriod] = useState<Period>(() => currentPeriod('month'));
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  /** 当前下钻查看的主分类；null 表示未展开 */
  const [drillUuid, setDrillUuid] = useState<string | null>(null);

  useEffect(() => {
    if (repos === null || ledgerUuid === null) return;
    setTransactions(repos.listTransactions(ledgerUuid));
    setCategories(repos.listCategories(ledgerUuid));
  }, [repos, ledgerUuid, refreshTick]);

  // 切换周期或类型后，原下钻的分类可能已无数据，收起以免显示空面板
  useEffect(() => {
    setDrillUuid(null);
  }, [period, kind]);

  const summary = useMemo(() => summaryInPeriod(transactions, period), [transactions, period]);
  const stats = useMemo(
    () => byCategoryInPeriod(transactions, kind, period),
    [transactions, kind, period],
  );

  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.uuid, c])), [categories]);

  const slices = useMemo(
    () =>
      buildPieSlices(stats, (uuid) => {
        const c = categoryMap.get(uuid);
        return { label: c?.name ?? '未分类', color: c?.color ?? COLORS.transfer };
      }),
    [stats, categoryMap],
  );

  const drillStats = useMemo(
    () => (drillUuid === null ? [] : bySubCategoryInPeriod(transactions, drillUuid, period)),
    [transactions, drillUuid, period],
  );
  const drillCategory = useMemo(
    () => (drillUuid === null ? null : (categoryMap.get(drillUuid) ?? null)),
    [drillUuid, categoryMap],
  );
  const drillSubNames = useMemo(
    () => new Map(subCategoriesOf(categories, drillUuid ?? '').map((s) => [s.uuid, s.name])),
    [categories, drillUuid],
  );

  const toggleDrill = (uuid: string) => {
    setDrillUuid((prev) => (prev === uuid ? null : uuid));
  };

  const accent = kind === 'expense' ? COLORS.expense : COLORS.income;

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* 支出 / 收入 */}
      <View style={styles.kindBar}>
        {KIND_OPTIONS.map((opt) => (
          <Pressable
            key={opt.key}
            style={[styles.kindTab, kind === opt.key && styles.kindTabActive]}
            onPress={() => setKind(opt.key)}
            accessibilityRole="button"
          >
            <Text style={[styles.kindText, kind === opt.key && styles.kindTextActive]}>{opt.label}</Text>
          </Pressable>
        ))}
      </View>

      {/* 日 / 月 / 年 */}
      <View style={styles.periodBar}>
        {PERIOD_OPTIONS.map((opt) => (
          <Pressable
            key={opt.key}
            style={[styles.periodTab, period.kind === opt.key && styles.periodTabActive]}
            onPress={() => setPeriod((p) => convertPeriod(p, opt.key))}
            accessibilityRole="button"
          >
            <Text style={[styles.periodText, period.kind === opt.key && styles.periodTextActive]}>
              {opt.label}
            </Text>
          </Pressable>
        ))}
      </View>

      {/* 周期切换 */}
      <View style={styles.monthBar}>
        <Pressable
          style={styles.monthArrow}
          onPress={() => setPeriod((p) => shiftPeriod(p, -1))}
          accessibilityRole="button"
          accessibilityLabel="上一期"
        >
          <Text style={styles.monthArrowText}>‹</Text>
        </Pressable>
        <Text style={styles.monthTitle}>{periodLabel(period)}</Text>
        <Pressable
          style={styles.monthArrow}
          onPress={() => setPeriod((p) => shiftPeriod(p, 1))}
          accessibilityRole="button"
          accessibilityLabel="下一期"
        >
          <Text style={styles.monthArrowText}>›</Text>
        </Pressable>
      </View>

      {/* 汇总 */}
      <View style={styles.summaryCard}>
        <View style={styles.summaryItem}>
          <Text style={styles.summaryLabel}>总{kind === 'expense' ? '支出' : '收入'}</Text>
          <Text style={[styles.summaryValue, { color: accent }]}>
            {formatCents(kind === 'expense' ? summary.expense : summary.income)}
          </Text>
        </View>
        <View style={styles.summaryDivider} />
        <View style={styles.summaryItem}>
          <Text style={styles.summaryLabel}>笔数</Text>
          <Text style={styles.summaryValue}>{summary.count}</Text>
        </View>
        <View style={styles.summaryDivider} />
        <View style={styles.summaryItem}>
          <Text style={styles.summaryLabel}>平均值</Text>
          <Text style={styles.summaryValue}>{formatCents(summary.average)}</Text>
        </View>
      </View>

      {summary.count === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>这一期还没有{kind === 'expense' ? '支出' : '收入'}记录</Text>
        </View>
      ) : (
        <>
          {/* 饼图 */}
          <View style={styles.pieSection}>
            <PieChart slices={slices} size={180} />
          </View>

          {/* 排行榜 */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{kind === 'expense' ? '支出' : '收入'}排行榜</Text>
            {stats.map((stat) => {
              const category = categoryMap.get(stat.categoryUuid);
              const isDrilled = drillUuid === stat.categoryUuid;
              return (
                <Pressable
                  key={stat.categoryUuid}
                  style={[styles.statRow, isDrilled && styles.statRowActive]}
                  onPress={() => toggleDrill(stat.categoryUuid)}
                  accessibilityRole="button"
                  accessibilityLabel={`${category?.name ?? '未分类'}，点击查看细分`}
                >
                  <Text style={styles.statEmoji}>{category?.icon ?? '📌'}</Text>
                  <View style={styles.statBody}>
                    <View style={styles.statHeader}>
                      <Text style={styles.statName}>{category?.name ?? '未分类'}</Text>
                      <Text style={styles.statPercent}>{(stat.ratio * 100).toFixed(1)}%</Text>
                      <Text style={styles.statAmount}>{formatCents(stat.amount)}</Text>
                    </View>
                    <View style={styles.barTrack}>
                      <View
                        style={[
                          styles.barFill,
                          { width: `${Math.max(2, Math.round(stat.ratio * 100))}%`, backgroundColor: accent },
                        ]}
                      />
                    </View>
                    <Text style={styles.statMeta}>
                      {stat.count} 笔{isDrilled ? ' · 已展开' : ' · 点此看细分'}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
          </View>

          {/* 下钻面板：主分类下的子标签明细 */}
          {drillCategory !== null && drillStats.length > 0 && (
            <View style={styles.drillPanel}>
              <View style={styles.drillHeader}>
                <Text style={styles.drillTitle}>
                  {drillCategory.icon} {drillCategory.name} · 细分
                </Text>
                <Pressable onPress={() => setDrillUuid(null)} hitSlop={8} accessibilityRole="button">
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
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  content: { padding: SPACING.md, paddingBottom: SPACING.xl },

  kindBar: { flexDirection: 'row', gap: SPACING.sm, marginBottom: SPACING.sm },
  kindTab: {
    flex: 1,
    height: 38,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.bgAlt,
  },
  kindTabActive: { backgroundColor: COLORS.accent },
  kindText: { fontSize: FONT_SIZE.md, color: COLORS.textSecondary },
  kindTextActive: { color: COLORS.white, fontWeight: '500' },

  periodBar: { flexDirection: 'row', gap: SPACING.sm, marginBottom: SPACING.sm },
  periodTab: {
    flex: 1,
    height: 34,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.surface,
  },
  periodTabActive: { backgroundColor: COLORS.surfaceAlt, borderWidth: 1.5, borderColor: COLORS.accent },
  periodText: { fontSize: FONT_SIZE.sm, color: COLORS.textSecondary },
  periodTextActive: { color: COLORS.accentDark, fontWeight: '500' },

  monthBar: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: SPACING.md,
  },
  monthArrow: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  monthArrowText: { fontSize: FONT_SIZE.xxl, color: COLORS.textSecondary },
  monthTitle: {
    fontSize: FONT_SIZE.lg,
    fontWeight: '500',
    color: COLORS.text,
    minWidth: 140,
    textAlign: 'center',
  },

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
  summaryValue: { fontSize: FONT_SIZE.md, fontWeight: '500', color: COLORS.text },

  pieSection: { alignItems: 'center', marginBottom: SPACING.lg },

  section: { marginBottom: SPACING.lg },
  sectionTitle: {
    fontSize: FONT_SIZE.md,
    fontWeight: '600',
    color: COLORS.text,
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
  statHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: SPACING.xs,
  },
  statName: { flex: 1, fontSize: FONT_SIZE.md, color: COLORS.text },
  statPercent: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginRight: SPACING.sm },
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
    marginBottom: SPACING.xs,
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
