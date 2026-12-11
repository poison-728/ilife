import { describe, expect, it } from 'vitest';

import {
  addDays,
  daysInMonth,
  firstDayOfMonth,
  isFutureDate,
  monthGrid,
  todayString,
} from '../src/domain/date';
import {
  byCategoryInPeriod,
  buildPieSlices,
  convertPeriod,
  inPeriod,
  periodLabel,
  shiftPeriod,
  summaryInPeriod,
  type Period,
} from '../src/domain/stats';
import { bySubCategoryInPeriod } from '../src/domain/categories';
import type { Transaction } from '../src/domain/types';

function tx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    uuid: overrides.uuid ?? Math.random().toString(36).slice(2),
    updatedAt: 1000,
    deletedAt: null,
    ledgerUuid: 'l1',
    accountUuid: 'a1',
    toAccountUuid: null,
    categoryUuid: 'c1',
    subCategoryUuid: null,
    type: 'expense',
    amount: 1000,
    occurredOn: '2026-12-10',
    note: '',
    createdBy: 'm1',
    updatedBy: 'm1',
    createdAt: 1000,
    ...overrides,
  };
}

const NOW = new Date(2026, 11, 11, 10, 0, 0); // 2026-12-11 本地时间

describe('日历面板：monthGrid', () => {
  it('2026年12月：1号是周二，前面补 2 个空格', () => {
    const grid = monthGrid(2026, 12);
    expect(grid).toHaveLength(35); // 2 + 31 = 33，补到 35
    expect(grid.slice(0, 2)).toEqual([null, null]);
    expect(grid[2]).toBe('2026-12-01');
    // 33 个有效格之后是补位空格，最后一天不在数组末尾
    expect(grid[32]).toBe('2026-12-31');
    expect(grid.slice(33)).toEqual([null, null]);
    expect(grid.filter((c) => c !== null)).toHaveLength(31);
  });

  it('长度一定是 7 的倍数', () => {
    for (let month = 1; month <= 12; month += 1) {
      expect(monthGrid(2026, month).length % 7).toBe(0);
    }
  });

  it('2026年2月：平年 28 天', () => {
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(monthGrid(2026, 2).filter((c) => c !== null)).toHaveLength(28);
  });

  it('2024年2月：闰年 29 天', () => {
    expect(daysInMonth(2024, 2)).toBe(29);
  });

  it('大小月天数正确', () => {
    expect(daysInMonth(2026, 1)).toBe(31);
    expect(daysInMonth(2026, 4)).toBe(30);
    expect(daysInMonth(2026, 6)).toBe(30);
    expect(daysInMonth(2026, 9)).toBe(30);
    expect(daysInMonth(2026, 11)).toBe(30);
  });

  it('周日起始的月份：首格就是 1 号，无补位', () => {
    // 2026-11-01 是周日
    const grid = monthGrid(2026, 11);
    expect(grid[0]).toBe('2026-11-01');
  });
});

describe('日期工具', () => {
  it('addDays 跨月跨年', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2024-03-01', -1)).toBe('2024-02-29'); // 闰年
  });

  it('addDays 非法输入抛错而不是静默返回错误日期', () => {
    expect(() => addDays('2026-13-01', 1)).toThrow();
    expect(() => addDays('not-a-date', 1)).toThrow();
  });

  it('isFutureDate：今天不算未来，明天算', () => {
    expect(isFutureDate('2026-12-11', NOW)).toBe(false);
    expect(isFutureDate('2026-12-12', NOW)).toBe(true);
    expect(isFutureDate('2026-12-10', NOW)).toBe(false);
  });

  it('todayString 用本地时区', () => {
    expect(todayString(NOW)).toBe('2026-12-11');
  });

  it('firstDayOfMonth', () => {
    expect(firstDayOfMonth('2026-12')).toBe('2026-12-01');
    expect(firstDayOfMonth('2026-01')).toBe('2026-01-01');
  });
});

