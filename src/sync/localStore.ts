/**
 * 内存版本地存储，仅供测试使用。
 * M1 起会换成 expo-sqlite 实现，但 LocalStore 接口不变。
 */

import type { EntityType, LocalStore, SyncEntity } from './types.js';

export class MemoryLocalStore implements LocalStore {
  private readonly data = new Map<EntityType, Map<string, SyncEntity>>();

  constructor(seed?: Partial<Record<EntityType, SyncEntity[]>>) {
    for (const [type, list] of Object.entries(seed ?? {})) {
      const map = new Map<string, SyncEntity>();
      for (const entity of list ?? []) {
        map.set(entity.uuid, entity);
      }
      this.data.set(type as EntityType, map);
    }
  }

  async readAll(type: EntityType): Promise<SyncEntity[]> {
    return Array.from(this.data.get(type)?.values() ?? []);
  }

  async upsertMany(type: EntityType, entities: SyncEntity[]): Promise<void> {
    let map = this.data.get(type);
    if (map === undefined) {
      map = new Map();
      this.data.set(type, map);
    }
    for (const entity of entities) {
      map.set(entity.uuid, entity);
    }
  }

  /** 测试辅助：直接写入一条记录 */
  put(type: EntityType, entity: SyncEntity): void {
    let map = this.data.get(type);
    if (map === undefined) {
      map = new Map();
      this.data.set(type, map);
    }
    map.set(entity.uuid, entity);
  }
}
