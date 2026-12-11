import { describe, expect, it } from 'vitest';

import { searchTransactions } from '../src/domain/search';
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

const names = new Map([
  ['food', '餐饮'],
  ['breakfast', '早餐'],
  ['traffic', '交通'],
  ['salary', '工资'],
]);

/** 界面里的取法：主分类名、子分类名、备注 */
const textsOf = (t: Transaction): string[] => [
  t.categoryUuid === null ? '' : (names.get(t.categoryUuid) ?? ''),
  t.subCategoryUuid === null ? '' : (names.get(t.subCategoryUuid) ?? ''),
  t.note,
];

const txs = [
  tx({ uuid: 'a', categoryUuid: 'food', subCategoryUuid: 'breakfast', note: '豆浆油条', occurredOn: '2026-12-10', createdAt: 2 }),
  tx({ uuid: 'b', categoryUuid: 'traffic', note: '打车回家', occurredOn: '2026-12-10', createdAt: 1 }),
  tx({ uuid: 'c', categoryUuid: 'food', subCategoryUuid: 'breakfast', note: '', occurredOn: '2026-11-01', createdAt: 3 }),
  tx({ uuid: 'd', categoryUuid: 'salary', note: 'December Salary', occurredOn: '2026-10-01', createdAt: 4 }),
  tx({ uuid: 'e', categoryUuid: 'food', note: '已删除的餐饮', occurredOn: '2026-09-01', deletedAt: 1 }),
];

describe('账单搜索：searchTransactions', () => {
  it('按主分类名匹配', () => {
    expect(searchTransactions(txs, '餐饮', textsOf).map((t) => t.uuid)).toEqual(['a', 'c']);
  });

  it('按子分类名匹配', () => {
    expect(searchTransactions(txs, '早餐', textsOf).map((t) => t.uuid)).toEqual(['a', 'c']);
  });

  it('按备注匹配', () => {
    expect(searchTransactions(txs, '打车', textsOf).map((t) => t.uuid)).toEqual(['b']);
  });

  it('大小写不敏感', () => {
    expect(searchTransactions(txs, 'salary', textsOf).map((t) => t.uuid)).toEqual(['d']);
    expect(searchTransactions(txs, 'DECEMBER', textsOf).map((t) => t.uuid)).toEqual(['d']);
  });

  it('跨月份搜索；同日按创建时间降序', () => {
    const withSameDay = [
      ...txs,
      tx({ uuid: 'f', categoryUuid: 'traffic', note: '餐饮报销', occurredOn: '2026-12-10', createdAt: 5 }),
    ];
    expect(searchTransactions(withSameDay, '餐', textsOf).map((t) => t.uuid)).toEqual(['f', 'a', 'c']);
  });

  it('已删除的不出现', () => {
    expect(searchTransactions(txs, '已删除', textsOf)).toEqual([]);
  });

  it('关键词为空或只有空格时返回空数组', () => {
    expect(searchTransactions(txs, '', textsOf)).toEqual([]);
    expect(searchTransactions(txs, '   ', textsOf)).toEqual([]);
  });
});