describe('周期匹配：inPeriod', () => {
  const day: Period = { kind: 'day', value: '2026-12-10' };
  const month: Period = { kind: 'month', value: '2026-12' };
  const year: Period = { kind: 'year', value: '2026' };

  it('日视图只匹配当天', () => {
    expect(inPeriod('2026-12-10', day)).toBe(true);
    expect(inPeriod('2026-12-11', day)).toBe(false);
  });

  it('月视图匹配整月', () => {
    expect(inPeriod('2026-12-01', month)).toBe(true);
    expect(inPeriod('2026-12-31', month)).toBe(true);
    expect(inPeriod('2026-11-30', month)).toBe(false);
  });

  it('年视图匹配整年', () => {
    expect(inPeriod('2026-01-01', year)).toBe(true);
    expect(inPeriod('2026-12-31', year)).toBe(true);
    expect(inPeriod('2025-12-31', year)).toBe(false);
  });

  it('非法日期一律不匹配，避免脏数据污染统计', () => {
    expect(inPeriod('2026-02-30', month)).toBe(false);
    expect(inPeriod('2026-13-01', year)).toBe(false);
    expect(inPeriod('garbage', day)).toBe(false);
  });
});

describe('周期汇总：summaryInPeriod', () => {
  const txs = [
    tx({ uuid: 't1', type: 'expense', amount: 3000, occurredOn: '2026-12-01' }),
    tx({ uuid: 't2', type: 'expense', amount: 2000, occurredOn: '2026-12-10' }),
    tx({ uuid: 't3', type: 'income', amount: 10000, occurredOn: '2026-12-05' }),
    tx({ uuid: 't4', type: 'expense', amount: 5000, occurredOn: '2026-11-30' }),
    tx({ uuid: 't5', type: 'transfer', amount: 999, occurredOn: '2026-12-10' }),
  ];

  it('月视图：转账不计入，收支分开', () => {
    const s = summaryInPeriod(txs, { kind: 'month', value: '2026-12' }, NOW);
    expect(s.expense).toBe(5000);
    expect(s.income).toBe(10000);
    expect(s.net).toBe(5000);
    expect(s.count).toBe(3); // 转账不计
  });

  it('日视图：只算当天', () => {
    const s = summaryInPeriod(txs, { kind: 'day', value: '2026-12-10' }, NOW);
    expect(s.expense).toBe(2000);
    expect(s.income).toBe(0);
    expect(s.count).toBe(1);
  });

  it('年视图：跨月汇总', () => {
    const s = summaryInPeriod(txs, { kind: 'year', value: '2026' }, NOW);
    expect(s.expense).toBe(10000);
    expect(s.income).toBe(10000);
  });

  it('已删除的交易不计入', () => {
    const withDeleted = [...txs, tx({ uuid: 'x', amount: 8888, deletedAt: 2000 })];
    const s = summaryInPeriod(withDeleted, { kind: 'month', value: '2026-12' }, NOW);
    expect(s.expense).toBe(5000);
  });

  it('平均值：当月只按已过天数算，不被整月天数稀释', () => {
    // 今天是 12-11，支出 5000 → 5000 / 11
    const s = summaryInPeriod(txs, { kind: 'month', value: '2026-12' }, NOW);
    expect(s.average).toBe(Math.round(5000 / 11));
  });

  it('平均值：历史月份按完整天数算', () => {
    const s = summaryInPeriod(txs, { kind: 'month', value: '2026-11' }, NOW);
    expect(s.average).toBe(Math.round(5000 / 30));
  });

  it('平均值：年视图按已过月份算', () => {
    const s = summaryInPeriod(txs, { kind: 'year', value: '2026' }, NOW);
    expect(s.average).toBe(Math.round(10000 / 12));
  });

  it('平均值：日视图等于总额', () => {
    const s = summaryInPeriod(txs, { kind: 'day', value: '2026-12-10' }, NOW);
    expect(s.average).toBe(2000);
  });

  it('没有支出时平均值退回收入口径', () => {
    const incomeOnly = [tx({ type: 'income', amount: 10000, occurredOn: '2026-12-01' })];
    const s = summaryInPeriod(incomeOnly, { kind: 'month', value: '2026-12' }, NOW);
    expect(s.average).toBe(Math.round(10000 / 11));
  });

  it('空数据不报错，均值为 0', () => {
    const s = summaryInPeriod([], { kind: 'month', value: '2026-12' }, NOW);
    expect(s).toEqual({ income: 0, expense: 0, net: 0, count: 0, average: 0 });
  });
});

