import { describe, expect, it } from 'vitest';

import { WebDavBackend, parsePropfindResponse } from '../src/sync/backends/webdav';
import { appendClockSkew, detectLocalClockSkew, detectRemoteClockSkew } from '../src/sync/clockSkew';
import { serializeChangeFile } from '../src/sync/changeFile';
import { sync } from '../src/sync/engine';
import { describeClockSkewWarning, describeSyncWarning } from '../src/sync/errors';
import { MemoryLocalStore } from '../src/sync/localStore';
import type {
  ClockSkewObservation,
  FileInfo,
  ReadResult,
  StorageBackend,
  SyncReport,
} from '../src/sync/types';

const BASE = Date.parse('2026-06-15T08:00:00Z');
const MINUTE = 60_000;
const MEMBER_A = 'member-aaaa-0001';
const MEMBER_B = 'member-bbbb-0002';
const DIR = 'family';

interface StoredFile {
  data: string;
  etag: string;
  lastModified: number | null;
  serverTime: number | null;
}

/** 可携带 WebDAV 元数据的内存后端；只用于验证引擎如何汇总时钟证据 */
class MetadataBackend implements StorageBackend {
  private readonly files = new Map<string, StoredFile>();

  put(path: string, data: string, metadata: Partial<Omit<StoredFile, 'data' | 'path'>>): void {
    this.files.set(path, {
      data,
      etag: metadata.etag ?? '"e1"',
      lastModified: metadata.lastModified ?? null,
      serverTime: metadata.serverTime ?? null,
    });
  }

  async listFiles(dir: string): Promise<FileInfo[]> {
    const prefix = `${dir}/`;
    return Array.from(this.files.entries())
      .filter(([path]) => path.startsWith(prefix))
      .map(([path, file]) => ({
        path,
        etag: file.etag,
        lastModified: file.lastModified,
        serverTime: file.serverTime,
      }));
  }

  async readFile(path: string): Promise<ReadResult> {
    const file = this.files.get(path);
    // 正常路径不会调用 writeFile（上面都是空 entities），因此无需模拟写入。
    return file === undefined
      ? { data: null, etag: null }
      : { data: file.data, etag: file.etag };
  }

  async writeFile(): Promise<string> {
    throw new Error('本测试不期望写入');
  }
}

function payload(member: string, updatedAt: number): string {
  return serializeChangeFile({
    version: 1,
    member,
    year: 2026,
    updatedAt,
    entities: {},
  });
}

describe('时钟偏差：纯函数与阈值', () => {
  it('本机比服务器快或慢超过 10 分钟才报告', () => {
    expect(detectLocalClockSkew(BASE + 30 * MINUTE, BASE)).toEqual({
      role: 'local',
      skewMs: 30 * MINUTE,
      memberId: null,
    });
    expect(detectLocalClockSkew(BASE - 31 * MINUTE, BASE)).toEqual({
      role: 'local',
      skewMs: -31 * MINUTE,
      memberId: null,
    });
    expect(detectLocalClockSkew(BASE + 9 * MINUTE + 59_000, BASE)).toBeNull();
    expect(detectLocalClockSkew(BASE + 10 * MINUTE, BASE)).not.toBeNull();
  });

  it('对端文件写入时间与服务端 Last-Modified 对比，正为快、负为慢', () => {
    expect(detectRemoteClockSkew(BASE + 2 * 60 * MINUTE, BASE, MEMBER_B)).toEqual({
      role: 'remote',
      skewMs: 2 * 60 * MINUTE,
      memberId: MEMBER_B,
    });
    expect(detectRemoteClockSkew(BASE - 15 * MINUTE, BASE, MEMBER_B)).toEqual({
      role: 'remote',
      skewMs: -15 * MINUTE,
      memberId: MEMBER_B,
    });
    expect(detectRemoteClockSkew(BASE + 5 * MINUTE, BASE, MEMBER_B)).toBeNull();
  });

  it('缺少或非法的服务器时间不产生猜测', () => {
    expect(detectLocalClockSkew(BASE, null)).toBeNull();
    expect(detectLocalClockSkew(BASE, undefined)).toBeNull();
    expect(detectLocalClockSkew(BASE, NaN)).toBeNull();
    expect(detectRemoteClockSkew(BASE, null, MEMBER_B)).toBeNull();
    expect(detectRemoteClockSkew(BASE, NaN, MEMBER_B)).toBeNull();
  });

  it('同一来源只保留绝对偏差最大的一条，不同成员互不吞掉', () => {
    const list: ClockSkewObservation[] = [];
    const local30 = { role: 'local' as const, skewMs: 30 * MINUTE, memberId: null };
    const local45 = { role: 'local' as const, skewMs: -45 * MINUTE, memberId: null };
    appendClockSkew(list, null);
    appendClockSkew(list, local30);
    appendClockSkew(list, local45);
    appendClockSkew(list, { role: 'remote', skewMs: 20 * MINUTE, memberId: MEMBER_B });
    appendClockSkew(list, { role: 'remote', skewMs: -25 * MINUTE, memberId: MEMBER_B });
    expect(list).toEqual([
      local45,
      { role: 'remote', skewMs: -25 * MINUTE, memberId: MEMBER_B },
    ]);
  });
});

