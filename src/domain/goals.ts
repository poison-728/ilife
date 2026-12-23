/**
 * 账本目标的纯函数。
 *
 * 目标金额与已存金额都沿用全项目的整数「分」口径；
 * 目标进度由这两个字段直接推导，**不额外存百分比**——
 * 多存一个冗余字段，改金额时就会多一个忘记同步的不一致来源。
 *
 * 注意：目标只是「账本里的一项目标」，不与某个账户自动联动。
 * 已存金额由用户手动更新（目前的数据模型没有目标 ↔ 账户的关联字段）。
 */

import { parseDateString, todayString } from './date';
import { parseYuanInput } from './money';
import type { Goal, GoalStatus } from './types';

export const GOAL_NAME_MAX = 24;

export interface GoalDraft {
  name: string;
  /** 目标金额输入框的原始文本（元） */
  targetText: string;
  /** 已存金额输入框的原始文本（元）；留空按 0 处理 */
  currentText: string;
  /** YYYY-MM-DD；null 表示不设截止日期 */
  deadline: string | null;
}

export type GoalFieldErrors = Partial<
  Record<'name' | 'targetAmount' | 'currentAmount' | 'deadline', string>
>;

export interface GoalDraftValidation {
  /** 去掉首尾空白、合并连续空白后的目标名 */
  name: string;
  /** 解析成功的目标金额（分）；解析失败为 null */
  targetAmount: number | null;
  /** 解析成功的已存金额（分）；解析失败为 null */
  currentAmount: number | null;
  deadline: string | null;
  errors: GoalFieldErrors;
  valid: boolean;
}

/**
 * 校验并规范化目标表单。
 *
 * 所有错误一次性返回，不因第一个字段出错就吞掉后面的提示。
 * 金额解析使用 `parseYuanInput`：最多两位小数、不走浮点元。
 */
export function validateGoalDraft(draft: GoalDraft): GoalDraftValidation {
  const errors: GoalFieldErrors = {};
  const name = draft.name.trim().replace(/\s+/g, ' ');
  if (name === '') {
    errors.name = '请填写目标名称';
  } else if (name.length > GOAL_NAME_MAX) {
    errors.name = `目标名称最多 ${GOAL_NAME_MAX} 个字`;
  }

  const targetTrimmed = draft.targetText.trim();
  let targetAmount: number | null = null;
  if (targetTrimmed === '') {
    errors.targetAmount = '请填写目标金额';
  } else {
    targetAmount = parseYuanInput(targetTrimmed);
    if (targetAmount === null) {
      errors.targetAmount = '金额格式不对，最多两位小数';
    } else if (targetAmount <= 0) {
      errors.targetAmount = '目标金额必须大于 0';
    }
  }

  const currentTrimmed = draft.currentText.trim();
  let currentAmount: number | null = null;
  if (currentTrimmed === '') {
    currentAmount = 0;
  } else {
    currentAmount = parseYuanInput(currentTrimmed);
    if (currentAmount === null) {
      errors.currentAmount = '金额格式不对，最多两位小数';
    }
  }

  const rawDeadline = draft.deadline === null ? null : draft.deadline.trim();
  const deadline = rawDeadline === '' ? null : rawDeadline;
  if (deadline !== null && parseDateString(deadline) === null) {
    errors.deadline = '日期格式不对';
  }

  return {
    name,
    targetAmount,
    currentAmount,
    deadline,
    errors,
    valid: Object.keys(errors).length === 0,
  };
}

export interface GoalProgress {
  /** 已存金额（分，负数等脏数据按 0 处理） */
  saved: number;
  /** 目标金额（分）；脏数据按 0 处理 */
  target: number;
  /** 距离目标还差多少（分）；已达成或目标非法时为 0 */
  remaining: number;
  /** 超出目标多少（分）；未超出时为 0 */
  over: number;
  /** 0–100 的整数；向下取整，未达成时不会显示 100% */
  percent: number;
  reached: boolean;
}

/**
 * 目标进度。
 *
 * 百分比向下取整：999 / 1000 显示 99%，只有真正达到目标才显示 100%。
 * 已存金额可以超过目标（例如攒够了又多存了一点），此时仍显示 100%，
 * 另用 over 告诉界面超出了多少。
 */
