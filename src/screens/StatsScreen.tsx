import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { useApp } from '../core/context';
import { PieChart } from '../components/PieChart';
import { TrendChart, type TrendDetail } from '../components/TrendChart';
import { COLORS, FONT_SIZE, RADIUS, SPACING, themedStyles, type ThemeColors } from '../constants/theme';
import { bySubCategoryInPeriod, subCategoriesOf } from '../domain/categories';
import { startOfWeek, todayString } from '../domain/date';
import { familyMemberDisplays, memberDisplay } from '../domain/members';
import { formatCents } from '../domain/money';
import {
  buildPieSlices,
  byCategoryInPeriod,
  convertPeriod,
  kindSummaryInPeriod,
  memberContributionsInPeriod,
  periodLabel,
  shiftPeriod,
  topTransactionsInPeriod,
  trendInPeriod,
  type LinePoint,
  type MemberContributionSort,
  type Period,
} from '../domain/stats';
import type { Category, MemberProfile, Transaction } from '../domain/types';

const KIND_OPTIONS: { key: 'expense' | 'income'; label: string }[] = [
  { key: 'expense', label: '支出' },
  { key: 'income', label: '收入' },
];

/** 图表页只提供周 / 月 / 年三档：日粒度只有一个点，折线没有意义 */
type ChartPeriodKind = 'week' | 'month' | 'year';

const PERIOD_OPTIONS: { key: ChartPeriodKind; label: string }[] = [
  { key: 'week', label: '周' },
  { key: 'month', label: '月' },
  { key: 'year', label: '年' },
];

const CHART_OPTIONS: { key: 'pie' | 'trend'; label: string }[] = [
  { key: 'pie', label: '饼图' },
  { key: 'trend', label: '折线图' },
];

const MEMBER_SORT_OPTIONS: { key: MemberContributionSort; label: string }[] = [
  { key: 'amount', label: '按金额' },
  { key: 'count', label: '按笔数' },
];

function currentPeriod(kind: ChartPeriodKind): Period {
  const today = todayString(new Date());
  if (kind === 'year') return { kind, value: today.slice(0, 4) };
  if (kind === 'month') return { kind, value: today.slice(0, 7) };
  return { kind, value: startOfWeek(today) };
}

/**
 * 图表：数据分析。
 *
 * 支持周 / 月 / 年三种粒度，可逐期回看；分类构成给饼图 + 排行榜，
 * 收支趋势给折线图，两者用一个开关切换——
 * 饼图看比例关系，折线看时间走势，排行榜看具体金额，三者互补。
 */