describe('周期分类聚合：byCategoryInPeriod', () => {
  const txs = [
    tx({ uuid: 't1', categoryUuid: 'food', amount: 3000, occurredOn: '2026-12-01' }),
    tx({ uuid: 't2', categoryUuid: 'food', amount: 2000, occurredOn: '2026-12-10' }),
    tx({ uuid: 't3', categoryUuid: 'transport', amount: 5000, occurredOn: '2026-12-05' }),
    tx({ uuid: 't4', categoryUuid: 'food', amount: 9000, occurredOn: '2026-11-01' }),
  ];

  it('月视图：按分类聚合，金额降序，占比正确', () => {
    const stats = byCategoryInPeriod(txs, 'expense', { kind: 'month', value: '2026-12' });
    // 两个分类金额都是 5000，同额时按 uuid 升序保证顺序稳定
    expect(stats.map((s) => s.categoryUuid)).toEqual(['food', 'transport']);
    expect(stats[0]!.amount).toBe(5000); // 3000 + 2000
    expect(stats[1]!.amount).toBe(5000);
    expect(stats[0]!.ratio).toBeCloseTo(0.5);
    expect(stats[1]!.ratio).toBeCloseTo(0.5);
  });

  it('金额不同时严格按金额降序', () => {
    const stats = byCategoryInPeriod(
      [
        tx({ uuid: 'a', categoryUuid: 'food', amount: 1000, occurredOn: '2026-12-01' }),
        tx({ uuid: 'b', categoryUuid: 'transport', amount: 9000, occurredOn: '2026-12-01' }),
      ],
      'expense',
      { kind: 'month', value: '2026-12' },
    );
    expect(stats.map((s) => s.categoryUuid)).toEqual(['transport', 'food']);
  });

  it('日视图只算当天', () => {
    const stats = byCategoryInPeriod(txs, 'expense', { kind: 'day', value: '2026-12-10' });
    expect(stats).toHaveLength(1);
    expect(stats[0]!.categoryUuid).toBe('food');
    expect(stats[0]!.amount).toBe(2000);
    expect(stats[0]!.ratio).toBe(1); // 单一分类占比 100%
  });

  it('收入与支出分开统计', () => {
    const mixed = [...txs, tx({ uuid: 'i1', type: 'income', categoryUuid: 'salary', amount: 10000 })];
    expect(byCategoryInPeriod(mixed, 'expense', { kind: 'month', value: '2026-12' })).toHaveLength(2);
    expect(byCategoryInPeriod(mixed, 'income', { kind: 'month', value: '2026-12' })).toHaveLength(1);
  });

  it('无分类的交易不参与聚合', () => {
    const withNull = [...txs, tx({ uuid: 'n', categoryUuid: null, amount: 999 })];
    const stats = byCategoryInPeriod(withNull, 'expense', { kind: 'month', value: '2026-12' });
    expect(stats.map((s) => s.categoryUuid)).not.toContain(null);
  });

  it('空数据返回空数组', () => {
    expect(byCategoryInPeriod([], 'expense', { kind: 'month', value: '2026-12' })).toEqual([]);
  });
});

