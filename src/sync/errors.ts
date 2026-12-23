/**
 * 把同步失败翻译成用户看得懂的中文。
 *
 * 原则：**绝不静默失败**。同步层抛出的任何错误都必须落到界面上，
 * 而且要说清「发生了什么」和「现在该做什么」，不能把
 * "Network request failed" 这种没有线索的原始信息直接甩给用户。
 *
 * 这里全是纯函数，不碰网络、不碰数据库，因此可以被单元测试逐条锁住。
 */

import { AuthError, RateLimitError } from './backends/webdav';
import { PreconditionFailedError, type ClockSkewObservation, type SyncReport } from './types';

/** 网络层错误在 RN / Node 里的各种长相，全部归为「连不上」 */
function isNetworkError(error: Error): boolean {
  if (error.name === 'AbortError') return true;
  const message = error.message.toLowerCase();
  return (
    message.includes('network request failed') ||
    message.includes('failed to fetch') ||
    message.includes('network error') ||
    message.includes('timeout') ||
    message.includes('aborted')
  );
}

function minutes(seconds: number): number {
  return Math.max(1, Math.ceil(seconds / 60));
}

/**
 * 把同步过程中抛出的错误翻译成可读中文。
 * 未知错误也要给出一句人话，不能返回空串——空串等于静默失败。
 */
export function describeSyncError(error: unknown): string {
  if (error instanceof AuthError) {
    return '云盘认证失败（401）：账号或密码不对。密码必须填坚果云的「应用密码」，不能填登录密码。';
  }

  if (error instanceof RateLimitError) {
    const wait =
      error.retryAfterSeconds === null
        ? '请稍后再试'
        : `请约 ${minutes(error.retryAfterSeconds)} 分钟后再试`;
    return `云盘限流（429）：${wait}。坚果云免费版每 30 分钟最多 600 次请求，别频繁点「立即同步」。`;
  }

  if (error instanceof PreconditionFailedError) {
    return '同步冲突（412）：云盘上的文件刚被另一台设备改过，重试后仍没能写入，本次同步未完成。请再点一次「立即同步」。';
  }

  if (error instanceof Error) {
    if (isNetworkError(error)) {
      return '连不上云盘：请检查手机是否联网，以及地址是否填对（应形如 https://dav.jianguoyun.com/dav/）。';
    }
    // 后端抛出的 HTTP 状态类错误，形如「列目录失败: HTTP 500」
    const httpMatch = /HTTP (\d{3})/.exec(error.message);
    if (httpMatch !== null) {
      return `云盘返回错误（HTTP ${httpMatch[1]}）：${error.message}。请稍后重试，若反复出现请检查地址是否填对。`;
    }
    return `同步失败：${error.message}`;
  }

  return `同步失败：${String(error)}`;
}

/**
 * 同步跑完了，但结果并不干净时给出一句提示；完全干净返回 null。
 *
 * 引擎不会因为个别文件失败而抛错（那样会丢掉整次同步），
 * 所以这些「部分失败」必须在这里被翻译出来，否则就真的静默了。
 */
export function describeSyncWarning(report: SyncReport): string | null {
  const warnings: string[] = [];

  if (report.aborted) {
    warnings.push('与另一台设备的写入冲突重试多次仍未成功，本次同步没有完成，请再点一次「立即同步」');
  }
  if (report.failedFiles.length > 0) {
    warnings.push(
      `有 ${report.failedFiles.length} 个云盘文件读取或解析失败，已跳过（本地数据未被改动）`,
    );
  }

  return warnings.length === 0 ? null : warnings.join('；') + '。';
}

/** 把毫秒偏差转成带「大约」含义的直观时长；阈值以下不会进入文案 */
function describeSkewDuration(absoluteMs: number): string {
  const minutes = Math.max(1, Math.round(Math.abs(absoluteMs) / 60_000));
  if (minutes < 120) return `${minutes} 分钟`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} 小时`;
  return `${Math.round(hours / 24)} 天`;
}

/**
 * 时钟偏差提醒（不是同步失败）。
 *
 * 不修改任何时间戳，也不把它交给 describeSyncWarning：同步本身可能完全成功，
 * 不应因此让「上次同步」停在旧时间或让状态变成失败。上层会把它作为独立提醒展示。
 */
export function describeClockSkewWarning(
  observations: readonly ClockSkewObservation[],
): string | null {
  if (observations.length === 0) return null;

  const parts: string[] = [];
  const actions: string[] = [];
  let hasLocal = false;
  let hasRemote = false;
  for (const observation of observations) {
    const direction = observation.skewMs > 0 ? '快' : '慢';
    const duration = describeSkewDuration(observation.skewMs);
    if (observation.role === 'local') {
      if (hasLocal) continue;
      hasLocal = true;
      parts.push(`本机时间比云盘服务器${direction}约 ${duration}`);
    } else {
      if (hasRemote) continue;
      hasRemote = true;
      parts.push(`另一台同步设备的时间比云盘服务器${direction}约 ${duration}`);
    }
  }

  if (hasLocal && hasRemote) {
    actions.push('请在本机和另一台设备都开启自动设置时间');
  } else if (hasLocal) {
    actions.push('请在本机「设置 → 日期和时间」开启自动设置时间');
  } else {
    actions.push('请让对方开启自动设置时间');
  }
  return (
    `检测到时钟偏差：${parts.join('；')}。${actions.join('，')}，然后双方各同步一次。` +
    '时间不准可能让旧修改覆盖新记录；本次不会自动修改时间戳，也不会删除数据。'
  );
}
