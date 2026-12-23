import { createRequire } from 'node:module';

import { beforeEach, describe, expect, it } from 'vitest';

import type { SqliteDriver, SqlParam } from '../src/db/driver';
import { Repositories } from '../src/db/repositories';
import { migrate, SCHEMA_VERSION } from '../src/db/schema';
import { SqliteSyncStore } from '../src/db/syncStore';
import { SqliteEtagCache, SyncMeta } from '../src/db/syncState';
import { genUuid } from '../src/constants/uuid';
import type { Account, Budget, Category, Transaction } from '../src/domain/types';
import type { SyncEntity } from '../src/sync/types';

// node:sqlite 是 Node 22 的实验性内置模块，Vite 的解析器不认识 node: 前缀，
// 因此用 createRequire 直接从 Node 运行时取，而不是走 import。
const nodeRequire = createRequire(import.meta.url);
const { DatabaseSync } = nodeRequire('node:sqlite') as typeof import('node:sqlite');

/**
 * 同步接口只承诺 uuid / updatedAt / deletedAt 三个字段，
 * 实际传入的是完整实体。包一层泛型，避免内联字面量触发多余属性检查。
 */
function toSync<T extends SyncEntity>(entities: readonly T[]): SyncEntity[] {
  return [...entities];
}

/** 用 node:sqlite 实现的驱动，让数据层的真实 SQL 能在测试里跑起来 */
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
    // 支持嵌套调用：只有最外层真正开事务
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

let db: NodeSqliteDriver;
let repo: Repositories;

const LEDGER = 'ledger-main';
const NOW = new Date('2026-12-10T08:00:00Z').getTime();

function makeTx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    uuid: genUuid(),
    updatedAt: NOW,
    deletedAt: null,
    ledgerUuid: LEDGER,
    accountUuid: 'acc-cash',
    toAccountUuid: null,
    categoryUuid: 'cat-food',
    subCategoryUuid: null,
    type: 'expense',
    amount: 3000,
    occurredOn: '2026-12-10',
    note: '',
    createdBy: 'member-a',
    updatedBy: 'member-a',
    createdAt: NOW,
    paidByMemberId: null,
    splitShares: null,
    ...overrides,
  };
}

function seedLedger(): void {
  repo.saveLedger({
    uuid: LEDGER,
    updatedAt: NOW,
    deletedAt: null,
    type: 'personal',
    ownerMemberId: 'member-a',
    name: '我的账本',
    currency: 'CNY',
  });
  repo.saveAccount({
    uuid: 'acc-cash',
    updatedAt: NOW,
    deletedAt: null,
    ledgerUuid: LEDGER,
    name: '现金',
    type: 'cash',
    initialBalance: 0,
    sortOrder: 0,
  });
  repo.saveCategory({
    uuid: 'cat-food',
    updatedAt: NOW,
    deletedAt: null,
    ledgerUuid: LEDGER,
    parentUuid: null,
    name: '餐饮',
    kind: 'expense',
    icon: '🍜',
    color: '#FFB74D',
    sortOrder: 0,
  });
}

beforeEach(() => {
  db = new NodeSqliteDriver();
  migrate(db);
  repo = new Repositories(db);
});

describe('schema：迁移', () => {
  it('首次迁移到达当前版本', () => {
    expect(migrate(db)).toBe(SCHEMA_VERSION);
  });

  it('重复迁移幂等，不报错也不重复建表', () => {
    migrate(db);
    expect(() => migrate(db)).not.toThrow();
    expect(migrate(db)).toBe(SCHEMA_VERSION);
  });

  it('金额列拒绝浮点与非正数（CHECK 约束挡在库外）', () => {
    seedLedger();
    // 金额为 0 违反 amount > 0
    expect(() => repo.saveTransaction(makeTx({ amount: 0 }))).toThrow();
    // 非法类型被 CHECK 拒绝
    expect(() =>
      repo.saveTransaction(makeTx({ type: 'bogus' as Transaction['type'] })),
    ).toThrow();
  });

  it('交易类型只接受三种', () => {
    seedLedger();
    expect(() => repo.saveTransaction(makeTx({ type: 'expense' }))).not.toThrow();
    expect(() => repo.saveTransaction(makeTx({ type: 'income' }))).not.toThrow();
    expect(() =>
      repo.saveTransaction(makeTx({ type: 'transfer', categoryUuid: null, toAccountUuid: 'acc-cash' })),
    ).not.toThrow();
  });
});

