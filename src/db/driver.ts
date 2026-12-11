/**
 * SQLite 驱动抽象。
 *
 * 目的：让数据层代码不直接依赖 expo-sqlite，从而能在 Node 里用 node:sqlite
 * 跑真实 SQL 测试——测试覆盖的是真正会执行的语句，而不是 mock 出来的假象。
 *
 * 两个实现：
 *   - src/db/expoDriver.ts  —— App 里用（expo-sqlite）
 *   - test/ 里用 node:sqlite —— 测试用
 */

/** 参数只能是 SQLite 原生支持的类型 */
export type SqlParam = string | number | null | Uint8Array;

export interface SqliteDriver {
  /** 执行多条语句（建表、迁移）。不返回结果。 */
  exec(sql: string): void;
  /** 执行单条写语句 */
  run(sql: string, params?: readonly SqlParam[]): void;
  /** 查询单行，无结果返回 null */
  get<T = Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): T | null;
  /** 查询多行 */
  all<T = Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): T[];
  /** 在事务里执行；抛错时回滚 */
  transaction<T>(fn: () => T): T;
}
