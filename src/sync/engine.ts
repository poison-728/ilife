/**
 * 同步引擎。
 *
 * 一次同步分两个阶段：
 *   阶段一（拉取）：把云盘上所有变更文件——包括自己的——合并进本地。
 *                    读自己的文件是为了接上「同一账号的另一台设备」写入的数据。
 *   阶段二（推送）：把本地全量记录按年份分片，写回自己的文件，写入时带 ETag 条件。
 *
 * 整个流程不关心传输协议，只调用 StorageBackend 的三个方法；
 * 也不关心实体含义，只按 EntityType 遍历。
 */

import {
  buildChangeFileName,
  joinPath,
  parseChangeFile,
  parseChangeFileName,
  serializeChangeFile,
  yearOf,
  ChangeFileParseError,
} from './changeFile';
import { mergeEntities } from './merge';
import {
  appendClockSkew,
  detectLocalClockSkew,
  detectRemoteClockSkew,
} from './clockSkew';
import {
  ENTITY_TYPES,
  type ChangeFile,
  type EntityType,
  type EtagCache,
  type LocalStore,
  type StorageBackend,
  type SyncEntity,
  type SyncOptions,
  type SyncReport,
} from './types';

export type { EtagCache };

/**
 * 归一化 ETag，仅用于**比较**：去掉弱标记 W/ 与首尾引号。
 * 发送 If-Match 时必须用服务端返回的原样值，不能用归一化后的。
 */