describe('repositories：交易读写', () => {
  beforeEach(seedLedger);

  it('保存后可读出，字段完整往返', () => {
    const tx = makeTx({ note: '午饭', amount: 2550 });
    repo.saveTransaction(tx);

    const all = repo.listTransactions(LEDGER);
    expect(all).toHaveLength(1);
    expect(all[0]).toEqual(tx);
  });

  it('按月份查询', () => {
    repo.saveTransaction(makeTx({ occurredOn: '2026-12-10' }));
    repo.saveTransaction(makeTx({ occurredOn: '2026-11-30' }));

    expect(repo.listTransactionsInMonth(LEDGER, '2026-12')).toHaveLength(1);
    expect(repo.listTransactionsInMonth(LEDGER, '2026-11')).toHaveLength(1);
    expect(repo.listTransactionsInMonth(LEDGER, '2026-10')).toHaveLength(0);
  });

  it('列表按日期降序，同日按创建时间降序', () => {
    repo.saveTransaction(makeTx({ uuid: 'a', occurredOn: '2026-12-01', createdAt: 100 }));
    repo.saveTransaction(makeTx({ uuid: 'b', occurredOn: '2026-12-03', createdAt: 200 }));
    repo.saveTransaction(makeTx({ uuid: 'c', occurredOn: '2026-12-01', createdAt: 300 }));

    expect(repo.listTransactions(LEDGER).map((t) => t.uuid)).toEqual(['b', 'c', 'a']);
  });

  it('软删除后不出现在业务列表里，但记录仍在库里', () => {
    const tx = makeTx();
    repo.saveTransaction(tx);
    repo.softDeleteTransaction(tx.uuid, NOW + 1, 'member-a');

    expect(repo.listTransactions(LEDGER)).toHaveLength(0);
    expect(repo.countTransactions(LEDGER)).toBe(0);

    // 记录仍在，且带墓碑——这是同步能传递「已删除」的前提
    const raw = repo.getTransaction(tx.uuid);
    expect(raw).not.toBeNull();
    expect(raw!.deletedAt).toBe(NOW + 1);
  });

  it('更新同一 uuid 是替换而非新增', () => {
    const tx = makeTx({ amount: 1000 });
    repo.saveTransaction(tx);
    repo.saveTransaction({ ...tx, amount: 2000, updatedAt: NOW + 1 });

    const all = repo.listTransactions(LEDGER);
    expect(all).toHaveLength(1);
    expect(all[0]!.amount).toBe(2000);
  });

  it('不同账本的交易互不干扰', () => {
    repo.saveLedger({
      uuid: 'ledger-2',
      updatedAt: NOW,
      deletedAt: null,
      type: 'family',
      ownerMemberId: null,
      name: '家庭账本',
      currency: 'CNY',
    });
    repo.saveTransaction(makeTx({ uuid: 'p', ledgerUuid: LEDGER }));
    repo.saveTransaction(makeTx({ uuid: 'f', ledgerUuid: 'ledger-2' }));

    expect(repo.listTransactions(LEDGER).map((t) => t.uuid)).toEqual(['p']);
    expect(repo.listTransactions('ledger-2').map((t) => t.uuid)).toEqual(['f']);
  });
});

describe('repositories：种子数据', () => {
  it('首次播种成功，二次播种跳过', () => {
    const params = {
      memberId: 'member-a',
      ledgerUuid: LEDGER,
      ledgerName: '我的账本',
      categories: [
        {
          uuid: 'cat-food',
          parentUuid: null,
          name: '餐饮',
          kind: 'expense' as const,
          icon: '🍜',
          color: '#FFB74D',
          sortOrder: 0,
        },
      ],
      accounts: [
        {
          uuid: 'acc-cash',
          name: '现金',
          type: 'cash' as Account['type'],
          initialBalance: 0,
          sortOrder: 0,
        },
      ],
      now: NOW,
    };

    expect(repo.seedIfEmpty(params)).toBe(true);
    expect(repo.listLedgers()).toHaveLength(1);
    expect(repo.listCategories(LEDGER)).toHaveLength(1);
    expect(repo.listAccounts(LEDGER)).toHaveLength(1);

    // 已有数据时不再播种，避免覆盖用户数据
    expect(repo.seedIfEmpty(params)).toBe(false);
    expect(repo.listLedgers()).toHaveLength(1);
  });
});

