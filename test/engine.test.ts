import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { LocalFolderBackend } from '../src/sync/backends/localFolder';
import { parsePropfindResponse, WebDavBackend } from '../src/sync/backends/webdav';
import { normalizeEtag, sync } from '../src/sync/engine';
import { MemoryLocalStore } from '../src/sync/localStore';
import { PreconditionFailedError } from '../src/sync/types';
import type { EtagCache, StorageBackend, SyncEntity } from '../src/sync/types';

const MEMBER_A = 'member-aaaa-0001';
const MEMBER_B = 'member-bbbb-0002';
const DIR = 'family';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ilife-sync-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/**
 * 基准时间：2026-06-15 08:00 UTC。
 * 测试里传的小数字都当作相对它的偏移量，这样调用处保持简洁，
 * 同时分片落在真实年份上（否则全部挤进 1970 分片，跨年逻辑得不到验证）。
 */
const BASE = new Date('2026-06-15T08:00:00Z').getTime();
const at = (offset: number): number => BASE + offset;

function tx(uuid: string, updatedAt: number, extra: Record<string, unknown> = {}): SyncEntity {
  return { uuid, updatedAt: at(updatedAt), deletedAt: null, amount: 1000, ...extra } as SyncEntity;
}

function deleted(uuid: string, updatedAt: number): SyncEntity {
  return { uuid, updatedAt: at(updatedAt), deletedAt: at(updatedAt), amount: 1000 } as SyncEntity;
}

/** 带业务字段的实体：同步契约之外的字段由各实体自行负责，这里用 as 断言绕过 */
function ent(uuid: string, updatedAt: number, fields: Record<string, unknown> = {}): SyncEntity {
  return { uuid, updatedAt: at(updatedAt), deletedAt: null, ...fields } as SyncEntity;
}

/** 一台「设备」= 一份本地存储 + 共享的云盘后端 */
function device(memberId: string, backend: StorageBackend) {
  const store = new MemoryLocalStore();
  return {
    memberId,
    store,
    sync: (now = Date.now()) => sync(backend, store, { memberId, dir: DIR, now }),
  };
}