export function goalProgress(
  goal: Pick<Goal, 'targetAmount' | 'currentAmount'>,
): GoalProgress {
  const target =
    Number.isSafeInteger(goal.targetAmount) && goal.targetAmount > 0 ? goal.targetAmount : 0;
  const saved =
    Number.isSafeInteger(goal.currentAmount) && goal.currentAmount > 0 ? goal.currentAmount : 0;

  if (target === 0) {
    return { saved, target, remaining: 0, over: 0, percent: 0, reached: false };
  }

  const clampedSaved = Math.min(saved, target);
  // 用 BigInt 算比例，避免「分」很大时 saved * 100 超出安全整数范围而丢精度。
  const percent = Number((BigInt(clampedSaved) * 100n) / BigInt(target));
  return {
    saved,
    target,
    remaining: Math.max(0, target - saved),
    over: Math.max(0, saved - target),
    percent,
    reached: saved >= target,
  };
}

/**
 * 展示用状态。
 *
 * 金额达到目标即视为已完成，不要求用户再手动点一次「完成」；
 * archived 是用户主动归档的状态，保持不动。
 */
export function effectiveGoalStatus(
  goal: Pick<Goal, 'status' | 'targetAmount' | 'currentAmount'>,
): GoalStatus {
  if (goal.status === 'archived') return 'archived';
  return goalProgress(goal).reached ? 'done' : 'active';
}

/** 两个合法日历日之间相差的天数（to − from）；非法日期返回 null */
export function daysBetweenDates(from: string, to: string): number | null {
  const a = parseDateString(from);
  const b = parseDateString(to);
  if (a === null || b === null) return null;
  const aUtc = Date.UTC(a.year, a.month - 1, a.day);
  const bUtc = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((bUtc - aUtc) / 86_400_000);
}

export interface GoalDeadlineInfo {
  /** YYYY-MM-DD */
  date: string;
  /** 距今天还有几天；负数表示已逾期，0 表示今天截止 */
  daysLeft: number;
  overdue: boolean;
  /** 可直接展示的中文文案，如「截止 2027年1月31日 · 还剩 39 天」 */
  text: string;
}

/**
 * 截止日期文案。
 *
 * 已达成/已归档的目标不标「逾期」——目标已经结束，逾期提示只会制造焦虑。
 */
export function goalDeadlineInfo(
  goal: Pick<Goal, 'deadline' | 'status' | 'targetAmount' | 'currentAmount'>,
  today: string = todayString(),
): GoalDeadlineInfo | null {
  if (goal.deadline === null) return null;
  const parsed = parseDateString(goal.deadline);
  if (parsed === null) return null;
  const daysLeft = daysBetweenDates(today, goal.deadline);
  if (daysLeft === null) return null;

  const dateText = `截止 ${parsed.year}年${parsed.month}月${parsed.day}日`;
  const finished = effectiveGoalStatus(goal) !== 'active';
  const overdue = !finished && daysLeft < 0;
  let suffix = '';
  if (!finished) {
    if (daysLeft < 0) suffix = ` · 已逾期 ${Math.abs(daysLeft)} 天`;
    else if (daysLeft === 0) suffix = ' · 今天截止';
    else suffix = ` · 还剩 ${daysLeft} 天`;
  }

  return { date: goal.deadline, daysLeft, overdue, text: `${dateText}${suffix}` };
}

const GOAL_STATUS_RANK: Record<GoalStatus, number> = { active: 0, done: 1, archived: 2 };

/**
 * 目标列表顺序：进行中 → 已达成 → 已归档；同组按截止日期早的在前（无截止日期在后），
 * 再按最近更新排序，保证两端即使收到相同数据也展示稳定顺序。
 */
export function orderGoals(goals: readonly Goal[]): Goal[] {
  return [...goals].sort((a, b) => {
    const rankA = GOAL_STATUS_RANK[effectiveGoalStatus(a)];
    const rankB = GOAL_STATUS_RANK[effectiveGoalStatus(b)];
    if (rankA !== rankB) return rankA - rankB;

    if (a.deadline !== b.deadline) {
      if (a.deadline === null) return 1;
      if (b.deadline === null) return -1;
      const byDeadline = a.deadline.localeCompare(b.deadline);
      if (byDeadline !== 0) return byDeadline;
    }

    if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt;
    return a.uuid.localeCompare(b.uuid);
  });
}
