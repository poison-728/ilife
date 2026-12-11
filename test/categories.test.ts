import { beforeEach, describe, expect, it } from 'vitest';

import {
  bySubCategory,
  subCategoriesOf,
  topLevelCategories,
  validateCategoryPair,
} from '../src/domain/categories';
import { buildCategorySeeds } from '../src/domain/seed';
import type { Category, Transaction } from '../src/domain/types';

const LEDGER = 'ledger-1';
const NOW = new Date('2026-12-10T08:00:00Z').getTime();

function cat(
  uuid: string,
  name: string,
  parentUuid: string | null,
  kind: Category['kind'] = 'expense',
  sortOrder = 0,
): Category {
  return {
    uuid,
    updatedAt: NOW,
    deletedAt: null,
    ledgerUuid: LEDGER,
    parentUuid,
    name,
    kind,
    icon: '🍜',
    color: '#FFB74D',
    sortOrder,
  };
}

function tx(
  uuid: string,
  amount: number,
  overrides: Partial<Transaction> = {},
): Transaction {
  return {
    uuid,
    updatedAt: NOW,
    deletedAt: null,
    ledgerUuid: LEDGER,
    accountUuid: 'acc-cash',
    toAccountUuid: null,
    categoryUuid: 'cat-food',
    subCategoryUuid: null,
    type: 'expense',
    amount,
    occurredOn: '2026-12-10',
    note: '',
    createdBy: 'member-a',
    updatedBy: 'member-a',
    createdAt: NOW,
    ...overrides,
  };
}

describe('分类层级', () => {
  const categories: Category[] = [
    cat('cat-food', '餐饮', null, 'expense', 0),
    cat('sub-breakfast', '早餐', 'cat-food', 'expense', 0),
    cat('sub-lunch', '午餐', 'cat-food', 'expense', 1),
    cat('sub-dinner', '晚餐', 'cat-food', 'expense', 2),
    cat('cat-fun', '娱乐', null, 'expense', 1),
    cat('cat-salary', '工资', null, 'income', 0),
    cat('sub-base', '基本工资', 'cat-salary', 'income', 0),
  ];

  it('topLevelCategories 只返回顶级分类，按 sortOrder 排序', () => {
    const tops = topLevelCategories(categories, 'expense');
    expect(tops.map((c) => c.uuid)).toEqual(['cat-food', 'cat-fun']);
    expect(tops.every((c) => c.parentUuid === null)).toBe(true);
  });

  it('topLevelCategories 按 kind 过滤', () => {
    expect(topLevelCategories(categories, 'income').map((c) => c.uuid)).toEqual(['cat-salary']);
  });

  it('subCategoriesOf 返回指定父分类下的子分类', () => {
    const subs = subCategoriesOf(categories, 'cat-food');
    expect(subs.map((c) => c.name)).toEqual(['早餐', '午餐', '晚餐']);
  });

  it('subCategoriesOf 对没有子分类的父分类返回空数组', () => {
    expect(subCategoriesOf(categories, 'cat-fun')).toEqual([]);
  });

  it('已删除的分类不出现', () => {
    const withDeleted = [...categories, { ...cat('sub-old', '已删', 'cat-food'), deletedAt: 1 }];
    expect(subCategoriesOf(withDeleted, 'cat-food').map((c) => c.name)).not.toContain('已删');
  });
});

describe('validateCategoryPair：主/子分类一致性', () => {
  const categories: Category[] = [
    cat('cat-food', '餐饮', null),
    cat('sub-breakfast', '早餐', 'cat-food'),
    cat('cat-fun', '娱乐', null),
    cat('sub-game', '游戏', 'cat-fun'),
  ];

  it('不选子分类时合法', () => {
    expect(validateCategoryPair('cat-food', null, categories)).toBeNull();
  });

  it('子分类属于所选主分类时合法', () => {
    expect(validateCategoryPair('cat-food', 'sub-breakfast', categories)).toBeNull();
  });

  it('子分类不属于所选主分类时报错', () => {
    expect(validateCategoryPair('cat-food', 'sub-game', categories)).toMatch(/不属于/);
  });

  it('有子分类但没有主分类时报错', () => {
    expect(validateCategoryPair(null, 'sub-breakfast', categories)).toMatch(/必须指定主分类/);
  });

  it('顶级分类不能当子分类', () => {
    expect(validateCategoryPair('cat-food', 'cat-fun', categories)).toMatch(/顶级分类/);
  });

  it('子分类不存在时报错', () => {
    expect(validateCategoryPair('cat-food', 'nope', categories)).toMatch(/不存在/);
  });

  it('已删除的子分类视为不存在', () => {
    const withDeleted = [
      ...categories,
      { ...cat('sub-gone', '没了', 'cat-food'), deletedAt: 1 },
    ];
    expect(validateCategoryPair('cat-food', 'sub-gone', withDeleted)).toMatch(/不存在/);
  });
});