describe('双端同步：核心验收项', () => {
  it('两人各记一笔，互不覆盖', async () => {
    const backend = new LocalFolderBackend(root);
    const a = device(MEMBER_A, backend);
    const b = device(MEMBER_B, backend);

    // A 离线记了一笔，B 也离线记了一笔
    a.store.put('transactions', tx('a-1', 1000, { amount: 5000 }));
    b.store.put('transactions', tx('b-1', 2000, { amount: 3000 }));

    await a.sync();
    await b.sync();
    await a.sync();

    const aAll = await a.store.readAll('transactions');
    const bAll = await b.store.readAll('transactions');

    expect(aAll.map((e) => e.uuid).sort()).toEqual(['a-1', 'b-1']);
    expect(bAll.map((e) => e.uuid).sort()).toEqual(['a-1', 'b-1']);
    // 金额没有被对方覆盖
    expect((aAll.find((e) => e.uuid === 'a-1') as unknown as { amount: number }).amount).toBe(5000);
    expect((aAll.find((e) => e.uuid === 'b-1') as unknown as { amount: number }).amount).toBe(3000);
  });

  it('A 记一笔，B 同步后能看到', async () => {
    const backend = new LocalFolderBackend(root);
    const a = device(MEMBER_A, backend);
    const b = device(MEMBER_B, backend);

    a.store.put('transactions', tx('a-1', 1000));
    await a.sync();

    const report = await b.sync();
    expect(report.pulled).toBe(1);
    expect(await b.store.readAll('transactions')).toHaveLength(1);
  });

  it('删除能同步到对方（墓碑生效，且不会被物理删除）', async () => {
    const backend = new LocalFolderBackend(root);
    const a = device(MEMBER_A, backend);
    const b = device(MEMBER_B, backend);

    a.store.put('transactions', tx('shared-1', 1000));
    await a.sync();
    await b.sync();
    expect(await b.store.readAll('transactions')).toHaveLength(1);

    // A 删除这笔账
    a.store.put('transactions', deleted('shared-1', 2000));
    await a.sync();
    await b.sync();

    const bAll = await b.store.readAll('transactions');
    expect(bAll).toHaveLength(1); // 记录仍在，但是墓碑
    expect(bAll[0]!.deletedAt).toBe(at(2000));
  });

  it('删除后又重新编辑，记录复活', async () => {
    const backend = new LocalFolderBackend(root);
    const a = device(MEMBER_A, backend);
    const b = device(MEMBER_B, backend);

    a.store.put('transactions', tx('x', 1000));
    await a.sync();
    await b.sync();

    a.store.put('transactions', deleted('x', 2000));
    await a.sync();
    await b.sync();

    // B 又改回来了（时间更新）
    b.store.put('transactions', tx('x', 3000, { amount: 9900 }));
    await b.sync();
    await a.sync();

    const aAll = await a.store.readAll('transactions');
    expect(aAll[0]!.deletedAt).toBeNull();
    expect((aAll[0] as unknown as { amount: number }).amount).toBe(9900);
  });

  it('断网记账后补传，不丢不重', async () => {
    const backend = new LocalFolderBackend(root);
    const a = device(MEMBER_A, backend);
    const b = device(MEMBER_B, backend);

    // 两人各自离线记了多笔
    for (let i = 0; i < 5; i += 1) {
      a.store.put('transactions', tx(`a-${i}`, 1000 + i));
      b.store.put('transactions', tx(`b-${i}`, 2000 + i));
    }

    await a.sync();
    await b.sync();
    await a.sync();
    await b.sync();

    const aAll = await a.store.readAll('transactions');
    const bAll = await b.store.readAll('transactions');
    expect(aAll).toHaveLength(10);
    expect(bAll).toHaveLength(10);
    expect(new Set(aAll.map((e) => e.uuid)).size).toBe(10); // 无重复
  });

  it('反复同步不会产生重复记录', async () => {
    const backend = new LocalFolderBackend(root);
    const a = device(MEMBER_A, backend);
    const b = device(MEMBER_B, backend);

    a.store.put('transactions', tx('a-1', 1000));
    for (let i = 0; i < 5; i += 1) {
      await a.sync();
      await b.sync();
    }

    expect(await a.store.readAll('transactions')).toHaveLength(1);
    expect(await b.store.readAll('transactions')).toHaveLength(1);
  });
});

