import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

import type { SqliteDriver, SqlParam } from '../src/db/driver';
import { BackupRepository } from '../src/db/backup';
import { migrate, SCHEMA_VERSION } from '../src/db/schema';
import { SyncMeta } from '../src/db/syncState';
import {
  BACKUP_REMINDER_SNOOZE_DAYS,
  DEFAULT_BACKUP_REMINDER_DAYS,
  createDefaultBackupReminderState,
  describeBackupReminder,
  describeBackupReminderSummary,
  formatLocalDateTime,
  getBackupReminderStatus,
  markBackupExported,
  parseBackupReminderState,
  setBackupReminderInterval,
  snoozeBackupReminder,
} from '../src/domain/backupReminder';

const nodeRequire = createRequire(import.meta.url);
const { DatabaseSync } = nodeRequire('node:sqlite') as typeof import('node:sqlite');

class NodeSqliteDriver implements SqliteDriver {
  private readonly db = new DatabaseSync(':memory:');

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

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.UTC(2026, 11, 28, 8, 0, 0);

function makeMeta(): { db: NodeSqliteDriver; meta: SyncMeta } {
  const db = new NodeSqliteDriver();
  migrate(db);
  return { db, meta: new SyncMeta(db) };
}

describe('定期备份提醒纯规则', () => {
  it('默认每 7 天，首次启用给一个周期宽限，到期毫秒精确触发', () => {
    const state = createDefaultBackupReminderState(T0);
    expect(state.intervalDays).toBe(DEFAULT_BACKUP_REMINDER_DAYS);
    expect(state.baselineAt).toBe(T0);
    expect(state.lastExportedAt).toBeNull();

    expect(getBackupReminderStatus(state, T0 + 7 * DAY - 1)).toMatchObject({
      enabled: true,
      due: false,
      nextDueAt: T0 + 7 * DAY,
    });
    expect(getBackupReminderStatus(state, T0 + 7 * DAY).due).toBe(true);
  });

  it('老用户首次初始化可用成员创建时间做起点，已有数据到期即提醒', () => {
    const state = createDefaultBackupReminderState(T0, T0 - 20 * DAY);
    const status = getBackupReminderStatus(state, T0);
    expect(status.elapsedDays).toBe(20);
    expect(status.due).toBe(true);
    expect(describeBackupReminder(state, T0)).toContain('20 天');
  });

  it('关闭后永不提醒，即使过了很久；重新开启后按原计时起点判断', () => {
    const off = setBackupReminderInterval(createDefaultBackupReminderState(T0), 0);
    expect(getBackupReminderStatus(off, T0 + 1000 * DAY)).toEqual({
      enabled: false,
      due: false,
      snoozed: false,
      nextDueAt: null,
      elapsedDays: 1000,
    });

    const backOn = setBackupReminderInterval(off, 14);
    expect(backOn.intervalDays).toBe(14);
    expect(getBackupReminderStatus(backOn, T0 + 13 * DAY).due).toBe(false);
    expect(getBackupReminderStatus(backOn, T0 + 14 * DAY).due).toBe(true);
  });

  it('切换间隔保留计时起点、清除暂缓，切到更短周期可立即到期', () => {
    const snoozed = snoozeBackupReminder(createDefaultBackupReminderState(T0), T0 + 20 * DAY, 3);
    expect(getBackupReminderStatus(snoozed, T0 + 20 * DAY).due).toBe(false);

    const shorter = setBackupReminderInterval(snoozed, 7);
    expect(shorter.snoozedUntil).toBeNull();
    expect(shorter.baselineAt).toBe(T0);
    expect(getBackupReminderStatus(shorter, T0 + 20 * DAY).due).toBe(true);
  });

  it('稍后提醒在自然到期前触发时，推迟到暂缓截止时间', () => {
    const state = createDefaultBackupReminderState(T0);
    // 第 6 天点「稍后」，3 天后是第 9 天，晚于原本第 7 天的到期点
    const snoozed = snoozeBackupReminder(state, T0 + 6 * DAY, BACKUP_REMINDER_SNOOZE_DAYS);
    const during = getBackupReminderStatus(snoozed, T0 + 8 * DAY);
    expect(during.due).toBe(false);
    expect(during.snoozed).toBe(true);
    expect(during.nextDueAt).toBe(T0 + 9 * DAY);

    const after = getBackupReminderStatus(snoozed, T0 + 9 * DAY);
    expect(after.due).toBe(true);
    expect(after.snoozed).toBe(false);
  });

  it('导出完整备份重置计时与暂缓并记录导出时间；间隔偏好不变', () => {
    const before = snoozeBackupReminder(
      setBackupReminderInterval(createDefaultBackupReminderState(T0), 14),
      T0 + 5 * DAY,
      3,
    );
    const after = markBackupExported(before, T0 + 6 * DAY);
    expect(after).toEqual({
      intervalDays: 14,
      baselineAt: T0 + 6 * DAY,
      lastExportedAt: T0 + 6 * DAY,
      snoozedUntil: null,
    });
    expect(getBackupReminderStatus(after, T0 + 6 * DAY + 13 * DAY).due).toBe(false);
    expect(describeBackupReminder(after, T0 + 20 * DAY)).toContain('已 14 天');
    expect(describeBackupReminderSummary(after, T0)).toContain('每 14 天提醒');
  });

  it('解析器容忍空值、坏 JSON、数组、非法间隔和负时间戳', () => {
    const badInputs = [
      null,
      undefined,
      '',
      '{broken',
      '[]',
      '"x"',
      '{"intervalDays":99,"baselineAt":-5,"lastExportedAt":"bad","snoozedUntil":Infinity}',
    ];
    for (const raw of badInputs) {
      const parsed = parseBackupReminderState(raw, T0, T0 - DAY);
      expect(parsed).toEqual({
        intervalDays: 7,
        baselineAt: T0 - DAY,
        lastExportedAt: null,
        snoozedUntil: null,
      });
    }

    expect(formatLocalDateTime(null)).toBe('从未');
    expect(formatLocalDateTime(T0)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });
});

describe('定期备份提醒本机持久化（SyncMeta）', () => {
  it('首次读取把计时起点落库，后续读取起点不随 now 漂移，重开实例仍在', () => {
    const { db, meta } = makeMeta();
    const first = meta.getBackupReminderState(T0, T0 - DAY);
    const later = new SyncMeta(db).getBackupReminderState(T0 + 5 * DAY, T0 - DAY);
    expect(later).toEqual(first);
    expect(later.baselineAt).toBe(T0 - DAY);
  });

  it('修改间隔、稍后提醒、导出记录跨实例一致；损坏存储会自修复且不漂移', () => {
    const { db, meta } = makeMeta();
    meta.getBackupReminderState(T0);
    meta.updateBackupReminderInterval(30, T0 + DAY);
    meta.snoozeBackupReminder(T0 + 2 * DAY, 3);
    const exported = meta.markBackupReminderExported(T0 + 3 * DAY);
    expect(new SyncMeta(db).getBackupReminderState(T0 + 4 * DAY)).toEqual(exported);

    db.run(
      `UPDATE sync_meta SET value = 'not-json' WHERE key = 'backup_reminder_state'`,
    );
    const repaired = meta.getBackupReminderState(T0 + 10 * DAY, T0 - 2 * DAY);
    expect(repaired.baselineAt).toBe(T0 - 2 * DAY);
    expect(meta.getBackupReminderState(T0 + 11 * DAY, T0 - 99 * DAY)).toEqual(repaired);
  });

  it('备份恢复覆盖业务数据时保留本机提醒偏好与计时，不同步也不进备份', () => {
    const { db, meta } = makeMeta();
    meta.getBackupReminderState(T0);
    const exportedBackup = new BackupRepository(db).exportAll(T0 + DAY, SCHEMA_VERSION);
    // 提醒设置只存在 sync_meta，序列化备份的 entities 里没有对应实体
    expect('sync_meta' in exportedBackup.entities).toBe(false);

    meta.updateBackupReminderInterval(30, T0 + 2 * DAY);
    meta.markBackupReminderExported(T0 + 3 * DAY);
    new BackupRepository(db).restore(exportedBackup, SCHEMA_VERSION);

    const afterRestore = meta.getBackupReminderState(T0 + 4 * DAY);
    expect(afterRestore.intervalDays).toBe(30);
    expect(afterRestore.lastExportedAt).toBe(T0 + 3 * DAY);
  });
});
