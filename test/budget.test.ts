import { describe, expect, it } from 'vitest';

import { dailyBudgetFor, isOverBudget, monthlyBudgetStatus } from '../src/domain/budget';
import { buildMonthCells } from '../src/domain/calendar';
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

describe('预算口径', () => {
  it('优先用每日预算', () => {
    expect(dailyBudgetFor({ daily: 5000, monthly: 300000 }, 30)).toBe(5000);
  });

  it('没设每日预算时用「每月预算 ÷ 当月天数」', () => {
    expect(dailyBudgetFor({ daily: 0, monthly: 300000 }, 30)).toBe(10000);
    expect(dailyBudgetFor({ daily: 0, monthly: 310000 }, 31)).toBe(10000);
  });

  it('两个都没设时返回 null（不做超支标记）', () => {
    expect(dailyBudgetFor({ daily: 0, monthly: 0 }, 30)).toBeNull();
    expect(dailyBudgetFor(null, 30)).toBeNull();
  });

  it('超支判定：大于才算超，等于不算，没有预算永远不算', () => {
    expect(isOverBudget(10001, 10000)).toBe(true);
    expect(isOverBudget(10000, 10000)).toBe(false);
    expect(isOverBudget(99999, null)).toBe(false);
  });

  it('当月预算进度：没设每月预算时为 null', () => {
    expect(monthlyBudgetStatus({ daily: 0, monthly: 300000 }, 120000)).toEqual({
      budget: 300000,
      used: 120000,
      remaining: 180000,
      over: false,
    });
    expect(monthlyBudgetStatus({ daily: 0, monthly: 300000 }, 350000)?.over).toBe(true);
    expect(monthlyBudgetStatus({ daily: 5000, monthly: 0 }, 120000)).toBeNull();
    expect(monthlyBudgetStatus(null, 0)).toBeNull();
  });
});

describe('日历格子：buildMonthCells', () => {
  const txs = [
    tx({ uuid: 'a', type: 'expense', amount: 3000, occurredOn: '2026-12-01' }),
    tx({ uuid: 'b', type: 'income', amount: 10000, occurredOn: '2026-12-01' }),
    tx({ uuid: 'c', type: 'expense', amount: 8000, occurredOn: '2026-12-10' }),
    tx({ uuid: 'd', type: 'transfer', amount: 99999, occurredOn: '2026-12-10' }),
    tx({ uuid: 'e', type: 'expense', amount: 50000, occurredOn: '2026-12-11', deletedAt: 2000 }),
    tx({ uuid: 'f', type: 'expense', amount: 7000, occurredOn: '2026-11-30' }),
  ];

  it('格子数是 7 的倍数，补位格为空', () => {
    const cells = buildMonthCells(txs, '2026-12', null);
    expect(cells.length % 7).toBe(0);
    expect(cells.filter((c) => c.date === null)).toHaveLength(cells.length - 31);
  });

  it('每天的收支分开累计；转账、已删除、其他月份都不计', () => {
    const cells = buildMonthCells(txs, '2026-12', null);
    expect(cells.find((c) => c.date === '2026-12-01')).toMatchObject({
      day: 1,
      income: 10000,
      expense: 3000,
    });
    expect(cells.find((c) => c.date === '2026-12-10')).toMatchObject({ income: 0, expense: 8000 });
    expect(cells.find((c) => c.date === '2026-12-11')?.expense).toBe(0);
    expect(cells.find((c) => c.date === '2026-11-30')).toBeUndefined();
  });

  it('没记账的日子是 0，也不算超支', () => {
    const cells = buildMonthCells(txs, '2026-12', 1000);
    expect(cells.find((c) => c.date === '2026-12-02')).toMatchObject({
      income: 0,
      expense: 0,
      overBudget: false,
    });
  });

  it('只有支出超过当日预算才标超支', () => {
    const cells = buildMonthCells(txs, '2026-12', 5000);
    expect(cells.find((c) => c.date === '2026-12-01')?.overBudget).toBe(false); // 3000 ≤ 5000
    expect(cells.find((c) => c.date === '2026-12-10')?.overBudget).toBe(true); // 8000 > 5000
  });

  it('没设预算时一律不标超支；月份非法返回空数组', () => {
    expect(buildMonthCells(txs, '2026-12', null).some((c) => c.overBudget)).toBe(false);
    expect(buildMonthCells(txs, 'bad', null)).toEqual([]);
  });
});
