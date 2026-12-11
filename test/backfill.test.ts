import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

import { backfillSubCategories, migrateDefaultAccounts } from '../src/db/backfill';
import type { SqliteDriver, SqlParam } from '../src/db/driver';
import { Repositories } from '../src/db/repositories';
import { migrate, SCHEMA_VERSION } from '../src/db/schema';

const nodeRequire = createRequire(import.meta.url);
const { DatabaseSync } = nodeRequire('node:sqlite') as typeof import('node:sqlite');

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

const NOW = new Date('2026-12-11T10:00:00Z').getTime();

/** 建一个 v2 库（已加 sub_category_uuid 列），模拟用户升级前的真实状态 */
function makeV2Db(): NodeSqliteDriver {
  const db = new NodeSqliteDriver();
  migrate(db); // 先到最新版
  // 再把版本号拨回 2，并清掉 v3 补出来的东西，得到干净的 v2 状态
  db.run(`UPDATE schema_meta SET value = '2' WHERE key = 'version'`);
  db.exec(`DELETE FROM accounts; DELETE FROM categories; DELETE FROM ledgers;`);
  return db;
}

describe('v3 迁移：给存量分类补建子分类', () => {
  it('已有「餐饮」分类 → 补出早餐/午餐/晚餐/夜宵/下午茶', () => {
    const db = makeV2Db();
    db.run(
      `INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null)`,
    );
    db.run(
      `INSERT INTO categories VALUES ('c-food','l1',null,'餐饮','expense','🍜','#FFB74D',0,100,null)`,
    );

    const inserted = backfillSubCategories(db, NOW);
    expect(inserted).toBe(5);

    const repo = new Repositories(db);
    const subs = repo.listCategories('l1').filter((c) => c.parentUuid === 'c-food');
    expect(subs.map((s) => s.name)).toEqual(['早餐', '午餐', '晚餐', '夜宵', '下午茶']);
    // 子分类的 kind / color 跟随父分类，图标统一用标签
    expect(subs.every((s) => s.kind === 'expense')).toBe(true);
    expect(subs.every((s) => s.color === '#FFB74D')).toBe(true);
    expect(subs.every((s) => s.icon === '🏷️')).toBe(true);
  });

  it('已有交易不受影响：交易仍然指向原来的主分类', () => {
    const db = makeV2Db();
    db.exec(`
      INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null);
      INSERT INTO accounts VALUES ('a1','l1','现金','cash',0,0,100,null);
      INSERT INTO categories VALUES ('c-food','l1',null,'餐饮','expense','🍜','#FFB74D',0,100,null);
      INSERT INTO transactions (
        uuid, ledger_uuid, account_uuid, to_account_uuid, category_uuid, sub_category_uuid,
        type, amount, occurred_on, note, created_by, updated_by, created_at, updated_at, deleted_at
      ) VALUES
        ('t1','l1','a1',null,'c-food',null,'expense',3000,'2026-12-01','','m1','m1',100,100,null);
    `);

    backfillSubCategories(db, NOW);

    const repo = new Repositories(db);
    const txs = repo.listTransactions('l1');
    expect(txs).toHaveLength(1);
    expect(txs[0]!.categoryUuid).toBe('c-food');
    expect(txs[0]!.subCategoryUuid).toBeNull(); // 老账目不会被强行归类
  });

  it('用户自建的分类名不在预设里 → 不补，原样不动', () => {
    const db = makeV2Db();
    db.exec(`
      INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null);
      INSERT INTO categories VALUES ('c-mine','l1',null,'我的爱好','expense','🎸','#7986CB',0,100,null);
    `);

    expect(backfillSubCategories(db, NOW)).toBe(0);
    const repo = new Repositories(db);
    expect(repo.listCategories('l1')).toHaveLength(1);
  });

  it('用户已经自己加过同名子分类 → 不重复添加', () => {
    const db = makeV2Db();
    db.exec(`
      INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null);
      INSERT INTO categories VALUES ('c-food','l1',null,'餐饮','expense','🍜','#FFB74D',0,100,null);
      INSERT INTO categories VALUES ('s-mine','l1','c-food','早餐','expense','🏷️','#FFB74D',9,100,null);
    `);

    const inserted = backfillSubCategories(db, NOW);
    expect(inserted).toBe(4); // 只补剩下的 4 个

    const repo = new Repositories(db);
    const subs = repo.listCategories('l1').filter((c) => c.parentUuid === 'c-food');
    expect(subs.filter((s) => s.name === '早餐')).toHaveLength(1);
    // 新补的接在原有 sort_order 之后，不打乱用户排的顺序
    const mine = subs.find((s) => s.uuid === 's-mine')!;
    expect(mine.sortOrder).toBe(9);
    expect(subs.filter((s) => s.uuid !== 's-mine').every((s) => s.sortOrder > 9)).toBe(true);
  });

  it('用户删过的子分类不会被迁移复活', () => {
    const db = makeV2Db();
    db.exec(`
      INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null);
      INSERT INTO categories VALUES ('c-food','l1',null,'餐饮','expense','🍜','#FFB74D',0,100,null);
      INSERT INTO categories VALUES ('s-del','l1','c-food','早餐','expense','🏷️','#FFB74D',0,100,500);
    `);

    const inserted = backfillSubCategories(db, NOW);
    expect(inserted).toBe(4);

    const repo = new Repositories(db);
    const live = repo.listCategories('l1').filter((c) => c.parentUuid === 'c-food');
    expect(live.map((s) => s.name)).not.toContain('早餐');
  });

  it('已删除的父分类不会被补子分类', () => {
    const db = makeV2Db();
    db.exec(`
      INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null);
      INSERT INTO categories VALUES ('c-food','l1',null,'餐饮','expense','🍜','#FFB74D',0,100,900);
    `);

    expect(backfillSubCategories(db, NOW)).toBe(0);
  });

  it('重复执行幂等，不会补出两遍', () => {
    const db = makeV2Db();
    db.exec(`
      INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null);
      INSERT INTO categories VALUES ('c-food','l1',null,'餐饮','expense','🍜','#FFB74D',0,100,null);
    `);

    expect(backfillSubCategories(db, NOW)).toBe(5);
    expect(backfillSubCategories(db, NOW)).toBe(0);
  });

  it('收入分类同样会补', () => {
    const db = makeV2Db();
    db.exec(`
      INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null);
      INSERT INTO categories VALUES ('c-salary','l1',null,'工资','income','💼','#81C784',0,100,null);
    `);

    expect(backfillSubCategories(db, NOW)).toBe(3);
    const repo = new Repositories(db);
    const subs = repo.listCategories('l1').filter((c) => c.parentUuid === 'c-salary');
    expect(subs.map((s) => s.name)).toEqual(['基本工资', '加班费', '补贴']);
    expect(subs.every((s) => s.kind === 'income')).toBe(true);
  });
});

