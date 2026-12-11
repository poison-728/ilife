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

import { monthOf } from './date';
import type { Transaction, TransactionType } from './types';
import { isLive } from './types';

/** 参与收支统计的交易类型（转账被排除） */
const INCOME_EXPENSE: readonly TransactionType[] = ['income', 'expense'];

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
