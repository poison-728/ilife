/**
 * 时钟偏差检测（纯函数）。
 *
 * 同步冲突用 LWW 裁决：updatedAt 大的记录赢。它默认「两台设备的钟差不多准」；
 * 若某台设备快了几个小时，它之后保存的旧内容可能盖掉另一台设备的新修改。
 * 这里只做检测和提醒，不自动改时钟、不改 updatedAt，也不让同步失败——
 * 自动校正时间戳反而会让真实的新旧顺序更难判断。
 *
 * 判断基准是云盘服务端的钟：
 *   - 本机：同步开始时的本机时间 − PROPFIND 响应的 HTTP Date；
 *   - 对端：变更文件里的 updatedAt − 该文件在服务端的 Last-Modified。
 *
 * 网络延迟、同一次同步的耗时都会带来误差，所以阈值取 10 分钟：
 * 正常自动对时不会接近它，真正能明显影响 LWW 的偏差又远大于它。
 */

import type { ClockSkewObservation } from './types';

export const CLOCK_SKEW_THRESHOLD_MS = 10 * 60 * 1000;

function validSkew(value: number): boolean {
  return Number.isFinite(value);
}

/** 比较本机时间和服务器时间；无服务器时间或未超阈值时返回 null */
export function detectLocalClockSkew(
  localNow: number,
  serverNow: number | null | undefined,
  thresholdMs: number = CLOCK_SKEW_THRESHOLD_MS,
): ClockSkewObservation | null {
  if (!validSkew(localNow) || typeof serverNow !== 'number' || !validSkew(serverNow)) {
    return null;
  }
  const skewMs = Math.round(localNow - serverNow);
  if (Math.abs(skewMs) < thresholdMs) return null;
  return { role: 'local', skewMs, memberId: null };
}

/**
 * 比较对端写入文件时的本机时间与服务端最后修改时间。
 * 只检查其他成员的文件：自己文件的偏移已由本机—服务器检查覆盖，避免同一条提醒说两遍。
 */
export function detectRemoteClockSkew(
  remoteWrittenAt: number,
  serverModifiedAt: number | null | undefined,
  memberId: string,
  thresholdMs: number = CLOCK_SKEW_THRESHOLD_MS,
): ClockSkewObservation | null {
  if (
    !validSkew(remoteWrittenAt) ||
    typeof serverModifiedAt !== 'number' ||
    !validSkew(serverModifiedAt)
  ) {
    return null;
  }
  const skewMs = Math.round(remoteWrittenAt - serverModifiedAt);
  if (Math.abs(skewMs) < thresholdMs) return null;
  return { role: 'remote', skewMs, memberId };
}

/**
 * 同一来源（本机，或同一个对端成员）只保留偏差最大的一条。
 * 多份文件写入时间略有差异时，取最大绝对偏差最足以提醒风险。
 */
export function appendClockSkew(
  list: ClockSkewObservation[],
  observation: ClockSkewObservation | null,
): void {
  if (observation === null) return;
  const index = list.findIndex(
    (item) => item.role === observation.role && item.memberId === observation.memberId,
  );
  if (index === -1) {
    list.push(observation);
    return;
  }
  const previous = list[index]!;
  if (Math.abs(observation.skewMs) > Math.abs(previous.skewMs)) {
    list[index] = observation;
  }
}