describe('v3 迁移：默认账户换成微信/支付宝', () => {
  it('电子钱包就地改名成微信，uuid 不变，已有交易仍然指向它', () => {
    const db = makeV2Db();
    db.exec(`
      INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null);
      INSERT INTO accounts VALUES ('a-wallet','l1','电子钱包','ewallet',0,2,100,null);
      INSERT INTO transactions (
        uuid, ledger_uuid, account_uuid, to_account_uuid, category_uuid, sub_category_uuid,
        type, amount, occurred_on, note, created_by, updated_by, created_at, updated_at, deleted_at
      ) VALUES
        ('t1','l1','a-wallet',null,'c1',null,'expense',1000,'2026-12-01','','m1','m1',100,100,null);
    `);

    const changes = migrateDefaultAccounts(db, NOW);
    expect(changes).toContain('电子钱包 → 微信');
    expect(changes).toContain('新增「支付宝」');

    const repo = new Repositories(db);
    const accounts = repo.listAccounts('l1');
    const wechat = accounts.find((a) => a.uuid === 'a-wallet')!;
    expect(wechat.name).toBe('微信');
    expect(wechat.type).toBe('wechat');
    // 交易仍指向同一个账户，余额不丢
    expect(repo.listTransactions('l1')[0]!.accountUuid).toBe('a-wallet');

    // 支付宝被补出来
    expect(accounts.some((a) => a.name === '支付宝' && a.type === 'alipay')).toBe(true);
  });

  it('用户自己改过名的电子钱包 → 不动', () => {
    const db = makeV2Db();
    db.exec(`
      INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null);
      INSERT INTO accounts VALUES ('a-mine','l1','我的小金库','ewallet',0,2,100,null);
    `);

    migrateDefaultAccounts(db, NOW);
    const repo = new Repositories(db);
    const acc = repo.listAccounts('l1').find((a) => a.uuid === 'a-mine')!;
    expect(acc.name).toBe('我的小金库');
    expect(acc.type).toBe('ewallet');
  });

  it('账本里已经有微信 → 旧的电子钱包归档，不出现两个微信', () => {
    const db = makeV2Db();
    db.exec(`
      INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null);
      INSERT INTO accounts VALUES ('a-wallet','l1','电子钱包','ewallet',0,2,100,null);
      INSERT INTO accounts VALUES ('a-wechat','l1','微信','wechat',0,3,100,null);
    `);

    const changes = migrateDefaultAccounts(db, NOW);
    expect(changes).toContain('已有同名「微信」，旧「电子钱包」已归档');

    const repo = new Repositories(db);
    const accounts = repo.listAccounts('l1');
    expect(accounts.filter((a) => a.name === '微信')).toHaveLength(1);
    expect(accounts.some((a) => a.uuid === 'a-wallet')).toBe(false);
  });

  it('已有支付宝 → 不重复补', () => {
    const db = makeV2Db();
    db.exec(`
      INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null);
      INSERT INTO accounts VALUES ('a-ali','l1','支付宝','alipay',0,0,100,null);
    `);

    migrateDefaultAccounts(db, NOW);
    const repo = new Repositories(db);
    expect(repo.listAccounts('l1').filter((a) => a.name === '支付宝')).toHaveLength(1);
  });

  it('多账本：每个账本各自补支付宝', () => {
    const db = makeV2Db();
    db.exec(`
      INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null);
      INSERT INTO ledgers VALUES ('l2','family',null,'家庭账本','CNY',100,null);
    `);

    migrateDefaultAccounts(db, NOW);
    const repo = new Repositories(db);
    expect(repo.listAccounts('l1').some((a) => a.name === '支付宝')).toBe(true);
    expect(repo.listAccounts('l2').some((a) => a.name === '支付宝')).toBe(true);
  });

  it('新补的支付宝排在已有账户之后', () => {
    const db = makeV2Db();
    db.exec(`
      INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null);
      INSERT INTO accounts VALUES ('a-cash','l1','现金','cash',0,0,100,null);
      INSERT INTO accounts VALUES ('a-bank','l1','招商银行','bank',0,5,100,null);
    `);

    migrateDefaultAccounts(db, NOW);
    const repo = new Repositories(db);
    const ali = repo.listAccounts('l1').find((a) => a.name === '支付宝')!;
    expect(ali.sortOrder).toBeGreaterThan(5);
  });
});

