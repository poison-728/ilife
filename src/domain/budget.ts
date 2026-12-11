/**
 * 预算口径（纯函数）。
 *
 * 金额一律整数「分」；**0 表示「未设置」**，这样不用再区分 null 和 0。
 */

export interface BudgetAmounts {
  /** 每日预算（分）；0 = 未设置 */
  daily: number;
  /** 每月预算（分）；0 = 未设置 */
  monthly: number;
}

/**
 * 日历判定「超出预算」用的当日预算。
 *
 * 优先用每日预算；没设就用「每月预算 ÷ 当月天数」当日均预算；
 * 两个都没设返回 null，日历不做超支标记。
 */
export function dailyBudgetFor(budget: BudgetAmounts | null, daysInMonth: number): number | null {
  if (budget === null) return null;
  if (budget.daily > 0) return budget.daily;
  if (budget.monthly > 0 && daysInMonth > 0) return Math.round(budget.monthly / daysInMonth);
  return null;
}

/** 当天支出是否超出当日预算；没有预算时永远不算超 */
export function isOverBudget(expense: number, dailyBudget: number | null): boolean {
  return dailyBudget !== null && expense > dailyBudget;
}

export interface MonthlyBudgetStatus {
  budget: number;
  used: number;
  /** 剩余（分）；超支时为负数 */
  remaining: number;
  over: boolean;
}

/** 当月预算进度；没设每月预算时返回 null */
export function monthlyBudgetStatus(
  budget: BudgetAmounts | null,
  monthExpense: number,
): MonthlyBudgetStatus | null {
  if (budget === null || budget.monthly <= 0) return null;
  return {
    budget: budget.monthly,
    used: monthExpense,
    remaining: budget.monthly - monthExpense,
    over: monthExpense > budget.monthly,
  };
}
