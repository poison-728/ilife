/**
 * 本地文件夹版存储后端。
 *
 * 它的存在有两个目的：
 *   1. 让同步引擎的自动化测试不依赖网络与真实网盘账号；
 *   2. 作为「存储适配层可替换」的实证——同一套同步代码换后端即可运行。
 *
 * 它不是生产用的后端，生产用 WebDAV。
 */

import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

import { PreconditionFailedError, type FileInfo, type ReadResult, type StorageBackend } from '../types.js';

function etagOf(content: string): string {
  return `"${createHash('sha256').update(content).digest('hex').slice(0, 32)}"`;
}

export class LocalFolderBackend implements StorageBackend {
  constructor(private readonly root: string) {}

  private toAbs(path: string): string {
    const abs = resolve(this.root, path);
    const rootAbs = resolve(this.root);
    // 防止 path 里出现 .. 越出根目录
    if (abs !== rootAbs && !abs.startsWith(rootAbs + '\\') && !abs.startsWith(rootAbs + '/')) {
      throw new Error(`路径越界: ${path}`);
    }
    return abs;
  }

  async listFiles(dir: string): Promise<FileInfo[]> {
    const abs = this.toAbs(dir);
    let names: string[];
    try {
      names = await readdir(abs);
    } catch {
      return []; // 目录不存在视为空目录
    }

    const result: FileInfo[] = [];
    for (const name of names) {
      const full = join(abs, name);
      const info = await stat(full);
      if (!info.isFile()) continue;
      const content = await readFile(full, 'utf8');
      result.push({ path: `${dir.replace(/\/+$/, '')}/${name}`, etag: etagOf(content) });
    }
    return result;
  }

  async readFile(path: string): Promise<ReadResult> {
    const abs = this.toAbs(path);
    try {
      const content = await readFile(abs, 'utf8');
      return { data: content, etag: etagOf(content) };
    } catch {
      return { data: null, etag: null };
    }
  }

  async writeFile(path: string, data: string, ifMatch?: string | null): Promise<string> {
    const abs = this.toAbs(path);
    const current = await this.readFile(path);

    if (ifMatch === null) {
      // 创建语义：文件必须不存在
      if (current.data !== null) throw new PreconditionFailedError(path);
    } else if (typeof ifMatch === 'string') {
      if (current.etag !== ifMatch) throw new PreconditionFailedError(path);
    }

    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, data, 'utf8');
    return etagOf(data);
  }
}
