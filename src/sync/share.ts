import type { WebDavCredentials } from './credentials';

/**
 * 云同步配置分享文本的格式前缀。
 *
 * 三个字段分别做 URI 编码，因此 URL 里的冒号、密码里的 `|` 或
 * 换行都不会破坏分隔。整份配置是一行文本，方便聊天工具原样转发。
 */
export const SYNC_SHARE_PREFIX = 'ilife-sync-v1|';

const MAX_BASE_URL_LENGTH = 2048;
const MAX_USERNAME_LENGTH = 254;
const MAX_PASSWORD_LENGTH = 1024;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const SHARE_PAYLOAD = /^[A-Za-z0-9\-_.!~*'()%;|]+$/;

/** 导入结果：失败时只给出可操作的原因，不回显可能含密码的输入。 */
export type SyncShareParseResult =
  | { ok: true; credentials: WebDavCredentials }
  | { ok: false; error: string };

function cleanCredentials(credentials: WebDavCredentials): WebDavCredentials | null {
  const baseUrl = credentials.baseUrl.trim();
  const username = credentials.username.trim();
  const password = credentials.password;

  if (baseUrl.length === 0 || baseUrl.length > MAX_BASE_URL_LENGTH) return null;
  if (!/^https?:\/\/\S+$/i.test(baseUrl)) return null;
  if (username.length === 0 || username.length > MAX_USERNAME_LENGTH) return null;
  if (password.length === 0 || password.length > MAX_PASSWORD_LENGTH) return null;
  if (CONTROL_CHARS.test(baseUrl) || CONTROL_CHARS.test(username) || CONTROL_CHARS.test(password)) {
    return null;
  }
  return { baseUrl, username, password };
}

/**
 * 把已保存的同步配置编成一段可通过系统分享发送的文本。
 * 文本中含明文应用密码，调用方必须先向用户确认接收对象。
 */
export function serializeSyncShare(credentials: WebDavCredentials): string {
  const clean = cleanCredentials(credentials);
  if (clean === null) {
    throw new Error('云同步配置不完整或格式不正确，无法生成分享文本');
  }
  const payload = [
    encodeURIComponent(clean.baseUrl),
    encodeURIComponent(clean.username),
    encodeURIComponent(clean.password),
  ].join('|');
  return [
    'ilife 家庭账本 · 云同步配置（含应用密码明文，仅发给共同记账的对象，请勿公开）',
    '请在另一台手机的「我的 → 云同步 → 从分享文本导入」里粘贴下面这一行：',
    `${SYNC_SHARE_PREFIX}${payload}`,
  ].join('\n');
}

/**
 * 从分享或聊天记录中识别云同步配置。只认带版本前缀的那一行，
 * 前后附带的聊天文字不影响识别；找不到或内容损坏时不会猜测密码。
 */
export function parseSyncShare(text: string): SyncShareParseResult {
  const line = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((item) => item.trim())
    .find((item) => item.startsWith(SYNC_SHARE_PREFIX));

  if (line === undefined) {
    return { ok: false, error: '没有找到 ilife 云同步配置文本，请完整粘贴对方分享的内容。' };
  }

  const payload = line.slice(SYNC_SHARE_PREFIX.length);
  if (!SHARE_PAYLOAD.test(payload)) {
    return { ok: false, error: '分享文本不完整或已损坏，请让对方重新分享。' };
  }

  const parts = payload.split('|');
  if (parts.length !== 3) {
    return { ok: false, error: '分享文本不完整或已损坏，请让对方重新分享。' };
  }

  try {
    const baseUrl = decodeURIComponent(parts[0] ?? '');
    const username = decodeURIComponent(parts[1] ?? '');
    const password = decodeURIComponent(parts[2] ?? '');
    const clean = cleanCredentials({ baseUrl, username, password });
    if (clean === null) {
      return { ok: false, error: '分享文本里的云盘地址、账号或应用密码无效。' };
    }
    return { ok: true, credentials: clean };
  } catch {
    return { ok: false, error: '分享文本不完整或已损坏，请让对方重新分享。' };
  }
}
