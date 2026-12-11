/**
 * 日历视图的数据：一个月里每天的收支，以及是否超出当日预算。
 *
 * 只负责「算」；画格子在 screens/CalendarScreen。
 */

import { isOverBudget } from './budget';
import { monthGrid } from './date';
import { isLive, type Transaction } from './types';

export interface DayCell {
  /** 日期串 YYYY-MM-DD；网格首尾的补位格为 null */
  date: string | null;
  /** 当月第几天；补位格为 null */
  day: number | null;
  income: number;
  expense: number;
  /** 超出当日预算（没有预算时恒为 false） */
  overBudget: boolean;
}

/**
 * 生成某个月的日历格子（按周对齐，7 的倍数）。
 *
 * @param dailyBudget 当日预算（分）；null 表示没设预算，不做超支标记
 */
export function buildMonthCells(
  transactions: readonly Transaction[],
  month: string,
  dailyBudget: number | null,
): DayCell[] {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (match === null) return [];

  const totals = new Map<string, { income: number; expense: number }>();
  for (const tx of transactions) {
    if (!isLive(tx)) continue;
    if (tx.type !== 'income' && tx.type !== 'expense') continue;
    if (tx.occurredOn.slice(0, 7) !== month) continue;
    const total = totals.get(tx.occurredOn) ?? { income: 0, expense: 0 };
    if (tx.type === 'income') total.income += tx.amount;
    else total.expense += tx.amount;
    totals.set(tx.occurredOn, total);
  }

  return monthGrid(Number(match[1]), Number(match[2])).map((date) => {
    if (date === null) {
      return { date: null, day: null, income: 0, expense: 0, overBudget: false };
    }
    const total = totals.get(date) ?? { income: 0, expense: 0 };
    return {
      date,
      day: Number(date.slice(8, 10)),
      income: total.income,
      expense: total.expense,
      overBudget: isOverBudget(total.expense, dailyBudget),
    };
  });
}
