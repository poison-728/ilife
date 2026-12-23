import { describe, expect, it } from 'vitest';

import { AuthError, RateLimitError } from '../src/sync/backends/webdav';
import { describeSyncError, describeSyncWarning } from '../src/sync/errors';
import { PreconditionFailedError } from '../src/sync/types';
import type { SyncReport } from '../src/sync/types';

function report(overrides: Partial<SyncReport> = {}): SyncReport {
  return {
    pulled: 0,
    pushed: 0,
    conflicts: 0,
    skipped: 0,
    failedFiles: [],
    aborted: false,
    clockSkews: [],
    ...overrides,
  };
}

describe('同步错误必须可读（绝不静默失败）', () => {
  it('401 认证失败：点名「应用密码」', () => {
    const text = describeSyncError(new AuthError());
    expect(text).toContain('401');
    expect(text).toContain('应用密码');
  });

  it('429 限流：带出等待时间', () => {
    const text = describeSyncError(new RateLimitError(1800));
    expect(text).toContain('429');
    expect(text).toContain('30 分钟');
  });

  it('429 未给 Retry-After 时也给出明确提示', () => {
    const text = describeSyncError(new RateLimitError(null));
    expect(text).toContain('429');
    expect(text).toContain('稍后再试');
  });

  it('412 条件写冲突：说明发生了什么、现在该做什么', () => {
    const text = describeSyncError(new PreconditionFailedError('family/x-2026.json'));
    expect(text).toContain('412');
    expect(text).toContain('立即同步');
  });

  it('网络异常：翻译成「连不上云盘」并给出检查项', () => {
    const networkError = new TypeError('Network request failed');
    const text = describeSyncError(networkError);
    expect(text).toContain('连不上云盘');
    expect(text).toContain('地址');

    const aborted = new Error('The operation was aborted');
    aborted.name = 'AbortError';
    expect(describeSyncError(aborted)).toContain('连不上云盘');
  });

  it('HTTP 状态类错误带出状态码', () => {
    const text = describeSyncError(new Error('列目录失败: HTTP 500'));
    expect(text).toContain('500');
  });

  it('未知错误也必须有一句人话，不能是空串', () => {
    expect(describeSyncError(new Error('写了半截'))).toContain('同步失败');
    expect(describeSyncError('字符串错误')).toContain('同步失败');
    expect(describeSyncError(undefined)).toContain('同步失败');
  });
});

describe('同步结果不干净时必须提示', () => {
  it('全部正常时没有警告', () => {
    expect(describeSyncWarning(report({ pulled: 3, pushed: 5 }))).toBeNull();
  });

  it('重试耗尽（aborted）必须提示', () => {
    const text = describeSyncWarning(report({ aborted: true }));
    expect(text).not.toBeNull();
    expect(text).toContain('没有完成');
  });

  it('有文件读取/解析失败必须提示，并说明本地未被改动', () => {
    const text = describeSyncWarning(report({ failedFiles: ['a', 'b'] }));
    expect(text).not.toBeNull();
    expect(text).toContain('2');
    expect(text).toContain('本地数据未被改动');
  });

  it('两类问题同时出现时都要说', () => {
    const text = describeSyncWarning(report({ aborted: true, failedFiles: ['a'] }))!;
    expect(text).toContain('没有完成');
    expect(text).toContain('1 个云盘文件');
  });
});