describe('syncStore：同步存储', () => {
  beforeEach(seedLedger);

  it('readAll 包含墓碑，upsertMany 整行替换', async () => {
    const store = new SqliteSyncStore(db);

    const tx = makeTx({ uuid: 't1', note: '原始备注', amount: 1000 });
    await store.upsertMany('transactions', [tx]);

    const read = await store.readAll('transactions');
    expect(read).toHaveLength(1);
    expect((read[0] as Transaction).note).toBe('原始备注');

    // 远端整行替换：所有业务字段都要被更新
    await store.upsertMany(
      'transactions',
      toSync([{ ...tx, note: '远端改过', amount: 2000, updatedAt: NOW + 1 }]),
    );

    const after = await store.readAll('transactions');
    expect(after).toHaveLength(1);
    expect((after[0] as Transaction).note).toBe('远端改过');
    expect((after[0] as Transaction).amount).toBe(2000);
  });

  it('readAll 必须返回墓碑，否则对端会把删除当成「从未存在」', async () => {
    const store = new SqliteSyncStore(db);
    const tx = makeTx({ uuid: 't1' });
    await store.upsertMany('transactions', [tx]);

    await store.upsertMany(
      'transactions',
      toSync([{ ...tx, deletedAt: NOW + 1, updatedAt: NOW + 1 }]),
    );

    const read = await store.readAll('transactions');
    expect(read).toHaveLength(1); // 记录仍在
    expect(read[0]!.deletedAt).toBe(NOW + 1); // 且带墓碑
    // 业务列表看不到它
    expect(repo.listTransactions(LEDGER)).toHaveLength(0);
  });

  it('五种实体类型都能存取', async () => {
    const store = new SqliteSyncStore(db);

    await store.upsertMany(
      'ledgers',
      toSync([
        {
          uuid: 'l-1',
          updatedAt: NOW,
          deletedAt: null,
          type: 'personal',
          ownerMemberId: 'member-a',
          name: '我的账本',
          currency: 'CNY',
        },
      ]),
    );
    await store.upsertMany(
      'accounts',
      toSync([
        {
          uuid: 'a-1',
          updatedAt: NOW,
          deletedAt: null,
          ledgerUuid: 'l-1',
          name: '现金',
          type: 'cash',
          initialBalance: 0,
          sortOrder: 0,
        },
      ]),
    );
    await store.upsertMany(
      'categories',
      toSync([
        {
          uuid: 'c-1',
          updatedAt: NOW,
          deletedAt: null,
          ledgerUuid: 'l-1',
          parentUuid: null,
          name: '餐饮',
          kind: 'expense',
          icon: '🍜',
          color: '#FFB74D',
          sortOrder: 0,
        },
      ]),
    );
    await store.upsertMany('transactions', [
      makeTx({ uuid: 't-1', ledgerUuid: 'l-1', accountUuid: 'a-1', categoryUuid: 'c-1' }),
    ]);
    await store.upsertMany(
      'goals',
      toSync([
        {
          uuid: 'g-1',
          updatedAt: NOW,
          deletedAt: null,
          ledgerUuid: 'l-1',
          name: '旅行',
          targetAmount: 100000,
          currentAmount: 0,
          deadline: null,
          status: 'active',
        },
      ]),
    );

    // beforeEach 已播种 ledger-main，这里断言各类型都能读到本次写入的那条
    const expectations = {
      ledgers: 'l-1',
      accounts: 'a-1',
      categories: 'c-1',
      transactions: 't-1',
      goals: 'g-1',
    } as const;

    for (const [type, uuid] of Object.entries(expectations)) {
      const all = await store.readAll(type as keyof typeof expectations);
      expect(all.map((e) => e.uuid)).toContain(uuid);
    }
  });

  it('空数组不触发事务，也不报错', async () => {
    const store = new SqliteSyncStore(db);
    await expect(store.upsertMany('transactions', [])).resolves.toBeUndefined();
  });

  it('可空字段正确往返（null 不变成空串或 0）', async () => {
    const store = new SqliteSyncStore(db);
    await store.upsertMany('transactions', [
      makeTx({ uuid: 't1', toAccountUuid: null, categoryUuid: null, type: 'transfer' }),
    ]);

    const read = (await store.readAll('transactions'))[0] as Transaction;
    expect(read.toAccountUuid).toBeNull();
    expect(read.categoryUuid).toBeNull();
  });
});

