/**
 * 记录级合并算法（Last-Write-Wins + 墓碑）。
 *
 * 合并必须满足三条代数性质，否则两端会算出不同结果并在下次同步时无限翻转：
 *   1. 交换律：merge(A, B) 与 merge(B, A) 结果相同
 *   2. 结合律：merge(merge(A, B), C) 与 merge(A, merge(B, C)) 结果相同
 *   3. 幂等：  merge(A, A) 与 A 结果相同
 *
 * 前两条靠「按 uuid 索引 + 单条裁决函数是全序」保证；
 * 第三条靠「同一条记录裁决结果稳定」保证。
 */

import type { SyncEntity } from './types.js';

/**
 * 稳定序列化：对象键按字典序排序，保证同一份数据在任何设备上序列化结果一致。
 * 这是「相同 updatedAt 时的确定性裁决」的基础——不能用 JSON.stringify 的默认顺序，
 * 因为不同引擎对键顺序的处理不保证一致。
 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

/**
 * 单条记录的全序比较。返回正数表示 a 更新，负数表示 b 更新，0 表示完全相同。
 *
 * 主判据是 updatedAt；相等时用内容字典序做确定性裁决。
 * 这一步不能省：若两条记录 updatedAt 相同但内容不同（例如两台手机时钟一致但各改了字段），
 * 没有确定性规则的话两端会各自选自己那份，下次同步再翻转，永不收敛。
 */
export function compareVersion(a: SyncEntity, b: SyncEntity): number {
  if (a.updatedAt !== b.updatedAt) {
    return a.updatedAt - b.updatedAt;
  }
  const sa = stableStringify(a);
  const sb = stableStringify(b);
  if (sa === sb) return 0;
  return sa < sb ? -1 : 1;
}

/** 在两条同 uuid 的记录里选出胜出者。完全相同时返回 a（此时返回哪个都一样）。 */
export function pickWinner<T extends SyncEntity>(a: T, b: T): T {
  return compareVersion(a, b) >= 0 ? a : b;
}

export interface MergeResult<T extends SyncEntity> {
  /** 合并后的完整集合，按 uuid 升序排列（保证输出稳定可比对） */
  merged: T[];
  /** 本次实际发生变化（新增或被替换）的记录数 */
  changed: number;
}

/**
 * 合并两组记录。
 *
 * - 只存在于一侧的记录：保留
 * - 两侧都有的：取 compareVersion 胜出者
 * - 墓碑（deletedAt 非 null）与普通记录同等参与裁决：删除也是一次「写入」，
 *   谁的 updatedAt 大谁说了算，因此「后删的赢」和「后改的赢」规则一致。
 */
export function mergeEntities<T extends SyncEntity>(local: T[], remote: T[]): MergeResult<T> {
  const map = new Map<string, T>();
  let changed = 0;

  for (const item of local) {
    map.set(item.uuid, item);
  }

  for (const item of remote) {
    const existing = map.get(item.uuid);
    if (existing === undefined) {
      map.set(item.uuid, item);
      changed += 1;
      continue;
    }
    const winner = pickWinner(existing, item);
    if (winner !== existing) {
      map.set(item.uuid, winner);
      changed += 1;
    }
  }

  const merged = Array.from(map.values()).sort((x, y) => (x.uuid < y.uuid ? -1 : x.uuid > y.uuid ? 1 : 0));
  return { merged, changed };
}

/**
 * 判断某条记录是否已被墓碑标记。
 * 墓碑记录必须保留在集合里参与同步，不能在本地物理删除，
 * 否则对端会把「已删除」当成「从未存在」而重新插入。
 */
export function isTombstone(entity: SyncEntity): boolean {
  return entity.deletedAt !== null;
}
