/**
 * 导出与备份（纯函数）。
 *
 * 两类产物，口径完全不同，不要混用：
 *   - **CSV** 给人看（Excel 打开）。只含未删除的账目，金额换算成元，分类/账户显示名字。
 *   - **JSON 备份** 给程序恢复。含**全部记录与墓碑**，金额保持整数分，字段保持原样。
 *
 * 备份必须含墓碑：恢复后若墓碑丢了，对端会把「已删除」当成「从未存在」重新插回来。
 */

import { ENTITY_TYPES, type EntityType, type SyncEntity } from '../sync/types';
import type { Member, Transaction } from './types';
import { isLive } from './types';
import { centsToYuanString } from './money';

/** 备份格式版本。结构不兼容时递增。 */
export const BACKUP_VERSION = 1;

// ── CSV ────────────────────────────────────────────────────────────

/**
 * UTF-8 BOM。
 *
 * Excel 靠它识别编码，没有它中文会显示成乱码——这是「导出 CSV 用 Excel 打开不乱码」
 * 这条验收标准的全部关键。写入文件时必须原样带上。
 */
export const UTF8_BOM = '\uFEFF';

export const CSV_HEADER = [
  '日期',
  '类型',
  '金额(元)',
  '主分类',
  '子标签',
  '账户',
  '转入账户',
  '备注',
  '记账人',
] as const;

const TYPE_LABEL: Record<Transaction['type'], string> = {
  expense: '支出',
  income: '收入',
  transfer: '转账',
};

/**
 * 按 RFC 4180 转义单个字段。
 *
 * 含逗号、引号、换行的字段必须整体加引号，内部引号要翻倍。
 * 不转义的话，备注里一个逗号就会让 Excel 的列全部错位。
 */
