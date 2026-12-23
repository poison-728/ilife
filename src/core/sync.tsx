/**
 * 同步状态与调度。
 *
 * 这一层把「同步引擎」「凭证」「本地状态表」串起来，给界面提供：
 *   - 启动时同步一次（计划书 M2：不做「每次记账都同步」，云盘限流）
 *   - 手动「立即同步」
 *   - 同步状态与可读的错误文案（绝不静默失败）
 *
 * 界面只读这里的状态、调用这里的动作，不自己判断同步逻辑。
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

import { useApp } from './context';
import { SqliteEtagCache, SyncMeta } from '../db/syncState';
import { SqliteSyncStore } from '../db/syncStore';
import { WebDavBackend } from '../sync/backends/webdav';
import {
  clearCredentials as clearStoredCredentials,
  loadCredentials,
  saveCredentials as saveStoredCredentials,
  type WebDavCredentials,
} from '../sync/credentials';
import { sync } from '../sync/engine';
import { describeClockSkewWarning, describeSyncError, describeSyncWarning } from '../sync/errors';
import type { SyncReport } from '../sync/types';

/**
 * 云盘上的同步目录。
 *
 * 目前只有个人账本（M3 才做家庭账本），两人各写 `<成员ID>-<年份>.json`，
 * 互相拉取对方的文件——「每人只写自己的文件」是避免写冲突的基础。
 */
export const SYNC_DIR = 'ilife-ledger/personal';

export type SyncStatus = 'idle' | 'syncing' | 'success' | 'error';

export interface SyncState {
  /** 凭证是否已从安全存储读出；读出前界面不要急着显示「未配置」 */
  credentialsLoaded: boolean;
  credentials: WebDavCredentials | null;
  status: SyncStatus;
  /** 上次**成功**同步的时间；失败不更新 */
  lastSyncedAt: number | null;
  /** 最近一次失败或带警告的同步的文案；一切正常时为 null */
  message: string | null;
  /**
   * 最近一次同步发现的时钟偏差提醒；没有偏差或拿不到服务器时间时为 null。
   * 独立于 message：时钟偏差不是同步失败，不阻止更新「上次同步」。
   */
  clockWarning: string | null;
  /** 最近一次跑完的同步明细 */
  lastReport: SyncReport | null;
  /** 立即同步一次；未配置凭证时什么也不做 */
  syncNow: () => Promise<void>;
  /** 用给定凭证测试连通性；通过返回 null，否则返回可读的错误文案 */
  testConnection: (credentials: WebDavCredentials) => Promise<string | null>;
  /** 保存凭证并立即同步一次 */
  saveCredentials: (credentials: WebDavCredentials) => Promise<void>;
  /** 清除本机保存的凭证（云盘上的数据不动） */
  clearCredentials: () => Promise<void>;
}

const SyncContext = createContext<SyncState | null>(null);

function makeBackend(credentials: WebDavCredentials): WebDavBackend {
  return new WebDavBackend({
    baseUrl: credentials.baseUrl,
    username: credentials.username,
    password: credentials.password,
  });
}

