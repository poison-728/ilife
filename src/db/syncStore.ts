/**
 * 同步用的本地存储实现。
 *
 * 实现 sync/types.ts 的 LocalStore 接口，替换 M0 阶段的 MemoryLocalStore。
 * 同步引擎只调用 readAll / upsertMany，因此这里必须：
 *   - readAll **包含墓碑**（否则对端删掉的东西会被当成「从未存在」重新插入）
 *   - upsertMany 做**整行替换**（远端实体带全量字段，少写一列就是丢数据）
 */

import { ENTITY_SPECS, SYNC_COLUMNS } from './mappers';
import type { SqliteDriver, SqlParam } from './driver';
import type { EntityType, LocalStore, SyncEntity } from '../sync/types';

export class SqliteSyncStore implements LocalStore {
  constructor(private readonly db: SqliteDriver) {}

  async readAll(type: EntityType): Promise<SyncEntity[]> {
    const spec = ENTITY_SPECS[type];
    const rows = this.db.all(`SELECT * FROM ${spec.table}`);
    return rows.map((row) => spec.fromRow(row));
  }

  async upsertMany(type: EntityType, entities: SyncEntity[]): Promise<void> {
    if (entities.length === 0) return;

    const spec = ENTITY_SPECS[type];
    const allColumns = [...SYNC_COLUMNS, ...spec.columns];
    const placeholders = allColumns.map(() => '?').join(', ');
    const updateSet = allColumns
      .filter((c) => c !== 'uuid')
      .map((c) => `${c} = excluded.${c}`)
      .join(', ');

    const sql =
      `INSERT INTO ${spec.table} (${allColumns.join(', ')}) ` +
      `VALUES (${placeholders}) ` +
      `ON CONFLICT(uuid) DO UPDATE SET ${updateSet}`;

    // 整批放在一个事务里：要么全成功，要么全回滚，不留半截状态
    this.db.transaction(() => {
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
    });
  }
}