export function escapeCsvField(value: string): string {
  if (!/[",\r\n]/.test(value)) return value;
  return `"${value.replace(/"/g, '""')}"`;
}

/** 把表头与数据行拼成 CSV 文本（含 BOM，行尾用 CRLF） */
export function toCsv(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const lines = [header, ...rows].map((row) => row.map(escapeCsvField).join(','));
  return UTF8_BOM + lines.join('\r\n');
}

/** 名称查表：uuid → 显示名。查不到时返回 null，由调用方决定怎么显示 */
export interface CsvLookups {
  categoryName(uuid: string | null): string | null;
  accountName(uuid: string | null): string | null;
  memberName(memberId: string): string | null;
}

/**
 * 生成账目的 CSV 数据行。
 *
 * 只导出未删除的账目——已删除的记录对用户没有意义，
 * 导出来只会让人以为「这笔还在」。
 *
 * 金额导出为**元**（两位小数）：Excel 里看「35.00」比看「3500」符合直觉。
 * 方向由「类型」列表达，金额列恒为正，与数据模型一致。
 */
export function buildTransactionCsvRows(
  transactions: readonly Transaction[],
  lookups: CsvLookups,
): string[][] {
  return transactions.filter(isLive).map((tx) => [
    tx.occurredOn,
    TYPE_LABEL[tx.type],
    centsToYuanString(tx.amount),
    tx.type === 'transfer' ? '' : (lookups.categoryName(tx.categoryUuid) ?? '未分类'),
    lookups.categoryName(tx.subCategoryUuid) ?? '',
    lookups.accountName(tx.accountUuid) ?? '未知账户',
    tx.type === 'transfer' ? (lookups.accountName(tx.toAccountUuid) ?? '未知账户') : '',
    tx.note,
    lookups.memberName(tx.createdBy) ?? tx.createdBy,
  ]);
}

// ── JSON 备份 ──────────────────────────────────────────────────────

export interface BackupFile {
  version: number;
  /** 导出时间（毫秒），仅用于让人看出这份备份是哪天的 */
  exportedAt: number;
  /** 导出时的库结构版本；恢复时若高于本机版本则拒绝 */
  schemaVersion: number;
  /** 本机成员（本地表，不参与同步，但恢复时必须一起回来，否则 App 会回到首次启动） */
  member: Member | null;
  /** 全部记录，**含墓碑** */
  entities: Partial<Record<EntityType, SyncEntity[]>>;
}

export class BackupParseError extends Error {
  override readonly name = 'BackupParseError';
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 只校验同步契约的三个字段；业务字段由各实体自己负责（与变更文件同一套口径） */
function validateEntity(value: unknown): SyncEntity | null {
  if (!isPlainObject(value)) return null;
  const { uuid, updatedAt, deletedAt } = value;
  if (typeof uuid !== 'string' || uuid.length < 1 || uuid.length > 64) return null;
  if (typeof updatedAt !== 'number' || !Number.isFinite(updatedAt)) return null;
  if (deletedAt !== null && (typeof deletedAt !== 'number' || !Number.isFinite(deletedAt))) {
    return null;
  }
  return value as unknown as SyncEntity;
}

function validateMember(value: unknown): Member | null {
  if (value === null) return null;
  if (!isPlainObject(value)) throw new BackupParseError('member 字段非法');
  const { id, nickname, avatar, isMe, createdAt } = value;
  if (typeof id !== 'string' || id === '') throw new BackupParseError('member.id 非法');
  if (typeof nickname !== 'string') throw new BackupParseError('member.nickname 非法');
  if (typeof createdAt !== 'number' || !Number.isFinite(createdAt)) {
    throw new BackupParseError('member.createdAt 非法');
  }
  return {
    id,
    nickname,
    avatar: typeof avatar === 'string' ? avatar : '',
    isMe: isMe === true,
    createdAt,
  };
}

/**
 * 解析备份文件。
 *
 * 备份来自用户自己选的文件，可能被截断、被改坏、或来自更旧的版本，
 * 所以解析必须防御性：任何不合结构的内容都抛错，由调用方提示用户，
 * **绝不能静默当成空数据**——那会让用户以为「恢复成功」而实际什么都没恢复。
 */
export function parseBackup(raw: string): BackupFile {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new BackupParseError(`不是合法的 JSON：${(error as Error).message}`);
  }

  if (!isPlainObject(parsed)) throw new BackupParseError('顶层不是对象');
  if (parsed['version'] !== BACKUP_VERSION) {
    throw new BackupParseError(`不支持的备份版本：${String(parsed['version'])}`);
  }
  if (typeof parsed['exportedAt'] !== 'number' || !Number.isFinite(parsed['exportedAt'])) {
    throw new BackupParseError('exportedAt 字段非法');
  }
  if (typeof parsed['schemaVersion'] !== 'number' || !Number.isInteger(parsed['schemaVersion'])) {
    throw new BackupParseError('schemaVersion 字段非法');
  }
  if (!isPlainObject(parsed['entities'])) throw new BackupParseError('entities 字段非法');

  const member = validateMember(parsed['member'] ?? null);

  const rawEntities = parsed['entities'];
  const entities: Partial<Record<EntityType, SyncEntity[]>> = {};

  for (const type of ENTITY_TYPES) {
    const list = rawEntities[type];
    if (list === undefined) continue;
    if (!Array.isArray(list)) throw new BackupParseError(`entities.${type} 不是数组`);

    const validated: SyncEntity[] = [];
    for (const item of list) {
      const entity = validateEntity(item);
      if (entity === null) throw new BackupParseError(`entities.${type} 中存在不合规记录`);
      validated.push(entity);
    }
    // 重复 uuid 保留后出现的那条，避免恢复结果不确定
    const dedup = new Map<string, SyncEntity>();
    for (const entity of validated) dedup.set(entity.uuid, entity);
    entities[type] = Array.from(dedup.values());
  }

  return {
    version: BACKUP_VERSION,
    exportedAt: parsed['exportedAt'],
    schemaVersion: parsed['schemaVersion'],
    member,
    entities,
  };
}

export function serializeBackup(file: BackupFile): string {
  return JSON.stringify(file);
}

/** 备份里的记录总数（含墓碑），用于恢复前后给用户看数字对不对得上 */
export function countBackupRecords(file: BackupFile): number {
  let total = 0;
  for (const type of ENTITY_TYPES) total += file.entities[type]?.length ?? 0;
  return total;
}
