import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

import type { SqliteDriver, SqlParam } from '../src/db/driver';
import { backfillMemberProfiles } from '../src/db/backfill';
import { BackupRepository } from '../src/db/backup';
import { Repositories } from '../src/db/repositories';
import { migrate, SCHEMA_VERSION } from '../src/db/schema';
import { SqliteSyncStore } from '../src/db/syncStore';
import {
  CHANGE_FILE_VERSION,
  parseChangeFile,
  serializeChangeFile,
} from '../src/sync/changeFile';
import { ENTITY_TYPES } from '../src/sync/types';
import { mergeEntities } from '../src/sync/merge';
import { memberDisplay } from '../src/domain/members';
import { buildTransactionCsvRows, type CsvLookups } from '../src/domain/export';
import type {
  Account,
  Budget,
  Category,
  Goal,
  Ledger,
  MemberProfile,
  Transaction,
} from '../src/domain/types';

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

describe('修改我的昵称：本机成员与同步资料一起更新', () => {
  function seedMe(repo: Repositories, nickname = '旧名字'): void {
    repo.saveMe({
      id: MEMBER_A,
      nickname,
      avatar: '🙂',
      isMe: true,
      createdAt: NOW,
    });
  }

  it('只改昵称：ID/头像/创建时间不变，保留一条资料且 updatedAt 胜过旧资料', async () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const repo = new Repositories(db);
    seedMe(repo);
    // 模拟资料表里已有一个更晚的旧版本（例如之前同步回来的）；现在改名必须比它更新
    repo.saveMemberProfile({
      ...profile(MEMBER_A, '同步过的旧名', NOW + 500),
      avatar: '🐰',
    });

    const updated = repo.renameMyMember(MEMBER_A, '  新苗  ', NOW);

    expect(updated).toEqual({
      id: MEMBER_A,
      nickname: '新苗',
      avatar: '🙂',
      isMe: true,
      createdAt: NOW,
    });
    expect(repo.getMe()).toEqual(updated);
    const savedProfile = repo.getMemberProfile(MEMBER_A);
    expect(savedProfile?.nickname).toBe('新苗');
    expect(savedProfile?.updatedAt).toBe(NOW + 501);
    expect(savedProfile?.avatar).toBe('🐰');
    expect(savedProfile?.deletedAt).toBeNull();
    expect(repo.listMemberProfiles()).toHaveLength(1);

    // 同步存储读到的也是这份可推送的新资料
    const synced = await new SqliteSyncStore(db).readAll('memberProfiles');
    expect(synced).toHaveLength(1);
    expect((synced[0] as MemberProfile).nickname).toBe('新苗');
    expect((synced[0] as MemberProfile).updatedAt).toBe(NOW + 501);
  });

  it('连续改名（包括同一毫秒）updatedAt 也严格递增', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const repo = new Repositories(db);
    seedMe(repo);

    repo.renameMyMember(MEMBER_A, '第一次', NOW);
    const first = repo.getMemberProfile(MEMBER_A)?.updatedAt;
    repo.renameMyMember(MEMBER_A, '第二次', NOW);
    const second = repo.getMemberProfile(MEMBER_A)?.updatedAt;
    repo.renameMyMember(MEMBER_A, '第三次', NOW - 100000);
    const third = repo.getMemberProfile(MEMBER_A)?.updatedAt;

    expect(first).toBe(NOW);
    expect(second).toBe(NOW + 1);
    expect(third).toBe(NOW + 2);
    expect(repo.getMe()?.nickname).toBe('第三次');
  });

  it('资料行缺失时补建，不会只在本地改名', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const repo = new Repositories(db);
    seedMe(repo);
    expect(repo.getMemberProfile(MEMBER_A)).toBeNull();

    expect(repo.renameMyMember(MEMBER_A, '补建名', NOW)?.nickname).toBe('补建名');

    expect(repo.listMemberProfiles()).toHaveLength(1);
    expect(repo.getMemberProfile(MEMBER_A)).toMatchObject({
      uuid: MEMBER_A,
      memberId: MEMBER_A,
      nickname: '补建名',
      updatedAt: NOW,
      deletedAt: null,
    });
  });

  it('空白/超长昵称或不是当前本机成员时返回 null，什么都不改', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const repo = new Repositories(db);
    seedMe(repo);
    repo.saveMemberProfile(profile(MEMBER_A, '旧名字', NOW));
    repo.saveMemberProfile(profile(MEMBER_B, '对方', NOW));

    expect(repo.renameMyMember(MEMBER_A, '   ', NOW + 10)).toBeNull();
    expect(repo.renameMyMember(MEMBER_A, '一二三四五六七八九十一二三', NOW + 10)).toBeNull();
    expect(repo.renameMyMember(MEMBER_B, '改名无效', NOW + 10)).toBeNull();

    expect(repo.getMe()?.nickname).toBe('旧名字');
    expect(repo.getMemberProfile(MEMBER_A)).toMatchObject({
      nickname: '旧名字',
      updatedAt: NOW,
    });
    expect(repo.getMemberProfile(MEMBER_B)?.nickname).toBe('对方');
  });

  it('写同步资料失败时整次改名回滚，本地不会出现只改一半', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const repo = new Repositories(db);
    seedMe(repo);
    repo.saveMemberProfile(profile(MEMBER_A, '旧名字', NOW));
    db.exec(`
      CREATE TRIGGER fail_profile_update
      BEFORE UPDATE ON member_profiles
      BEGIN
        SELECT RAISE(ABORT, 'profile update failed');
      END;
    `);

    expect(() => repo.renameMyMember(MEMBER_A, '新名字', NOW + 1)).toThrow('profile update failed');
    expect(repo.getMe()?.nickname).toBe('旧名字');
    expect(repo.getMemberProfile(MEMBER_A)?.nickname).toBe('旧名字');
    expect(repo.getMemberProfile(MEMBER_A)?.updatedAt).toBe(NOW);
  });
});