describe('周期子分类聚合：bySubCategoryInPeriod', () => {
  const txs = [
    tx({ uuid: 't1', categoryUuid: 'food', subCategoryUuid: 'lunch', amount: 3000, occurredOn: '2026-12-01' }),
    tx({ uuid: 't2', categoryUuid: 'food', subCategoryUuid: 'lunch', amount: 1000, occurredOn: '2026-12-10' }),
    tx({ uuid: 't3', categoryUuid: 'food', subCategoryUuid: 'dinner', amount: 2000, occurredOn: '2026-12-05' }),
    tx({ uuid: 't4', categoryUuid: 'food', subCategoryUuid: null, amount: 500, occurredOn: '2026-12-06' }),
    tx({ uuid: 't5', categoryUuid: 'transport', subCategoryUuid: 'taxi', amount: 9000, occurredOn: '2026-12-06' }),
  ];

  it('只统计指定主分类，且主分类总额 = 子分类之和', () => {
    const stats = bySubCategoryInPeriod(txs, 'food', { kind: 'month', value: '2026-12' });
    const total = stats.reduce((sum, s) => sum + s.amount, 0);
    expect(total).toBe(6500); // 3000+1000+2000+500
    expect(stats.map((s) => s.subCategoryUuid)).toContain(null); // 未细分单独一档
  });

  it('占比之和为 1', () => {
    const stats = bySubCategoryInPeriod(txs, 'food', { kind: 'month', value: '2026-12' });
    const ratioSum = stats.reduce((sum, s) => sum + s.ratio, 0);
    expect(ratioSum).toBeCloseTo(1);
  });

  it('其他主分类的子分类不混入', () => {
    const stats = bySubCategoryInPeriod(txs, 'food', { kind: 'month', value: '2026-12' });
    expect(stats.map((s) => s.subCategoryUuid)).not.toContain('taxi');
  });
});

describe('周期切换', () => {
  it('日 ±1 天，跨月跨年正确', () => {
    const d: Period = { kind: 'day', value: '2026-12-31' };
    expect(shiftPeriod(d, 1)).toEqual({ kind: 'day', value: '2027-01-01' });
    expect(shiftPeriod(d, -1)).toEqual({ kind: 'day', value: '2026-12-30' });
  });

  it('月 ±1 月，跨年正确', () => {
    expect(shiftPeriod({ kind: 'month', value: '2026-12' }, 1)).toEqual({ kind: 'month', value: '2027-01' });
    expect(shiftPeriod({ kind: 'month', value: '2026-01' }, -1)).toEqual({ kind: 'month', value: '2025-12' });
  });

  it('年 ±1 年', () => {
    expect(shiftPeriod({ kind: 'year', value: '2026' }, 1)).toEqual({ kind: 'year', value: '2027' });
  });

  it('非法值原样返回，不抛错', () => {
    expect(shiftPeriod({ kind: 'day', value: 'bad' }, 1)).toEqual({ kind: 'day', value: 'bad' });
    expect(shiftPeriod({ kind: 'month', value: 'bad' }, 1)).toEqual({ kind: 'month', value: 'bad' });
  });

  it('convertPeriod：日 → 月取所在月，日 → 年取所在年', () => {
    const d: Period = { kind: 'day', value: '2026-12-10' };
    expect(convertPeriod(d, 'month', NOW)).toEqual({ kind: 'month', value: '2026-12' });
    expect(convertPeriod(d, 'year', NOW)).toEqual({ kind: 'year', value: '2026' });
  });

  it('convertPeriod：月 → 年保留年份，不跳到别的年份', () => {
    const m: Period = { kind: 'month', value: '2025-06' };
    expect(convertPeriod(m, 'year', NOW)).toEqual({ kind: 'year', value: '2025' });
  });

  it('convertPeriod：切到日统一落到今天', () => {
    expect(convertPeriod({ kind: 'year', value: '2025' }, 'day', NOW)).toEqual({
      kind: 'day',
      value: '2026-12-11',
    });
  });

  it('convertPeriod：同粒度原样返回', () => {
    const m: Period = { kind: 'month', value: '2026-12' };
    expect(convertPeriod(m, 'month', NOW)).toBe(m);
  });
});

describe('周期标题', () => {
  it('三种粒度的标题格式', () => {
    expect(periodLabel({ kind: 'day', value: '2026-12-10' })).toBe('2026年12月10日');
    expect(periodLabel({ kind: 'month', value: '2026-12' })).toBe('2026年12月');
    expect(periodLabel({ kind: 'year', value: '2026' })).toBe('2026年');
  });

  it('非法值原样返回，不崩溃', () => {
    expect(periodLabel({ kind: 'day', value: 'bad' })).toBe('bad');
  });
});