export function SyncProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { ready, driver, member, notifyChanged } = useApp();

  const [credentials, setCredentials] = useState<WebDavCredentials | null>(null);
  const [credentialsLoaded, setCredentialsLoaded] = useState(false);
  const [status, setStatus] = useState<SyncStatus>('idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [clockWarning, setClockWarning] = useState<string | null>(null);
  const [lastReport, setLastReport] = useState<SyncReport | null>(null);

  /** 同一时刻只允许一次同步：连点按钮或启动同步撞车都会让请求数翻倍 */
  const runningRef = useRef(false);
  /** 启动同步只做一次，不随重渲染重复触发 */
  const startupDoneRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const stored = await loadCredentials();
        if (!cancelled) setCredentials(stored);
      } catch (e) {
        if (!cancelled) {
          setMessage(`读取云盘配置失败：${e instanceof Error ? e.message : String(e)}`);
        }
      } finally {
        if (!cancelled) setCredentialsLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (driver === null) return;
    setLastSyncedAt(new SyncMeta(driver).getLastSyncedAt());
  }, [driver]);

  const runSync = useCallback(
    async (creds: WebDavCredentials): Promise<void> => {
      if (driver === null || member === null || runningRef.current) return;
      runningRef.current = true;
      setStatus('syncing');
      setMessage(null);
      setClockWarning(null);

      try {
        const report = await sync(makeBackend(creds), new SqliteSyncStore(driver), {
          memberId: member.id,
          dir: SYNC_DIR,
          etagCache: new SqliteEtagCache(driver),
        });
        setLastReport(report);
        setClockWarning(describeClockSkewWarning(report.clockSkews));

        const warning = describeSyncWarning(report);
        if (warning === null) {
          const now = Date.now();
          new SyncMeta(driver).setLastSyncedAt(now);
          setLastSyncedAt(now);
          setStatus('success');
        } else {
          // 引擎不会因为个别文件失败而抛错（那样会丢掉整次同步），
          // 所以「部分失败」必须在这里变成界面上的提示，否则就是静默失败。
          setStatus('error');
          setMessage(warning);
        }

        // 拉到了对端的数据 → 所有页面都要重新读取
        if (report.pulled > 0) notifyChanged();
      } catch (e) {
        setStatus('error');
        setMessage(describeSyncError(e));
      } finally {
        runningRef.current = false;
      }
    },
    [driver, member, notifyChanged],
  );

  // 启动时同步一次。凭证、成员、数据库都就绪后才触发。
  useEffect(() => {
    if (!ready || !credentialsLoaded || driver === null || member === null) return;
    if (credentials === null || startupDoneRef.current) return;
    startupDoneRef.current = true;
    void runSync(credentials);
  }, [ready, credentialsLoaded, driver, member, credentials, runSync]);

  const syncNow = useCallback(async (): Promise<void> => {
    if (credentials === null) return;
    await runSync(credentials);
  }, [credentials, runSync]);

  const testConnection = useCallback(async (creds: WebDavCredentials): Promise<string | null> => {
    try {
      // 列一次目录即可确认：地址对不对、认证过不过、RN 能不能发出 PROPFIND
      await makeBackend(creds).listFiles(SYNC_DIR);
      return null;
    } catch (e) {
      return describeSyncError(e);
    }
  }, []);

  const saveCredentials = useCallback(
    async (creds: WebDavCredentials): Promise<void> => {
      // 换了地址或账号 → 旧远端的 ETag 缓存全部作废
      const remoteChanged =
        credentials === null ||
        credentials.baseUrl !== creds.baseUrl ||
        credentials.username !== creds.username;

      await saveStoredCredentials(creds);
      setCredentials(creds);

      if (remoteChanged && driver !== null) {
        new SqliteEtagCache(driver).clear();
      }

      // 保存后立刻同步一次：让用户马上看到结果，而不是等到下次打开 App
      await runSync(creds);
    },
    [credentials, driver, runSync],
  );

  const clearCredentials = useCallback(async (): Promise<void> => {
    await clearStoredCredentials();
    setCredentials(null);
    setStatus('idle');
    setMessage(null);
    setClockWarning(null);
    setLastReport(null);
  }, []);

  const value = useMemo<SyncState>(
    () => ({
      credentialsLoaded,
      credentials,
      status,
      lastSyncedAt,
      message,
      clockWarning,
      lastReport,
      syncNow,
      testConnection,
      saveCredentials,
      clearCredentials,
    }),
    [
      credentialsLoaded,
      credentials,
      status,
      lastSyncedAt,
      message,
      clockWarning,
      lastReport,
      syncNow,
      testConnection,
      saveCredentials,
      clearCredentials,
    ],
  );

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

export function useSync(): SyncState {
  const ctx = useContext(SyncContext);
  if (ctx === null) {
    throw new Error('useSync 必须在 SyncProvider 内部使用');
  }
  return ctx;
}
