/**
 * 端到端集成测试：真实的 WebDavBackend + 真实坚果云。
 *
 * 默认跳过。提供以下环境变量后启用：
 *   WEBDAV_URL   例如 https://dav.jianguoyun.com/dav/
 *   WEBDAV_USER  坚果云注册邮箱
 *   WEBDAV_PASS  应用密码（不是登录密码）
 *
 * 用途：验证「条件写保护」在真实服务端上成立，以及两端同步不丢不重。
 * 更换应用密码后应重跑一次，确认链路仍然通畅。
 *
 * 注意：会真实读写云盘。测试数据写在 ilife-m0-e2e 目录下，结束后清理文件
 * （坚果云不支持经 WebDAV 删除目录，目录本身会留下一个空壳，不影响使用）。
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { WebDavBackend } from '../src/sync/backends/webdav.js';
import { sync } from '../src/sync/engine.js';
import { MemoryLocalStore } from '../src/sync/localStore.js';
import type { SyncEntity } from '../src/sync/types.js';

const URL = process.env['WEBDAV_URL'];
const USER = process.env['WEBDAV_USER'];
const PASS = process.env['WEBDAV_PASS'];

const enabled = Boolean(URL && USER && PASS);
const DIR = 'ilife-m0-e2e';
const MEMBER_A = 'e2e-aaaa-0001';
const MEMBER_B = 'e2e-bbbb-0002';

const BASE = new Date('2026-06-15T08:00:00Z').getTime();
const at = (n: number) => BASE + n;

function tx(uuid: string, offset: number, amount: number): SyncEntity {
  return { uuid, updatedAt: at(offset), deletedAt: null, amount } as SyncEntity;
}

describe.runIf(enabled)('端到端：真实坚果云', () => {
  let backend: WebDavBackend;

  beforeAll(() => {
    backend = new WebDavBackend({
      baseUrl: URL!,
      username: USER!,
      password: PASS!,
      timeoutMs: 30000,
    });
  });

  afterAll(async () => {
    // 清理测试产生的文件；目录本身删不掉（坚果云返回 403），留空壳即可
    for (const name of [`${MEMBER_A}-2026.json`, `${MEMBER_B}-2026.json`]) {
      await fetch(`${URL!.replace(/\/+$/, '')}/${DIR}/${name}`, {
        method: 'DELETE',
        headers: {
          Authorization: 'Basic ' + Buffer.from(`${USER}:${PASS}`).toString('base64'),
        },
      }).catch(() => undefined);
    }
  });

  it('认证、列目录、读写全部打通', async () => {
    await expect(backend.listFiles(DIR)).resolves.toBeInstanceOf(Array);

    const path = `${DIR}/probe-${Date.now()}.json`;
    const etag = await backend.writeFile(path, JSON.stringify({ ok: true }));
    expect(etag).not.toBeNull();

    const read = await backend.readFile(path);
    expect(read.data).toContain('"ok":true');
    expect(read.etag).toBe(etag);

    await backend.writeFile(path, JSON.stringify({ ok: false }), etag);
    const reread = await backend.readFile(path);
    expect(reread.data).toContain('"ok":false');
  }, 60000);

  it('条件写保护生效：过期 ETag 必须被拒绝', async () => {
    const path = `${DIR}/guard-${Date.now()}.json`;
    const etag1 = await backend.writeFile(path, '{"v":1}');

    // 用当前 ETag 写入应当成功，并使 ETag 变化
    const etag2 = await backend.writeFile(path, '{"v":2}', etag1);
    expect(etag2).not.toBe(etag1);

    // 此时 etag1 已过期，必须被拒绝
    await expect(backend.writeFile(path, '{"v":3}', etag1)).rejects.toThrow(/前置条件不满足/);

    // 内容应仍是最后一次成功写入的 v2
    const current = await backend.readFile(path);
    expect(current.data).toContain('"v":2');
  });

  it('并发写只有一个成功', async () => {
    const path = `${DIR}/race-${Date.now()}.json`;
    const etag = await backend.writeFile(path, '{"who":"none"}');

    const results = await Promise.allSettled([
      backend.writeFile(path, '{"who":"A"}', etag),
      backend.writeFile(path, '{"who":"B"}', etag),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
  }, 60000);

  it('双端同步：两人各记一笔互不覆盖', async () => {
    // 用唯一 UUID，避免受同一目录下其他测试遗留数据的影响
    const tag = Date.now().toString(36);
    const idA = `a-${tag}`;
    const idB = `b-${tag}`;
    const storeA = new MemoryLocalStore();
    const storeB = new MemoryLocalStore();

    storeA.put('transactions', tx(idA, 1000, 5000));
    storeB.put('transactions', tx(idB, 2000, 3000));

    await sync(backend, storeA, { memberId: MEMBER_A, dir: DIR, now: at(3000) });
    await sync(backend, storeB, { memberId: MEMBER_B, dir: DIR, now: at(4000) });
    await sync(backend, storeA, { memberId: MEMBER_A, dir: DIR, now: at(5000) });

    const aAll = await storeA.readAll('transactions');
    const bAll = await storeB.readAll('transactions');

    // 两端都应同时拥有这两条
    expect(aAll.map((e) => e.uuid)).toEqual(expect.arrayContaining([idA, idB]));
    expect(bAll.map((e) => e.uuid)).toEqual(expect.arrayContaining([idA, idB]));

    // 金额没有被对方覆盖
    const aRec = aAll.find((e) => e.uuid === idA) as unknown as { amount: number };
    const bRec = aAll.find((e) => e.uuid === idB) as unknown as { amount: number };
    expect(aRec.amount).toBe(5000);
    expect(bRec.amount).toBe(3000);
  }, 90000);

  it('删除能同步到对方（墓碑）', async () => {
    const tag = Date.now().toString(36);
    const id = `del-${tag}`;
    const storeA = new MemoryLocalStore();
    const storeB = new MemoryLocalStore();

    storeA.put('transactions', tx(id, 1000, 100));
    await sync(backend, storeA, { memberId: MEMBER_A, dir: DIR, now: at(6000) });
    await sync(backend, storeB, { memberId: MEMBER_B, dir: DIR, now: at(7000) });

    const before = (await storeB.readAll('transactions')).find((e) => e.uuid === id);
    expect(before).toBeDefined();
    expect(before!.deletedAt).toBeNull();

    storeA.put('transactions', {
      uuid: id,
      updatedAt: at(8000),
      deletedAt: at(8000),
      amount: 100,
    } as SyncEntity);
    await sync(backend, storeA, { memberId: MEMBER_A, dir: DIR, now: at(9000) });
    await sync(backend, storeB, { memberId: MEMBER_B, dir: DIR, now: at(10000) });

    const after = (await storeB.readAll('transactions')).find((e) => e.uuid === id);
    expect(after).toBeDefined(); // 墓碑必须保留，不能物理删除
    expect(after!.deletedAt).toBe(at(8000));
  }, 90000);
});

describe.skipIf(enabled)('端到端：真实坚果云（未启用）', () => {
  it('缺少 WEBDAV_URL / WEBDAV_USER / WEBDAV_PASS，跳过', () => {
    expect(true).toBe(true);
  });
});