describe('时钟偏差：提醒文案', () => {
  it('完全没有证据时不提醒；偏差提醒也不会被当成同步失败', () => {
    expect(describeClockSkewWarning([])).toBeNull();
    const report: SyncReport = {
      pulled: 1,
      pushed: 1,
      conflicts: 0,
      skipped: 0,
      failedFiles: [],
      aborted: false,
      clockSkews: [{ role: 'local', skewMs: 30 * MINUTE, memberId: null }],
    };
    // 时钟偏差是独立提醒：同步本身成功时 describeSyncWarning 应保持干净。
    expect(describeSyncWarning(report)).toBeNull();
  });

  it('本机快：给出偏差、自动设置时间的方法与不改时间戳的边界', () => {
    const warning = describeClockSkewWarning([
      { role: 'local', skewMs: 30 * MINUTE, memberId: null },
    ])!;
    expect(warning).toContain('本机时间比云盘服务器快约 30 分钟');
    expect(warning).toContain('自动设置时间');
    expect(warning).toContain('不会自动修改时间戳');
    expect(warning).toContain('不会删除数据');
  });

  it('对本机慢超过两小时用小时表述，对端快也用正确方向', () => {
    const local = describeClockSkewWarning([
      { role: 'local', skewMs: -125 * MINUTE, memberId: null },
    ])!;
    expect(local).toContain('本机时间比云盘服务器慢约 2 小时');
    const remote = describeClockSkewWarning([
      { role: 'remote', skewMs: 3 * 24 * 60 * MINUTE, memberId: MEMBER_B },
    ])!;
    expect(remote).toContain('另一台同步设备的时间比云盘服务器快约 3 天');
    expect(remote).toContain('请让对方开启自动设置时间');
    expect(remote).not.toContain('本机时间');
  });

  it('两边都有偏差时同时说明，并要求都开启自动对时', () => {
    const warning = describeClockSkewWarning([
      { role: 'local', skewMs: 30 * MINUTE, memberId: null },
      { role: 'remote', skewMs: -130 * MINUTE, memberId: MEMBER_B },
    ])!;
    expect(warning).toContain('本机时间比云盘服务器快约 30 分钟');
    expect(warning).toContain('另一台同步设备的时间比云盘服务器慢约 2 小时');
    expect(warning).toContain('都开启自动设置时间');
  });
});

