/**
 * 云盘变更文件的解析、校验与路径规则。
 *
 * 远端文件来自网络，可能被截断、被手工改坏、或来自旧版本。
 * 因此解析必须是防御性的：任何不符合结构的内容都判为「解析失败」，
 * 由调用方决定保留原文件并告警，绝不能静默当成空数据合并进来。
 */

import { ENTITY_TYPES, type ChangeFile, type EntityType, type SyncEntity } from './types.js';

/** 变更文件格式版本。结构不兼容时递增。 */
export const CHANGE_FILE_VERSION = 1;

/** 成员 ID 只允许字母数字与连字符，防止它被用来构造越出目录的路径 */
const MEMBER_ID_PATTERN = /^[A-Za-z0-9-]{8,64}$/;

export function assertValidMemberId(memberId: string): void {
  if (!MEMBER_ID_PATTERN.test(memberId)) {
    throw new Error(`成员 ID 非法（需 8–64 位字母数字或连字符）: ${memberId}`);
  }
}

/** 分片文件名：<成员ID>-<年份>.json */
export function buildChangeFileName(memberId: string, year: number): string {
  assertValidMemberId(memberId);
  // 下限取 1970（epoch）而非 2000：设备时钟异常时 updatedAt 可能落到很早，
  // 那样只会多出一个孤立的分片文件，LWW 仍能正确裁决；
  // 若在这里抛错，会让整次同步因一条脏记录而中断，得不偿失。
  if (!Number.isInteger(year) || year < 1970 || year > 9999) {
    throw new Error(`年份非法: ${year}`);
  }
  return `${memberId}-${year}.json`;
}

/** 从文件名解析出成员 ID 与年份；不是变更文件则返回 null */
export function parseChangeFileName(name: string): { memberId: string; year: number } | null {
  const match = /^([A-Za-z0-9-]{8,64})-(\d{4})\.json$/.exec(name);
  if (match === null) return null;
  const memberId = match[1]!;
  const year = Number(match[2]!);
  if (year < 1970 || year > 9999) return null;
  return { memberId, year };
}

/** 拼接云盘路径，统一用正斜杠，末尾不带斜杠 */
export function joinPath(dir: string, name: string): string {
  const cleanDir = dir.replace(/\/+$/, '');
  return cleanDir === '' ? name : `${cleanDir}/${name}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 校验单条记录。只检查同步契约的三个字段，其余业务字段由各实体自行负责。
 * 返回 null 表示不合格。
 */
function validateEntity(value: unknown): SyncEntity | null {
  if (!isPlainObject(value)) return null;
  const { uuid, updatedAt, deletedAt } = value;
  if (typeof uuid !== 'string' || uuid.length < 1 || uuid.length > 64) return null;
  if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) return null;
  if (deletedAt !== null && (typeof deletedAt !== 'number' || !Number.isFinite(deletedAt))) return null;
  return value as unknown as SyncEntity;
}

export class ChangeFileParseError extends Error {
  override readonly name = 'ChangeFileParseError';
}

/**
 * 解析变更文件。结构不符时抛 ChangeFileParseError，调用方必须据此跳过该文件，
 * 而不是把它当成「没有数据」——后者会导致本地数据被错误地判为「对端没有」，
 * 进而在推送时把对端记录挤掉。
 */
export function parseChangeFile(raw: string): ChangeFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new ChangeFileParseError(`JSON 解析失败: ${(error as Error).message}`);
  }

  if (!isPlainObject(parsed)) {
    throw new ChangeFileParseError('顶层不是对象');
  }
  if (parsed['version'] !== CHANGE_FILE_VERSION) {
    throw new ChangeFileParseError(`不支持的版本: ${String(parsed['version'])}`);
  }
  if (typeof parsed['member'] !== 'string' || !MEMBER_ID_PATTERN.test(parsed['member'])) {
    throw new ChangeFileParseError('member 字段非法');
  }
  if (typeof parsed['year'] !== 'number' || !Number.isInteger(parsed['year'])) {
    throw new ChangeFileParseError('year 字段非法');
  }
  if (typeof parsed['updatedAt'] !== 'number' || !Number.isFinite(parsed['updatedAt'])) {
    throw new ChangeFileParseError('updatedAt 字段非法');
  }
  if (!isPlainObject(parsed['entities'])) {
    throw new ChangeFileParseError('entities 字段非法');
  }

  const rawEntities = parsed['entities'];
  const entities: Partial<Record<EntityType, SyncEntity[]>> = {};

  for (const type of ENTITY_TYPES) {
    const list = rawEntities[type];
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      throw new ChangeFileParseError(`entities.${type} 不是数组`);
    }
    const validated: SyncEntity[] = [];
    for (const item of list) {
      const entity = validateEntity(item);
      if (entity === null) {
        throw new ChangeFileParseError(`entities.${type} 中存在不合规记录`);
      }
      validated.push(entity);
    }
    // 同一文件内若出现重复 uuid，保留后出现的那条，避免合并时出现不确定结果
    const dedup = new Map<string, SyncEntity>();
    for (const entity of validated) {
      dedup.set(entity.uuid, entity);
    }
    entities[type] = Array.from(dedup.values());
  }

  return {
    version: CHANGE_FILE_VERSION,
    member: parsed['member'],
    year: parsed['year'],
    updatedAt: parsed['updatedAt'],
    entities,
  };
}

export function serializeChangeFile(file: ChangeFile): string {
  return JSON.stringify(file);
}

/** 按年份给记录分片。分片依据是 updatedAt，而非业务日期——被修改的老账会移动到新分片，由 LWW 自然处理。 */
export function yearOf(entity: SyncEntity): number {
  return new Date(entity.updatedAt).getFullYear();
}
