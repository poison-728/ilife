import { createRequire } from 'node:module';

import { beforeEach, describe, expect, it } from 'vitest';

import { accountBalance, netWorth } from '../src/domain/balance';
import { BackupRepository } from '../src/db/backup';
import type { SqliteDriver, SqlParam } from '../src/db/driver';
import { Repositories } from '../src/db/repositories';
import { migrate, SCHEMA_VERSION } from '../src/db/schema';
import { SqliteSyncStore } from '../src/db/syncStore';
import { buildAccountSeeds, buildCategorySeeds } from '../src/domain/seed';
import { parseBackup, serializeBackup } from '../src/domain/export';
import {
  allocateCents,
  buildFamilySplitAccount,
  derivePersonalSplitEntry,
  familySplitAccountUuid,
  familySplitEntryUuid,
  isDerivedSplitTransaction,
  isFamilySplitAccount,
  isValidSplitPayer,
  isValidSplitShares,
  mapSplitCategoriesToPersonal,
  parseSplitShares,
  serializeSplitShares,
  splitBySelfPercent,
  splitEqually,
} from '../src/domain/split';
import { byCategory, monthlySummary } from '../src/domain/stats';
import type { Account, Category, LedgerType, Transaction } from '../src/domain/types';

const nodeRequire = createRequire(import.meta.url);
const { DatabaseSync } = nodeRequire('node:sqlite') as typeof import('node:sqlite');

/** 用真实 SQLite 跑分摊派生、同步与备份的 SQL（与 db.test.ts 的测试驱动同一口径） */
class NodeSqliteDriver implements SqliteDriver {
  private readonly db = new DatabaseSync(':memory:');
  private depth = 0;

  exec(sql: string): void {
    this.db.exec(sql);
  }

  run(sql: string, params: readonly SqlParam[] = []): void {
    this.db.prepare(sql).run(...(params as SqlParam[]));
  }

  get<T = Record<string, unknown>>(sql: string, params: readonly SqlParam[] = []): T | null {
    const row = this.db.prepare(sql).get(...(params as SqlParam[]));
    return (row as T | undefined) ?? null;
  }

  all<T = Record<string, unknown>>(sql: string, params: readonly SqlParam[] = []): T[] {
    return this.db.prepare(sql).all(...(params as SqlParam[])) as T[];
  }

  transaction<T>(fn: () => T): T {
    if (this.depth > 0) {
      this.depth += 1;
      try {
        return fn();
      } finally {
        this.depth -= 1;
      }
    }
    this.depth += 1;
    this.db.exec('BEGIN');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    } finally {
      this.depth -= 1;
    }
  }
}

const LEDGER_A = 'ledger-personal-a';
const LEDGER_B = 'ledger-personal-b';
const LEDGER_F = 'ledger-family';
const MEMBER_A = 'member-a';
const MEMBER_B = 'member-b';
const NOW = 1_790_000_000_000;
const DAY = '2026-12-23';

let db: NodeSqliteDriver;
let repo: Repositories;

interface SeededLedger {
  cash: Account;
  food: Category;
  lunch: Category;
}

interface World {
  a: SeededLedger;
  b: SeededLedger;
  family: SeededLedger;
}

function seedLedger(uuid: string, type: LedgerType, ownerMemberId: string | null): SeededLedger {
  repo.saveLedger({
    uuid,
    updatedAt: NOW,
    deletedAt: null,
    type,
    ownerMemberId,
    name: type === 'family' ? '我们家' : uuid,
    currency: 'CNY',
  });

  for (const seed of buildCategorySeeds()) {
    repo.saveCategory({ ...seed, ledgerUuid: uuid, updatedAt: NOW, deletedAt: null });
  }
  const accountSeeds = buildAccountSeeds();
  for (const seed of accountSeeds) {
    repo.saveAccount({ ...seed, ledgerUuid: uuid, updatedAt: NOW, deletedAt: null });
  }

  const categories = repo.listCategories(uuid);
  const food = categories.find(
    (category) =>
      category.parentUuid === null && category.kind === 'expense' && category.name === '餐饮',
  );
  const lunch = categories.find(
    (category) => category.parentUuid === food?.uuid && category.name === '午餐',
  );
  const cash = repo.listAccounts(uuid)[0];
  if (food === undefined || lunch === undefined || cash === undefined) {
    throw new Error('默认分类或账户没有播种成功');
  }
  return { cash, food, lunch };
}