describe('双端同步：修改与裁决', () => {
  it('同一条记录被两人修改，时间新的赢', async () => {
    const backend = new LocalFolderBackend(root);
    const a = device(MEMBER_A, backend);
    const b = device(MEMBER_B, backend);

    a.store.put('transactions', tx('x', 1000, { amount: 100 }));
    await a.sync();
    await b.sync();

    a.store.put('transactions', tx('x', 2000, { amount: 200 }));
    b.store.put('transactions', tx('x', 3000, { amount: 300 }));

    await a.sync();
    await b.sync();
    await a.sync();

    const aAll = await a.store.readAll('transactions');
    const bAll = await b.store.readAll('transactions');
    expect((aAll[0] as unknown as { amount: number }).amount).toBe(300);
    expect((bAll[0] as unknown as { amount: number }).amount).toBe(300);
  });

  it('相同时间戳的不同修改，两端收敛到同一结果（不会来回翻转）', async () => {
    const backend = new LocalFolderBackend(root);
    const a = device(MEMBER_A, backend);
    const b = device(MEMBER_B, backend);

    a.store.put('transactions', tx('x', 1000, { amount: 100 }));
    await a.sync();
    await b.sync();

    // 两人在同一毫秒各改了金额
    a.store.put('transactions', tx('x', 5000, { amount: 111 }));
    b.store.put('transactions', tx('x', 5000, { amount: 222 }));

    await a.sync();
    await b.sync();
    await a.sync(); // A 拉取 B 的文件后收敛

    const aConverged = (await a.store.readAll('transactions'))[0] as unknown as { amount: number };
    const bConverged = (await b.store.readAll('transactions'))[0] as unknown as { amount: number };

    // 两端必须收敛到同一个值
    expect(aConverged.amount).toBe(bConverged.amount);

    // 收敛后再同步多少次都不应改变结果（否则会来回翻转）
    for (let i = 0; i < 3; i += 1) {
      await a.sync();
      await b.sync();
    }
    const aAfter = (await a.store.readAll('transactions'))[0] as unknown as { amount: number };
    const bAfter = (await b.store.readAll('transactions'))[0] as unknown as { amount: number };
    expect(aAfter.amount).toBe(aConverged.amount);
    expect(bAfter.amount).toBe(aConverged.amount);
  });

  it('同一账号的第二台设备写入的数据不会丢', async () => {
    const backend = new LocalFolderBackend(root);
    const a1 = device(MEMBER_A, backend);
    const a2 = device(MEMBER_A, backend); // 同一成员 ID 的另一台设备

    a1.store.put('transactions', tx('dev1-1', 1000));
    await a1.sync();

    a2.store.put('transactions', tx('dev2-1', 2000));
    await a2.sync();
    await a1.sync();

    const a1All = await a1.store.readAll('transactions');
    expect(a1All.map((e) => e.uuid).sort()).toEqual(['dev1-1', 'dev2-1']);
  });
});

describe('双端同步：异常处理', () => {
  it('远端文件损坏时不覆盖本地，并上报失败文件', async () => {
    const backend = new LocalFolderBackend(root);
    const a = device(MEMBER_A, backend);

    a.store.put('transactions', tx('a-1', 1000));
    await a.sync();

    // 人为写坏对端的文件
    await mkdir(join(root, DIR), { recursive: true });
    await writeFile(join(root, DIR, `${MEMBER_B}-2026.json`), '{ 这不是合法 JSON', 'utf8');

    const report = await a.sync();

    expect(report.failedFiles.length).toBeGreaterThan(0);
    // 本地数据完好
    const aAll = await a.store.readAll('transactions');
    expect(aAll).toHaveLength(1);
    expect(aAll[0]!.uuid).toBe('a-1');
  });

  it('版本号不匹配的远端文件被拒绝，不参与合并', async () => {
    const backend = new LocalFolderBackend(root);
    const a = device(MEMBER_A, backend);

    await mkdir(join(root, DIR), { recursive: true });
    await writeFile(
      join(root, DIR, `${MEMBER_B}-2026.json`),
      JSON.stringify({
        version: 999,
        member: MEMBER_B,
        year: 2026,
        updatedAt: 1,
        entities: { transactions: [tx('should-not-appear', 5000)] },
      }),
      'utf8',
    );

    const report = await a.sync();
    expect(report.failedFiles.length).toBeGreaterThan(0);
    expect(await a.store.readAll('transactions')).toHaveLength(0);
  });

  it('远端记录缺少同步契约字段时被整份拒绝', async () => {
    const backend = new LocalFolderBackend(root);
    const a = device(MEMBER_A, backend);

    await mkdir(join(root, DIR), { recursive: true });
    await writeFile(
      join(root, DIR, `${MEMBER_B}-2026.json`),
      JSON.stringify({
        version: 1,
        member: MEMBER_B,
        year: 2026,
        updatedAt: 1,
        entities: { transactions: [{ uuid: 'bad', updatedAt: 'not-a-number' }] },
      }),
      'utf8',
    );

    const report = await a.sync();
    expect(report.failedFiles.length).toBeGreaterThan(0);
    expect(await a.store.readAll('transactions')).toHaveLength(0);
  });

  it('空目录首次同步不报错', async () => {
    const backend = new LocalFolderBackend(root);
    const a = device(MEMBER_A, backend);
    const report = await a.sync();
    expect(report.aborted).toBe(false);
    expect(report.failedFiles).toEqual([]);
  });
});