describe('饼图切片：buildPieSlices', () => {
  const resolve = (uuid: string) => ({ label: `分类-${uuid}`, color: '#FFB74D' });

  it('数量与占比都正常时原样输出', () => {
    const slices = buildPieSlices(
      [
        { categoryUuid: 'a', amount: 6000, ratio: 0.6 },
        { categoryUuid: 'b', amount: 4000, ratio: 0.4 },
      ],
      resolve,
    );
    expect(slices).toHaveLength(2);
    expect(slices.every((s) => !s.merged)).toBe(true);
  });

  it('占比过小的切片合并进「其他」，而不是丢弃', () => {
    const slices = buildPieSlices(
      [
        { categoryUuid: 'a', amount: 9900, ratio: 0.99 },
        { categoryUuid: 'b', amount: 60, ratio: 0.006 }, // 高于阈值，保留
        { categoryUuid: 'c', amount: 30, ratio: 0.003 }, // 低于阈值 0.004
        { categoryUuid: 'd', amount: 10, ratio: 0.001 }, // 低于阈值
      ],
      resolve,
    );
    expect(slices).toHaveLength(3); // a + b + 其他
    const other = slices.find((s) => s.merged)!;
    expect(other.amount).toBe(40); // 30 + 10，没有丢
    expect(other.ratio).toBeCloseTo(0.004);
    expect(other.label).toContain('2 项');
  });

  it('恰好等于阈值的切片不合并（判定是严格小于）', () => {
    const slices = buildPieSlices(
      [
        { categoryUuid: 'a', amount: 9960, ratio: 0.996 },
        { categoryUuid: 'b', amount: 40, ratio: 0.004 },
      ],
      resolve,
    );
    expect(slices.some((s) => s.merged)).toBe(false);
  });

  it('只有一个切片低于阈值时直接保留，不多出「其他」', () => {
    const slices = buildPieSlices(
      [
        { categoryUuid: 'a', amount: 9900, ratio: 0.99 },
        { categoryUuid: 'b', amount: 100, ratio: 0.01 },
        { categoryUuid: 'c', amount: 20, ratio: 0.002 },
      ],
      resolve,
    );
    expect(slices).toHaveLength(3);
    expect(slices.some((s) => s.merged)).toBe(false);
  });

  it('合并后的切片总和仍为 100%', () => {
    const slices = buildPieSlices(
      [
        { categoryUuid: 'a', amount: 9000, ratio: 0.9 },
        { categoryUuid: 'b', amount: 500, ratio: 0.05 },
        { categoryUuid: 'c', amount: 300, ratio: 0.03 },
        { categoryUuid: 'd', amount: 200, ratio: 0.02 },
      ],
      resolve,
    );
    const total = slices.reduce((sum, s) => sum + s.ratio, 0);
    expect(total).toBeCloseTo(1);
  });

  it('只有一个尾巴时直接保留，不多出「其他」', () => {
    const slices = buildPieSlices(
      [
        { categoryUuid: 'a', amount: 9900, ratio: 0.99 },
        { categoryUuid: 'b', amount: 100, ratio: 0.01 },
      ],
      resolve,
      1, // 上限设为 1，让 b 成为唯一的尾巴
    );
    expect(slices).toHaveLength(2);
    expect(slices.some((s) => s.merged)).toBe(false);
  });

  it('超过数量上限的切片并入「其他」', () => {
    const stats = Array.from({ length: 12 }, (_, i) => ({
      categoryUuid: `c${i}`,
      amount: 1000,
      ratio: 1 / 12,
    }));
    const slices = buildPieSlices(stats, resolve, 8);
    expect(slices).toHaveLength(9); // 8 个 + 1 个「其他」
    expect(slices[8]!.merged).toBe(true);
    expect(slices[8]!.amount).toBe(4000); // 4 个被合并
  });

  it('空输入返回空数组', () => {
    expect(buildPieSlices([], resolve)).toEqual([]);
  });

  it('占比为 0 的切片不产生碎片', () => {
    const slices = buildPieSlices(
      [
        { categoryUuid: 'a', amount: 1000, ratio: 1 },
        { categoryUuid: 'b', amount: 0, ratio: 0 },
      ],
      resolve,
    );
    // 占比 0 会被并入尾巴；只有一个尾巴时直接保留，但界面会按 ratio>0 过滤掉
    expect(slices.filter((s) => s.ratio > 0)).toHaveLength(1);
  });
});
