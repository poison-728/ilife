/**
 * expo-sqlite 驱动实现。
 *
 * 与 test/db.test.ts 里的 node:sqlite 实现同一套 SqliteDriver 接口——
 * 这正是「存储适配层可替换」的价值：数据层代码完全不知道自己跑在哪个 SQLite 上。
 */

import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite';

import type { SqliteDriver, SqlParam } from './driver';

export class ExpoSqliteDriver implements SqliteDriver {
  private readonly db: SQLiteDatabase;
  private depth = 0;

  constructor(databaseName: string) {
    this.db = openDatabaseSync(databaseName);
    // WAL：读写不互相阻塞，且崩溃后恢复更好。
    // 注意 WAL 会产生 -wal / -shm 两个附属文件，
    // 这也是「不能把 .db 文件直接丢云盘同步」的原因之一。
    this.db.execSync('PRAGMA journal_mode = WAL');
    this.db.execSync('PRAGMA foreign_keys = ON');
  }

  exec(sql: string): void {
    this.db.execSync(sql);
  }

  run(sql: string, params: readonly SqlParam[] = []): void {
    this.db.runSync(sql, params as SqlParam[]);
  }

  get<T = Record<string, unknown>>(sql: string, params: readonly SqlParam[] = []): T | null {
    const row = this.db.getFirstSync(sql, params as SqlParam[]);
    return (row as T | null | undefined) ?? null;
  }

  all<T = Record<string, unknown>>(sql: string, params: readonly SqlParam[] = []): T[] {
    return this.db.getAllSync(sql, params as SqlParam[]) as T[];
  }

  transaction<T>(fn: () => T): T {
    // 支持嵌套调用：只有最外层真正开事务，避免内层 COMMIT 提前结束外层事务
    if (this.depth > 0) {
      this.depth += 1;
      try {
        return fn();
      } finally {
        this.depth -= 1;
      }
    }

    this.depth += 1;
    this.db.execSync('BEGIN');
    try {
      const result = fn();
      this.db.execSync('COMMIT');
      return result;
    } catch (error) {
      this.db.execSync('ROLLBACK');
      throw error;
    } finally {
      this.depth -= 1;
    }
  }

  /** 关闭连接。App 退到后台被回收时不必调用，重开时会重新打开。 */
  close(): void {
    this.db.closeSync();
  }
}