function seedWorld(): World {
  return {
    a: seedLedger(LEDGER_A, 'personal', MEMBER_A),
    b: seedLedger(LEDGER_B, 'personal', MEMBER_B),
    family: seedLedger(LEDGER_F, 'family', null),
  };
}

function makeSource(world: World, overrides: Partial<Transaction> = {}): Transaction {
  const shares = splitEqually(9999, [MEMBER_A, MEMBER_B]);
  if (shares === null) throw new Error('平分 9999 分不应失败');
  return {
    uuid: 'tx-dinner',
    updatedAt: NOW,
    deletedAt: null,
    ledgerUuid: LEDGER_F,
    accountUuid: world.family.cash.uuid,
    toAccountUuid: null,
    categoryUuid: world.family.food.uuid,
    subCategoryUuid: world.family.lunch.uuid,
    type: 'expense',
    amount: 9999,
    occurredOn: DAY,
    note: '晚饭',
    createdBy: MEMBER_A,
    updatedBy: MEMBER_A,
    createdAt: NOW,
    paidByMemberId: MEMBER_B,
    splitShares: shares,
    ...overrides,
  };
}

function makeOwnExpense(world: World, uuid: string, amount: number): Transaction {
  return {
    uuid,
    updatedAt: NOW,
    deletedAt: null,
    ledgerUuid: LEDGER_A,
    accountUuid: world.a.cash.uuid,
    toAccountUuid: null,
    categoryUuid: world.a.food.uuid,
    subCategoryUuid: world.a.lunch.uuid,
    type: 'expense',
    amount,
    occurredOn: DAY,
    note: '自己的午饭',
    createdBy: MEMBER_A,
    updatedBy: MEMBER_A,
    createdAt: NOW,
    paidByMemberId: null,
    splitShares: null,
  };
}

function saveScenario(): { world: World; source: Transaction } {
  const world = seedWorld();
  repo.saveTransaction(makeOwnExpense(world, 'tx-own', 2000));
  const source = makeSource(world);
  repo.saveTransaction(source);
  return { world, source };
}

function derivedOf(txs: readonly Transaction[]): Transaction[] {
  return txs.filter((tx) => isDerivedSplitTransaction(tx));
}

beforeEach(() => {
  db = new NodeSqliteDriver();
  migrate(db);
  repo = new Repositories(db);
});

