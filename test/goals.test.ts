import { describe, expect, it } from 'vitest';

import {
  GOAL_NAME_MAX,
  daysBetweenDates,
  effectiveGoalStatus,
  goalDeadlineInfo,
  goalProgress,
  orderGoals,
  validateGoalDraft,
} from '../src/domain/goals';
import type { Goal } from '../src/domain/types';

function goal(overrides: Partial<Goal> = {}): Goal {
  return {
    uuid: 'goal-1',
    updatedAt: 1000,
    deletedAt: null,
    ledgerUuid: 'ledger-1',
    name: '旅行',
    targetAmount: 100000,
    currentAmount: 0,
    deadline: null,
    status: 'active',
    ...overrides,
  };
}

describe('目标表单：validateGoalDraft', () => {
  it('合法输入：金额从元精确换算为整数分，名称去多余空白', () => {
    const result = validateGoalDraft({
      name: '  一次  旅行 ',
      targetText: '12,345.67',
      currentText: '0.1',
      deadline: '2027-12-31',
    });

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual({});
    expect(result.name).toBe('一次 旅行');
    expect(result.targetAmount).toBe(1_234_567);
    expect(result.currentAmount).toBe(10);
    expect(result.deadline).toBe('2027-12-31');
  });

  it('已存金额留空按 0 处理，截止日期留空按 null 处理', () => {
    const result = validateGoalDraft({
      name: '换手机',
      targetText: '5000',
      currentText: '   ',
      deadline: null,
    });

    expect(result.valid).toBe(true);
    expect(result.targetAmount).toBe(500000);
    expect(result.currentAmount).toBe(0);
    expect(result.deadline).toBeNull();
  });

  it('一次性返回每个字段的错误，不吞掉后面的提示', () => {
    const result = validateGoalDraft({
      name: '   ',
      targetText: '',
      currentText: '12.555',
      deadline: '2026-02-30',
    });

    expect(result.valid).toBe(false);
    expect(result.errors.name).toBeTruthy();
    expect(result.errors.targetAmount).toBeTruthy();
    expect(result.errors.currentAmount).toBeTruthy();
    expect(result.errors.deadline).toBeTruthy();
  });

  it('目标金额必须大于 0；负数与三位小数都不接受', () => {
    expect(
      validateGoalDraft({ name: '目标', targetText: '0', currentText: '', deadline: null })
        .errors.targetAmount,
    ).toBeTruthy();
    expect(
      validateGoalDraft({ name: '目标', targetText: '-1', currentText: '', deadline: null })
        .errors.targetAmount,
    ).toBeTruthy();
    expect(
      validateGoalDraft({ name: '目标', targetText: '1.234', currentText: '', deadline: null })
        .errors.targetAmount,
    ).toBeTruthy();
    expect(
      validateGoalDraft({ name: '目标', targetText: '0.01', currentText: '', deadline: null })
        .targetAmount,
    ).toBe(1);
  });

  it('已存金额不接受负数', () => {
    const result = validateGoalDraft({
      name: '目标',
      targetText: '100',
      currentText: '-1',
      deadline: null,
    });
    expect(result.valid).toBe(false);
    expect(result.errors.currentAmount).toBeTruthy();
  });

  it('名称长度上限刚好允许，超一个字拒绝', () => {
    const allowed = validateGoalDraft({
      name: '目'.repeat(GOAL_NAME_MAX),
      targetText: '1',
      currentText: '',
      deadline: null,
    });
    const tooLong = validateGoalDraft({
      name: '目'.repeat(GOAL_NAME_MAX + 1),
      targetText: '1',
      currentText: '',
      deadline: null,
    });
    expect(allowed.valid).toBe(true);
    expect(tooLong.valid).toBe(false);
    expect(tooLong.errors.name).toBeTruthy();
  });
});

describe('目标进度：goalProgress', () => {
  it('未开始时为 0%，还差全部目标金额', () => {
    expect(goalProgress({ targetAmount: 100000, currentAmount: 0 })).toEqual({
      saved: 0,
      target: 100000,
      remaining: 100000,
      over: 0,
      percent: 0,
      reached: false,
    });
  });

  it('未达成时百分比向下取整，不会提前显示 100%', () => {
    const nearlyDone = goalProgress({ targetAmount: 100000, currentAmount: 99999 });
    expect(nearlyDone.percent).toBe(99);
    expect(nearlyDone.reached).toBe(false);
    expect(nearlyDone.remaining).toBe(1);

    expect(goalProgress({ targetAmount: 3, currentAmount: 1 }).percent).toBe(33);
    expect(goalProgress({ targetAmount: 3, currentAmount: 2 }).percent).toBe(66);
  });

  it('刚好达到目标为 100%，没有超出', () => {
    expect(goalProgress({ targetAmount: 100000, currentAmount: 100000 })).toEqual({
      saved: 100000,
      target: 100000,
      remaining: 0,
      over: 0,
      percent: 100,
      reached: true,
    });
  });

  it('超过目标仍为 100%，另记超出金额', () => {
    const result = goalProgress({ targetAmount: 100000, currentAmount: 123456 });
    expect(result.percent).toBe(100);
    expect(result.reached).toBe(true);
    expect(result.remaining).toBe(0);
    expect(result.over).toBe(23456);
  });

  it('目标或已存金额是脏数据时安全降级，不产生负进度', () => {
    expect(goalProgress({ targetAmount: 0, currentAmount: 500 })).toMatchObject({
      percent: 0,
      reached: false,
    });
    expect(goalProgress({ targetAmount: Number.NaN, currentAmount: 500 }).percent).toBe(0);
    expect(goalProgress({ targetAmount: 1000, currentAmount: -500 })).toMatchObject({
      saved: 0,
      percent: 0,
      reached: false,
      remaining: 1000,
    });
  });

  it('大额金额计算比例不溢出', () => {
    const result = goalProgress({
      targetAmount: Number.MAX_SAFE_INTEGER,
      currentAmount: Number.MAX_SAFE_INTEGER - 1,
    });
    expect(result.percent).toBe(99);
    expect(result.reached).toBe(false);
  });
});