describe('修改我的头像：本机与同步资料一起更新', () => {
  function seedMe(repo: Repositories, nickname = '苗苗', avatar = '🙂'): void {
    repo.saveMe({
      id: MEMBER_A,
      nickname,
      avatar,
      isMe: true,
      createdAt: NOW - 10000,
    });
  }

  it('同一事务更新本地 members 与同步 member_profiles，保留 ID/昵称/创建时间且 LWW 时间前进', async () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const repo = new Repositories(db);
    seedMe(repo);
    repo.saveMemberProfile({
      ...profile(MEMBER_A, '旧资料名', NOW + 500),
      avatar: '🙂',
    });

    const updated = repo.updateMyAvatar(MEMBER_A, ' 🐼 ', NOW);

    expect(updated).toEqual({
      id: MEMBER_A,
      nickname: '苗苗',
      avatar: '🐼',
      isMe: true,
      createdAt: NOW - 10000,
    });
    expect(repo.getMe()).toEqual(updated);
    expect(repo.getMemberProfile(MEMBER_A)).toMatchObject({
      uuid: MEMBER_A,
      memberId: MEMBER_A,
      nickname: '苗苗',
      avatar: '🐼',
      updatedAt: NOW + 501,
      deletedAt: null,
    });
    expect(repo.listMemberProfiles()).toHaveLength(1);

    const synced = await new SqliteSyncStore(db).readAll('memberProfiles');
    expect(synced).toHaveLength(1);
    expect((synced[0] as MemberProfile).avatar).toBe('🐼');
  });

  it('同一毫秒连续换头像 updatedAt 严格递增；换完再改名不会把头像冲掉', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const repo = new Repositories(db);
    seedMe(repo);

    repo.updateMyAvatar(MEMBER_A, '🐶', NOW);
    repo.updateMyAvatar(MEMBER_A, '🐱', NOW);
    repo.updateMyAvatar(MEMBER_A, '🦊', NOW - 5000);
    expect(repo.getMemberProfile(MEMBER_A)).toMatchObject({ avatar: '🦊', updatedAt: NOW + 2 });

    // 随后改昵称保留刚换的头像，资料昵称与本地昵称仍一致
    expect(repo.renameMyMember(MEMBER_A, '新名字', NOW)?.avatar).toBe('🦊');
    expect(repo.getMe()?.avatar).toBe('🦊');
    expect(repo.getMemberProfile(MEMBER_A)).toMatchObject({
      nickname: '新名字',
      avatar: '🦊',
      updatedAt: NOW + 3,
    });
  });

  it('资料行缺失时顺手补建头像与当前昵称', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const repo = new Repositories(db);
    seedMe(repo);
    expect(repo.getMemberProfile(MEMBER_A)).toBeNull();

    expect(repo.updateMyAvatar(MEMBER_A, '🐯', NOW)?.avatar).toBe('🐯');
    expect(repo.getMemberProfile(MEMBER_A)).toMatchObject({
      uuid: MEMBER_A,
      memberId: MEMBER_A,
      nickname: '苗苗',
      avatar: '🐯',
      updatedAt: NOW,
      deletedAt: null,
    });
  });

  it('非预设头像、改其他成员或本机无成员时拒绝，什么都不写', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const repo = new Repositories(db);

    // 本机还没创建成员
    expect(repo.updateMyAvatar(MEMBER_A, '🐶', NOW)).toBeNull();

    seedMe(repo);
    repo.saveMemberProfile({ ...profile(MEMBER_A, '苗苗', NOW), avatar: '🙂' });
    repo.saveMemberProfile(profile(MEMBER_B, '对象', NOW));

    for (const bad of ['🚀', '', 'abc']) {
      expect(repo.updateMyAvatar(MEMBER_A, bad, NOW + 10)).toBeNull();
    }
    expect(repo.updateMyAvatar(MEMBER_B, '🐶', NOW + 10)).toBeNull();

    expect(repo.getMe()?.avatar).toBe('🙂');
    expect(repo.getMemberProfile(MEMBER_A)).toMatchObject({ avatar: '🙂', updatedAt: NOW });
    expect(repo.getMemberProfile(MEMBER_B)?.avatar).toBe('🙂');
  });

  it('同步资料写入失败时整次换头像回滚，本机头像也不变', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const repo = new Repositories(db);
    seedMe(repo);
    repo.saveMemberProfile(profile(MEMBER_A, '苗苗', NOW));
    db.exec(`
      CREATE TRIGGER fail_avatar_update
      BEFORE UPDATE ON member_profiles
      BEGIN
        SELECT RAISE(ABORT, 'avatar update failed');
      END;
    `);

    expect(() => repo.updateMyAvatar(MEMBER_A, '🐨', NOW + 1)).toThrow('avatar update failed');
    expect(repo.getMe()?.avatar).toBe('🙂');
    expect(repo.getMemberProfile(MEMBER_A)).toMatchObject({ avatar: '🙂', updatedAt: NOW });
  });

  it('同步到对端后对方界面看到新头像，且更旧的笑脸资料不能把新头像覆盖回去', async () => {
    const dbA = new NodeSqliteDriver();
    const dbB = new NodeSqliteDriver();
    migrate(dbA);
    migrate(dbB);
    const repoA = new Repositories(dbA);
    const repoB = new Repositories(dbB);
    seedMe(repoA);

    // 对端手机 B 上先有旧资料（默认笑脸）
    repoB.saveMe({ id: MEMBER_B, nickname: '对象', avatar: '😎', isMe: true, createdAt: NOW });
    repoB.saveMemberProfile(profile(MEMBER_A, '苗苗', NOW - 50));

    repoA.updateMyAvatar(MEMBER_A, '🦁', NOW);
    const storeA = new SqliteSyncStore(dbA);
    const storeB = new SqliteSyncStore(dbB);

    const incoming = (await storeA.readAll('memberProfiles')) as MemberProfile[];
    const firstMerge = mergeEntities(
      (await storeB.readAll('memberProfiles')) as MemberProfile[],
      incoming,
    );
    await storeB.upsertMany('memberProfiles', firstMerge.merged);

    const profilesB = repoB.listMemberProfiles();
    expect(memberDisplay(MEMBER_A, repoB.getMe(), profilesB).avatar).toBe('🦁');
    expect(profilesB).toHaveLength(1);

    // 迟到抵达的旧资料（updatedAt 更早）不能再把头像改回笑脸
    const stale = incoming.map((p) => ({ ...p, avatar: '🙂', updatedAt: p.updatedAt - 100 }));
    const staleMerge = mergeEntities(profilesB, stale);
    expect(staleMerge.changed).toBe(0);
    await storeB.upsertMany('memberProfiles', staleMerge.merged);
    expect(repoB.getMemberProfile(MEMBER_A)?.avatar).toBe('🦁');
  });

  it('JSON 全量备份恢复后头像与资料一起还原', () => {
    const dbA = new NodeSqliteDriver();
    migrate(dbA);
    const repoA = new Repositories(dbA);
    seedMe(repoA);
    repoA.updateMyAvatar(MEMBER_A, '🐧', NOW);

    const backup = new BackupRepository(dbA).exportAll(NOW + 100, SCHEMA_VERSION);
    const dbB = new NodeSqliteDriver();
    migrate(dbB);
    new BackupRepository(dbB).restore(backup, SCHEMA_VERSION);

    const repoB = new Repositories(dbB);
    expect(repoB.getMe()?.avatar).toBe('🐧');
    expect(repoB.getMemberProfile(MEMBER_A)?.avatar).toBe('🐧');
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

describe('找回旧成员：切换本机成员身份', () => {
  const MEMBER_C = 'member-c-0003';
  const MEMBER_TEMP = 'temp-new-0004';

  function ledger(
    uuid: string,
    ownerMemberId: string | null,
    name: string,
  ): Ledger {
    return {
      uuid,
      updatedAt: NOW,
      deletedAt: null,
      type: ownerMemberId === null ? 'family' : 'personal',
      ownerMemberId,
      name,
      currency: 'CNY',
    };
  }

  function prepare(): { db: NodeSqliteDriver; repo: Repositories } {
    const db = new NodeSqliteDriver();
    migrate(db);
    const repo = new Repositories(db);
    // 旧成员 B 在这台手机清数据以前已经把资料与个人账本同步到云盘
    repo.saveMemberProfile(profile(MEMBER_B, '旧成员', NOW));
    repo.saveLedger(ledger('ledger-b', MEMBER_B, '旧成员的个人账本'));
    repo.saveLedger(ledger('ledger-family', null, '我们的家庭账本'));
    // 清数据后新建的临时成员 T 是当前本机身份
    repo.saveMemberProfile({ ...profile(MEMBER_TEMP, '临时新成员', NOW), avatar: '🐰' });
    repo.saveMe({
      id: MEMBER_TEMP,
      nickname: '临时新成员',
      avatar: '🐰',
      isMe: true,
      createdAt: NOW + 20,
    });
    repo.saveLedger(ledger('ledger-temp', MEMBER_TEMP, '新成员的个人账本'));
    return { db, repo };
  }

  it('列出已同步的旧成员，不列出当前成员；切回后 ID/昵称/头像恢复，可再次切回', () => {
    const { repo } = prepare();

    const candidates = repo.listSwitchableMembers();
    expect(candidates.find((item) => item.memberId === MEMBER_TEMP)).toBeUndefined();
    expect(candidates.find((item) => item.memberId === MEMBER_B)).toMatchObject({
      nickname: '旧成员',
      personalLedgerName: '旧成员的个人账本',
      known: true,
    });

    const switched = repo.switchMyMember(MEMBER_B, NOW + 100);

    expect(switched).toEqual({
      id: MEMBER_B,
      nickname: '旧成员',
      avatar: '🙂',
      isMe: true,
      createdAt: NOW + 100,
    });
    expect(repo.getMe()).toEqual(switched);
    // 不删资料/账本，也不把“临时新成员”从可切换列表里去掉
    expect(repo.getMemberProfile(MEMBER_B)).toMatchObject({
      nickname: '旧成员',
      updatedAt: NOW,
    });
    expect(repo.listLedgers().map((item) => item.uuid).sort()).toEqual([
      'ledger-b',
      'ledger-family',
      'ledger-temp',
    ]);
    expect(repo.listSwitchableMembers().find((item) => item.memberId === MEMBER_TEMP)).toMatchObject({
      nickname: '临时新成员',
      personalLedgerName: '新成员的个人账本',
    });

    expect(repo.switchMyMember(MEMBER_TEMP, NOW + 200)).toMatchObject({
      id: MEMBER_TEMP,
      nickname: '临时新成员',
      avatar: '🐰',
    });
  });

  it('只找到旧个人账本归属、没有成员资料时仍能切回，昵称回退为成员 ID', () => {
    const { repo } = prepare();
    repo.saveLedger(ledger('ledger-c', MEMBER_C, '没有资料的旧账本'));

    const switched = repo.switchMyMember(MEMBER_C, NOW + 100);

    expect(switched).toMatchObject({
      id: MEMBER_C,
      nickname: `成员 ${MEMBER_C.slice(0, 8)}`,
      avatar: '👤',
    });
    expect(repo.getMe()?.id).toBe(MEMBER_C);
    expect(repo.getMemberProfile(MEMBER_C)).toBeNull();
  });

  it('切回旧成员后改名仍是同一个 ID，并沿旧资料时间继续前进', () => {
    const { repo } = prepare();
    repo.switchMyMember(MEMBER_B, NOW + 100);

    expect(repo.renameMyMember(MEMBER_B, '找回后的新昵称', NOW + 50)).toMatchObject({
      id: MEMBER_B,
      nickname: '找回后的新昵称',
    });
    expect(repo.getMemberProfile(MEMBER_B)).toMatchObject({
      memberId: MEMBER_B,
      nickname: '找回后的新昵称',
      updatedAt: NOW + 50,
    });
  });

  it('不存在的成员、空 ID、当前成员或已删除资料都不能切换，原成员保持不变', () => {
    const { repo } = prepare();
    repo.saveMemberProfile({ ...profile(MEMBER_C, '已删除资料'), deletedAt: NOW + 5 });

    expect(repo.switchMyMember('', NOW + 100)).toBeNull();
    expect(repo.switchMyMember('member-does-not-exist', NOW + 100)).toBeNull();
    expect(repo.switchMyMember(MEMBER_TEMP, NOW + 100)).toBeNull();
    expect(repo.switchMyMember(MEMBER_C, NOW + 100)).toBeNull();
    expect(repo.getMe()).toMatchObject({ id: MEMBER_TEMP, nickname: '临时新成员' });
  });

  it('写本地成员失败时整次切换回滚，不会出现没有当前成员或只写一半', () => {
    const { db, repo } = prepare();
    db.exec(`
      CREATE TRIGGER fail_member_switch
      BEFORE INSERT ON members
      WHEN NEW.id = '${MEMBER_B}'
      BEGIN
        SELECT RAISE(ABORT, 'member switch failed');
      END;
    `);

    expect(() => repo.switchMyMember(MEMBER_B, NOW + 100)).toThrow('member switch failed');
    expect(repo.getMe()).toMatchObject({ id: MEMBER_TEMP, nickname: '临时新成员' });
    expect(repo.getMemberProfile(MEMBER_B)?.nickname).toBe('旧成员');
    expect(repo.listSwitchableMembers().some((item) => item.memberId === MEMBER_B)).toBe(true);
  });

  function account(uuid: string, ledgerUuid: string, updatedAt = NOW): Account {
    return {
      uuid,
      updatedAt,
      deletedAt: null,
      ledgerUuid,
      name: `账户 ${uuid}`,
      type: 'cash',
      initialBalance: 0,
      sortOrder: 0,
    };
  }

  function category(uuid: string, ledgerUuid: string, updatedAt = NOW): Category {
    return {
      uuid,
      updatedAt,
      deletedAt: null,
      ledgerUuid,
      parentUuid: null,
      name: `分类 ${uuid}`,
      kind: 'expense',
      icon: '📌',
      color: '#888888',
      sortOrder: 0,
    };
  }

  function transaction(
    uuid: string,
    ledgerUuid: string,
    accountUuid: string,
    createdBy: string,
    updatedAt = NOW,
  ): Transaction {
    return {
      uuid,
      updatedAt,
      deletedAt: null,
      ledgerUuid,
      accountUuid,
      toAccountUuid: null,
      categoryUuid: null,
      subCategoryUuid: null,
      type: 'expense',
      amount: 123,
      occurredOn: '2026-12-22',
      note: `账目 ${uuid}`,
      createdBy,
      updatedBy: createdBy,
      createdAt: NOW,
      paidByMemberId: null,
      splitShares: null,
    };
  }

  /** 给临时成员的个人账本放齐每一类同步数据，并在家庭/旧成员账本里放对照数据 */
  function fillLedgers(repo: Repositories): void {
    repo.saveAccount(account('temp-account', 'ledger-temp', NOW + 1));
    repo.saveCategory(category('temp-category', 'ledger-temp', NOW + 2));
    repo.saveTransaction(transaction('temp-tx', 'ledger-temp', 'temp-account', MEMBER_TEMP, NOW + 3));
    repo.saveGoal({
      uuid: 'temp-goal',
      updatedAt: NOW + 4,
      deletedAt: null,
      ledgerUuid: 'ledger-temp',
      name: '临时目标',
      targetAmount: 10000,
      currentAmount: 0,
      deadline: null,
      status: 'active',
    });
    repo.saveBudget({
      uuid: 'temp-budget',
      updatedAt: NOW + 5,
      deletedAt: null,
      ledgerUuid: 'ledger-temp',
      dailyAmount: 1000,
      monthlyAmount: 10000,
    });

    repo.saveAccount(account('family-account', 'ledger-family'));
    // 临时成员如果曾在家庭账本记过一笔，这笔家庭账目必须保留。
    repo.saveTransaction(
      transaction('family-tx', 'ledger-family', 'family-account', MEMBER_TEMP),
    );
    repo.saveAccount(account('old-account', 'ledger-b'));
    repo.saveTransaction(transaction('old-tx', 'ledger-b', 'old-account', MEMBER_B));
  }

  it('清理误建的临时成员：资料和整个个人账本软删除，旧成员与家庭账本不动，墓碑可同步', async () => {
    const { db, repo } = prepare();
    fillLedgers(repo);
    repo.switchMyMember(MEMBER_B, NOW + 100);
    const stamp = NOW + 500;

    expect(repo.removeMemberIdentity(MEMBER_TEMP, stamp)).toBe(true);

    // 当前身份没被换掉，两位旧成员之一仍正常可用。
    expect(repo.getMe()).toMatchObject({ id: MEMBER_B, nickname: '旧成员' });
    expect(repo.getMemberProfile(MEMBER_TEMP)).toBeNull();
    expect(repo.listMemberProfiles().map((item) => item.memberId)).toEqual([MEMBER_B]);
    expect(repo.listSwitchableMembers()).toEqual([]);

    // 临时账本的每一类数据都从业务查询里消失。
    expect(repo.listLedgers().map((item) => item.uuid).sort()).toEqual(['ledger-b', 'ledger-family']);
    expect(repo.listAccounts('ledger-temp')).toEqual([]);
    expect(repo.listCategories('ledger-temp')).toEqual([]);
    expect(repo.listTransactions('ledger-temp')).toEqual([]);
    expect(repo.listGoals('ledger-temp')).toEqual([]);
    expect(repo.getBudget('ledger-temp')).toBeNull();

    // 对照：旧成员账本与家庭账本（包括临时成员记过的家庭账）不受影响。
    expect(repo.listAccounts('ledger-b').map((item) => item.uuid)).toEqual(['old-account']);
    expect(repo.listTransactions('ledger-b').map((item) => item.uuid)).toEqual(['old-tx']);
    expect(repo.listAccounts('ledger-family').map((item) => item.uuid)).toEqual(['family-account']);
    expect(repo.listTransactions('ledger-family').map((item) => item.uuid)).toEqual(['family-tx']);

    // 不是物理删除：所有行仍在，墓碑时间严格晚于旧值，且已进入同步存储。
    const ledRow = db.get<{ deleted_at: number; updated_at: number }>(
      `SELECT deleted_at, updated_at FROM ledgers WHERE uuid = 'ledger-temp'`,
    );
    expect(ledRow).toEqual({ deleted_at: stamp, updated_at: stamp });
    for (const table of ['accounts', 'categories', 'transactions', 'goals', 'budgets']) {
      const rows = db.all<{ deleted_at: number | null; updated_at: number }>(
        `SELECT deleted_at, updated_at FROM ${table} WHERE ledger_uuid = 'ledger-temp'`,
      );
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) expect(row.deleted_at).toBe(stamp);
    }
    const profileRow = db.get<{ deleted_at: number; updated_at: number }>(
      `SELECT deleted_at, updated_at FROM member_profiles WHERE member_id = ?`,
      [MEMBER_TEMP],
    );
    expect(profileRow).toEqual({ deleted_at: stamp, updated_at: stamp });

    const store = new SqliteSyncStore(db);
    const ledgers = await store.readAll('ledgers');
    expect(ledgers.find((item) => item.uuid === 'ledger-temp')?.deletedAt).toBe(stamp);
    const profiles = await store.readAll('memberProfiles');
    expect(profiles.find((item) => item.uuid === MEMBER_TEMP)?.deletedAt).toBe(stamp);
    const transactions = await store.readAll('transactions');
    expect(transactions.find((item) => item.uuid === 'temp-tx')?.deletedAt).toBe(stamp);
    expect(transactions.find((item) => item.uuid === 'family-tx')?.deletedAt).toBeNull();
  });

  it('墓碑时间晚于待清理数据的最大 updatedAt，避免同步 LWW 把旧数据拉回来', () => {
    const { db, repo } = prepare();
    repo.saveAccount(account('future-account', 'ledger-temp', NOW + 9000));
    repo.switchMyMember(MEMBER_B, NOW + 100);

    expect(repo.removeMemberIdentity(MEMBER_TEMP, NOW + 200)).toBe(true);

    const row = db.get<{ updated_at: number; deleted_at: number }>(
      `SELECT updated_at, deleted_at FROM ledgers WHERE uuid = 'ledger-temp'`,
    );
    expect(row).toEqual({ updated_at: NOW + 9001, deleted_at: NOW + 9001 });
    const accountRow = db.get<{ updated_at: number; deleted_at: number }>(
      `SELECT updated_at, deleted_at FROM accounts WHERE uuid = 'future-account'`,
    );
    expect(accountRow).toEqual({ updated_at: NOW + 9001, deleted_at: NOW + 9001 });
  });

  it('当前成员、空 ID、不存在的成员或没有数据的成员都不能清理', () => {
    const { repo } = prepare();

    expect(repo.removeMemberIdentity('', NOW + 300)).toBe(false);
    expect(repo.removeMemberIdentity('member-does-not-exist', NOW + 300)).toBe(false);
    expect(repo.removeMemberIdentity(MEMBER_TEMP, NOW + 300)).toBe(false);
    expect(repo.getMemberProfile(MEMBER_TEMP)).not.toBeNull();
    expect(repo.listLedgers().some((item) => item.uuid === 'ledger-temp')).toBe(true);

    expect(repo.removeMemberIdentity(MEMBER_C, NOW + 300)).toBe(false);

    repo.switchMyMember(MEMBER_B, NOW + 400);
    expect(repo.removeMemberIdentity(MEMBER_B, NOW + 500)).toBe(false);
    expect(repo.getMe()?.id).toBe(MEMBER_B);
    expect(repo.getMemberProfile(MEMBER_TEMP)).not.toBeNull();
  });

  it('只有成员资料、没有个人账本的成员也能清理资料，账本不受影响', () => {
    const { repo } = prepare();
    repo.saveMemberProfile(profile(MEMBER_C, '只有资料'));
    repo.switchMyMember(MEMBER_B, NOW + 100);

    expect(repo.removeMemberIdentity(MEMBER_C, NOW + 300)).toBe(true);
    expect(repo.getMemberProfile(MEMBER_C)).toBeNull();
    expect(repo.listLedgers()).toHaveLength(3);
  });

  it('清理中途数据库报错时整次回滚，不留下只删了一半的数据', () => {
    const { db, repo } = prepare();
    fillLedgers(repo);
    repo.switchMyMember(MEMBER_B, NOW + 100);
    db.exec(`
      CREATE TRIGGER fail_member_cleanup
      BEFORE UPDATE OF deleted_at ON member_profiles
      WHEN NEW.member_id = '${MEMBER_TEMP}'
      BEGIN
        SELECT RAISE(ABORT, 'member cleanup failed');
      END;
    `);

    expect(() => repo.removeMemberIdentity(MEMBER_TEMP, NOW + 500)).toThrow('member cleanup failed');

    expect(repo.getMemberProfile(MEMBER_TEMP)).not.toBeNull();
    expect(repo.listLedgers().some((item) => item.uuid === 'ledger-temp')).toBe(true);
    expect(repo.listAccounts('ledger-temp').map((item) => item.uuid)).toEqual(['temp-account']);
    expect(repo.listTransactions('ledger-temp').map((item) => item.uuid)).toEqual(['temp-tx']);
    expect(repo.getBudget('ledger-temp')).not.toBeNull();
  });
});
