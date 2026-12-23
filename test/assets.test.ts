import { describe, expect, it } from 'vitest';

import { isLiabilityAccount } from '../src/constants/presets';
import { accountBalance, netWorth } from '../src/domain/balance';
import { groupByDay, monthlySummary } from '../src/domain/stats';
import type { Account, Transaction } from '../src/domain/types';

const LEDGER = 'ledger-assets';
const NOW = 1_790_000_000_000;

function account(
  uuid: string,
  type: Account['type'],
  initialBalance: number,
): Account {
  return {
    uuid,
    updatedAt: NOW,
    deletedAt: null,
    ledgerUuid: LEDGER,
    name: uuid,
    type,
    initialBalance,
    sortOrder: 0,
  };
}

function tx(
  uuid: string,
  type: Transaction['type'],
  amount: number,
  accountUuid: string,
  overrides: Partial<Transaction> = {},
): Transaction {
  return {
    uuid,
    updatedAt: NOW,
    deletedAt: null,
    ledgerUuid: LEDGER,
    accountUuid,
    toAccountUuid: null,
    categoryUuid: type === 'transfer' ? null : 'category-1',
    subCategoryUuid: null,
    type,
    amount,
    occurredOn: '2026-12-10',
    note: '',
    createdBy: 'member-a',
    updatedBy: 'member-a',
    createdAt: NOW,
    ...overrides,
  };
}

/**
 * 这组用例直接对 M4 的验收口径建模：
 * 资产页的「资产合计 / 负债合计 / 净资产」必须和逐账户余额手工相加一致。
 */
describe('M4 资产口径：净资产与账户余额', () => {
  const cash = account('现金', 'cash', 100000);
  const bank = account('工资卡', 'bank', 250000);
  const credit = account('信用卡', 'credit', 30000);
  const debt = account('借呗', 'debt', 50000);
  const accounts = [cash, bank, credit, debt];

  const transactions: Transaction[] = [
    tx('salary', 'income', 200000, bank.uuid),
    tx('food', 'expense', 12050, cash.uuid),
    // 资产内部搬家：现金 → 工资卡
    tx('move-to-bank', 'transfer', 50000, cash.uuid, {
      toAccountUuid: bank.uuid,
      occurredOn: '2026-12-11',
    }),
    // 从工资卡还信用卡：资产减少、负债也减少，净资产不变
    tx('repay-card', 'transfer', 30000, bank.uuid, {
      toAccountUuid: credit.uuid,
      occurredOn: '2026-12-12',
    }),
  ];

  it('每个账户的余额由初始余额与交易推导，转账两端都正确变化', () => {
    expect(accountBalance(cash, transactions)).toBe(37950);
    expect(accountBalance(bank, transactions)).toBe(470000);
    expect(accountBalance(credit, transactions)).toBe(0);
    expect(accountBalance(debt, transactions)).toBe(50000);
  });

  it('资产页分组合计与净资产公式一致，等于逐账户手工核算', () => {
    const worth = netWorth(accounts, transactions);

    const assetGroup = accounts.filter((a) => !isLiabilityAccount(a.type));
    const liabilityGroup = accounts.filter((a) => isLiabilityAccount(a.type));
    const manualAssets = assetGroup.reduce((sum, a) => sum + accountBalance(a, transactions), 0);
    const manualLiabilities = liabilityGroup.reduce(
      (sum, a) => sum + accountBalance(a, transactions),
      0,
    );

    expect(assetGroup.map((a) => a.uuid)).toEqual([cash.uuid, bank.uuid]);
    expect(liabilityGroup.map((a) => a.uuid)).toEqual([credit.uuid, debt.uuid]);
    expect(manualAssets).toBe(507950);
    expect(manualLiabilities).toBe(50000);
    expect(worth).toEqual({ assets: 507950, liabilities: 50000, net: 457950 });
    expect(worth.net).toBe(manualAssets - manualLiabilities);
  });

  it('转账不计入收支统计与日合计，但仍改变两端账户余额', () => {
    const summary = monthlySummary(transactions, '2026-12');
    expect(summary).toEqual({
      month: '2026-12',
      income: 200000,
      expense: 12050,
      net: 200000 - 12050,
      count: 2,
    });

    const days = groupByDay(transactions);
    const transferOnlyDay = days.find((d) => d.date === '2026-12-12');
    expect(transferOnlyDay).toBeDefined();
    expect(transferOnlyDay).toMatchObject({ income: 0, expense: 0 });
    expect(transferOnlyDay!.transactions).toHaveLength(1);

    // 两笔转账前后，净资产始终不变（只做资产内部移动或资产→负债的偿还）
    expect(netWorth(accounts, [])).toEqual({ assets: 350000, liabilities: 80000, net: 270000 });
    const afterAll = netWorth(accounts, transactions);
    expect(afterAll.net).toBe(270000 + 200000 - 12050);
    expect(afterAll.net).toBe(netWorth(accounts, transactions.slice(0, 2)).net);
  });
});