describe('家庭 AA 分摊纯函数', () => {
  it('平分也按整数分归零：1 分钱不会丢也不会变成小数', () => {
    expect(splitEqually(100, [MEMBER_A, MEMBER_B, MEMBER_B])).toBeNull();
    expect(splitEqually(101, [MEMBER_A, MEMBER_B])).toEqual([
      { memberId: MEMBER_A, amount: 51 },
      { memberId: MEMBER_B, amount: 50 },
    ]);
    expect(splitEqually(1, [MEMBER_A, MEMBER_B])).toEqual([
      { memberId: MEMBER_A, amount: 1 },
      { memberId: MEMBER_B, amount: 0 },
    ]);
    expect(splitEqually(0, [MEMBER_A, MEMBER_B])).toBeNull();
    expect(allocateCents(100, [{ memberId: MEMBER_A, weight: -1 }, { memberId: MEMBER_B, weight: 1 }])).toBeNull();
    expect(allocateCents(100, [{ memberId: MEMBER_A, weight: 0 }, { memberId: MEMBER_B, weight: 0 }])).toBeNull();
  });

  it('支持 0% / 100% 全承担，也支持任意整数百分比', () => {
    expect(splitBySelfPercent(9999, MEMBER_A, MEMBER_B, 100)).toEqual([
      { memberId: MEMBER_A, amount: 9999 },
      { memberId: MEMBER_B, amount: 0 },
    ]);
    expect(splitBySelfPercent(5000, MEMBER_A, MEMBER_B, 0)).toEqual([
      { memberId: MEMBER_A, amount: 0 },
      { memberId: MEMBER_B, amount: 5000 },
    ]);
    expect(splitBySelfPercent(999, MEMBER_A, MEMBER_B, 33)).toEqual([
      { memberId: MEMBER_A, amount: 330 },
      { memberId: MEMBER_B, amount: 669 },
    ]);
    expect(splitBySelfPercent(1000, MEMBER_A, MEMBER_A, 50)).toBeNull();
    expect(splitBySelfPercent(1000, MEMBER_A, MEMBER_B, 101)).toBeNull();
  });

  it('校验份额、付款人与 JSON 解析，坏数据当作未分摊', () => {
    const shares = [
      { memberId: MEMBER_A, amount: 5000 },
      { memberId: MEMBER_B, amount: 4999 },
    ];
    expect(isValidSplitShares(9999, shares)).toBe(true);
    expect(isValidSplitShares(10000, shares)).toBe(false);
    expect(isValidSplitShares(1000, [{ memberId: MEMBER_A, amount: 1000.5 }])).toBe(false);
    expect(isValidSplitShares(1000, [{ memberId: MEMBER_A, amount: -1 }, { memberId: MEMBER_A, amount: 1001 }])).toBe(false);
    expect(isValidSplitPayer(shares, MEMBER_A)).toBe(true);
    expect(isValidSplitPayer(shares, 'stranger')).toBe(false);
    expect(isValidSplitPayer(shares, null)).toBe(false);

    expect(parseSplitShares(serializeSplitShares(shares))).toEqual(shares);
    expect(serializeSplitShares([])).toBeNull();
    expect(parseSplitShares('{"not":"an array"}')).toBeNull();
    expect(parseSplitShares('[{"memberId":"a","amount":-1}]')).toBeNull();
    expect(parseSplitShares('not json')).toBeNull();
  });

  it('分类映射优先同 uuid，否则按家庭→个人的同名父子路径', () => {
    const world = seedWorld();
    const familyCategories = repo.listCategories(LEDGER_F);
    const personalCategories = repo.listCategories(LEDGER_A);
    const mapped = mapSplitCategoriesToPersonal(
      world.family.food.uuid,
      world.family.lunch.uuid,
      familyCategories,
      personalCategories,
    );
    expect(mapped).toEqual({ categoryUuid: world.a.food.uuid, subCategoryUuid: world.a.lunch.uuid });
    expect(mapped.categoryUuid).not.toBe(world.family.food.uuid);

    // 个人账本没有对应自定义分类：不伪造、不硬塞家庭 uuids
    const custom: Category = {
      uuid: 'family-custom',
      ledgerUuid: LEDGER_F,
      parentUuid: null,
      name: '只有家庭账本有的分类',
      kind: 'expense',
      icon: '✨',
      color: '#000000',
      sortOrder: 999,
      updatedAt: NOW,
      deletedAt: null,
    };
    repo.saveCategory(custom);
    expect(
      mapSplitCategoriesToPersonal(
        'family-custom',
        null,
        [...familyCategories, custom],
        personalCategories,
      ),
    ).toEqual({ categoryUuid: null, subCategoryUuid: null });
  });
});