describe('多实体类型', () => {
  it('交易、账户、分类、目标走同一套同步，互不串扰', async () => {
    const backend = new LocalFolderBackend(root);
    const a = device(MEMBER_A, backend);
    const b = device(MEMBER_B, backend);

    a.store.put('transactions', tx('t-1', 1000));
    a.store.put('accounts', ent('acc-1', 1000, { name: '现金' }));
    a.store.put('categories', ent('cat-1', 1000, { name: '餐饮' }));
    a.store.put('goals', ent('goal-1', 1000, { name: '旅行' }));

    await a.sync();
    await b.sync();

    expect(await b.store.readAll('transactions')).toHaveLength(1);
    expect(await b.store.readAll('accounts')).toHaveLength(1);
    expect(await b.store.readAll('categories')).toHaveLength(1);
    expect(await b.store.readAll('goals')).toHaveLength(1);
  });

  it('新增实体类型无需改动同步代码（实体无关性验证）', async () => {
    const backend = new LocalFolderBackend(root);
    const a = device(MEMBER_A, backend);
    const b = device(MEMBER_B, backend);

    // 只同步一个「计划书里还没登记」的类型组合，验证引擎不写死实体名
    a.store.put('ledgers', ent('l-1', 1000, { name: '家庭账本' }));
    await a.sync();
    await b.sync();
    expect(await b.store.readAll('ledgers')).toHaveLength(1);
  });
});

describe('按年份分片', () => {
  it('不同年份的记录写入不同分片文件，且都能同步到对方', async () => {
    const backend = new LocalFolderBackend(root);
    const a = device(MEMBER_A, backend);
    const b = device(MEMBER_B, backend);

    const lastYear = new Date('2025-03-10T08:00:00Z').getTime();
    const thisYear = new Date('2026-03-10T08:00:00Z').getTime();

    a.store.put('transactions', { uuid: 'old-1', updatedAt: lastYear, deletedAt: null } as SyncEntity);
    a.store.put('transactions', { uuid: 'new-1', updatedAt: thisYear, deletedAt: null } as SyncEntity);
    await a.sync();

    const files = await backend.listFiles(DIR);
    const names = files.map((f) => f.path.split('/').pop()).sort();
    expect(names).toEqual([`${MEMBER_A}-2025.json`, `${MEMBER_A}-2026.json`]);

    await b.sync();
    expect(await b.store.readAll('transactions')).toHaveLength(2);
  });

  it('老账被修改后移动到新分片，LWW 仍能正确裁决', async () => {
    const backend = new LocalFolderBackend(root);
    const a = device(MEMBER_A, backend);
    const b = device(MEMBER_B, backend);

    const lastYear = new Date('2025-03-10T08:00:00Z').getTime();
    const thisYear = new Date('2026-03-10T08:00:00Z').getTime();

    a.store.put('transactions', {
      uuid: 'x',
      updatedAt: lastYear,
      deletedAt: null,
      amount: 100,
    } as SyncEntity);
    await a.sync();
    await b.sync();

    // A 在 2026 年修改了这条 2025 年的老账
    a.store.put('transactions', {
      uuid: 'x',
      updatedAt: thisYear,
      deletedAt: null,
      amount: 999,
    } as SyncEntity);
    await a.sync();
    await b.sync();

    const bAll = await b.store.readAll('transactions');
    expect(bAll).toHaveLength(1);
    expect((bAll[0] as unknown as { amount: number }).amount).toBe(999);
  });

  it('设备时钟异常（落到 1970）不会让同步崩溃', async () => {
    const backend = new LocalFolderBackend(root);
    const a = device(MEMBER_A, backend);

    a.store.put('transactions', { uuid: 'bad-clock', updatedAt: 1000, deletedAt: null } as SyncEntity);
    const report = await a.sync();

    expect(report.aborted).toBe(false);
    const files = await backend.listFiles(DIR);
    expect(files.map((f) => f.path.split('/').pop())).toEqual([`${MEMBER_A}-1970.json`]);
  });
});