export function StatsScreen(): React.JSX.Element {
  const { repos, ledgerUuid, member, refreshTick } = useApp();

  const [kind, setKind] = useState<'expense' | 'income'>('expense');
  const [period, setPeriod] = useState<Period>(() => currentPeriod('month'));
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [profiles, setProfiles] = useState<MemberProfile[]>([]);
  const [isFamilyLedger, setIsFamilyLedger] = useState(false);
  /** 当前下钻查看的主分类；null 表示未展开 */
  const [drillUuid, setDrillUuid] = useState<string | null>(null);
  /** 饼图 / 折线图切换 */
  const [chartMode, setChartMode] = useState<'pie' | 'trend'>('pie');
  /** 家庭账本成员贡献的排序依据：按金额或按笔数 */
  const [memberSort, setMemberSort] = useState<MemberContributionSort>('amount');

  useEffect(() => {
    if (repos === null || ledgerUuid === null) return;
    setTransactions(repos.listTransactions(ledgerUuid));
    setCategories(repos.listCategories(ledgerUuid));
    setProfiles(repos.listMemberProfiles());
    setIsFamilyLedger(repos.getLedger(ledgerUuid)?.type === 'family');
  }, [repos, ledgerUuid, refreshTick]);

  // 切换周期或类型后，原下钻的分类可能已无数据，收起以免显示空面板
  useEffect(() => {
    setDrillUuid(null);
  }, [period, kind]);

  // 顶部三格（总额 / 笔数 / 平均值）必须跟着「支出 / 收入」切换：
  // 用按类型汇总的口径，不能用收支合计的 summaryInPeriod
  const summary = useMemo(
    () => kindSummaryInPeriod(transactions, kind, period),
    [transactions, kind, period],
  );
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

  // 折线图的点跟着「支出 / 收入」与周期走：周 7 个点、月每天一个点、年 12 个月
  const trend = useMemo(
    () => trendInPeriod(transactions, kind, period),
    [transactions, kind, period],
  );

  // 点选弹窗的内容：周/月视图的点是一天，年视图的点是一个月
  const resolveDetail = useCallback(
    (point: LinePoint): TrendDetail => {
      const bucket: Period =
        point.key.length === 7 ? { kind: 'month', value: point.key } : { kind: 'day', value: point.key };
      const top = topTransactionsInPeriod(transactions, kind, bucket, 3);
      return {
        title: point.title,
        total: point.amount,
        items: top.map((tx) => {
          const category = tx.categoryUuid === null ? null : categoryMap.get(tx.categoryUuid);
          return {
            key: tx.uuid,
            icon: category?.icon ?? '📌',
            name: category?.name ?? '未分类',
            note: tx.note,
            amount: tx.amount,
          };
        }),
      };
    },
    [transactions, kind, categoryMap],
  );

  const drillStats = useMemo(
    () => (drillUuid === null ? [] : bySubCategoryInPeriod(transactions, drillUuid, period)),
    [transactions, drillUuid, period],
  );

  // 成员名单来自自己 + 已同步资料 + 整个家庭账本历史，不能只取本期有记录的人：
  // 否则一个人还没记账（或只有对方记过）时，成员贡献会整块消失。
  const familyMembers = useMemo(
    () => (isFamilyLedger ? familyMemberDisplays(transactions, profiles, member) : []),
    [isFamilyLedger, transactions, profiles, member],
  );
  const memberDisplays = useMemo(
    () => new Map(familyMembers.map((display) => [display.memberId, display])),
    [familyMembers],
  );
  const memberIds = useMemo(
    () => familyMembers.map((display) => display.memberId),
    [familyMembers],
  );
  const memberStats = useMemo(
    () =>
      isFamilyLedger
        ? memberContributionsInPeriod(transactions, kind, period, memberIds, memberSort)
        : [],
    [isFamilyLedger, transactions, kind, period, memberIds, memberSort],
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
          <Text style={[styles.summaryValue, { color: accent }]}>{formatCents(summary.amount)}</Text>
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
          {/* 图表：切换器贴在绘图区右上角，不再单独占一整行 */}
          <View style={styles.chartPanel}>
            <View style={styles.chartBody}>
              {chartMode === 'pie' ? (
                <PieChart slices={slices} size={180} />
              ) : (
                <TrendChart
                  points={trend}
                  color={accent}
                  kindLabel={kind === 'expense' ? '支出' : '收入'}
                  average={summary.average}
                  resolveDetail={resolveDetail}
                />
              )}
            </View>

            <View style={styles.chartSwitch}>
              {CHART_OPTIONS.map((opt) => (
                <Pressable
                  key={opt.key}
                  style={[styles.switchTab, chartMode === opt.key && styles.switchTabActive]}
                  onPress={() => setChartMode(opt.key)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityState={{ selected: chartMode === opt.key }}
                >
                  <Text style={[styles.switchText, chartMode === opt.key && styles.switchTextActive]}>
                    {opt.label}
                  </Text>
                </Pressable>
              ))}
            </View>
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

          {/* 成员贡献：家庭账本始终展示，没记账的成员补 0 行；口径按记账人全额 */}
          {isFamilyLedger && (
            <View style={styles.section}>
              <View style={styles.memberHeader}>
                <Text style={styles.memberTitle}>成员贡献</Text>
                <View style={styles.memberSortTabs}>
                  {MEMBER_SORT_OPTIONS.map((opt) => (
                    <Pressable
                      key={opt.key}
                      style={[
                        styles.memberSortTab,
                        memberSort === opt.key && styles.memberSortTabActive,
                      ]}
                      onPress={() => setMemberSort(opt.key)}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityState={{ selected: memberSort === opt.key }}
                    >
                      <Text
                        style={[
                          styles.memberSortText,
                          memberSort === opt.key && styles.memberSortTextActive,
                        ]}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              </View>
              <Text style={styles.memberHint}>
                按记账人统计家庭账本全额；AA 后各自承担的份额，在个人账本统计里。
              </Text>
              {memberStats.map((stat) => {
                const display =
                  memberDisplays.get(stat.memberId) ??
                  memberDisplay(stat.memberId, member, profiles);
                const ratio = memberSort === 'amount' ? stat.amountRatio : stat.countRatio;
                const metric = memberSort === 'amount' ? '金额' : '笔数';
                return (
                  <View
                    key={stat.memberId}
                    style={[styles.statRow, stat.count === 0 && styles.memberIdleRow]}
                  >
                    <Text style={styles.statEmoji}>{display.avatar}</Text>
                    <View style={styles.statBody}>
                      <View style={styles.statHeader}>
                        <Text style={styles.statName} numberOfLines={1}>
                          {display.nickname}
                          {display.isSelf ? '（你）' : ''}
                        </Text>
                        <Text style={styles.statPercent}>{(ratio * 100).toFixed(1)}%</Text>
                        <Text style={styles.statAmount}>{formatCents(stat.amount)}</Text>
                      </View>
                      <View style={styles.barTrack}>
                        <View
                          style={[
                            styles.barFill,
                            {
                              width: `${ratio === 0 ? 0 : Math.max(2, Math.round(ratio * 100))}%`,
                              backgroundColor: accent,
                            },
                          ]}
                        />
                      </View>
                      <Text style={styles.statMeta}>
                        {stat.count === 0
                          ? `本期还没有${kind === 'expense' ? '支出' : '收入'}记录`
                          : `${stat.count} 笔 · 占${metric} ${(ratio * 100).toFixed(1)}%`}
                        {!display.known ? ' · 对方手机升级并同步后显示昵称' : ''}
                      </Text>
                    </View>
                  </View>
                );
              })}
              {memberStats.length === 1 && (
                <View style={[styles.statRow, styles.memberPendingRow]}>
                  <Text style={styles.statEmoji}>👤</Text>
                  <View style={styles.statBody}>
                    <Text style={styles.memberPendingTitle}>另一位成员</Text>
                    <Text style={styles.statMeta}>还没在这个账本记账，或对方尚未同步过来</Text>
                  </View>
                </View>
              )}
            </View>
          )}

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

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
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

  chartPanel: { position: 'relative', marginBottom: SPACING.lg },
  /** 给右上角的切换器留出高度；图表从它下方开始，不遮挡最大值标签和图例 */
  chartBody: { paddingTop: 34 },

  chartSwitch: {
    position: 'absolute',
    top: 0,
    right: 0,
    zIndex: 1,
    flexDirection: 'row',
    gap: SPACING.xs,
    backgroundColor: COLORS.bgAlt,
    borderRadius: RADIUS.pill,
    padding: 3,
  },
  switchTab: {
    paddingHorizontal: SPACING.sm,
    height: 28,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  switchTabActive: { backgroundColor: COLORS.surface },
  switchText: { fontSize: FONT_SIZE.sm, color: COLORS.textSecondary },
  switchTextActive: { color: COLORS.accentDark, fontWeight: '500' },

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

  memberHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.sm,
  },
  memberTitle: { fontSize: FONT_SIZE.md, fontWeight: '600', color: COLORS.text },
  memberHint: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textTertiary,
    lineHeight: 18,
    marginBottom: SPACING.sm,
  },
  memberSortTabs: {
    flexDirection: 'row',
    gap: 2,
    padding: 2,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgAlt,
  },
  memberSortTab: {
    height: 28,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  memberSortTabActive: { backgroundColor: COLORS.surface },
  memberSortText: { fontSize: FONT_SIZE.xs, color: COLORS.textSecondary },
  memberSortTextActive: { color: COLORS.accentDark, fontWeight: '500' },
  memberIdleRow: { backgroundColor: COLORS.bgAlt },
  memberPendingRow: {
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: COLORS.borderSubtle,
  },
  memberPendingTitle: { fontSize: FONT_SIZE.md, fontWeight: '500', color: COLORS.textSecondary },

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

const styles = themedStyles(createThemedStyles);