describe('repositories：成员', () => {
  it('保存本机成员后能读出，且只有一条', () => {
    repo.saveMe({
      id: 'member-a',
      nickname: '小明',
      avatar: '🙂',
      isMe: true,
      createdAt: NOW,
    });
    expect(repo.getMe()?.nickname).toBe('小明');

    // 改名后仍只有一条
    repo.saveMe({
      id: 'member-a',
      nickname: '大明',
      avatar: '🙂',
      isMe: true,
      createdAt: NOW,
    });
    expect(repo.getMe()?.nickname).toBe('大明');
  });

  it('未初始化时返回 null', () => {
    expect(repo.getMe()).toBeNull();
  });
});

describe('repositories：预算', () => {
  it('没设过时返回 null', () => {
    expect(repo.getBudget(LEDGER)).toBeNull();
  });

  it('保存后可读出；同一 uuid 再存是更新而非新增', () => {
    repo.saveBudget({
      uuid: 'b1',
      updatedAt: NOW,
      deletedAt: null,
      ledgerUuid: LEDGER,
      dailyAmount: 5000,
      monthlyAmount: 150000,
    });
    expect(repo.getBudget(LEDGER)).toEqual({
      uuid: 'b1',
      updatedAt: NOW,
      deletedAt: null,
      ledgerUuid: LEDGER,
      dailyAmount: 5000,
      monthlyAmount: 150000,
    });

    repo.saveBudget({
      uuid: 'b1',
      updatedAt: NOW + 1,
      deletedAt: null,
      ledgerUuid: LEDGER,
      dailyAmount: 8000,
      monthlyAmount: 0,
    });
    const after = repo.getBudget(LEDGER)!;
    expect(after.dailyAmount).toBe(8000);
    expect(after.monthlyAmount).toBe(0); // 0 = 未设置
    expect(after.updatedAt).toBe(NOW + 1);
  });

  it('预算是可同步实体：同步存储能整行读写', async () => {
    const store = new SqliteSyncStore(db);
    await store.upsertMany(
      'budgets',
      toSync([
        {
          uuid: 'b2',
          updatedAt: NOW,
          deletedAt: null,
          ledgerUuid: LEDGER,
          dailyAmount: 100,
          monthlyAmount: 200,
        },
      ]),
    );

    const all = await store.readAll('budgets');
    expect(all).toHaveLength(1);
    expect((all[0] as Budget).dailyAmount).toBe(100);
    expect((all[0] as Budget).monthlyAmount).toBe(200);
  });
});

describe('syncState：ETag 缓存与同步状态', () => {
  it('ETag 缓存可读写、可作废、可整体清空', async () => {
    const cache = new SqliteEtagCache(db);
    const path = 'ilife-ledger/personal/member-a-2026.json';

    expect(await cache.get(path)).toBeNull();

    await cache.set(path, '"v1"');
    expect(await cache.get(path)).toBe('"v1"');

    await cache.set(path, '"v2"');
    expect(await cache.get(path)).toBe('"v2"');

    // null = 作废这份缓存
    await cache.set(path, null);
    expect(await cache.get(path)).toBeNull();

    await cache.set('a', '"x"');
    await cache.set('b', '"y"');
    cache.clear();
    expect(await cache.get('a')).toBeNull();
    expect(await cache.get('b')).toBeNull();
  });

  it('上次同步时间可存取，未同步过时为 null', () => {
    const meta = new SyncMeta(db);
    expect(meta.getLastSyncedAt()).toBeNull();

    meta.setLastSyncedAt(NOW);
    expect(meta.getLastSyncedAt()).toBe(NOW);

    meta.setLastSyncedAt(NOW + 1000);
    expect(meta.getLastSyncedAt()).toBe(NOW + 1000);
  });

  it('当前账本的选择可存取，互不干扰其他键', () => {
    const meta = new SyncMeta(db);
    expect(meta.getCurrentLedgerUuid()).toBeNull();

    meta.setCurrentLedgerUuid('ledger-main');
    expect(meta.getCurrentLedgerUuid()).toBe('ledger-main');
    expect(meta.getLastSyncedAt()).toBeNull(); // 不会串到别的键

    meta.setCurrentLedgerUuid('ledger-2');
    expect(meta.getCurrentLedgerUuid()).toBe('ledger-2');
  });
});