describe('完整迁移链路', () => {
  it('v2 库升级到 v3：分类、交易、账户全部保留并补齐', () => {
    const db = new NodeSqliteDriver();
    // 手工搭 v1 库（最老的状态），一次跑完全部迁移
    db.exec(`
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
      INSERT INTO schema_meta VALUES ('version','1');
      INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null);
      INSERT INTO accounts VALUES ('a-cash','l1','现金','cash',0,0,100,null);
      INSERT INTO accounts VALUES ('a-bank','l1','银行卡','bank',0,1,100,null);
      INSERT INTO accounts VALUES ('a-wallet','l1','电子钱包','ewallet',0,2,100,null);
      INSERT INTO categories VALUES ('c-food','l1',null,'餐饮','expense','🍜','#FFB74D',0,100,null);
      INSERT INTO categories VALUES ('c-salary','l1',null,'工资','income','💼','#81C784',1,100,null);
      INSERT INTO transactions VALUES
        ('t1','l1','a-wallet',null,'c-food','expense',3000,'2026-12-01','午饭','m1','m1',100,100,null);
    `);

    expect(migrate(db)).toBe(SCHEMA_VERSION);

    const repo = new Repositories(db);
    // 交易原样保留
    const txs = repo.listTransactions('l1');
    expect(txs).toHaveLength(1);
    expect(txs[0]!.amount).toBe(3000);
    expect(txs[0]!.note).toBe('午饭');
    expect(txs[0]!.accountUuid).toBe('a-wallet');
    expect(txs[0]!.subCategoryUuid).toBeNull();

    // 分类补出了子分类
    const cats = repo.listCategories('l1');
    expect(cats.filter((c) => c.parentUuid === 'c-food').map((c) => c.name)).toEqual([
      '早餐', '午餐', '晚餐', '夜宵', '下午茶',
    ]);
    expect(cats.filter((c) => c.parentUuid === 'c-salary')).toHaveLength(3);

    // 账户：现金/银行卡保留，电子钱包变微信，补出支付宝
    const accounts = repo.listAccounts('l1');
    expect(accounts.map((a) => a.name).sort()).toEqual(['微信', '支付宝', '现金', '银行卡'].sort());
  });

  it('重复升级不重复补', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    db.run(`INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null)`);
    db.run(`INSERT INTO categories VALUES ('c-food','l1',null,'餐饮','expense','🍜','#FFB74D',0,100,null)`);
    backfillSubCategories(db, NOW);
    migrateDefaultAccounts(db, NOW);

    const before = new Repositories(db).listCategories('l1').length;
    migrate(db); // 再启动一次
    expect(new Repositories(db).listCategories('l1')).toHaveLength(before);
    expect(new Repositories(db).listAccounts('l1').filter((a) => a.name === '支付宝')).toHaveLength(1);
  });
});

