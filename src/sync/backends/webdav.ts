/**
 * 坚果云 WebDAV 存储后端。
 *
 * 已核实的服务端约束（2026-12-10）：
 *   - 地址 https://dav.jianguoyun.com/dav/
 *   - 必须使用「应用密码」，不能用登录密码
 *   - 免费版每 30 分钟限 600 次请求；单文件上限 500MB；单次列目录 750 个文件
 *
 * React Native 已知坑：发 PROPFIND 时必须显式设置 Content-Type: text/xml，
 * 否则安卓端只报一句没有线索的 "Network request failed"。
 */

import { PreconditionFailedError, type FileInfo, type ReadResult, type StorageBackend } from '../types';

export class RateLimitError extends Error {
  override readonly name = 'RateLimitError';
  constructor(
    readonly retryAfterSeconds: number | null,
  ) {
    super(`云盘限流${retryAfterSeconds === null ? '' : `，建议 ${retryAfterSeconds} 秒后重试`}`);
  }
}

export class AuthError extends Error {
  override readonly name = 'AuthError';
  constructor() {
    super('云盘认证失败：请确认使用的是「应用密码」而非登录密码');
  }
}

export interface WebDavOptions {
  /** 服务端根地址，例如 https://dav.jianguoyun.com/dav/ */
  baseUrl: string;
  username: string;
  /** 应用密码 */
  password: string;
  /** 请求超时（毫秒），默认 20000 */
  timeoutMs?: number;
  /** 注入 fetch，便于测试 */
  fetchImpl?: typeof fetch;
}

const PROPFIND_BODY = `<?xml version="1.0" encoding="utf-8"?>
<D:propfind xmlns:D="DAV:">
  <D:prop>
    <D:getetag/>
    <D:getlastmodified/>
    <D:resourcetype/>
  </D:prop>
</D:propfind>`;

function basicAuth(username: string, password: string): string {
  const raw = `${username}:${password}`;
  // 浏览器与 RN 都有 btoa；Node 22 亦有全局 btoa
  return `Basic ${btoa(unescape(encodeURIComponent(raw)))}`;
}

/**
 * 从 PROPFIND 的 207 响应里提取文件列表。
 *
 * 用正则而非完整 XML 解析器：WebDAV 的 multistatus 结构固定且简单，
 * 引入 XML 库会为这点功能增加一个依赖（计划书约束：直接依赖 ≤ 15）。
 * 代价是容忍度有限——遇到非标准响应会解析出空列表，由调用方通过「目录非空却列不出文件」发现。
 */
export function parsePropfindResponse(xml: string, basePath: string): FileInfo[] {
  const results: FileInfo[] = [];
  const responseBlocks = xml.split(/<\/?[A-Za-z]*:?response>/i);

  for (const block of responseBlocks) {
    const hrefMatch = /<[A-Za-z]*:?href>([\s\S]*?)<\/[A-Za-z]*:?href>/i.exec(block);
    if (hrefMatch === null) continue;
    let href = hrefMatch[1]!.trim();
    try {
      href = decodeURIComponent(href);
    } catch {
      // 解码失败说明服务端返回了非预期的编码，按原样处理
    }

    // 目录本身（以 / 结尾）不是文件，跳过
    if (href.endsWith('/')) continue;
    // 只保留当前目录下的直接子文件
    const lastSlash = href.lastIndexOf('/');
    const name = href.slice(lastSlash + 1);
    if (name === '') continue;

    const etagMatch = /<[A-Za-z]*:?getetag>([\s\S]*?)<\/[A-Za-z]*:?getetag>/i.exec(block);
    const etag = etagMatch === null ? null : etagMatch[1]!.trim();
    // 仅用于时钟偏差检测。日期格式异常时当作没有该项，绝不能让列目录失败。
    const modifiedMatch =
      /<[A-Za-z]*:?getlastmodified>([\s\S]*?)<\/[A-Za-z]*:?getlastmodified>/i.exec(block);
    const modifiedParsed = modifiedMatch === null ? NaN : Date.parse(modifiedMatch[1]!.trim());
    const lastModified = Number.isFinite(modifiedParsed) ? modifiedParsed : null;

    const prefix = basePath.replace(/\/+$/, '');
    results.push({ path: prefix === '' ? name : `${prefix}/${name}`, etag, lastModified });
  }

  return results;
}

export class WebDavBackend implements StorageBackend {
  private readonly baseUrl: string;
  private readonly auth: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: WebDavOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.auth = basicAuth(options.username, options.password);
    this.timeoutMs = options.timeoutMs ?? 20000;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  private url(path: string): string {
    const clean = path.replace(/^\/+/, '');
    return `${this.baseUrl}/${clean}`;
  }

