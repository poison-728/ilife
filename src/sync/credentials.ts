/**
 * 云盘凭证的存取。
 *
 * 凭证只放在 expo-secure-store（安卓上是加密的 SharedPreferences / Keystore），
 * **绝不写进 SQLite，也不写进普通文件**：数据库会被导出、备份、同步，
 * 一旦凭证混进去就等于把密码明文交出去。
 */

import * as SecureStore from 'expo-secure-store';

export interface WebDavCredentials {
  /** 服务端根地址，例如 https://dav.jianguoyun.com/dav/ */
  baseUrl: string;
  /** 注册邮箱 */
  username: string;
  /** 应用密码（不是登录密码） */
  password: string;
}

/** 坚果云 WebDAV 地址，配置界面里作为默认值 */
export const DEFAULT_WEBDAV_URL = 'https://dav.jianguoyun.com/dav/';

const STORAGE_KEY = 'ilife.webdav.credentials';

export async function loadCredentials(): Promise<WebDavCredentials | null> {
  const raw = await SecureStore.getItemAsync(STORAGE_KEY);
  if (raw === null) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;

  const { baseUrl, username, password } = parsed as Record<string, unknown>;
  if (typeof baseUrl !== 'string' || typeof username !== 'string' || typeof password !== 'string') {
    return null;
  }
  if (baseUrl === '' || username === '' || password === '') return null;

  return { baseUrl, username, password };
}

export async function saveCredentials(credentials: WebDavCredentials): Promise<void> {
  await SecureStore.setItemAsync(STORAGE_KEY, JSON.stringify(credentials));
}

export async function clearCredentials(): Promise<void> {
  await SecureStore.deleteItemAsync(STORAGE_KEY);
}
