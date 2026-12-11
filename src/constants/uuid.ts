/**
 * UUID 生成。
 *
 * uuid 在本项目里是记录的跨设备身份：撞车等于把别人的记录顶掉，
 * 所以不能只用 Math.random()——它既非密码学随机，尾部熵也很低。
 *
 * 策略与 TapLedger（Apache-2.0）一致：
 * 优先用平台 crypto.randomUUID；拿不到时退回
 * 「时间戳 + 进程内递增序号 + 每次启动随机盐 + 随机串」，
 * 同毫秒内也不会自撞。
 */

/** 每次进程启动生成一次，用于隔离不同启动周期的时间戳碰撞 */
const BOOT_SALT = randomBase36(8);

let seq = 0;

function randomBase36(length: number): string {
  let out = '';
  while (out.length < length) {
    out += Math.random().toString(36).slice(2);
  }
  return out.slice(0, length);
}

export function genUuid(): string {
  const webCrypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (typeof webCrypto?.randomUUID === 'function') {
    try {
      return webCrypto.randomUUID();
    } catch {
      // Hermes 等环境可能只有空壳 crypto，继续走兜底实现
    }
  }

  seq = (seq + 1) % 1679616; // 36^4，够用且短
  return [
    Date.now().toString(36),
    seq.toString(36).padStart(4, '0'),
    BOOT_SALT,
    randomBase36(6),
  ].join('-');
}

/** 校验 uuid 是否符合同步契约（8–64 位字母数字或连字符） */
export function isValidUuid(value: string): boolean {
  return /^[A-Za-z0-9-]{8,64}$/.test(value);
}
