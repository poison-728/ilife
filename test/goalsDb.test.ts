import { createRequire } from 'node:module';

import { beforeEach, describe, expect, it } from 'vitest';

import type { SqliteDriver, SqlParam } from '../src/db/driver';
import { Repositories } from '../src/db/repositories';
import { migrate } from '../src/db/schema';
import { SqliteSyncStore } from '../src/db/syncStore';
import type { Goal } from '../src/domain/types';
import type { SyncEntity } from '../src/sync/types';

const nodeRequire = createRequire(import.meta.url);
const { DatabaseSync } = nodeRequire('node:sqlite') as typeof import('node:sqlite');

/** 用真实 SQLite 跑目标仓储的 SQL（与 db.test.ts 的测试驱动同一口径） */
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

let db: NodeSqliteDriver;
let repo: Repositories;
const LEDGER = 'ledger-goals';
const NOW = 1_790_000_000_000;

function makeGoal(overrides: Partial<Goal> = {}): Goal {
  return {
    uuid: 'goal-travel',
    updatedAt: NOW,
    deletedAt: null,
    ledgerUuid: LEDGER,
    name: '旅行',
    targetAmount: 100000,
    currentAmount: 25000,
    deadline: '2027-06-30',
    status: 'active',
    ...overrides,
  };
}

beforeEach(() => {
  db = new NodeSqliteDriver();
  migrate(db);
  repo = new Repositories(db);
});

describe('repositories：账本目标', () => {
  it('完整字段可往返，金额仍是整数分', () => {
    const saved = makeGoal();
    repo.saveGoal(saved);

    expect(repo.listGoals(LEDGER)).toEqual([saved]);
    expect(Number.isInteger(repo.listGoals(LEDGER)[0]!.targetAmount)).toBe(true);
    expect(Number.isInteger(repo.listGoals(LEDGER)[0]!.currentAmount)).toBe(true);
  });

  it('无截止日期用 null 往返，不变成空串', () => {
    repo.saveGoal(makeGoal({ deadline: null }));
    expect(repo.listGoals(LEDGER)[0]!.deadline).toBeNull();
  });

  it('同一 uuid 再存是更新进度而不是新增一条', () => {
    const saved = makeGoal();
    repo.saveGoal(saved);
    repo.saveGoal({
      ...saved,
      currentAmount: 125050,
      status: 'done',
      updatedAt: NOW + 1,
    });

    const goals = repo.listGoals(LEDGER);
    expect(goals).toHaveLength(1);
    expect(goals[0]).toMatchObject({ currentAmount: 125050, status: 'done', updatedAt: NOW + 1 });
  });

  it('不同账本的目标互不干扰', () => {
    repo.saveGoal(makeGoal({ uuid: 'g-personal', ledgerUuid: 'ledger-personal' }));
    repo.saveGoal(makeGoal({ uuid: 'g-family', ledgerUuid: LEDGER }));

    expect(repo.listGoals(LEDGER).map((g) => g.uuid)).toEqual(['g-family']);
    expect(repo.listGoals('ledger-personal').map((g) => g.uuid)).toEqual(['g-personal']);
  });

  it('数据库仍拒绝目标金额非正数', () => {
    expect(() => repo.saveGoal(makeGoal({ targetAmount: 0 }))).toThrow();
    expect(() => repo.saveGoal(makeGoal({ targetAmount: -100 }))).toThrow();
  });
});

describe('repositories：目标软删除与同步', () => {
  it('软删除后列表看不到，但记录与墓碑仍在库里，且更新时间前进', () => {
    const saved = makeGoal();
    repo.saveGoal(saved);

    repo.softDeleteGoal(saved.uuid, NOW + 5);
    expect(repo.listGoals(LEDGER)).toHaveLength(0);

    const raw = db.get<Record<string, unknown>>('SELECT * FROM goals WHERE uuid = ?', [saved.uuid]);
    expect(raw).not.toBeNull();
    expect(raw!['deleted_at']).toBe(NOW + 5);
    expect(raw!['updated_at']).toBe(NOW + 5);
    expect(raw!['name']).toBe('旅行'); // 墓碑保留业务字段，不做物理删除
  });

  it('同步存储能读到目标墓碑；远端墓碑合并后业务列表随之隐藏', async () => {
    const store = new SqliteSyncStore(db);
    const saved = makeGoal();
    repo.saveGoal(saved);

    // 远端以更大的 updatedAt 传来同 uuid 的墓碑
    const remoteTombstone: SyncEntity = {
      ...saved,
      updatedAt: NOW + 10,
      deletedAt: NOW + 10,
    };
    await store.upsertMany('goals', [remoteTombstone]);

    expect(repo.listGoals(LEDGER)).toHaveLength(0);
    const all = (await store.readAll('goals')) as Goal[];
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ uuid: saved.uuid, deletedAt: NOW + 10, updatedAt: NOW + 10 });
  });

  it('已存金额与状态的修改能通过同步存储整行往返', async () => {
    const store = new SqliteSyncStore(db);
    const saved = makeGoal();
    repo.saveGoal(saved);

    const updated: Goal = {
      ...saved,
      currentAmount: 88000,
      deadline: '2027-08-15',
      updatedAt: NOW + 1,
    };
    await store.upsertMany('goals', [updated]);

    const [read] = (await store.readAll('goals')) as Goal[];
    expect(read).toMatchObject({
      currentAmount: 88000,
      deadline: '2027-08-15',
      targetAmount: 100000,
      status: 'active',
    });
  });
});