describe('bySubCategory：下钻统计', () => {
  const txs: Transaction[] = [
    tx('t1', 1000, { categoryUuid: 'cat-food', subCategoryUuid: 'sub-breakfast' }),
    tx('t2', 2000, { categoryUuid: 'cat-food', subCategoryUuid: 'sub-breakfast' }),
    tx('t3', 3000, { categoryUuid: 'cat-food', subCategoryUuid: 'sub-lunch' }),
    tx('t4', 500, { categoryUuid: 'cat-food', subCategoryUuid: null }), // 未选子分类
    tx('t5', 9000, { categoryUuid: 'cat-fun', subCategoryUuid: 'sub-game' }), // 别的父分类
    tx('t6', 1000, { categoryUuid: 'cat-food', subCategoryUuid: 'sub-breakfast', occurredOn: '2026-11-30' }),
  ];

  it('只统计指定主分类，按金额降序；金额相同时按 uuid 升序保证稳定', () => {
    const stats = bySubCategory(txs, 'cat-food', '2026-12');
    // 早餐 1000+2000=3000，午餐 3000，金额相同 → 按 uuid 升序
    expect(stats.map((s) => s.subCategoryUuid)).toEqual(['sub-breakfast', 'sub-lunch', null]);
    expect(stats[0]!.amount).toBe(3000);
    expect(stats[1]!.amount).toBe(3000);
    expect(stats[2]!.amount).toBe(500);
  });

  it('各子分类之和等于该主分类当月总额（未选子分类的也计入）', () => {
    const stats = bySubCategory(txs, 'cat-food', '2026-12');
    const sum = stats.reduce((s, x) => s + x.amount, 0);
    expect(sum).toBe(1000 + 2000 + 3000 + 500);
  });

  it('比例合计为 1', () => {
    const stats = bySubCategory(txs, 'cat-food', '2026-12');
    expect(stats.reduce((s, x) => s + x.ratio, 0)).toBeCloseTo(1, 10);
  });

  it('不限月份时包含其他月份', () => {
    const stats = bySubCategory(txs, 'cat-food', null);
    const breakfast = stats.find((s) => s.subCategoryUuid === 'sub-breakfast')!;
    expect(breakfast.amount).toBe(4000); // 1000+2000+1000
  });

  it('已删除的交易不计入', () => {
    const withDeleted = [...txs, tx('t9', 99999, { deletedAt: 1 })];
    const stats = bySubCategory(withDeleted, 'cat-food', '2026-12');
    expect(stats.reduce((s, x) => s + x.amount, 0)).toBe(6500);
  });

  it('主分类下没有任何交易时返回空数组', () => {
    expect(bySubCategory(txs, 'cat-none', '2026-12')).toEqual([]);
  });
});

describe('buildCategorySeeds：种子数据的父子关系', () => {
  let seeds: ReturnType<typeof buildCategorySeeds>;

  beforeEach(() => {
    seeds = buildCategorySeeds();
  });

  it('每个子分类的父分类都真实存在且是顶级分类', () => {
    const byUuid = new Map(seeds.map((s) => [s.uuid, s]));
    for (const seed of seeds) {
      if (seed.parentUuid === null) continue;
      const parent = byUuid.get(seed.parentUuid);
      expect(parent, `子分类「${seed.name}」的父分类不存在`).toBeDefined();
      expect(parent!.parentUuid).toBeNull(); // 只允许两级
    }
  });

  it('子分类的 kind 继承自父分类', () => {
    const byUuid = new Map(seeds.map((s) => [s.uuid, s]));
    for (const seed of seeds) {
      if (seed.parentUuid === null) continue;
      expect(seed.kind).toBe(byUuid.get(seed.parentUuid)!.kind);
    }
  });

  it('餐饮下有早中晚夜宵', () => {
    const food = seeds.find((s) => s.name === '餐饮' && s.parentUuid === null)!;
    expect(food).toBeDefined();
    const subs = seeds.filter((s) => s.parentUuid === food.uuid).map((s) => s.name);
    expect(subs).toEqual(['早餐', '午餐', '晚餐', '夜宵', '下午茶']);
  });

  it('uuid 互不重复', () => {
    const uuids = seeds.map((s) => s.uuid);
    expect(new Set(uuids).size).toBe(uuids.length);
  });

  it('兜底分类「其他」也有子分类（子标签必选，不能让用户卡住）', () => {
    const other = seeds.find((s) => s.name === '其他' && s.kind === 'expense' && s.parentUuid === null);
    expect(other).toBeDefined();
    const subs = seeds.filter((s) => s.parentUuid === other!.uuid).map((s) => s.name);
    expect(subs).toEqual(['日常杂项', '意外支出', '手续费']);
  });

  it('收入侧的「其他」同样有子分类', () => {
    const other = seeds.find((s) => s.name === '其他' && s.kind === 'income' && s.parentUuid === null);
    expect(other).toBeDefined();
    const subs = seeds.filter((s) => s.parentUuid === other!.uuid).map((s) => s.name);
    expect(subs).toEqual(['兼职', '礼金', '退款']);
  });

  it('每个顶级分类都至少有 2 个子分类', () => {
    // 子标签必选，所以不允许出现「选了主类别却没有子标签可选」的死路
    const tops = seeds.filter((s) => s.parentUuid === null);
    expect(tops.length).toBeGreaterThan(0);
    for (const top of tops) {
      const subs = seeds.filter((s) => s.parentUuid === top.uuid);
      expect(subs.length, `「${top.name}」缺少子分类`).toBeGreaterThanOrEqual(2);
    }
  });
});
