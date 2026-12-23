import { describe, expect, it } from 'vitest';

import type { WebDavCredentials } from '../src/sync/credentials';
import {
  parseSyncShare,
  serializeSyncShare,
  SYNC_SHARE_PREFIX,
} from '../src/sync/share';

const credentials: WebDavCredentials = {
  baseUrl: 'https://dav.jianguoyun.com/dav/',
  username: 'partner@example.com',
  password: 'app-password-123',
};

describe('云同步配置分享文本', () => {
  it('序列化后能从整段文本里原样解析出三项凭证', () => {
    const text = serializeSyncShare(credentials);
    expect(text).toContain('应用密码明文');
    expect(text).toContain('给对方');
    expect(text).toContain(SYNC_SHARE_PREFIX);
    expect(parseSyncShare(text)).toEqual({ ok: true, credentials });
  });

  it('保留密码中的空格、中文、竖线和百分号，不把分隔符弄乱', () => {
    const special: WebDavCredentials = {
      baseUrl: 'https://dav.example.com/dav/',
      username: '家庭账本@example.com',
      password: ' p@ss|word 中文 100% ',
    };
    const result = parseSyncShare(serializeSyncShare(special));
    expect(result).toEqual({ ok: true, credentials: special });
  });

  it('支持转发时带前导说明、CRLF、空行和末尾聊天文字', () => {
    const shared = serializeSyncShare(credentials).replace(/\n/g, '\r\n');
    const pasted = `对方说：\r\n\r\n${shared}\r\n\r\n收到后按步骤导入。`;
    expect(parseSyncShare(pasted)).toEqual({ ok: true, credentials });
  });

  it('没有版本前缀的普通文字不会被误识别为配置', () => {
    const result = parseSyncShare('地址：https://dav.example.com/dav/\n账号：a@b.com\n密码：secret');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('没有找到');
  });

  it('字段缺失、格式损坏、百分号转义错误或后面粘了别的字都会拒绝', () => {
    for (const text of [
      `${SYNC_SHARE_PREFIX}abc|def`,
      `${SYNC_SHARE_PREFIX}%E0%A4%A|user|pass`,
      `${SYNC_SHARE_PREFIX}https%3A%2F%2Fdav.example.com%2F|user|pass。`,
    ]) {
      const result = parseSyncShare(text);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toContain('不完整或已损坏');
    }
  });

  it('空字段、非 http(s) 地址、控制字符和超长字段都不会被接受', () => {
    const encoded = (value: string) => encodeURIComponent(value);
    const cases: WebDavCredentials[] = [
      { baseUrl: 'ftp://dav.example.com/', username: 'u', password: 'p' },
      { baseUrl: 'https://dav.example.com/', username: '   ', password: 'p' },
      { baseUrl: 'https://dav.example.com/', username: 'u', password: '' },
      { baseUrl: 'https://dav.example.com/', username: 'u', password: 'line\nbreak' },
      { baseUrl: 'https://dav.example.com/', username: 'u'.repeat(255), password: 'p' },
      { baseUrl: 'https://dav.example.com/', username: 'u', password: 'p'.repeat(1025) },
    ];
    for (const bad of cases) {
      const text = `${SYNC_SHARE_PREFIX}${encoded(bad.baseUrl)}|${encoded(bad.username)}|${encoded(bad.password)}`;
      const result = parseSyncShare(text);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toContain('无效');
        if (bad.password !== '') expect(result.error).not.toContain(bad.password);
      }
    }
  });

  it('不完整的本机配置不能生成分享文本', () => {
    expect(() => serializeSyncShare({ ...credentials, username: '' })).toThrow('无法生成分享文本');
    expect(() => serializeSyncShare({ ...credentials, password: 'line\nbreak' })).toThrow(
      '无法生成分享文本',
    );
    expect(() => serializeSyncShare({ ...credentials, baseUrl: 'dav.example.com' })).toThrow(
      '无法生成分享文本',
    );
  });

  it('密码里的分隔符和中文经过 URI 编码，解析后仍能还原', () => {
    const specialPassword = 'p@ss|中文#100%';
    const credentialsWithSymbols = { ...credentials, password: specialPassword };
    const text = serializeSyncShare(credentialsWithSymbols);
    expect(text).not.toContain(specialPassword);
    const result = parseSyncShare(text);
    expect(result.ok && result.credentials.password).toBe(specialPassword);
  });
});