describe('目标状态：effectiveGoalStatus', () => {
  it('金额达到目标自动视为已达成，不要求用户手动点完成', () => {
    expect(
      effectiveGoalStatus({ status: 'active', targetAmount: 1000, currentAmount: 1000 }),
    ).toBe('done');
  });

  it('改高目标后，未达到的新目标回到进行中', () => {
    expect(
      effectiveGoalStatus({ status: 'done', targetAmount: 2000, currentAmount: 1000 }),
    ).toBe('active');
  });

  it('归档状态是用户决定，达到目标也不自动改回 done', () => {
    expect(
      effectiveGoalStatus({ status: 'archived', targetAmount: 1000, currentAmount: 5000 }),
    ).toBe('archived');
  });
});

describe('目标截止日期', () => {
  it('daysBetweenDates 跨月、跨年、闰年都精确按日历日计算', () => {
    expect(daysBetweenDates('2026-12-31', '2027-01-01')).toBe(1);
    expect(daysBetweenDates('2024-02-28', '2024-03-01')).toBe(2);
    expect(daysBetweenDates('2026-02-28', '2026-03-01')).toBe(1);
    expect(daysBetweenDates('2027-01-01', '2026-12-31')).toBe(-1);
    expect(daysBetweenDates('bad', '2026-01-01')).toBeNull();
  });

  it('未达成时显示截止日期与剩余天数；今天截止、已逾期分别标明', () => {
    const base = { status: 'active' as const, targetAmount: 1000, currentAmount: 0 };
    expect(
      goalDeadlineInfo({ ...base, deadline: '2026-12-31' }, '2026-12-23')?.text,
    ).toBe('截止 2026年12月31日 · 还剩 8 天');
    expect(
      goalDeadlineInfo({ ...base, deadline: '2026-12-23' }, '2026-12-23')?.text,
    ).toBe('截止 2026年12月23日 · 今天截止');
    expect(goalDeadlineInfo({ ...base, deadline: '2026-12-20' }, '2026-12-23')).toMatchObject({
      overdue: true,
      daysLeft: -3,
      text: '截止 2026年12月20日 · 已逾期 3 天',
    });
  });

  it('已达成/已归档目标不再提示逾期，无截止日期或日期非法时返回 null', () => {
    expect(
      goalDeadlineInfo(
        { status: 'done', targetAmount: 1000, currentAmount: 1000, deadline: '2026-12-20' },
        '2026-12-23',
      ),
    ).toMatchObject({ overdue: false, text: '截止 2026年12月20日' });
    expect(
      goalDeadlineInfo(
        { status: 'archived', targetAmount: 1000, currentAmount: 0, deadline: '2026-12-20' },
        '2026-12-23',
      )?.overdue,
    ).toBe(false);
    expect(
      goalDeadlineInfo(
        { status: 'active', targetAmount: 1000, currentAmount: 0, deadline: null },
        '2026-12-23',
      ),
    ).toBeNull();
    expect(
      goalDeadlineInfo(
        { status: 'active', targetAmount: 1000, currentAmount: 0, deadline: '2026-02-30' },
        '2026-12-23',
      ),
    ).toBeNull();
  });
});

describe('目标列表排序：orderGoals', () => {
  it('进行中在前，其次已达成，最后已归档', () => {
    const ordered = orderGoals([
      goal({ uuid: 'archived', status: 'archived', updatedAt: 9999 }),
      goal({ uuid: 'done', status: 'done', currentAmount: 100000 }),
      goal({ uuid: 'active', status: 'active' }),
    ]);
    expect(ordered.map((g) => g.uuid)).toEqual(['active', 'done', 'archived']);
  });

  it('同组按截止日期早的在前，无截止日期排最后', () => {
    const ordered = orderGoals([
      goal({ uuid: 'none', deadline: null }),
      goal({ uuid: 'later', deadline: '2027-12-31' }),
      goal({ uuid: 'earlier', deadline: '2027-01-31' }),
    ]);
    expect(ordered.map((g) => g.uuid)).toEqual(['earlier', 'later', 'none']);
  });

  it('同状态且同截止日期时按最近更新排序，最后用 uuid 保证稳定', () => {
    const ordered = orderGoals([
      goal({ uuid: 'b', updatedAt: 100 }),
      goal({ uuid: 'a', updatedAt: 100 }),
      goal({ uuid: 'newest', updatedAt: 200 }),
    ]);
    expect(ordered.map((g) => g.uuid)).toEqual(['newest', 'a', 'b']);
  });

  it('不修改传入数组', () => {
    const input = [goal({ uuid: 'b' }), goal({ uuid: 'a' })];
    const snapshot = input.map((g) => g.uuid);
    orderGoals(input);
    expect(input.map((g) => g.uuid)).toEqual(snapshot);
  });
});
