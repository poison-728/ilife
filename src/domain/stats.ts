/**
 * 统计聚合。
 *
 * 口径统一（这是全项目最容易出错的地方，所以单独成文件）：
 *   - **转账不计入收支统计**，只影响账户余额
 *   - 只统计未删除的交易
 *   - 收入/支出分开统计，不做净额抵消
 *
 * 所有页面（明细页日合计、统计页月报、分类占比）都走这里的函数，
 * 避免出现「这个页面说 1000、那个页面说 1200」。
 */

import {
  addDays,
  daysInMonth,
  isValidDateString,
  monthLabel,
  monthOf,
  parseDateString,
  startOfWeek,
  todayString,
} from './date';
import type { Transaction, TransactionType } from './types';
import { isLive } from './types';

/** 参与收支统计的交易类型（转账被排除） */
const INCOME_EXPENSE: readonly TransactionType[] = ['income', 'expense'];

/** 两位补零：折线图的 x 轴标签与分片键都要固定宽度，字典序才等于时间序 */
function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export interface MonthlySummary {
  month: string;
  income: number;
  expense: number;
  /** 净额 = 收入 − 支出 */
  net: number;
  /** 收支笔数（不含转账） */
  count: number;
}

export function monthlySummary(
  transactions: readonly Transaction[],
  month: string,
): MonthlySummary {
  let income = 0;
  let expense = 0;
  let count = 0;

  for (const tx of transactions) {
    if (!isLive(tx)) continue;
    if (tx.type !== 'income' && tx.type !== 'expense') continue;
    if (monthOf(tx.occurredOn) !== month) continue;
    if (tx.type === 'income') income += tx.amount;
    else expense += tx.amount;
    count += 1;
  }

  return { month, income, expense, net: income - expense, count };
}

export interface CategoryStat {
  categoryUuid: string;
  amount: number;
  count: number;
  /** 占该类型总额的比例，0–1；总额为 0 时为 0 */
  ratio: number;
}

/**
 * 按分类聚合。
 *
 * @param kind 只统计 'income' 或 'expense'
 * @param month 传 null 表示不限月份
 */
export function byCategory(
  transactions: readonly Transaction[],
  kind: 'income' | 'expense',
  month: string | null,
): CategoryStat[] {
  const buckets = new Map<string, { amount: number; count: number }>();
  let total = 0;

  for (const tx of transactions) {
    if (!isLive(tx) || tx.type !== kind) continue;
    if (month !== null && monthOf(tx.occurredOn) !== month) continue;
    if (tx.categoryUuid === null) continue;

    const bucket = buckets.get(tx.categoryUuid) ?? { amount: 0, count: 0 };
    bucket.amount += tx.amount;
    bucket.count += 1;
    buckets.set(tx.categoryUuid, bucket);
    total += tx.amount;
  }

  return Array.from(buckets.entries())
    .map(([categoryUuid, b]) => ({
      categoryUuid,
      amount: b.amount,
      count: b.count,
      ratio: total === 0 ? 0 : b.amount / total,
    }))
    .sort((a, b) => b.amount - a.amount || (a.categoryUuid < b.categoryUuid ? -1 : 1));
}

export interface DayGroup {
  date: string;
  transactions: Transaction[];
  income: number;
  expense: number;
}

/**
 * 按日分组，供明细页使用。
 * 日期降序（最近的在上），组内按创建时间降序。
 * 日合计同样不含转账。
 */