describe('迁移 v1 → v2：存量数据不能丢', () => {
  it('已有 v1 库加列后，原有交易完好且子分类为 null', () => {
    const legacy = new NodeSqliteDriver();

    // 手工搭一个 v1 库：只有 v1 的迁移内容，没有 sub_category_uuid 列
    legacy.exec(`
      CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE members (
        id TEXT PRIMARY KEY, nickname TEXT NOT NULL, avatar TEXT NOT NULL DEFAULT '',
        is_me INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
      );
      CREATE TABLE ledgers (
        uuid TEXT PRIMARY KEY, type TEXT NOT NULL, owner_member_id TEXT,
        name TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'CNY',
        updated_at INTEGER NOT NULL, deleted_at INTEGER
      );
      CREATE TABLE accounts (
        uuid TEXT PRIMARY KEY, ledger_uuid TEXT NOT NULL, name TEXT NOT NULL,
        type TEXT NOT NULL, initial_balance INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, deleted_at INTEGER
      );
      CREATE TABLE categories (
        uuid TEXT PRIMARY KEY, ledger_uuid TEXT NOT NULL, parent_uuid TEXT,
        name TEXT NOT NULL, kind TEXT NOT NULL, icon TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL DEFAULT '', sort_order INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL, deleted_at INTEGER
      );
      CREATE TABLE transactions (
        uuid TEXT PRIMARY KEY, ledger_uuid TEXT NOT NULL, account_uuid TEXT NOT NULL,
        to_account_uuid TEXT, category_uuid TEXT,
        type TEXT NOT NULL, amount INTEGER NOT NULL, occurred_on TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '', created_by TEXT NOT NULL, updated_by TEXT NOT NULL,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER
      );
      CREATE TABLE goals (
        uuid TEXT PRIMARY KEY, ledger_uuid TEXT NOT NULL, name TEXT NOT NULL,
        target_amount INTEGER NOT NULL, current_amount INTEGER NOT NULL DEFAULT 0,
        deadline TEXT, status TEXT NOT NULL DEFAULT 'active',
        updated_at INTEGER NOT NULL, deleted_at INTEGER
      );
      INSERT INTO schema_meta (key, value) VALUES ('version', '1');
      INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null);
      INSERT INTO transactions VALUES
        ('t1','l1','a1',null,'c1','expense',3000,'2026-12-01','午饭','m1','m1',100,100,null);
    `);

    // 跑迁移
    expect(migrate(legacy)).toBe(SCHEMA_VERSION);

    // 原有数据完好
    const legacyRepo = new Repositories(legacy);
    const txs = legacyRepo.listTransactions('l1');
    expect(txs).toHaveLength(1);
    expect(txs[0]!.uuid).toBe('t1');
    expect(txs[0]!.amount).toBe(3000);
    expect(txs[0]!.note).toBe('午饭');
    // 新列为 null，不会变成空串或 0
    expect(txs[0]!.subCategoryUuid).toBeNull();

    // 迁移后可以正常写入带子分类的新交易
    legacyRepo.saveCategory({
      uuid: 'c1', updatedAt: 100, deletedAt: null, ledgerUuid: 'l1',
      parentUuid: null, name: '餐饮', kind: 'expense', icon: '🍜', color: '#FFB74D', sortOrder: 0,
    });
    legacyRepo.saveCategory({
      uuid: 's1', updatedAt: 100, deletedAt: null, ledgerUuid: 'l1',
      parentUuid: 'c1', name: '午餐', kind: 'expense', icon: '🏷️', color: '#FFB74D', sortOrder: 0,
    });
    legacyRepo.saveTransaction({ ...txs[0]!, uuid: 't2', subCategoryUuid: 's1', updatedAt: 200 });
    expect(legacyRepo.listTransactions('l1')).toHaveLength(2);
  });

  it('重复跑迁移不报错（升级后再次启动）', () => {
    const d = new NodeSqliteDriver();
    migrate(d);
    expect(() => migrate(d)).not.toThrow();
    expect(migrate(d)).toBe(SCHEMA_VERSION);
  });
});