describe('存储适配层可替换性', () => {
  it('同一套同步代码在本地文件夹后端上完整跑通', async () => {
    const backend = new LocalFolderBackend(root);
    const a = device(MEMBER_A, backend);
    const b = device(MEMBER_B, backend);

    a.store.put('transactions', tx('a-1', 1000));
    b.store.put('transactions', tx('b-1', 2000));
    await a.sync();
    await b.sync();
    await a.sync();

    expect(await a.store.readAll('transactions')).toHaveLength(2);
    expect(await b.store.readAll('transactions')).toHaveLength(2);
  });

  it('路径越界被拒绝（防止 .. 逃出根目录）', async () => {
    const backend = new LocalFolderBackend(root);
    await expect(backend.readFile('../outside.json')).rejects.toThrow(/越界/);
  });
});

/** 统计读写了哪些文件的包装后端：用来证明「没变就真的没下载」 */
class CountingBackend implements StorageBackend {
  readonly reads: string[] = [];
  readonly writes: string[] = [];

  constructor(private readonly inner: StorageBackend) {}

  listFiles(dir: string): Promise<Awaited<ReturnType<StorageBackend['listFiles']>>> {
    return this.inner.listFiles(dir);
  }

  async readFile(path: string): Promise<Awaited<ReturnType<StorageBackend['readFile']>>> {
    this.reads.push(path);
    return this.inner.readFile(path);
  }

  async writeFile(
    path: string,
    data: string,
    ifMatch?: string | null,
  ): Promise<string> {
    this.writes.push(path);
    return this.inner.writeFile(path, data, ifMatch);
  }
}

/** 永远条件写失败的后端：用来逼出「重试耗尽」这条分支 */
class AlwaysConflictBackend implements StorageBackend {
  constructor(private readonly inner: StorageBackend) {}

  listFiles(dir: string): Promise<Awaited<ReturnType<StorageBackend['listFiles']>>> {
    return this.inner.listFiles(dir);
  }

  readFile(path: string): Promise<Awaited<ReturnType<StorageBackend['readFile']>>> {
    return this.inner.readFile(path);
  }

  async writeFile(path: string): Promise<string> {
    throw new PreconditionFailedError(path);
  }
}

class MemoryEtagCache implements EtagCache {
  readonly map = new Map<string, string>();

  async get(path: string): Promise<string | null> {
    return this.map.get(path) ?? null;
  }

  async set(path: string, etag: string | null): Promise<void> {
    if (etag === null) {
      this.map.delete(path);
    } else {
      this.map.set(path, etag);
    }
  }
}