export function normalizeEtag(etag: string): string {
  return etag.trim().replace(/^W\//i, '').replace(/^"|"$/g, '');
}

export async function sync(
  backend: StorageBackend,
  store: LocalStore,
  options: SyncOptions,
): Promise<SyncReport> {
  const entityTypes = options.entityTypes ?? ENTITY_TYPES;
  const maxRetries = options.maxRetries ?? 3;
  const now = options.now ?? Date.now();
  const cache = options.etagCache;

  const report: SyncReport = {
    pulled: 0,
    pushed: 0,
    conflicts: 0,
    skipped: 0,
    failedFiles: [],
    aborted: false,
    clockSkews: [],
  };

  // ── 阶段一：拉取并合并 ────────────────────────────────────────────
  const files = await backend.listFiles(options.dir);
  // 服务端时间来自本次 PROPFIND 的 HTTP Date；缺失时不猜测、不告警。
  const serverTime = files.find((file) => typeof file.serverTime === 'number')?.serverTime ?? null;
  appendClockSkew(report.clockSkews, detectLocalClockSkew(now, serverTime));
  /** 记录本次读取到的 ETag，推送阶段用作条件写的依据 */
  const etagByPath = new Map<string, string | null>();

  for (const file of files) {
    const fileName = file.path.split('/').pop() ?? '';
    const parsed = parseChangeFileName(fileName);
    if (parsed === null) continue; // 不是变更文件，忽略

    // ETag 未变 → 内容必然与上次下载时相同，而上次的内容已经合并进本地
    // （合并是幂等的，再合并一次不会改变结果），因此可以安全跳过下载。
    if (cache !== undefined && file.etag !== null) {
      const cached = await cache.get(file.path);
      if (cached !== null && normalizeEtag(cached) === normalizeEtag(file.etag)) {
        etagByPath.set(file.path, file.etag);
        report.skipped += 1;
        continue;
      }
    }

    let raw;
    try {
      raw = await backend.readFile(file.path);
    } catch {
      report.failedFiles.push(file.path);
      continue;
    }
    if (raw.data === null) continue; // 列目录与读取之间被删了
    etagByPath.set(file.path, raw.etag);

    let changeFile: ChangeFile;
    try {
      changeFile = parseChangeFile(raw.data);
    } catch (error) {
      // 解析失败必须跳过并上报，绝不能当成「对端没有数据」，
      // 否则下一步推送会把对端的记录挤掉。
      if (error instanceof ChangeFileParseError) {
        report.failedFiles.push(file.path);
        continue; // 不写缓存：下次同步必须重试这份文件
      }
      throw error;
    }

    // 变更文件里的 updatedAt 是写入设备自己的钟；与同一次 PUT 的服务端
    // Last-Modified 相比可判断对端时钟偏差。只检查其他成员，自己的本机偏差
    // 已由上面的 HTTP Date 对比覆盖。没有元数据（或旧后端）时静默跳过。
    if (changeFile.member !== options.memberId) {
      appendClockSkew(
        report.clockSkews,
        detectRemoteClockSkew(
          changeFile.updatedAt,
          file.lastModified,
          changeFile.member,
        ),
      );
    }

    for (const type of entityTypes) {
      const incoming = changeFile.entities[type];
      if (incoming === undefined || incoming.length === 0) continue;
      const local = await store.readAll(type);
      const { merged, changed } = mergeEntities(local, incoming);
      if (changed > 0) {
        await store.upsertMany(type, merged);
        report.pulled += changed;
      }
    }

    // 必须在合并全部落库之后才写缓存：顺序反了的话，中途崩溃会让下次同步
    // 误以为这份文件已经合并过，从而把远端数据漏在门外。
    if (cache !== undefined && raw.etag !== null) {
      await cache.set(file.path, raw.etag);
    }
  }

  // ── 阶段二：按年份分片推送 ────────────────────────────────────────
  // 按年份分组：每条记录归入它 updatedAt 所在的年份分片。
  const byYear = new Map<number, Map<EntityType, SyncEntity[]>>();
  for (const type of entityTypes) {
    const all = await store.readAll(type);
    for (const entity of all) {
      const year = yearOf(entity);
      let yearMap = byYear.get(year);
      if (yearMap === undefined) {
        yearMap = new Map();
        byYear.set(year, yearMap);
      }
      const list = yearMap.get(type);
      if (list === undefined) {
        yearMap.set(type, [entity]);
      } else {
        list.push(entity);
      }
    }
  }

  for (const [year, yearMap] of byYear) {
    const path = joinPath(options.dir, buildChangeFileName(options.memberId, year));

    let attempt = 0;
    // 首次写入必须带条件，不能无条件写：
    // 同一成员的另一台设备可能刚好也在写这个文件，无条件写会让两者互相覆盖。
    // 阶段一已读过该文件，直接复用其 ETag，省一次请求。
    let ifMatch: string | null | undefined = etagByPath.get(path) ?? undefined;

    while (attempt <= maxRetries) {
      // 每次尝试都重新读取本地全量：冲突意味着别的设备刚写过，
      // 期间本地可能已因阶段一之外的路径变化，必须以最新状态写出。
      const entities: Partial<Record<EntityType, SyncEntity[]>> = {};
      for (const type of entityTypes) {
        const list = yearMap.get(type);
        if (list !== undefined && list.length > 0) {
          entities[type] = list;
        }
      }

      const payload = serializeChangeFile({
        version: 1,
        member: options.memberId,
        year,
        updatedAt: now,
        entities,
      });

      try {
        const newEtag = await backend.writeFile(path, payload, ifMatch);
        report.pushed += Array.from(yearMap.values()).reduce((sum, list) => sum + list.length, 0);
        // 缓存写入后的 ETag：下次同步时这份文件的内容与本地一致，可以跳过下载
        if (cache !== undefined) await cache.set(path, newEtag);
        break;
      } catch (error) {
        const isConflict =
          error instanceof Error && error.name === 'PreconditionFailedError';
        if (!isConflict) throw error;

        report.conflicts += 1;
        attempt += 1;
        if (attempt > maxRetries) {
          report.aborted = true;
          // 重试耗尽：缓存作废，下次同步必须重新下载这份文件
          if (cache !== undefined) await cache.set(path, null);
          break;
        }

        // 重读自己的文件，把其中内容合并进本地，再基于最新状态重试
        const reread = await backend.readFile(path);
        ifMatch = reread.etag;
        if (reread.data !== null) {
          try {
            const changeFile = parseChangeFile(reread.data);
            for (const type of entityTypes) {
              const incoming = changeFile.entities[type];
              if (incoming === undefined || incoming.length === 0) continue;
              const local = await store.readAll(type);
              const { merged } = mergeEntities(local, incoming);
              await store.upsertMany(type, merged);
              yearMap.set(type, merged.filter((e) => yearOf(e) === year));
            }
          } catch (parseError) {
            if (parseError instanceof ChangeFileParseError) {
              report.failedFiles.push(path);
              report.aborted = true;
              if (cache !== undefined) await cache.set(path, null);
              break;
            }
            throw parseError;
          }
        } else {
          // 文件在读取后被删除：下一次按「必须不存在」写入
          ifMatch = null;
        }
      }
    }
  }

  return report;
}