  private async request(path: string, init: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl(this.url(path), {
        ...init,
        headers: {
          Authorization: this.auth,
          ...(init.headers ?? {}),
        },
        signal: controller.signal,
      });
      if (response.status === 401 || response.status === 403) throw new AuthError();
      if (response.status === 429) {
        const retryAfter = response.headers.get('Retry-After');
        throw new RateLimitError(retryAfter === null ? null : Number(retryAfter));
      }
      return response;
    } finally {
      clearTimeout(timer);
    }
  }

  async listFiles(dir: string): Promise<FileInfo[]> {
    const response = await this.request(dir, {
      method: 'PROPFIND',
      headers: {
        // 这一行不能省：RN 缺 Content-Type 会在安卓上报 "Network request failed"
        'Content-Type': 'text/xml; charset=utf-8',
        Depth: '1',
      },
      body: PROPFIND_BODY,
    });

    // 目录还不存在：404 是常规回答；**409 是坚果云的实测行为**（2026-12-11 真机）——
    // 首次配置时 ilife-ledger 与 ilife-ledger/personal 都还没建，PROPFIND 拿到的是 409。
    // 不把这两种状态都当成「空目录」，首次同步会直接报错中断。
    if (response.status === 404 || response.status === 409) return [];
    if (response.status !== 207 && response.status !== 200) {
      throw new Error(`列目录失败: HTTP ${response.status}`);
    }

    const xml = await response.text();
    // HTTP Date 是服务器生成响应时的钟；与变更文件里的客户端 updatedAt 不同。
    // RN 或某些代理可能不暴露该头，拿不到就是 null，由检测层跳过。
    const dateHeader = response.headers.get('Date');
    const parsedServerTime = dateHeader === null ? NaN : Date.parse(dateHeader);
    const serverTime = Number.isFinite(parsedServerTime) ? parsedServerTime : null;
    return parsePropfindResponse(xml, dir).map((file) => ({ ...file, serverTime }));
  }

  async readFile(path: string): Promise<ReadResult> {
    const response = await this.request(path, { method: 'GET' });
    if (response.status === 404) return { data: null, etag: null };
    if (!response.ok) throw new Error(`读取失败: HTTP ${response.status}`);
    const data = await response.text();
    return { data, etag: response.headers.get('ETag') };
  }

  /**
   * 确保目录存在。WebDAV 的 PUT 不会自动创建父目录，目录缺失时返回 409。
   * 逐级 MKCOL，已存在（405）视为成功。
   */
  private async ensureDir(dir: string): Promise<void> {
    const segments = dir.split('/').filter((s) => s !== '');
    let current = '';
    for (const segment of segments) {
      current = current === '' ? segment : `${current}/${segment}`;
      const response = await this.request(current, { method: 'MKCOL' });
      // 201 创建成功；405 已存在。其它状态不致命——最终由 PUT 的结果裁决。
      if (response.status !== 201 && response.status !== 405 && response.status !== 200) {
        return;
      }
    }
  }

  async writeFile(path: string, data: string, ifMatch?: string | null): Promise<string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json; charset=utf-8',
    };
    // 实测（2026-12-10）：坚果云支持 If-Match，错误 ETag 会返回 412；
    // 但**不支持 If-None-Match**——重复创建返回 204 而非 412，条件被忽略。
    // 因此 null（创建语义）退化为无条件写。这个竞态只存在于「同一成员的另一台设备
    // 同时首次创建同一分片」，概率极低且后果可控，故接受。
    if (typeof ifMatch === 'string') {
      headers['If-Match'] = ifMatch;
    }

    let response = await this.request(path, { method: 'PUT', headers, body: data });

    if (response.status === 409) {
      // 409 = 父目录不存在。补建目录后重试一次。
      const lastSlash = path.lastIndexOf('/');
      if (lastSlash > 0) {
        await this.ensureDir(path.slice(0, lastSlash));
        response = await this.request(path, { method: 'PUT', headers, body: data });
      }
    }

    if (response.status === 412) {
      throw new PreconditionFailedError(path);
    }
    if (!response.ok) throw new Error(`写入失败: HTTP ${response.status}`);

    const etag = response.headers.get('ETag');
    if (etag === null) {
      // 实测：坚果云的 PUT 响应**不返回 ETag**，必须回读一次。
      // 不回读就没有下一次条件写的依据，同步保护会失效。
      const reread = await this.readFile(path);
      if (reread.etag === null) throw new Error('写入成功但无法取得 ETag，后续同步将无法保证安全');
      return reread.etag;
    }
    return etag;
  }
}