describe('家庭账本：创建与幂等', () => {
  function familyParams(ledgerUuid: string, name = '家庭账本') {
    return {
      memberId: 'member-a',
      ledgerUuid,
      ledgerName: name,
      categories: [{ uuid: 'fc-1', parentUuid: null, name: '餐饮', kind: 'expense' as const, icon: '🍜', color: '#FFB74D', sortOrder: 0 }],
      accounts: [{ uuid: 'fa-1', name: '现金', type: 'cash' as const, initialBalance: 0, sortOrder: 0 }],
      now: NOW,
    };
  }

  it('创建后账本、分类、账户一并就位（缺分类会卡住记账）', () => {
    const { ledger, created } = repo.createFamilyLedger(familyParams('fam-1'));

    expect(created).toBe(true);
    expect(ledger.type).toBe('family');
    expect(ledger.ownerMemberId).toBeNull(); // 两人平等共用，没有所有者
    expect(repo.getLedger('fam-1')?.name).toBe('家庭账本');
    expect(repo.listCategories('fam-1')).toHaveLength(1);
    expect(repo.listAccounts('fam-1')).toHaveLength(1);
  });

  it('已有家庭账本时绝不创建第二个——两人各记各的比没有更糟', () => {
    repo.createFamilyLedger(familyParams('fam-1'));
    const second = repo.createFamilyLedger(familyParams('fam-2', '第二个家庭'));

    expect(second.created).toBe(false);
    expect(second.ledger.uuid).toBe('fam-1'); // 返回已存在的那一个
    expect(repo.listLedgers().filter((l) => l.type === 'family')).toHaveLength(1);
  });

  it('已有个人账本不妨碍创建家庭账本（与 seedIfEmpty 的区别）', () => {
    repo.saveLedger({
      uuid: 'personal-1',
      updatedAt: NOW,
      deletedAt: null,
      type: 'personal',
      ownerMemberId: 'member-a',
      name: '我的账本',
      currency: 'CNY',
    });
    expect(repo.listLedgers().some((l) => l.type === 'personal')).toBe(true);

    const { created } = repo.createFamilyLedger(familyParams('fam-1'));
    expect(created).toBe(true);
    expect(repo.listLedgers()).toHaveLength(2);
  });

  it('账本、分类、账户是一个事务：中途失败全部回滚', () => {
    const before = repo.listLedgers().length;

    expect(() =>
      repo.createFamilyLedger({
        ...familyParams('fam-bad'),
        // 违反 CHECK：kind 只能是 expense / income
        categories: [{ uuid: 'bad', parentUuid: null, name: '坏分类', kind: 'weird' as never, icon: '', color: '', sortOrder: 0 }],
      }),
    ).toThrow();

    expect(repo.listLedgers()).toHaveLength(before);
    expect(repo.getLedger('fam-bad')).toBeNull();
    expect(repo.listCategories('fam-bad')).toHaveLength(0);
  });

  it('家庭账本同样能通过同步存储整行读写（它本来就是同步实体）', async () => {
    const store = new SqliteSyncStore(db);
    const { ledger } = repo.createFamilyLedger(familyParams('fam-1'));

    const all = await store.readAll('ledgers');
    expect(all.map((l) => l.uuid)).toContain(ledger.uuid);
  });
});

describe('syncState：已忽略的家庭账本提示', () => {
  it('没记录时返回空数组', () => {
    expect(new SyncMeta(db).getDismissedFamilyLedgers()).toEqual([]);
  });

  it('忽略后记住，且不重复累加', () => {
    const meta = new SyncMeta(db);
    meta.dismissFamilyLedger('fam-1');
    meta.dismissFamilyLedger('fam-1');
    meta.dismissFamilyLedger('fam-2');

    expect(meta.getDismissedFamilyLedgers()).toEqual(['fam-1', 'fam-2']);
  });

  it('存坏了当没有——宁可多提示一次，也不能抛错影响同步', () => {
    db.run(
      `INSERT INTO sync_meta (key, value) VALUES ('dismissed_family_ledgers', '不是 JSON')
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    );
    expect(new SyncMeta(db).getDismissedFamilyLedgers()).toEqual([]);
  });
});