describe('家庭 AA 分摊 → 个人账本（真实 SQLite）', () => {
  it('家庭源只记一次全额；两人各自看到自己的份额，分类映射到各自账本', () => {
    const { world, source } = saveScenario();

    const familyTxs = repo.listTransactions(LEDGER_F);
    expect(familyTxs).toHaveLength(1);
    expect(familyTxs[0]).toMatchObject({
      uuid: source.uuid,
      amount: 9999,
      createdBy: MEMBER_A,
      paidByMemberId: MEMBER_B,
      splitShares: [
        { memberId: MEMBER_A, amount: 5000 },
        { memberId: MEMBER_B, amount: 4999 },
      ],
    });
    expect(familyTxs[0]!.derivedFromTransactionUuid).toBeUndefined();
    expect(derivedOf(familyTxs)).toEqual([]);

    const txsA = repo.listTransactions(LEDGER_A);
    const derivedA = derivedOf(txsA);
    expect(derivedA).toHaveLength(1);
    expect(derivedA[0]).toMatchObject({
      uuid: familySplitEntryUuid(source.uuid),
      ledgerUuid: LEDGER_A,
      accountUuid: familySplitAccountUuid(LEDGER_A),
      type: 'expense',
      amount: 5000,
      occurredOn: DAY,
      note: '晚饭 · 家庭分摊',
      createdBy: MEMBER_A,
      updatedBy: MEMBER_A,
      createdAt: NOW,
      updatedAt: NOW,
      paidByMemberId: null,
      splitShares: null,
      derivedFromTransactionUuid: source.uuid,
    });
    expect(derivedA[0]!.categoryUuid).toBe(world.a.food.uuid);
    expect(derivedA[0]!.subCategoryUuid).toBe(world.a.lunch.uuid);
    expect(repo.listCategories(LEDGER_A).some((c) => c.uuid === derivedA[0]!.categoryUuid)).toBe(true);

    const txsB = repo.listTransactions(LEDGER_B);
    const derivedB = derivedOf(txsB);
    expect(derivedB).toHaveLength(1);
    expect(derivedB[0]).toMatchObject({
      uuid: familySplitEntryUuid(source.uuid),
      ledgerUuid: LEDGER_B,
      accountUuid: familySplitAccountUuid(LEDGER_B),
      amount: 4999,
      createdBy: MEMBER_A,
    });
    expect(derivedB[0]!.categoryUuid).toBe(world.b.food.uuid);
    expect(derivedB[0]!.subCategoryUuid).toBe(world.b.lunch.uuid);

    // 自己的 2000 分 + 家庭承担的 5000 分；家庭账本只算一次 9999 分
    expect(monthlySummary(txsA, '2026-12')).toMatchObject({ expense: 7000, income: 0, count: 2 });
    expect(monthlySummary(txsB, '2026-12')).toMatchObject({ expense: 4999, count: 1 });
    expect(monthlySummary(familyTxs, '2026-12')).toMatchObject({ expense: 9999, count: 1 });
    expect(byCategory(txsA, 'expense', '2026-12')).toEqual([
      { categoryUuid: world.a.food.uuid, amount: 7000, count: 2, ratio: 1 },
    ]);
    expect(byCategory(txsB, 'expense', '2026-12')).toEqual([
      { categoryUuid: world.b.food.uuid, amount: 4999, count: 1, ratio: 1 },
    ]);

    // 虚拟「家庭分摊」只出现在个人账本的读取结果里，是负债，额度等于自己承担的份额
    const virtualA = repo.listAccounts(LEDGER_A).find(isFamilySplitAccount);
    const virtualB = repo.listAccounts(LEDGER_B).find(isFamilySplitAccount);
    expect(virtualA).toMatchObject({
      uuid: familySplitAccountUuid(LEDGER_A),
      ledgerUuid: LEDGER_A,
      name: '家庭分摊',
      type: 'debt',
      initialBalance: 0,
    });
    expect(virtualB?.uuid).toBe(familySplitAccountUuid(LEDGER_B));
    expect(accountBalance(virtualA!, txsA)).toBe(5000);
    expect(accountBalance(virtualB!, txsB)).toBe(4999);
    expect(repo.listAccounts(LEDGER_F).some(isFamilySplitAccount)).toBe(false);
    const net = netWorth(repo.listAccounts(LEDGER_A), txsA);
    expect(net.liabilities).toBe(5000);
  });

  it('源支出软删除后，两人的派生份额与虚拟账户一起消失，源记录仍在库里', () => {
    const { world, source } = saveScenario();
    expect(derivedOf(repo.listTransactions(LEDGER_A))).toHaveLength(1);
    expect(derivedOf(repo.listTransactions(LEDGER_B))).toHaveLength(1);

    repo.softDeleteTransaction(source.uuid, NOW + 1, MEMBER_A);
    expect(repo.getTransaction(source.uuid)).toMatchObject({
      uuid: source.uuid,
      deletedAt: NOW + 1,
      splitShares: source.splitShares,
    });
    const raw = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM transactions WHERE uuid = ?', [
      source.uuid,
    ]);
    expect(raw?.n).toBe(1);

    expect(derivedOf(repo.listTransactions(LEDGER_A))).toEqual([]);
    expect(derivedOf(repo.listTransactions(LEDGER_B))).toEqual([]);
    expect(repo.listTransactions(LEDGER_A).map((tx) => tx.uuid)).toEqual(['tx-own']);
    expect(monthlySummary(repo.listTransactions(LEDGER_A), '2026-12')).toMatchObject({
      expense: 2000,
      count: 1,
    });
    expect(repo.listAccounts(LEDGER_A).some(isFamilySplitAccount)).toBe(false);
    expect(repo.listAccounts(LEDGER_B).some(isFamilySplitAccount)).toBe(false);
    expect(world.a.food.kind).toBe('expense');
  });

  it('份额为 0 的成员不生成记录；取消分摊会清空两列并撤回所有派生', () => {
    const world = seedWorld();
    const shares = splitBySelfPercent(5000, MEMBER_A, MEMBER_B, 0);
    if (shares === null) throw new Error('0% 分摊不应失败');
    const source = makeSource(world, {
      uuid: 'tx-paid-for-other',
      amount: 5000,
      splitShares: shares,
      paidByMemberId: MEMBER_B,
    });
    repo.saveTransaction(source);

    expect(derivedOf(repo.listTransactions(LEDGER_A))).toEqual([]);
    expect(repo.listAccounts(LEDGER_A).some(isFamilySplitAccount)).toBe(false);
    expect(derivedOf(repo.listTransactions(LEDGER_B))[0]).toMatchObject({ amount: 5000 });

    repo.saveTransaction({
      ...source,
      splitShares: null,
      paidByMemberId: null,
      updatedAt: NOW + 5,
      updatedBy: MEMBER_A,
    });
    const updated = repo.getTransaction(source.uuid);
    expect(updated?.splitShares).toBeNull();
    expect(updated?.paidByMemberId).toBeNull();
    expect(derivedOf(repo.listTransactions(LEDGER_B))).toEqual([]);
    expect(repo.listAccounts(LEDGER_B).some(isFamilySplitAccount)).toBe(false);
    expect(repo.listTransactions(LEDGER_F)[0]!.splitShares).toBeNull();
  });

  it('非法分摊写不进去；派生条目不能当普通交易保存或单独删除', () => {
    const world = seedWorld();
    const source = makeSource(world);
    expect(() => repo.saveTransaction({ ...source, amount: 10000 })).toThrow('家庭分摊数据无效');
    expect(() => repo.saveTransaction({ ...source, type: 'income' })).toThrow('家庭分摊数据无效');
    expect(() => repo.saveTransaction({ ...source, paidByMemberId: 'stranger' })).toThrow(
      '家庭分摊数据无效',
    );

    const fakeDerived = derivePersonalSplitEntry(source, LEDGER_A, MEMBER_A);
    expect(fakeDerived).not.toBeNull();
    expect(() => repo.saveTransaction(fakeDerived!)).toThrow('派生记录');
    repo.softDeleteTransaction(fakeDerived!.uuid, NOW, MEMBER_A);
    const raw = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM transactions WHERE uuid = ?', [
      fakeDerived!.uuid,
    ]);
    expect(raw?.n).toBe(0);
    expect(repo.getTransaction(fakeDerived!.uuid)).toBeNull();
    expect(repo.listTransactions(LEDGER_F)).toEqual([]);
    expect(repo.listTransactions(LEDGER_A)).toEqual([]);
  });
});