describe('ETag 缓存：文件没变就不下载', () => {
  it('归一化只用于比较：引号与弱标记不影响判定', () => {
    expect(normalizeEtag('"abc"')).toBe('abc');
    expect(normalizeEtag('W/"abc"')).toBe('abc');
    expect(normalizeEtag(' abc ')).toBe('abc');
  });

  it('对端文件与自己的文件都没变时，第二次同步一个字节都不下载', async () => {
    const backend = new CountingBackend(new LocalFolderBackend(root));
    const cacheA = new MemoryEtagCache();
    const cacheB = new MemoryEtagCache();
    const a = device(MEMBER_A, backend);
    const b = device(MEMBER_B, backend);

    a.store.put('transactions', tx('a-1', 1000));
    b.store.put('transactions', tx('b-1', 2000));

    await sync(backend, a.store, { memberId: MEMBER_A, dir: DIR, now: at(3000), etagCache: cacheA });
    await sync(backend, b.store, { memberId: MEMBER_B, dir: DIR, now: at(4000), etagCache: cacheB });

    const readsAfterFirst = backend.reads.length;
    expect(readsAfterFirst).toBeGreaterThan(0); // 第一次必须真下载

    backend.reads.length = 0;
    const report = await sync(backend, b.store, {
      memberId: MEMBER_B,
      dir: DIR,
      now: at(5000),
      etagCache: cacheB,
    });

    expect(backend.reads).toEqual([]);
    expect(report.skipped).toBe(2); // 对方的文件 + 自己的文件
    // 缓存命中不影响推送：自己的文件照样条件写成功，没有冲突
    expect(report.pushed).toBe(2); // 自己的 b-1 + 合并进来的 a-1
    expect(report.conflicts).toBe(0);
  });

  it('对端文件变了就重新下载并合并', async () => {
    const backend = new CountingBackend(new LocalFolderBackend(root));
    const cacheA = new MemoryEtagCache();
    const cacheB = new MemoryEtagCache();
    const a = device(MEMBER_A, backend);
    const b = device(MEMBER_B, backend);

    a.store.put('transactions', tx('a-1', 1000));
    await sync(backend, a.store, { memberId: MEMBER_A, dir: DIR, now: at(3000), etagCache: cacheA });
    await sync(backend, b.store, { memberId: MEMBER_B, dir: DIR, now: at(4000), etagCache: cacheB });

    // A 又记了一笔并推送
    a.store.put('transactions', tx('a-2', 5000));
    await sync(backend, a.store, { memberId: MEMBER_A, dir: DIR, now: at(6000), etagCache: cacheA });

    backend.reads.length = 0;
    const report = await sync(backend, b.store, {
      memberId: MEMBER_B,
      dir: DIR,
      now: at(7000),
      etagCache: cacheB,
    });

    expect(backend.reads).toContain(`${DIR}/${MEMBER_A}-2026.json`);
    expect(report.pulled).toBe(1);
    expect(await b.store.readAll('transactions')).toHaveLength(2);
  });

  it('解析失败的文件不写缓存，下次同步仍会重试', async () => {
    const backend = new CountingBackend(new LocalFolderBackend(root));
    const cache = new MemoryEtagCache();
    const b = device(MEMBER_B, backend);

    await mkdir(join(root, DIR), { recursive: true });
    await writeFile(join(root, DIR, `${MEMBER_A}-2026.json`), '{ 坏掉的 JSON', 'utf8');

    const first = await sync(backend, b.store, {
      memberId: MEMBER_B,
      dir: DIR,
      now: at(1000),
      etagCache: cache,
    });
    expect(first.failedFiles).toHaveLength(1);

    backend.reads.length = 0;
    const second = await sync(backend, b.store, {
      memberId: MEMBER_B,
      dir: DIR,
      now: at(2000),
      etagCache: cache,
    });

    expect(backend.reads).toContain(`${DIR}/${MEMBER_A}-2026.json`);
    expect(second.failedFiles).toHaveLength(1);
  });

  it('重试耗尽后缓存作废，下次同步必须重新下载', async () => {
    const folder = new LocalFolderBackend(root);
    const backend = new AlwaysConflictBackend(folder);
    const cache = new MemoryEtagCache();
    const a = device(MEMBER_A, backend);

    a.store.put('transactions', tx('a-1', 1000));
    const report = await sync(backend, a.store, {
      memberId: MEMBER_A,
      dir: DIR,
      now: at(3000),
      etagCache: cache,
      maxRetries: 0,
    });

    expect(report.aborted).toBe(true);
    expect(cache.map.size).toBe(0); // 没有任何路径留在缓存里
  });
});

