/**
 * 应用上下文：数据库初始化、成员、账本、刷新。
 *
 * 刻意不引入状态管理库——M1 的状态很简单：
 * 一个 Context + 一个「刷新计数器」就够了，
 * 任何写操作后把计数器 +1，各页面据此重新读取。
 * 等状态真的复杂起来再换工具，而不是提前为假设的复杂度付费。
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { DEFAULT_PERSONAL_LEDGER_NAME } from '../constants/presets';
import { genUuid } from '../constants/uuid';
import { buildAccountSeeds, buildCategorySeeds } from '../domain/seed';
import { ExpoSqliteDriver } from '../db/expoDriver';
import { Repositories } from '../db/repositories';
import { migrate } from '../db/schema';
import { SyncMeta } from '../db/syncState';
import type { SqliteDriver } from '../db/driver';
import type { Member } from '../domain/types';

const DATABASE_NAME = 'ilife-ledger.db';

export interface AppState {
  ready: boolean;
  error: string | null;
  member: Member | null;
  /** 当前账本 uuid */
  ledgerUuid: string | null;
  /** 每次写操作后 +1，页面据此重新读取数据 */
  refreshTick: number;
  repos: Repositories | null;
  /** 数据库驱动：同步层（syncStore / ETag 缓存）直接用它读写，不经过业务查询 */
  driver: SqliteDriver | null;
  /** 首次启动：创建成员并播种默认数据 */
  createMember: (nickname: string) => void;
  setLedgerUuid: (uuid: string) => void;
  /** 通知所有页面数据已变 */
  notifyChanged: () => void;
}

const AppContext = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [member, setMember] = useState<Member | null>(null);
  const [ledgerUuid, setLedgerUuidState] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [repos, setRepos] = useState<Repositories | null>(null);
  const [driver, setDriver] = useState<SqliteDriver | null>(null);

  useEffect(() => {
    try {
      const driverInstance = new ExpoSqliteDriver(DATABASE_NAME);
      migrate(driverInstance);
      const repositories = new Repositories(driverInstance);
      setDriver(driverInstance);
      setRepos(repositories);

      const me = repositories.getMe();
      setMember(me);

      const ledgers = repositories.listLedgers();
      // 记住上次选的账本：两台手机的账本可能同名，靠列表顺序决定默认账本并不可靠
      const saved = new SyncMeta(driverInstance).getCurrentLedgerUuid();
      const initial =
        saved !== null && ledgers.some((l) => l.uuid === saved) ? saved : (ledgers[0]?.uuid ?? null);
      setLedgerUuidState(initial);
      setReady(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setReady(true);
    }
  }, []);

  const notifyChanged = useCallback(() => {
    setRefreshTick((n) => n + 1);
  }, []);

  const createMember = useCallback(
    (nickname: string) => {
      if (repos === null) return;
      const trimmed = nickname.trim();
      if (trimmed === '') return;

      const now = Date.now();
      const newMember: Member = {
        id: genUuid(),
        nickname: trimmed,
        avatar: '🙂',
        isMe: true,
        createdAt: now,
      };
      repos.saveMe(newMember);

      const ledgerUuidNew = genUuid();
      repos.seedIfEmpty({
        memberId: newMember.id,
        ledgerUuid: ledgerUuidNew,
        ledgerName: DEFAULT_PERSONAL_LEDGER_NAME,
        categories: buildCategorySeeds(),
        accounts: buildAccountSeeds(),
        now,
      });

      setMember(newMember);
      setLedgerUuidState(repos.listLedgers()[0]?.uuid ?? ledgerUuidNew);
      notifyChanged();
    },
    [repos, notifyChanged],
  );

  const setLedgerUuid = useCallback(
    (uuid: string) => {
      setLedgerUuidState(uuid);
      if (driver !== null) new SyncMeta(driver).setCurrentLedgerUuid(uuid);
    },
    [driver],
  );

  const value = useMemo<AppState>(
    () => ({
      ready,
      error,
      member,
      ledgerUuid,
      refreshTick,
      repos,
      driver,
      createMember,
      setLedgerUuid,
      notifyChanged,
    }),
    [ready, error, member, ledgerUuid, refreshTick, repos, driver, createMember, setLedgerUuid, notifyChanged],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppState {
  const ctx = useContext(AppContext);
  if (ctx === null) {
    throw new Error('useApp 必须在 AppProvider 内部使用');
  }
  return ctx;
}