describe('时钟偏差：同步引擎与 WebDAV 元数据', () => {
  it('本机相对服务器快了 30 分钟：本次仍正常完成并记录证据', async () => {
    const backend = new MetadataBackend();
    backend.put(`${DIR}/${MEMBER_B}-2026.json`, payload(MEMBER_B, BASE), {
      lastModified: BASE,
      serverTime: BASE,
    });
    const report = await sync(backend, new MemoryLocalStore(), {
      memberId: MEMBER_A,
      dir: DIR,
      now: BASE + 30 * MINUTE,
    });
    expect(report.clockSkews).toContainEqual({
      role: 'local',
      skewMs: 30 * MINUTE,
      memberId: null,
    });
    expect(report.failedFiles).toEqual([]);
    expect(report.aborted).toBe(false);
  });

  it('对端写入文件的时间比 Last-Modified 快 3 小时：记录 remote 而不是 local', async () => {
    const backend = new MetadataBackend();
    backend.put(`${DIR}/${MEMBER_B}-2026.json`, payload(MEMBER_B, BASE + 3 * 60 * MINUTE), {
      lastModified: BASE,
      serverTime: BASE,
    });
    const report = await sync(backend, new MemoryLocalStore(), {
      memberId: MEMBER_A,
      dir: DIR,
      now: BASE,
    });
    expect(report.clockSkews).toEqual([
      { role: 'remote', skewMs: 3 * 60 * MINUTE, memberId: MEMBER_B },
    ]);
  });

  it('本机与对端同时偏差时都在一次报告里', async () => {
    const backend = new MetadataBackend();
    backend.put(`${DIR}/${MEMBER_B}-2026.json`, payload(MEMBER_B, BASE - 2 * 60 * MINUTE), {
      lastModified: BASE,
      serverTime: BASE,
    });
    const report = await sync(backend, new MemoryLocalStore(), {
      memberId: MEMBER_A,
      dir: DIR,
      now: BASE + 10 * MINUTE,
    });
    expect(report.clockSkews).toEqual([
      { role: 'local', skewMs: 10 * MINUTE, memberId: null },
      { role: 'remote', skewMs: -2 * 60 * MINUTE, memberId: MEMBER_B },
    ]);
  });

  it('自己成员的文件不重复算作「另一台设备」；缺元数据时不猜测', async () => {
    const own = new MetadataBackend();
    own.put(`${DIR}/${MEMBER_A}-2026.json`, payload(MEMBER_A, BASE + 5 * 60 * MINUTE), {
      lastModified: BASE,
      serverTime: BASE,
    });
    const ownReport = await sync(own, new MemoryLocalStore(), {
      memberId: MEMBER_A,
      dir: DIR,
      now: BASE,
    });
    expect(ownReport.clockSkews).toEqual([]);

    const oldBackend = new MetadataBackend();
    oldBackend.put(`${DIR}/${MEMBER_B}-2026.json`, payload(MEMBER_B, BASE + 5 * 60 * MINUTE), {});
    const oldReport = await sync(oldBackend, new MemoryLocalStore(), {
      memberId: MEMBER_A,
      dir: DIR,
      now: BASE + 5 * 60 * MINUTE,
    });
    expect(oldReport.clockSkews).toEqual([]);
  });

  it('WebDAV 解析 Last-Modified，并为列表带上响应头 HTTP Date 的服务端时间', async () => {
    const serverDate = 'Mon, 15 Jun 2026 08:00:00 GMT';
    const modifiedDate = 'Mon, 15 Jun 2026 07:55:00 GMT';
    const xml = `<?xml version="1.0" encoding="utf-8"?>
<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>/dav/family/member-bbbb-0002-2026.json</D:href>
    <D:propstat><D:prop>
      <D:getetag>"abc123"</D:getetag>
      <D:getlastmodified>${modifiedDate}</D:getlastmodified>
    </D:prop></D:propstat>
  </D:response>
</D:multistatus>`;
    let sentBody = '';
    const fakeFetch: typeof fetch = async (_url, init) => {
      sentBody = String(init?.body ?? '');
      return new Response(xml, { status: 207, headers: { Date: serverDate } });
    };
    const backend = new WebDavBackend({
      baseUrl: 'https://dav.example.com/dav',
      username: 'u',
      password: 'p',
      fetchImpl: fakeFetch,
    });

    const files = await backend.listFiles(DIR);
    expect(files).toHaveLength(1);
    expect(files[0]!.lastModified).toBe(Date.parse(modifiedDate));
    expect(files[0]!.serverTime).toBe(Date.parse(serverDate));
    expect(sentBody).toContain('getlastmodified');
  });

  it('缺失或坏的 Last-Modified / Date 只降级为 null，不影响列目录', async () => {
    const xml = `<D:multistatus xmlns:D="DAV:">
  <D:response>
    <D:href>/dav/family/x-2026.json</D:href>
    <D:propstat><D:prop>
      <D:getetag>"e1"</D:getetag>
      <D:getlastmodified>not-a-date</D:getlastmodified>
    </D:prop></D:propstat>
  </D:response>
</D:multistatus>`;
    expect(parsePropfindResponse(xml, 'family')[0]!.lastModified).toBeNull();
    const fakeFetch: typeof fetch = async () =>
      new Response(xml, { status: 207, headers: { Date: 'bad-date' } });
    const backend = new WebDavBackend({
      baseUrl: 'https://dav.example.com/dav',
      username: 'u',
      password: 'p',
      fetchImpl: fakeFetch,
    });
    const files = await backend.listFiles('family');
    expect(files[0]!.serverTime).toBeNull();
    expect(files[0]!.path).toBe('family/x-2026.json');
  });
});