describe('账户删除', () => {
  it('软删除后不再出现在业务列表，记录仍在库里（同步需要墓碑）', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const repo = new Repositories(db);
    repo.saveLedger({
      uuid: 'l1', updatedAt: NOW, deletedAt: null,
      type: 'personal', ownerMemberId: 'm1', name: '我的账本', currency: 'CNY',
    });
    repo.saveAccount({
      uuid: 'a1', updatedAt: NOW, deletedAt: null, ledgerUuid: 'l1',
      name: '招商银行', type: 'bank', initialBalance: 0, sortOrder: 0,
    });

    repo.softDeleteAccount('a1', NOW + 1);
    expect(repo.listAccounts('l1')).toHaveLength(0);

    const raw = db.get<{ deleted_at: number | null }>(
      `SELECT deleted_at FROM accounts WHERE uuid = 'a1'`,
    );
    expect(raw!.deleted_at).toBe(NOW + 1);
  });

  it('统计引用某账户的交易笔数（作为付款方与转账目标都算）', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const repo = new Repositories(db);
    repo.saveLedger({
      uuid: 'l1', updatedAt: NOW, deletedAt: null,
      type: 'personal', ownerMemberId: 'm1', name: '我的账本', currency: 'CNY',
    });
    repo.saveAccount({
      uuid: 'a1', updatedAt: NOW, deletedAt: null, ledgerUuid: 'l1',
      name: '现金', type: 'cash', initialBalance: 0, sortOrder: 0,
    });
    repo.saveAccount({
      uuid: 'a2', updatedAt: NOW, deletedAt: null, ledgerUuid: 'l1',
      name: '招商银行', type: 'bank', initialBalance: 0, sortOrder: 1,
    });

    const base = {
      updatedAt: NOW, deletedAt: null, ledgerUuid: 'l1', toAccountUuid: null,
      categoryUuid: null, subCategoryUuid: null, type: 'expense' as const,
      amount: 100, occurredOn: '2026-12-01', note: '',
      createdBy: 'm1', updatedBy: 'm1', createdAt: NOW,
    };
    repo.saveTransaction({ ...base, uuid: 't1', accountUuid: 'a1' });
    repo.saveTransaction({ ...base, uuid: 't2', accountUuid: 'a1' });
    repo.saveTransaction({
      ...base, uuid: 't3', type: 'transfer', accountUuid: 'a1', toAccountUuid: 'a2',
    });

    expect(repo.countTransactionsForAccount('a1')).toBe(3);
    expect(repo.countTransactionsForAccount('a2')).toBe(1);
  });

  it('已删除的交易不计入引用计数', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const repo = new Repositories(db);
    repo.saveLedger({
      uuid: 'l1', updatedAt: NOW, deletedAt: null,
      type: 'personal', ownerMemberId: 'm1', name: '我的账本', currency: 'CNY',
    });
    repo.saveAccount({
      uuid: 'a1', updatedAt: NOW, deletedAt: null, ledgerUuid: 'l1',
      name: '现金', type: 'cash', initialBalance: 0, sortOrder: 0,
    });
    repo.saveTransaction({
      uuid: 't1', updatedAt: NOW, deletedAt: null, ledgerUuid: 'l1',
      accountUuid: 'a1', toAccountUuid: null, categoryUuid: null, subCategoryUuid: null,
      type: 'expense', amount: 100, occurredOn: '2026-12-01', note: '',
      createdBy: 'm1', updatedBy: 'm1', createdAt: NOW,
    });
    repo.softDeleteTransaction('t1', NOW + 1, 'm1');

    expect(repo.countTransactionsForAccount('a1')).toBe(0);
  });
});

