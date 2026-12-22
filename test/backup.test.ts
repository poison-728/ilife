import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

import type { SqliteDriver, SqlParam } from '../src/db/driver';
import { BackupRepository, BackupVersionError } from '../src/db/backup';
import { Repositories } from '../src/db/repositories';
import { migrate, SCHEMA_VERSION } from '../src/db/schema';
import { SqliteEtagCache, SyncMeta } from '../src/db/syncState';
import { parseBackup, serializeBackup, countBackupRecords } from '../src/domain/export';
import { genUuid } from '../src/constants/uuid';
import type { Transaction } from '../src/domain/types';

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

function makeTx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    uuid: overrides.uuid ?? genUuid(),
    updatedAt: 1000,
    deletedAt: null,
    ledgerUuid: 'l1',
    accountUuid: 'a1',
    toAccountUuid: null,
    categoryUuid: 'c1',
    subCategoryUuid: null,
    type: 'expense',
    amount: 3500,
    occurredOn: '2026-12-11',
    note: '',
    createdBy: 'm1',
    updatedBy: 'm1',
    createdAt: 1000,
    ...overrides,
  };
}

/** 建一个已播种的库：成员 + 账本 + 账户 + 分类 + 若干交易 */
function seededDb(): { db: NodeSqliteDriver; repos: Repositories; ledgerUuid: string } {
  const db = new NodeSqliteDriver();
  migrate(db);
  const repos = new Repositories(db);

  repos.saveMe({ id: 'm1', nickname: '我', avatar: '🙂', isMe: true, createdAt: 900 });
  repos.saveLedger({
    uuid: 'l1',
    updatedAt: 1000,
    deletedAt: null,
    type: 'personal',
    ownerMemberId: 'm1',
    name: '我的账本',
    currency: 'CNY',
  });
  repos.saveAccount({
    uuid: 'a1',
    updatedAt: 1000,
    deletedAt: null,
    ledgerUuid: 'l1',
    name: '微信',
    type: 'wechat',
    initialBalance: 0,
    sortOrder: 0,
  });
  repos.saveCategory({
    uuid: 'c1',
    updatedAt: 1000,
    deletedAt: null,
    ledgerUuid: 'l1',
    parentUuid: null,
    name: '餐饮',
    kind: 'expense',
    icon: '🍜',
    color: '#FFB74D',
    sortOrder: 0,
  });
  repos.saveTransaction(makeTx({ uuid: 't1', amount: 3500 }));
  repos.saveTransaction(makeTx({ uuid: 't2', amount: 1200, occurredOn: '2026-12-10' }));

  return { db, repos, ledgerUuid: 'l1' };
}

describe('备份导出', () => {
  it('导出全部实体类型，含成员', () => {
    const { db } = seededDb();
    const backup = new BackupRepository(db).exportAll(2000, SCHEMA_VERSION);

    expect(backup.version).toBe(1);
    expect(backup.schemaVersion).toBe(SCHEMA_VERSION);
    expect(backup.exportedAt).toBe(2000);
    expect(backup.member?.nickname).toBe('我');
    expect(backup.entities['ledgers']).toHaveLength(1);
    expect(backup.entities['accounts']).toHaveLength(1);
    expect(backup.entities['categories']).toHaveLength(1);
    expect(backup.entities['transactions']).toHaveLength(2);
  });

  it('导出的 JSON 能被 parseBackup 读回（往返一致）', () => {
    const { db } = seededDb();
    const backup = new BackupRepository(db).exportAll(2000, SCHEMA_VERSION);
    const parsed = parseBackup(serializeBackup(backup));

    expect(parsed.member?.id).toBe('m1');
    expect(parsed.entities['transactions']).toHaveLength(2);
    expect(countBackupRecords(parsed)).toBe(countBackupRecords(backup));
  });

  it('导出包含墓碑——丢了的话对端会把已删除的重新插回来', () => {
    const { db, repos } = seededDb();
    repos.softDeleteTransaction('t2', 3000, 'm1');

    const backup = new BackupRepository(db).exportAll(4000, SCHEMA_VERSION);
    const txs = backup.entities['transactions']!;
    expect(txs).toHaveLength(2);
    const deleted = txs.find((t) => t.uuid === 't2')!;
    expect(deleted.deletedAt).toBe(3000);
  });

  it('空库导出也是合法备份', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const backup = new BackupRepository(db).exportAll(1, SCHEMA_VERSION);

    expect(backup.member).toBeNull();
    expect(countBackupRecords(backup)).toBe(0);
    expect(() => parseBackup(serializeBackup(backup))).not.toThrow();
  });
});