export function groupByDay(transactions: readonly Transaction[]): DayGroup[] {
  const groups = new Map<string, DayGroup>();

  for (const tx of transactions) {
    if (!isLive(tx)) continue;
    let group = groups.get(tx.occurredOn);
    if (group === undefined) {
      group = { date: tx.occurredOn, transactions: [], income: 0, expense: 0 };
      groups.set(tx.occurredOn, group);
    }
    group.transactions.push(tx);
    if (tx.type === 'income') group.income += tx.amount;
    else if (tx.type === 'expense') group.expense += tx.amount;
  }

  return Array.from(groups.values())
    .map((g) => ({
      ...g,
      transactions: [...g.transactions].sort((a, b) => b.createdAt - a.createdAt),
    }))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

export interface MemberStat {
  memberId: string;
  income: number;
  expense: number;
  count: number;
}

/** 按记账人聚合，用于「成员支出对比」。 */
export function byMember(
  transactions: readonly Transaction[],
  month: string | null,
): MemberStat[] {
  const buckets = new Map<string, MemberStat>();

  for (const tx of transactions) {
    if (!isLive(tx)) continue;
    if (!INCOME_EXPENSE.includes(tx.type)) continue;
    if (month !== null && monthOf(tx.occurredOn) !== month) continue;

    const bucket = buckets.get(tx.createdBy) ?? {
      memberId: tx.createdBy,
      income: 0,
      expense: 0,
      count: 0,
    };
    if (tx.type === 'income') bucket.income += tx.amount;
    else bucket.expense += tx.amount;
    bucket.count += 1;
    buckets.set(tx.createdBy, bucket);
  }

  return Array.from(buckets.values()).sort(
    (a, b) => b.expense - a.expense || (a.memberId < b.memberId ? -1 : 1),
  );
}

/**
 * 按记账人聚合（周期版），用于图表页的「成员对比」。
 *
 * 与 `byMember` 的区别：那个只认月份，图表页是周 / 月 / 年三档，
 * 口径必须与同页的分类占比、趋势完全一致，否则同一页会出现两个数字。
 *
 * `ratio` 是「该成员占当期总额的比重」，与分类占比同一口径。
 */
export interface MemberPeriodStat {
  memberId: string;
  amount: number;
  count: number;
  ratio: number;
}

export function byMemberInPeriod(
  transactions: readonly Transaction[],
  kind: 'income' | 'expense',
  period: Period,
): MemberPeriodStat[] {
  const buckets = new Map<string, { amount: number; count: number }>();
  let total = 0;

  for (const tx of transactions) {
    if (!isLive(tx) || tx.type !== kind) continue;
    if (!inPeriod(tx.occurredOn, period)) continue;

    const bucket = buckets.get(tx.createdBy) ?? { amount: 0, count: 0 };
    bucket.amount += tx.amount;
    bucket.count += 1;
    buckets.set(tx.createdBy, bucket);
    total += tx.amount;
  }

  return Array.from(buckets.entries())
    .map(([memberId, b]) => ({
      memberId,
      amount: b.amount,
      count: b.count,
      ratio: total === 0 ? 0 : b.amount / total,
    }))
    .sort((a, b) => b.amount - a.amount || (a.memberId < b.memberId ? -1 : 1));
}

export type MemberContributionSort = 'amount' | 'count';

export interface MemberContribution extends MemberPeriodStat {
  /** 金额占比；与旧字段 ratio 相同，保留两个名字是为了让口径一眼能看懂 */
  amountRatio: number;
  /** 笔数占比 */
  countRatio: number;
}

/**
 * 家庭账本的成员贡献：包含本期还没记账的已知成员（金额、笔数都补 0）。
 *
 * `byMemberInPeriod` 只返回有记录的人，所以只有一人记账时界面会整块消失。
 * 这里把 `memberIds`（来自自己、成员资料和整个账本的历史）补进来，并同时给出
 * 金额占比 / 笔数占比。排序由界面决定「按金额」还是「按笔数」，统计口径仍与
 * 同页的分类统计一致：同周期、同类型、未删除、转账不计入。
 */
export function memberContributionsInPeriod(
  transactions: readonly Transaction[],
  kind: 'income' | 'expense',
  period: Period,
  memberIds: readonly string[],
  sortBy: MemberContributionSort = 'amount',
): MemberContribution[] {
  const active = byMemberInPeriod(transactions, kind, period);
  const activeById = new Map(active.map((stat) => [stat.memberId, stat]));
  const ids = new Set<string>();
  for (const id of memberIds) if (id !== '') ids.add(id);
  for (const stat of active) ids.add(stat.memberId);

  const totalAmount = active.reduce((sum, stat) => sum + stat.amount, 0);
  const totalCount = active.reduce((sum, stat) => sum + stat.count, 0);

  const rows = Array.from(ids, (memberId) => {
    const stat = activeById.get(memberId);
    const amount = stat?.amount ?? 0;
    const count = stat?.count ?? 0;
    const amountRatio = totalAmount === 0 ? 0 : amount / totalAmount;
    return {
      memberId,
      amount,
      count,
      ratio: amountRatio,
      amountRatio,
      countRatio: totalCount === 0 ? 0 : count / totalCount,
    };
  });

  rows.sort((a, b) => {
    if (sortBy === 'count') {
      return (
        b.count - a.count ||
        b.amount - a.amount ||
        (a.memberId < b.memberId ? -1 : a.memberId > b.memberId ? 1 : 0)
      );
    }
    return (
      b.amount - a.amount ||
      b.count - a.count ||
      (a.memberId < b.memberId ? -1 : a.memberId > b.memberId ? 1 : 0)
    );
  });

  return rows;
}

export interface TrendPoint {
  month: string;
  income: number;
  expense: number;
}

/** 近 N 个月的收支趋势，按月份升序。缺失的月份补 0，保证图表不塌。 */
export function monthlyTrend(
  transactions: readonly Transaction[],
  endMonth: string,
  months: number,
): TrendPoint[] {
  const points: TrendPoint[] = [];
  const match = /^(\d{4})-(\d{2})$/.exec(endMonth);
  if (match === null) return points;

  const end = new Date(Number(match[1]), Number(match[2]) - 1, 1);
  for (let i = months - 1; i >= 0; i -= 1) {
    const d = new Date(end.getFullYear(), end.getMonth() - i, 1);
    const m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const summary = monthlySummary(transactions, m);
    points.push({ month: m, income: summary.income, expense: summary.expense });
  }
  return points;
}

// ── 周期统计（图表页按周/月/年查看）──────────────────────────────
// 图表页要在「周 / 月 / 年」三种粒度间切换。口径仍与上面一致：
// 转账不计入、只算未删除、收支不抵消。

export type PeriodKind = 'day' | 'week' | 'month' | 'year';

export interface Period {
  kind: PeriodKind;
  /**
   * day: YYYY-MM-DD；week: **该周周一**的 YYYY-MM-DD；month: YYYY-MM；year: YYYY
   *
   * 周用「周一的日期」而不是 ISO 周号：跨年周的周号容易算错，
   * 而周一日期可以直接和账目日期串做字典序比较。
   */
  value: string;
}

/** 周期是否匹配某个日期串。非法日期一律不匹配，避免脏数据污染统计 */
export function inPeriod(dateString: string, period: Period): boolean {
  if (!isValidDateString(dateString)) return false;
  if (period.kind === 'day') return dateString === period.value;
  if (period.kind === 'week') {
    if (!isValidDateString(period.value)) return false;
    // 日期串格式固定，字典序即时间序：周一 ≤ 该日 ≤ 周日
    return dateString >= period.value && dateString <= addDays(period.value, 6);
  }
  if (period.kind === 'month') return dateString.slice(0, 7) === period.value;
  return dateString.slice(0, 4) === period.value;
}

/** 周期标题，如 "2026年12月10日" / "2026年12月8日–14日" / "2026年12月" / "2026年" */
export function periodLabel(period: Period): string {
  if (period.kind === 'year') return `${period.value}年`;
  if (period.kind === 'month') return monthLabel(period.value);
  if (period.kind === 'week') {
    const start = parseDateString(period.value);
    if (start === null) return period.value;
    const end = parseDateString(addDays(period.value, 6));
    if (end === null) return period.value;
    const startText = `${start.year}年${start.month}月${start.day}日`;
    // 跨年时把结束日期的年份也写出来，否则「1月4日」看不出是哪一年
    const endText =
      start.year === end.year
        ? `${end.month}月${end.day}日`
        : `${end.year}年${end.month}月${end.day}日`;
    return `${startText}–${endText}`;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(period.value);
  if (match === null) return period.value;
  return `${match[1]}年${Number(match[2])}月${Number(match[3])}日`;
}

export interface PeriodSummary {
  income: number;
  expense: number;
  net: number;
  /** 收支笔数（不含转账） */
  count: number;
  /**
   * 平均每单位周期的金额。
   * - 月视图：按当月已过天数算（未来的日子还没发生，算进去会人为压低均值）
   * - 年视图：按已过月份算
   * - 日视图：与总额相同
   * 没有可平均的单位时为 0。
   *
   * 注意：这是**整个周期**的汇总，笔数是收支合计、均值是「支出优先」。
   * 图表页要的是「当前选中的那一类」的笔数与均值，请用 kindSummaryInPeriod。
   */
  average: number;
}

export interface KindSummary {
  /** 该类型在周期内的总额（分） */
  amount: number;
  /** 该类型在周期内的笔数 */
  count: number;
  /** 平均每单位周期的金额，口径与 PeriodSummary.average 相同 */
  average: number;
}

/**
 * 按收支类型算周期汇总。
 *
 * 图表页顶部那三格（总额 / 笔数 / 平均值）必须跟着「支出 / 收入」切换。
 * 早先它们取自 summaryInPeriod，而那里的笔数是收支合计、均值是「支出优先」，
 * 于是切到收入页仍然显示支出的笔数与均值——看起来就像两个页面的数字一样。
 */
export function kindSummaryInPeriod(
  transactions: readonly Transaction[],
  kind: 'income' | 'expense',
  period: Period,
  now: Date = new Date(),
): KindSummary {
  let amount = 0;
  let count = 0;

  for (const tx of transactions) {
    if (!isLive(tx) || tx.type !== kind) continue;
    if (!inPeriod(tx.occurredOn, period)) continue;
    amount += tx.amount;
    count += 1;
  }

  const units = elapsedUnits(period, now);
  return { amount, count, average: units > 0 ? Math.round(amount / units) : amount };
}

export function summaryInPeriod(
  transactions: readonly Transaction[],
  period: Period,
  now: Date = new Date(),
): PeriodSummary {
  const income = kindSummaryInPeriod(transactions, 'income', period, now);
  const expense = kindSummaryInPeriod(transactions, 'expense', period, now);

  const units = elapsedUnits(period, now);
  // 支出优先：整个周期的「平均值」看的是支出；没有支出时退回收入
  const basis = expense.amount > 0 ? expense.amount : income.amount;

  return {
    income: income.amount,
    expense: expense.amount,
    net: income.amount - expense.amount,
    count: income.count + expense.count,
    average: units > 0 ? Math.round(basis / units) : basis,
  };
}

/**
 * 周期内「已经过去多少个单位」，用于算平均值。
 *
 * 当前周期只算到今天为止：周视图取「今天是周几」，月视图取「今天是几号」，
 * 年视图取「今天是几月」。否则月初看月报时平均值会被整月天数除，得出一个失真的小数字。
 * 历史周期则取完整单位数。
 */
function elapsedUnits(period: Period, now: Date): number {
  if (period.kind === 'day') return 1;

  if (period.kind === 'week') {
    if (!isValidDateString(period.value)) return 0;
    const today = todayString(now);
    if (today < period.value) return 0; // 未来的周
    if (today > addDays(period.value, 6)) return 7; // 过去的周
    const weekday = now.getDay(); // 本周：周一=1 … 周日=7
    return weekday === 0 ? 7 : weekday;
  }

  if (period.kind === 'month') {
    const match = /^(\d{4})-(\d{2})$/.exec(period.value);
    if (match === null) return 0;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const total = daysInMonth(year, month);
    if (year === now.getFullYear() && month === now.getMonth() + 1) {
      return Math.min(now.getDate(), total);
    }
    return total;
  }

  const year = Number(period.value);
  if (!Number.isInteger(year)) return 0;
  if (year === now.getFullYear()) return now.getMonth() + 1;
  return 12;
}

/** 按分类聚合（周期版）。口径与 byCategory 完全一致，只是时间过滤不同 */
export function byCategoryInPeriod(
  transactions: readonly Transaction[],
  kind: 'income' | 'expense',
  period: Period,
): CategoryStat[] {
  const buckets = new Map<string, { amount: number; count: number }>();
  let total = 0;

  for (const tx of transactions) {
    if (!isLive(tx) || tx.type !== kind) continue;
    if (!inPeriod(tx.occurredOn, period)) continue;
    if (tx.categoryUuid === null) continue;

    const bucket = buckets.get(tx.categoryUuid) ?? { amount: 0, count: 0 };
    bucket.amount += tx.amount;
    bucket.count += 1;
    buckets.set(tx.categoryUuid, bucket);
    total += tx.amount;
  }

  return Array.from(buckets.entries())
    .map(([categoryUuid, b]) => ({
      categoryUuid,
      amount: b.amount,
      count: b.count,
      ratio: total === 0 ? 0 : b.amount / total,
    }))
    .sort((a, b) => b.amount - a.amount || (a.categoryUuid < b.categoryUuid ? -1 : 1));
}

/** 周期切换：日 ±1 天、周 ±1 周、月 ±1 月、年 ±1 年 */
export function shiftPeriod(period: Period, delta: number): Period {
  if (period.kind === 'day') {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(period.value);
    if (match === null) return period;
    const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + delta);
    return {
      kind: 'day',
      value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
    };
  }

  if (period.kind === 'week') {
    if (!isValidDateString(period.value)) return period;
    return { kind: 'week', value: addDays(period.value, delta * 7) };
  }

  if (period.kind === 'month') {
    const match = /^(\d{4})-(\d{2})$/.exec(period.value);
    if (match === null) return period;
    const d = new Date(Number(match[1]), Number(match[2]) - 1 + delta, 1);
    return {
      kind: 'month',
      value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
    };
  }

  const year = Number(period.value);
  if (!Number.isInteger(year)) return period;
  return { kind: 'year', value: String(year + delta) };
}

/** 切到另一种粒度时保留「尽量接近原时间点」，避免从月切到年时跳到别的年份 */
export function convertPeriod(period: Period, kind: PeriodKind, now: Date = new Date()): Period {
  if (period.kind === kind) return period;

  const today = todayString(now);

  if (kind === 'year') return { kind, value: period.value.slice(0, 4) };
  if (kind === 'month') {
    // 日/周 → 月：取该日（周一）所在月；年 → 月：取今年当月
    if (period.kind === 'day' || period.kind === 'week') {
      return { kind, value: period.value.slice(0, 7) };
    }
    return { kind, value: today.slice(0, 7) };
  }
  if (kind === 'week') {
    if (period.kind === 'day') return { kind, value: startOfWeek(period.value) };
    // 月/年 → 周：周期含今天就落在本周，否则落在该周期的第一周
    const containsToday =
      period.kind === 'month'
        ? today.slice(0, 7) === period.value
        : today.slice(0, 4) === period.value;
    const anchor = containsToday
      ? today
      : period.kind === 'month'
        ? `${period.value}-01`
        : `${period.value}-01-01`;
    return { kind, value: startOfWeek(anchor) };
  }
  // → 日：统一落到今天。历史周期没有「具体哪一天」的概念
  return { kind, value: today };
}

// ── 折线图数据 ──────────────────────────────────────────────────

/**
 * 周期内金额最大的 N 笔，用于折线图点选后的弹窗。
 *
 * 口径与统计一致：转账不计、墓碑不计；金额相同按 uuid 排序，保证结果稳定。
 */
export function topTransactionsInPeriod(
  transactions: readonly Transaction[],
  kind: 'income' | 'expense',
  period: Period,
  limit = 3,
): Transaction[] {
  return transactions
    .filter((tx) => isLive(tx) && tx.type === kind && inPeriod(tx.occurredOn, period))
    .sort((a, b) => b.amount - a.amount || (a.uuid < b.uuid ? -1 : a.uuid > b.uuid ? 1 : 0))
    .slice(0, limit);
}

export interface LinePoint {
  /** 点的标识：周/月视图是日期串 YYYY-MM-DD，年视图是月份串 YYYY-MM */
  key: string;
  /** x 轴上的短标签，如 "05"、"3月" */
  label: string;
  /** 点选后显示的标题，如 "2026年12月5日"、"2026年3月" */
  title: string;
  /** 该点的金额（分） */
  amount: number;
}

/**
 * 周期内的收支趋势点，供折线图使用。
 *
 * - 周：周一到周日 7 个点；月：当月每一天；年：12 个月
 * - 没记账的日子补 0，保证折线不塌（与 monthlyTrend 同一思路）
 * - **当前周期只画到今天为止**：未来的日子画成 0 会让人以为「那天没花钱」
 * - 完全未来的周期返回空数组；日粒度只有一个点，没有折线，返回空数组
 */
export function trendInPeriod(
  transactions: readonly Transaction[],
  kind: 'income' | 'expense',
  period: Period,
  now: Date = new Date(),
): LinePoint[] {
  const today = todayString(now);
  const points: LinePoint[] = [];

  if (period.kind === 'week') {
    if (!isValidDateString(period.value)) return [];
    for (let i = 0; i < 7; i += 1) {
      const date = addDays(period.value, i);
      const parsed = parseDateString(date);
      if (parsed === null) continue;
      points.push({
        key: date,
        label: pad2(parsed.day),
        title: `${parsed.year}年${parsed.month}月${parsed.day}日`,
        amount: 0,
      });
    }
  } else if (period.kind === 'month') {
    const match = /^(\d{4})-(\d{2})$/.exec(period.value);
    if (match === null) return [];
    const year = Number(match[1]);
    const month = Number(match[2]);
    const total = daysInMonth(year, month);
    for (let day = 1; day <= total; day += 1) {
      points.push({
        key: `${period.value}-${pad2(day)}`,
        label: pad2(day),
        title: `${year}年${month}月${day}日`,
        amount: 0,
      });
    }
  } else if (period.kind === 'year') {
    if (!/^\d{4}$/.test(period.value)) return [];
    for (let month = 1; month <= 12; month += 1) {
      points.push({
        key: `${period.value}-${pad2(month)}`,
        label: `${month}月`,
        title: `${period.value}年${month}月`,
        amount: 0,
      });
    }
  } else {
    return [];
  }

  // 当前周期只保留到今天为止
  const uptoToday = points.filter((p) => p.key <= today);
  const byKey = new Map(uptoToday.map((p) => [p.key, p]));

  for (const tx of transactions) {
    if (!isLive(tx) || tx.type !== kind) continue;
    if (!inPeriod(tx.occurredOn, period)) continue;
    const bucketKey = period.kind === 'year' ? tx.occurredOn.slice(0, 7) : tx.occurredOn;
    const point = byKey.get(bucketKey);
    if (point !== undefined) point.amount += tx.amount;
  }

  return uptoToday;
}

// ── 饼图切片 ────────────────────────────────────────────────────
// 画图逻辑在 components/PieChart.tsx，这里只负责「哪些切片该画」。

export interface PieSliceInput {
  key: string;
  label: string;
  amount: number;
  ratio: number;
  color: string;
}

export interface PieSlice extends PieSliceInput {
  /** 是否由多个过小切片合并而来 */
  merged: boolean;
}

/** 低于此占比的切片会被合并进「其他」，约 1.4°，再小就看不见了 */
export const PIE_MIN_RATIO = 0.004;

/**
 * 把分类统计转成饼图切片，过小的合并成「其他」。
 *
 * 合并而不是丢弃：丢弃会让饼图总和 < 100%，用户会以为账对不上。
 *
 * @param stats 已按金额降序的分类统计
 * @param resolve 从 categoryUuid 解析出名称与颜色
 * @param maxSlices 最多保留几个切片，超出的也并入「其他」
 */
export function buildPieSlices(
  stats: readonly { categoryUuid: string; amount: number; ratio: number }[],
  resolve: (categoryUuid: string) => { label: string; color: string },
  maxSlices = 8,
): PieSlice[] {
  const slices: PieSlice[] = [];
  const tail: PieSliceInput[] = [];

  stats.forEach((stat, index) => {
    const info = resolve(stat.categoryUuid);
    const slice: PieSliceInput = {
      key: stat.categoryUuid,
      label: info.label,
      amount: stat.amount,
      ratio: stat.ratio,
      color: info.color,
    };
    // 超出数量上限或占比过小的，攒起来合并
    if (index >= maxSlices || stat.ratio < PIE_MIN_RATIO) {
      tail.push(slice);
    } else {
      slices.push({ ...slice, merged: false });
    }
  });

  if (tail.length === 1) {
    // 只有一个尾巴就直接保留，不必多出一个「其他」
    slices.push({ ...tail[0]!, merged: false });
  } else if (tail.length > 1) {
    const amount = tail.reduce((sum, s) => sum + s.amount, 0);
    const ratio = tail.reduce((sum, s) => sum + s.ratio, 0);
    slices.push({
      key: '__other__',
      label: `其他（${tail.length} 项）`,
      amount,
      ratio,
      color: '#CFD8DC',
      merged: true,
    });
  }

  return slices;
}