describe('v4 迁移：兜底分类补子标签（子标签必选后必须补）', () => {
  it('v3 库里「其他」没有子分类 → 升级后补出预设', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    // 模拟 v3 状态：顶级分类存在但「其他」下无子分类
    db.exec(`
      UPDATE schema_meta SET value = '3' WHERE key = 'version';
      INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null);
      INSERT INTO categories VALUES ('c-other','l1',null,'其他','expense','📦','#90A4AE',13,100,null);
      INSERT INTO categories VALUES ('c-other-inc','l1',null,'其他','income','💰','#90A4AE',4,100,null);
    `);

    expect(migrate(db)).toBe(SCHEMA_VERSION);

    const repo = new Repositories(db);
    const expenseSubs = repo.listCategories('l1').filter((c) => c.parentUuid === 'c-other');
    expect(expenseSubs.map((s) => s.name)).toEqual(['日常杂项', '意外支出', '手续费']);

    const incomeSubs = repo.listCategories('l1').filter((c) => c.parentUuid === 'c-other-inc');
    expect(incomeSubs.map((s) => s.name)).toEqual(['兼职', '礼金', '退款']);
  });

  it('已有子分类的分类不会被重复补', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    db.exec(`
      UPDATE schema_meta SET value = '3' WHERE key = 'version';
      INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null);
      INSERT INTO categories VALUES ('c-food','l1',null,'餐饮','expense','🍜','#FFB74D',0,100,null);
      INSERT INTO categories VALUES ('s1','l1','c-food','早餐','expense','🏷️','#FFB74D',0,100,null);
    `);

    migrate(db);
    const repo = new Repositories(db);
    const subs = repo.listCategories('l1').filter((c) => c.parentUuid === 'c-food');
    // 原有 1 个 + 补 4 个（午餐/晚餐/夜宵/下午茶），早餐不重复
    expect(subs.map((s) => s.name).sort()).toEqual(
      ['早餐', '午餐', '晚餐', '夜宵', '下午茶'].sort(),
    );
    expect(subs.filter((s) => s.name === '早餐')).toHaveLength(1);
  });

  it('升级后每个顶级分类都有子标签可选（不会卡住用户）', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    db.exec(`
      UPDATE schema_meta SET value = '3' WHERE key = 'version';
      INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null);
      INSERT INTO categories VALUES ('c-other','l1',null,'其他','expense','📦','#90A4AE',13,100,null);
    `);

    migrate(db);
    const repo = new Repositories(db);
    const tops = repo.listCategories('l1').filter((c) => c.parentUuid === null);
    for (const top of tops) {
      const subs = repo.listCategories('l1').filter((c) => c.parentUuid === top.uuid);
      expect(subs.length, `「${top.name}」没有子标签`).toBeGreaterThan(0);
    }
  });

  it('用户自定义的分类名不在预设里 → 不会被强行加子标签', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    db.exec(`
      UPDATE schema_meta SET value = '3' WHERE key = 'version';
      INSERT INTO ledgers VALUES ('l1','personal','m1','我的账本','CNY',100,null);
      INSERT INTO categories VALUES ('c-mine','l1',null,'我的爱好','expense','🎸','#7986CB',0,100,null);
    `);

    migrate(db);
    const repo = new Repositories(db);
    expect(repo.listCategories('l1').filter((c) => c.parentUuid === 'c-mine')).toHaveLength(0);
  });
});