describe('WebDAV 响应解析', () => {
  it('从 207 multistatus 中提取文件与 ETag，跳过目录本身', () => {
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>/dav/ilife-ledger/family/</D:href>
    <D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype></D:prop></D:propstat>
  </D:response>
  <D:response>
    <D:href>/dav/ilife-ledger/family/member-aaaa-0001-2026.json</D:href>
    <D:propstat><D:prop><D:getetag>"abc123"</D:getetag></D:prop></D:propstat>
  </D:response>
</D:multistatus>`;

    const files = parsePropfindResponse(xml, 'family');
    expect(files).toHaveLength(1);
    expect(files[0]!.path).toBe('family/member-aaaa-0001-2026.json');
    expect(files[0]!.etag).toBe('"abc123"');
  });

  it('兼容无命名空间前缀的响应', () => {
    const xml = `<multistatus xmlns="DAV:">
  <response>
    <href>/dav/family/x-2026.json</href>
    <propstat><prop><getetag>"e1"</getetag></prop></propstat>
  </response>
</multistatus>`;
    const files = parsePropfindResponse(xml, 'family');
    expect(files).toHaveLength(1);
    expect(files[0]!.etag).toBe('"e1"');
  });

  it('URL 编码的中文路径能正确解码', () => {
    const xml = `<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>/dav/%E5%AE%B6%E5%BA%AD-2026.json</D:href>
    <D:propstat><D:prop><D:getetag>"e2"</D:getetag></D:prop></D:propstat>
  </D:response>
</D:multistatus>`;
    const files = parsePropfindResponse(xml, '');
    expect(files[0]!.path).toBe('家庭-2026.json');
  });

  it('PROPFIND 必须带 Content-Type: text/xml（React Native 安卓端的已知坑）', async () => {
    const calls: RequestInit[] = [];
    const fakeFetch: typeof fetch = async (_url, init) => {
      calls.push(init ?? {});
      return new Response('<D:multistatus xmlns:D="DAV:"></D:multistatus>', { status: 207 });
    };

    const backend = new WebDavBackend({
      baseUrl: 'https://dav.example.com/dav',
      username: 'u',
      password: 'p',
      fetchImpl: fakeFetch,
    });
    await backend.listFiles('family');

    const headers = calls[0]!.headers as Record<string, string>;
    expect(headers['Content-Type']).toContain('text/xml');
    expect(headers['Depth']).toBe('1');
  });

  it('目录不存在时（404 与坚果云实测的 409）列目录返回空列表，不抛错', async () => {
    for (const status of [404, 409]) {
      const fakeFetch: typeof fetch = async () => new Response('', { status });
      const backend = new WebDavBackend({
        baseUrl: 'https://dav.example.com/dav',
        username: 'u',
        password: 'p',
        fetchImpl: fakeFetch,
      });
      await expect(backend.listFiles('ilife-ledger/personal')).resolves.toEqual([]);
    }
  });

  it('首次同步：目录不存在时自动逐级补建目录后写入成功', async () => {
    const calls: { method: string; url: string }[] = [];
    const fakeFetch: typeof fetch = async (url, init) => {
      const method = (init?.method ?? 'GET').toUpperCase();
      calls.push({ method, url: String(url) });
      if (method === 'PROPFIND') return new Response('', { status: 409 });
      if (method === 'MKCOL') return new Response('', { status: 201 });
      if (method === 'PUT') {
        // 第一次 PUT 父目录还没建好 → 409；补建后重试成功
        const putCount = calls.filter((c) => c.method === 'PUT').length;
        return putCount === 1 ? new Response('', { status: 409 }) : new Response('', { status: 201 });
      }
      // 写入后回读 ETag（坚果云的 PUT 响应不带 ETag）
      return new Response('{"ok":true}', { status: 200, headers: { ETag: '"e1"' } });
    };

    const backend = new WebDavBackend({
      baseUrl: 'https://dav.example.com/dav',
      username: 'u',
      password: 'p',
      fetchImpl: fakeFetch,
    });
    const store = new MemoryLocalStore();
    store.put('transactions', tx('a-1', 1000));

    const report = await sync(backend, store, {
      memberId: MEMBER_A,
      dir: 'ilife-ledger/personal',
      now: at(3000),
    });

    expect(report.failedFiles).toEqual([]);
    expect(report.aborted).toBe(false);
    expect(report.pushed).toBe(1);
    expect(calls.filter((c) => c.method === 'MKCOL').map((c) => c.url)).toEqual([
      'https://dav.example.com/dav/ilife-ledger',
      'https://dav.example.com/dav/ilife-ledger/personal',
    ]);
  });

  it('认证失败抛出可读的错误提示', async () => {
    const fakeFetch: typeof fetch = async () => new Response('', { status: 401 });
    const backend = new WebDavBackend({
      baseUrl: 'https://dav.example.com/dav',
      username: 'u',
      password: 'wrong',
      fetchImpl: fakeFetch,
    });
    await expect(backend.listFiles('family')).rejects.toThrow(/应用密码/);
  });

  it('限流时抛出 RateLimitError 并带上 Retry-After', async () => {
    const fakeFetch: typeof fetch = async () =>
      new Response('', { status: 429, headers: { 'Retry-After': '1800' } });
    const backend = new WebDavBackend({
      baseUrl: 'https://dav.example.com/dav',
      username: 'u',
      password: 'p',
      fetchImpl: fakeFetch,
    });
    await expect(backend.listFiles('family')).rejects.toThrow(/1800/);
  });

  it('条件写：带 ETag 时用 If-Match；坚果云不支持 If-None-Match，故创建退化为无条件写', async () => {
    const calls: RequestInit[] = [];
    const fakeFetch: typeof fetch = async (_url, init) => {
      calls.push(init ?? {});
      return new Response('', { status: 201, headers: { ETag: '"new"' } });
    };
    const backend = new WebDavBackend({
      baseUrl: 'https://dav.example.com/dav',
      username: 'u',
      password: 'p',
      fetchImpl: fakeFetch,
    });

    // 实测坚果云忽略 If-None-Match（重复创建返回 204 而非 412），因此不再发送该头
    await backend.writeFile('family/x.json', '{}', null);
    expect((calls[0]!.headers as Record<string, string>)['If-None-Match']).toBeUndefined();
    expect((calls[0]!.headers as Record<string, string>)['If-Match']).toBeUndefined();

    await backend.writeFile('family/x.json', '{}', '"old"');
    expect((calls[1]!.headers as Record<string, string>)['If-Match']).toBe('"old"');
  });

  it('PUT 响应不带 ETag 时回读一次以取得它（坚果云实测行为）', async () => {
    let call = 0;
    const fakeFetch: typeof fetch = async () => {
      call += 1;
      // 第一次 PUT 不返回 ETag；第二次是回读的 GET
      if (call === 1) return new Response(null, { status: 204 });
      return new Response('{"v":1}', { status: 200, headers: { ETag: 'abc123' } });
    };
    const backend = new WebDavBackend({
      baseUrl: 'https://dav.example.com/dav',
      username: 'u',
      password: 'p',
      fetchImpl: fakeFetch,
    });

    const etag = await backend.writeFile('family/x.json', '{}', '"old"');
    expect(etag).toBe('abc123');
    expect(call).toBe(2); // 确认确实回读了一次
  });

  it('回读也拿不到 ETag 时抛错，而不是静默返回 undefined', async () => {
    const fakeFetch: typeof fetch = async () => new Response(null, { status: 204 });
    const backend = new WebDavBackend({
      baseUrl: 'https://dav.example.com/dav',
      username: 'u',
      password: 'p',
      fetchImpl: fakeFetch,
    });
    // PUT 成功但回读 GET 返回 204（无 ETag 头）→ 必须报错
    await expect(backend.writeFile('family/x.json', '{}', '"old"')).rejects.toThrow(/ETag/);
  });

  it('412 响应转换为 PreconditionFailedError', async () => {
    const fakeFetch: typeof fetch = async () => new Response('', { status: 412 });
    const backend = new WebDavBackend({
      baseUrl: 'https://dav.example.com/dav',
      username: 'u',
      password: 'p',
      fetchImpl: fakeFetch,
    });
    await expect(backend.writeFile('family/x.json', '{}', '"old"')).rejects.toThrow(
      /前置条件不满足/,
    );
  });
});
