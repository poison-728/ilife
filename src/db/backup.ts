/**
 * 备份的导出与恢复（数据层）。
 *
 * 与同步存储共用同一套「整行替换」写入，但语义不同：
 *   - 同步是**合并**（保留本地没有的记录）
 *   - 恢复是**替换**（本地记录全部让位给备份）
 *
 * 恢复是破坏性操作，因此：
 *   1. 整个过程在**一个事务**里，中途失败全部回滚，不留半截状态
 *   2. 必须清空 ETag 缓存——缓存若留着，会把「还没合并过」误判成「已合并过」，
 *      远端数据会被漏在门外，这是会丢数据的方向
 *   3. 备份的 schemaVersion 高于本机时拒绝恢复（缺列会导致字段被静默丢弃）
 */

import { ENTITY_SPECS, SYNC_COLUMNS } from './mappers';
import { backfillMemberProfiles } from './backfill';
import { SqliteEtagCache, SyncMeta } from './syncState';
import type { SqliteDriver, SqlParam } from './driver';
import { BACKUP_VERSION, type BackupFile } from '../domain/export';
import { ENTITY_TYPES, type EntityType, type SyncEntity } from '../sync/types';
import type { Member } from '../domain/types';

export class BackupVersionError extends Error {
  override readonly name = 'BackupVersionError';
}

export interface RestoreResult {
  /** 恢复的记录总数（含墓碑） */
  records: number;
  /** 恢复出来的账本数；界面据此提示用户重新选择账本 */
  ledgers: number;
}

export class BackupRepository {
  constructor(private readonly db: SqliteDriver) {}

  /**
   * 导出全部数据。
   *
   * 读的是**含墓碑**的全量记录（走 syncStore 同一套映射），
   * 因为备份要能原样还原「这条被删过」这个事实。
   */
  exportAll(now: number, schemaVersion: number): BackupFile {
    const entities: Partial<Record<EntityType, SyncEntity[]>> = {};

    for (const type of ENTITY_TYPES) {
      const spec = ENTITY_SPECS[type];
      const rows = this.db.all(`SELECT * FROM ${spec.table}`);
      if (rows.length === 0) continue;
      entities[type] = rows.map((row) => spec.fromRow(row));
    }

    return {
      version: BACKUP_VERSION,
      exportedAt: now,
      schemaVersion,
      member: this.readMember(),
      entities,
    };
  }

  /**
   * 从备份恢复。
   *
   * 步骤：校验版本 → 清空业务表 → 写入备份 → 清空 ETag 缓存与账本选择。
   * 全部在一个事务里，任何一步失败都回滚。
   */
  restore(backup: BackupFile, currentSchemaVersion: number): RestoreResult {
    if (backup.schemaVersion > currentSchemaVersion) {
      throw new BackupVersionError(
        `这份备份来自更新的版本（库结构 v${backup.schemaVersion}，本机 v${currentSchemaVersion}）。请先升级 App 再恢复，否则新字段会丢失。`,
      );
    }

    let records = 0;

    this.db.transaction(() => {
      // 先清空：恢复是「替换」而非「合并」，不清空会留下备份里已不存在的记录
      for (const type of ENTITY_TYPES) {
        this.db.run(`DELETE FROM ${ENTITY_SPECS[type].table}`);
      }
      this.db.run(`DELETE FROM members`);

      for (const type of ENTITY_TYPES) {
        const list = backup.entities[type];
        if (list === undefined || list.length === 0) continue;
        this.insertMany(type, list);
        records += list.length;
      }

      if (backup.member !== null) {
        this.writeMember(backup.member);
        // 旧版本备份里没有成员资料，补一条，否则恢复后本机没有可推送的名字
        backfillMemberProfiles(this.db, backup.exportedAt);
      }

      // ETag 缓存必须作废：本地数据已整体换成备份的内容，
      // 旧缓存说「这个远端文件已合并过」，但那份合并结果已经不在了。
      new SqliteEtagCache(this.db).clear();

      // 当前账本的选择同理：恢复出来的账本 uuid 可能与原来不同
      this.db.run(`DELETE FROM sync_meta WHERE key = 'current_ledger_uuid'`);
      // 上次同步时间描述的是「旧数据」的同步状态，恢复后不再成立
      this.db.run(`DELETE FROM sync_meta WHERE key = 'last_synced_at'`);
    });

    return {
      records,
      ledgers: backup.entities['ledgers']?.length ?? 0,
    };
  }

  // ── 内部 ────────────────────────────────────────────────────────

  private insertMany(type: EntityType, entities: readonly SyncEntity[]): void {
    const spec = ENTITY_SPECS[type];
    const allColumns = [...SYNC_COLUMNS, ...spec.columns];
    const placeholders = allColumns.map(() => '?').join(', ');

    const sql = `INSERT INTO ${spec.table} (${allColumns.join(', ')}) VALUES (${placeholders})`;

    for (const entity of entities) {
      const business = spec.toRow(entity);
      const params: SqlParam[] = [
        entity.uuid,
        entity.updatedAt,
        entity.deletedAt,
        ...spec.columns.map((c) => {
          const value = business[c];
          return value === undefined ? null : value;
        }),
      ];
      this.db.run(sql, params);
    }
  }

  private readMember(): Member | null {
    const row = this.db.get<Record<string, unknown>>(
      `SELECT * FROM members WHERE is_me = 1 LIMIT 1`,
    );
    if (row === null) return null;
    return {
      id: String(row['id']),
      nickname: String(row['nickname']),
      avatar: String(row['avatar'] ?? ''),
      isMe: true,
      createdAt: Number(row['created_at']),
    };
  }

  private writeMember(member: Member): void {
    this.db.run(
      `INSERT INTO members (id, nickname, avatar, is_me, created_at) VALUES (?, ?, ?, 1, ?)`,
      [member.id, member.nickname, member.avatar, member.createdAt],
    );
  }
}