describe('家庭 AA 分摊的同步与备份', () => {
  it('同步读回的整行包含付款人与分摊 JSON，upsert 到另一库仍保留', async () => {
    const { source } = saveScenario();
    const store = new SqliteSyncStore(db);
    const rows = await store.readAll('transactions');
    const remote = rows.find((row) => row.uuid === source.uuid) as Transaction | undefined;
    expect(remote).toBeDefined();
    expect(remote?.paidByMemberId).toBe(MEMBER_B);
    expect(remote?.splitShares).toEqual(source.splitShares);

    const db2 = new NodeSqliteDriver();
    migrate(db2);
    const store2 = new SqliteSyncStore(db2);
    await store2.upsertMany('transactions', rows);
    const roundTrip = (await store2.readAll('transactions')).find(
      (row) => row.uuid === source.uuid,
    ) as Transaction | undefined;
    expect(roundTrip?.paidByMemberId).toBe(MEMBER_B);
    expect(roundTrip?.splitShares).toEqual(source.splitShares);
  });

  it('旧版 App 上传缺少分摊字段的交易不清空已存分摊；显式清空仍生效', async () => {
    const { source } = saveScenario();
    const store = new SqliteSyncStore(db);
    const saved = (await store.readAll('transactions')).find(
      (row) => row.uuid === source.uuid,
    ) as Transaction;
    const legacy: Record<string, unknown> = { ...saved };
    delete legacy.paidByMemberId;
    delete legacy.splitShares;

    // 模拟旧版客户端从自己的文件回传：同 uuid、同时间戳，但没有新字段。
    await store.upsertMany('transactions', [legacy as unknown as Transaction]);
    const preserved = repo.getTransaction(source.uuid);
    expect(preserved?.paidByMemberId).toBe(MEMBER_B);
    expect(preserved?.splitShares).toEqual(source.splitShares);
    expect(derivedOf(repo.listTransactions(LEDGER_A))).toHaveLength(1);

    // 新版主动取消分摊会显式带 null，这时必须清除，而不是被兼容逻辑挡住。
    await store.upsertMany('transactions', [
      { ...source, updatedAt: NOW + 1, paidByMemberId: null, splitShares: null } as Transaction,
    ]);
    const cleared = repo.getTransaction(source.uuid);
    expect(cleared?.paidByMemberId).toBeNull();
    expect(cleared?.splitShares).toBeNull();
    expect(derivedOf(repo.listTransactions(LEDGER_A))).toEqual([]);
  });

  it('JSON 备份恢复后仍能还原家庭源分摊与两位成员的派生账目', () => {
    const { world, source } = saveScenario();
    const raw = serializeBackup(new BackupRepository(db).exportAll(NOW + 100, SCHEMA_VERSION));
    const restoredDb = new NodeSqliteDriver();
    migrate(restoredDb);
    const result = new BackupRepository(restoredDb).restore(parseBackup(raw), SCHEMA_VERSION);
    expect(result.ledgers).toBe(3);

    const restored = new Repositories(restoredDb);
    expect(restored.getTransaction(source.uuid)).toMatchObject({
      amount: 9999,
      paidByMemberId: MEMBER_B,
      splitShares: source.splitShares,
    });
    const derivedA = derivedOf(restored.listTransactions(LEDGER_A));
    const derivedB = derivedOf(restored.listTransactions(LEDGER_B));
    expect(derivedA).toHaveLength(1);
    expect(derivedB).toHaveLength(1);
    expect(derivedA[0]).toMatchObject({
      amount: 5000,
      categoryUuid: world.a.food.uuid,
      subCategoryUuid: world.a.lunch.uuid,
    });
    expect(derivedB[0]).toMatchObject({
      amount: 4999,
      categoryUuid: world.b.food.uuid,
      subCategoryUuid: world.b.lunch.uuid,
    });
    expect(restored.listAccounts(LEDGER_A).some(isFamilySplitAccount)).toBe(true);
    expect(buildFamilySplitAccount(LEDGER_A).type).toBe('debt');
  });
});