describe('备份恢复', () => {
  it('恢复后数据完整（恢复演练的核心）', () => {
    const source = seededDb();
    const backup = new BackupRepository(source.db).exportAll(2000, SCHEMA_VERSION);

    // 模拟「删 App 数据」：全新空库
    const target = new NodeSqliteDriver();
    migrate(target);
    const targetRepos = new Repositories(target);
    expect(targetRepos.listTransactions('l1')).toHaveLength(0);

    const result = new BackupRepository(target).restore(backup, SCHEMA_VERSION);

    expect(result.records).toBe(countBackupRecords(backup));
    expect(result.ledgers).toBe(1);
    expect(targetRepos.getMe()?.nickname).toBe('我');
    expect(targetRepos.listLedgers()).toHaveLength(1);
    expect(targetRepos.listAccounts('l1')).toHaveLength(1);
    expect(targetRepos.listCategories('l1')).toHaveLength(1);
    expect(targetRepos.listTransactions('l1')).toHaveLength(2);
  });

  it('恢复保留金额与日期，不因导出/导入而变', () => {
    const source = seededDb();
    const backup = new BackupRepository(source.db).exportAll(2000, SCHEMA_VERSION);

    const target = new NodeSqliteDriver();
    migrate(target);
    new BackupRepository(target).restore(backup, SCHEMA_VERSION);

    const tx = new Repositories(target).listTransactions('l1').find((t) => t.uuid === 't1')!;
    expect(tx.amount).toBe(3500);
    expect(tx.occurredOn).toBe('2026-12-11');
    expect(tx.type).toBe('expense');
  });

  it('恢复保留墓碑（已删除的记录仍是已删除）', () => {
    const source = seededDb();
    source.repos.softDeleteTransaction('t2', 3000, 'm1');
    const backup = new BackupRepository(source.db).exportAll(4000, SCHEMA_VERSION);

    const target = new NodeSqliteDriver();
    migrate(target);
    new BackupRepository(target).restore(backup, SCHEMA_VERSION);

    // 业务查询排除墓碑 → 只剩 1 笔
    expect(new Repositories(target).listTransactions('l1')).toHaveLength(1);
    // 但记录本身还在库里
    const raw = target.get<{ deleted_at: number | null }>(
      `SELECT deleted_at FROM transactions WHERE uuid = 't2'`,
    );
    expect(raw?.deleted_at).toBe(3000);
  });

  it('恢复是「替换」而非「合并」：备份里没有的记录会被清掉', () => {
    const source = seededDb();
    const backup = new BackupRepository(source.db).exportAll(2000, SCHEMA_VERSION);

    // 目标库先有自己的一条记录，恢复后它应该消失
    const target = new NodeSqliteDriver();
    migrate(target);
    const targetRepos = new Repositories(target);
    targetRepos.saveLedger({
      uuid: 'l-other',
      updatedAt: 1,
      deletedAt: null,
      type: 'personal',
      ownerMemberId: 'm-other',
      name: '不该留下的账本',
      currency: 'CNY',
    });

    new BackupRepository(target).restore(backup, SCHEMA_VERSION);

    const ledgers = targetRepos.listLedgers();
    expect(ledgers).toHaveLength(1);
    expect(ledgers[0]!.uuid).toBe('l1');
  });

  it('恢复会清空 ETag 缓存——否则远端数据会被漏在门外', () => {
    const source = seededDb();
    const backup = new BackupRepository(source.db).exportAll(2000, SCHEMA_VERSION);

    const target = new NodeSqliteDriver();
    migrate(target);
    const cache = new SqliteEtagCache(target);
    void cache.set('ilife-ledger/personal/m1-2026.json', '"etag-old"');
    expect(target.get<{ n: number }>(`SELECT COUNT(*) AS n FROM sync_etag_cache`)?.n).toBe(1);

    new BackupRepository(target).restore(backup, SCHEMA_VERSION);

    expect(target.get<{ n: number }>(`SELECT COUNT(*) AS n FROM sync_etag_cache`)?.n).toBe(0);
  });

  it('恢复会清掉「上次同步时间」与「当前账本」——它们描述的是旧数据', () => {
    const source = seededDb();
    const backup = new BackupRepository(source.db).exportAll(2000, SCHEMA_VERSION);

    const target = new NodeSqliteDriver();
    migrate(target);
    const meta = new SyncMeta(target);
    meta.setLastSyncedAt(5000);
    meta.setCurrentLedgerUuid('l-stale');

    new BackupRepository(target).restore(backup, SCHEMA_VERSION);

    expect(meta.getLastSyncedAt()).toBeNull();
    expect(meta.getCurrentLedgerUuid()).toBeNull();
  });

  it('备份来自更新的库版本时拒绝恢复，而不是静默丢字段', () => {
    const source = seededDb();
    const backup = new BackupRepository(source.db).exportAll(2000, SCHEMA_VERSION);
    backup.schemaVersion = SCHEMA_VERSION + 1;

    const target = new NodeSqliteDriver();
    migrate(target);

    expect(() => new BackupRepository(target).restore(backup, SCHEMA_VERSION)).toThrow(
      BackupVersionError,
    );
  });

  it('拒绝恢复时目标库保持原样（不留半截状态）', () => {
    const source = seededDb();
    const backup = new BackupRepository(source.db).exportAll(2000, SCHEMA_VERSION);
    backup.schemaVersion = SCHEMA_VERSION + 1;

    const target = new NodeSqliteDriver();
    migrate(target);
    const targetRepos = new Repositories(target);
    targetRepos.saveLedger({
      uuid: 'l-keep',
      updatedAt: 1,
      deletedAt: null,
      type: 'personal',
      ownerMemberId: 'm1',
      name: '要保留的账本',
      currency: 'CNY',
    });

    expect(() => new BackupRepository(target).restore(backup, SCHEMA_VERSION)).toThrow();

    expect(targetRepos.listLedgers().map((l) => l.uuid)).toEqual(['l-keep']);
  });

  it('备份版本相同或更旧都允许恢复', () => {
    const source = seededDb();
    const backup = new BackupRepository(source.db).exportAll(2000, SCHEMA_VERSION);
    backup.schemaVersion = SCHEMA_VERSION - 1;

    const target = new NodeSqliteDriver();
    migrate(target);
    expect(() => new BackupRepository(target).restore(backup, SCHEMA_VERSION)).not.toThrow();
  });

  it('写入中途失败时整体回滚，不留半截数据', () => {
    const source = seededDb();
    const backup = new BackupRepository(source.db).exportAll(2000, SCHEMA_VERSION);
    // 制造一条会违反 CHECK 约束的记录（amount 必须 > 0）
    backup.entities['transactions'] = [
      ...backup.entities['transactions']!,
      { uuid: 'bad', updatedAt: 1, deletedAt: null, ledgerUuid: 'l1', accountUuid: 'a1', toAccountUuid: null, categoryUuid: null, subCategoryUuid: null, type: 'expense', amount: 0, occurredOn: '2026-12-11', note: '', createdBy: 'm1', updatedBy: 'm1', createdAt: 1 } as never,
    ];

    const target = new NodeSqliteDriver();
    migrate(target);
    const targetRepos = new Repositories(target);
    targetRepos.saveLedger({
      uuid: 'l-keep',
      updatedAt: 1,
      deletedAt: null,
      type: 'personal',
      ownerMemberId: 'm1',
      name: '要保留的账本',
      currency: 'CNY',
    });

    expect(() => new BackupRepository(target).restore(backup, SCHEMA_VERSION)).toThrow();

    // 事务回滚：原来的账本还在，被清掉的表也恢复了
    expect(targetRepos.listLedgers().map((l) => l.uuid)).toEqual(['l-keep']);
  });

  it('没有成员的备份恢复后成员为空（App 会回到首次启动）', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const backup = new BackupRepository(db).exportAll(1, SCHEMA_VERSION);

    const target = new NodeSqliteDriver();
    migrate(target);
    new BackupRepository(target).restore(backup, SCHEMA_VERSION);

    expect(new Repositories(target).getMe()).toBeNull();
  });

  it('预算等新实体类型一并恢复', () => {
    const source = seededDb();
    source.repos.saveBudget({
      uuid: 'b1',
      updatedAt: 1000,
      deletedAt: null,
      ledgerUuid: 'l1',
      dailyAmount: 5000,
      monthlyAmount: 150000,
    });
    const backup = new BackupRepository(source.db).exportAll(2000, SCHEMA_VERSION);

    const target = new NodeSqliteDriver();
    migrate(target);
    new BackupRepository(target).restore(backup, SCHEMA_VERSION);

    const budget = new Repositories(target).getBudget('l1');
    expect(budget?.dailyAmount).toBe(5000);
    expect(budget?.monthlyAmount).toBe(150000);
  });
});
