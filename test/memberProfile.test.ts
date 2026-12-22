import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

import type { SqliteDriver, SqlParam } from '../src/db/driver';
import { backfillMemberProfiles } from '../src/db/backfill';
import { Repositories } from '../src/db/repositories';
import { migrate, SCHEMA_VERSION } from '../src/db/schema';
import { SqliteSyncStore } from '../src/db/syncStore';
import {
  CHANGE_FILE_VERSION,
  parseChangeFile,
  serializeChangeFile,
} from '../src/sync/changeFile';
import { ENTITY_TYPES } from '../src/sync/types';
import { buildTransactionCsvRows, type CsvLookups } from '../src/domain/export';
import type { MemberProfile, Transaction } from '../src/domain/types';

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
    }
  }
}

const MEMBER_A = 'member-a-0001';
const MEMBER_B = 'member-b-0002';
const NOW = new Date('2026-12-22T08:00:00Z').getTime();

function profile(memberId: string, nickname: string, updatedAt = NOW): MemberProfile {
  return {
    uuid: memberId,
    updatedAt,
    deletedAt: null,
    memberId,
    nickname,
    avatar: '🙂',
  };
}

describe('成员资料：迁移 v7 给存量成员补建', () => {
  it('已有本机成员时，迁移后补出资料行', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    new Repositories(db).saveMe({
      id: MEMBER_A,
      nickname: '小苗苗',
      avatar: '🙂',
      isMe: true,
      createdAt: NOW,
    });

    // 模拟「升级前」：库在 v6，资料表还没有
    db.run(`UPDATE schema_meta SET value = '6' WHERE key = 'version'`);
    db.run(`DELETE FROM member_profiles`);

    expect(migrate(db)).toBe(SCHEMA_VERSION);

    const repo = new Repositories(db);
    expect(repo.listMemberProfiles().map((p) => p.nickname)).toEqual(['小苗苗']);
    expect(repo.getMemberProfile(MEMBER_A)?.memberId).toBe(MEMBER_A);
  });

  it('重复启动不会补出第二条（uuid 就是成员 ID）', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const repo = new Repositories(db);
    repo.saveMe({
      id: MEMBER_A,
      nickname: '小苗苗',
      avatar: '🙂',
      isMe: true,
      createdAt: NOW,
    });

    backfillMemberProfiles(db, NOW + 1);
    backfillMemberProfiles(db, NOW + 2);

    expect(repo.listMemberProfiles()).toHaveLength(1);
  });

  it('已有资料时不覆盖——那可能是对端同步过来的更晚版本', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const repo = new Repositories(db);
    repo.saveMe({
      id: MEMBER_A,
      nickname: '本地旧名',
      avatar: '🙂',
      isMe: true,
      createdAt: NOW,
    });
    repo.saveMemberProfile(profile(MEMBER_A, '对端改过的名字', NOW + 100));

    expect(backfillMemberProfiles(db, NOW + 200)).toBe(0);
    expect(repo.getMemberProfile(MEMBER_A)?.nickname).toBe('对端改过的名字');
  });

  it('缺 members 表时跳过而不是抛错——迁移绝不能让 App 起不来', () => {
    const db = new NodeSqliteDriver();
    db.exec(`CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
    expect(() => backfillMemberProfiles(db, NOW)).not.toThrow();
    expect(backfillMemberProfiles(db, NOW)).toBe(0);
  });

  it('已删除的资料不会被迁移复活', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const repo = new Repositories(db);
    repo.saveMe({
      id: MEMBER_A,
      nickname: '小苗苗',
      avatar: '🙂',
      isMe: true,
      createdAt: NOW,
    });
    repo.saveMemberProfile({ ...profile(MEMBER_A, '删掉的名字'), deletedAt: NOW + 1 });

    expect(backfillMemberProfiles(db, NOW + 2)).toBe(0);
    // 业务查询排除墓碑
    expect(repo.listMemberProfiles()).toHaveLength(0);
  });
});

describe('成员资料：走同步链路', () => {
  it('已登记为可同步实体类型', () => {
    expect(ENTITY_TYPES).toContain('memberProfiles');
  });

  it('同步存储能整行读写', async () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const store = new SqliteSyncStore(db);

    await store.upsertMany('memberProfiles', [profile(MEMBER_A, '小苗苗')]);
    const all = await store.readAll('memberProfiles');

    expect(all).toHaveLength(1);
    expect((all[0] as MemberProfile).nickname).toBe('小苗苗');
    expect((all[0] as MemberProfile).memberId).toBe(MEMBER_A);
  });

  it('改名按 uuid 覆盖，不会多出一条', async () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const store = new SqliteSyncStore(db);

    await store.upsertMany('memberProfiles', [profile(MEMBER_A, '旧名', NOW)]);
    await store.upsertMany('memberProfiles', [profile(MEMBER_A, '新名', NOW + 1)]);

    const all = await store.readAll('memberProfiles');
    expect(all).toHaveLength(1);
    expect((all[0] as MemberProfile).nickname).toBe('新名');
  });

  it('变更文件能带上成员资料', () => {
    const raw = serializeChangeFile({
      version: CHANGE_FILE_VERSION,
      member: MEMBER_A,
      year: 2026,
      updatedAt: NOW,
      entities: { memberProfiles: [profile(MEMBER_A, '小苗苗')] },
    });

    const parsed = parseChangeFile(raw);
    expect(parsed.entities['memberProfiles']).toHaveLength(1);
  });

  it('旧版本文件（没有成员资料）仍能解析——升级不能让同步崩掉', () => {
    const legacy = JSON.stringify({
      version: CHANGE_FILE_VERSION,
      member: MEMBER_B,
      year: 2026,
      updatedAt: NOW,
      entities: {
        transactions: [
          {
            uuid: 't1',
            updatedAt: NOW,
            deletedAt: null,
            ledgerUuid: 'l1',
            accountUuid: 'a1',
            type: 'expense',
            amount: 1000,
            occurredOn: '2026-12-22',
            note: '',
            createdBy: MEMBER_B,
            updatedBy: MEMBER_B,
            createdAt: NOW,
          },
        ],
      },
    });

    const parsed = parseChangeFile(legacy);
    expect(parsed.entities['memberProfiles']).toBeUndefined();
    expect(parsed.entities['transactions']).toHaveLength(1);
  });

  it('对端文件里的资料能落到本机（这正是修复的核心）', async () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const store = new SqliteSyncStore(db);

    // 模拟阶段一：把对端文件里的资料合并进来
    await store.upsertMany('memberProfiles', [profile(MEMBER_B, '对象')]);

    const repo = new Repositories(db);
    expect(repo.getMemberProfile(MEMBER_B)?.nickname).toBe('对象');
  });
});

describe('成员资料：CSV 导出能显示对端昵称', () => {
  const tx = (createdBy: string): Transaction =>
    ({
      uuid: 't1',
      updatedAt: NOW,
      deletedAt: null,
      ledgerUuid: 'l1',
      accountUuid: 'a1',
      toAccountUuid: null,
      categoryUuid: 'c1',
      subCategoryUuid: null,
      type: 'expense',
      amount: 1000,
      occurredOn: '2026-12-22',
      note: '',
      createdBy,
      updatedBy: createdBy,
      createdAt: NOW,
    }) as Transaction;

  /** 与 BackupScreen 相同的查表口径 */
  function makeLookups(
    member: { id: string; nickname: string } | null,
    profiles: readonly MemberProfile[],
  ): CsvLookups {
    const map = new Map(profiles.map((p) => [p.memberId, p.nickname]));
    return {
      categoryName: () => '餐饮',
      accountName: () => '微信',
      memberName: (id) =>
        member !== null && id === member.id ? member.nickname : (map.get(id) ?? null),
    };
  }

  it('对端记的账显示昵称，而不是成员 ID', () => {
    const rows = buildTransactionCsvRows(
      [tx(MEMBER_B)],
      makeLookups({ id: MEMBER_A, nickname: '小苗苗' }, [profile(MEMBER_B, '对象')]),
    );
    expect(rows[0]![8]).toBe('对象');
  });

  it('本机成员优先用本地记录——改名后不必等同步', () => {
    const rows = buildTransactionCsvRows(
      [tx(MEMBER_A)],
      // 同步过来的资料还是旧名，本地已改名
      makeLookups({ id: MEMBER_A, nickname: '新名字' }, [profile(MEMBER_A, '旧名字')]),
    );
    expect(rows[0]![8]).toBe('新名字');
  });

  it('资料还没同步过来时退回 ID——宁可难看也不能对不上', () => {
    const rows = buildTransactionCsvRows(
      [tx(MEMBER_B)],
      makeLookups({ id: MEMBER_A, nickname: '小苗苗' }, []),
    );
    expect(rows[0]![8]).toBe(MEMBER_B);
  });
});
