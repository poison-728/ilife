/**
 * 同步的本地状态：ETag 缓存 + 上次同步时间 + 当前账本。
 *
 * 两张表都由迁移 v5 建立，刻意存在 SQLite 里：
 *   - ETag 缓存必须与本地数据同生共死。本地库被清空或从备份恢复后，
 *     缓存若还留着，就会把「还没合并过」误判成「已合并过」，
 *     远端数据会被漏在门外——这是会丢数据的方向，不能接受。
 *   - 上次同步时间同理：它描述的是「这份本地数据」的同步状态。
 */

import type { SqliteDriver } from './driver';
import type { EtagCache } from '../sync/types';
import {
  markBackupExported,
  parseBackupReminderState,
  setBackupReminderInterval,
  snoozeBackupReminder,
  type BackupReminderIntervalDays,
  type BackupReminderState,
} from '../domain/backupReminder';

const LAST_SYNCED_AT = 'last_synced_at';
const CURRENT_LEDGER = 'current_ledger_uuid';
const DISMISSED_FAMILY = 'dismissed_family_ledgers';
const THEME_PREFERENCE = 'theme_preference';
const BACKUP_REMINDER = 'backup_reminder_state';

export class SqliteEtagCache implements EtagCache {
  constructor(private readonly db: SqliteDriver) {}

  async get(path: string): Promise<string | null> {
    const row = this.db.get<{ etag: string }>(
      `SELECT etag FROM sync_etag_cache WHERE path = ?`,
      [path],
    );
    return row === null ? null : row.etag;
  }

  async set(path: string, etag: string | null): Promise<void> {
    if (etag === null) {
      // null = 作废这份缓存，强制下次重新下载
      this.db.run(`DELETE FROM sync_etag_cache WHERE path = ?`, [path]);
      return;
    }
    this.db.run(
      `INSERT INTO sync_etag_cache (path, etag) VALUES (?, ?)
       ON CONFLICT(path) DO UPDATE SET etag = excluded.etag`,
      [path, etag],
    );
  }

  /** 换了云盘账号或地址时必须清空：旧远端的 ETag 与新远端毫无关系 */
  clear(): void {
    this.db.run(`DELETE FROM sync_etag_cache`);
  }
}

export class SyncMeta {
  constructor(private readonly db: SqliteDriver) {}

  getLastSyncedAt(): number | null {
    const row = this.db.get<{ value: string }>(
      `SELECT value FROM sync_meta WHERE key = ?`,
      [LAST_SYNCED_AT],
    );
    if (row === null) return null;
    const value = Number(row.value);
    return Number.isFinite(value) ? value : null;
  }

  setLastSyncedAt(now: number): void {
    this.db.run(
      `INSERT INTO sync_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [LAST_SYNCED_AT, String(now)],
    );
  }

  /**
   * 当前账本的选择。
   *
   * 放在这张表里是因为它是「本机状态」：换了账本后重启 App 仍停在同一个账本，
   * 否则每次重启都会跳回列表第一个——而两台手机的账本可能同名，顺序并不稳定。
   */
  getCurrentLedgerUuid(): string | null {
    const row = this.db.get<{ value: string }>(
      `SELECT value FROM sync_meta WHERE key = ?`,
      [CURRENT_LEDGER],
    );
    return row === null ? null : row.value;
  }

  setCurrentLedgerUuid(uuid: string): void {
    this.db.run(
      `INSERT INTO sync_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [CURRENT_LEDGER, uuid],
    );
  }

  /**
   * 用户已忽略「发现家庭账本」提示的账本 uuid。
   *
   * 存在这里而不是组件 state：提示一旦点掉就不该再弹，
   * 否则每次同步拉到数据都会重新提示一次，比不提示更烦人。
   */
  getDismissedFamilyLedgers(): string[] {
    const row = this.db.get<{ value: string }>(
      `SELECT value FROM sync_meta WHERE key = ?`,
      [DISMISSED_FAMILY],
    );
    if (row === null) return [];
    try {
      const parsed: unknown = JSON.parse(row.value);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((v): v is string => typeof v === 'string');
    } catch {
      // 存坏了就当没有：宁可多提示一次，也不能因此抛错影响同步
      return [];
    }
  }

  dismissFamilyLedger(uuid: string): void {
    const current = this.getDismissedFamilyLedgers();
    if (current.includes(uuid)) return;
    this.db.run(
      `INSERT INTO sync_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [DISMISSED_FAMILY, JSON.stringify([...current, uuid])],
    );
  }

  /**
   * 本机外观偏好。存在这里而不是同步实体里：它是每台手机的显示选择，
   * 不应在两台设备间互相覆盖，也不进入账本导出。
   */
  getThemePreference(): string | null {
    const row = this.db.get<{ value: string }>(
      `SELECT value FROM sync_meta WHERE key = ?`,
      [THEME_PREFERENCE],
    );
    return row === null ? null : row.value;
  }

  setThemePreference(value: string): void {
    this.db.run(
      `INSERT INTO sync_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [THEME_PREFERENCE, value],
    );
  }

  /**
   * 定期备份提醒偏好与计时。首次读取会把计时起点落库，
   * 保证后续读取不会因为「当前时间」变化而把起点不断往后推。
   */
  getBackupReminderState(now: number = Date.now(), initialBaselineAt?: number): BackupReminderState {
    const row = this.db.get<{ value: string }>(
      `SELECT value FROM sync_meta WHERE key = ?`,
      [BACKUP_REMINDER],
    );
    const state = parseBackupReminderState(row?.value, now, initialBaselineAt);
    if (row === null || JSON.stringify(state) !== row.value) {
      // 首次写入固定计时起点；损坏或缺字段的值顺带修复，避免下次按新的 now 漂移。
      this.saveBackupReminderState(state);
    }
    return state;
  }

  saveBackupReminderState(state: BackupReminderState): void {
    this.db.run(
      `INSERT INTO sync_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [BACKUP_REMINDER, JSON.stringify(state)],
    );
  }

  updateBackupReminderInterval(
    intervalDays: BackupReminderIntervalDays,
    now: number = Date.now(),
  ): BackupReminderState {
    const next = setBackupReminderInterval(this.getBackupReminderState(now), intervalDays);
    this.saveBackupReminderState(next);
    return next;
  }

  markBackupReminderExported(now: number = Date.now()): BackupReminderState {
    const next = markBackupExported(this.getBackupReminderState(now), now);
    this.saveBackupReminderState(next);
    return next;
  }

  snoozeBackupReminder(now: number = Date.now(), days?: number): BackupReminderState {
    const next = snoozeBackupReminder(this.getBackupReminderState(now), now, days);
    this.saveBackupReminderState(next);
    return next;
  }
}
