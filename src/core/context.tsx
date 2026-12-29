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
import { DEFAULT_MEMBER_AVATAR } from '../domain/members';
import { findFamilyLedger, pickStartupLedger, normalizeLedgerName } from '../domain/ledger';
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
  /**
   * 修改本机成员昵称（显示名），不新建成员、不改变任何历史记账人。
   * @returns 昵称是否合法并保存成功
   */
  updateMyNickname: (nickname: string) => boolean;
  /**
   * 修改本机成员头像（预设 Emoji），同时更新可同步的成员资料。
   * @returns 头像在预设内且保存成功
   */
  updateMyAvatar: (avatar: string) => boolean;
  /**
   * 切回本机已经拿到的另一个已有成员（例如清数据后同步回来的旧身份）。
   * 只改“这台手机是谁”，不删除/合并账目；成功后优先打开目标的个人账本。
   * @returns 切换后的成员；目标不存在或已是当前成员时返回 null
   */
  switchMember: (memberId: string) => Member | null;
  /**
   * 清理误建的临时成员：软删除其成员资料、个人账本及账本内的数据。
   * 当前成员不能清理；家庭账本和其他成员的数据不受影响。
   * @returns 是否真的清理了数据
   */
  removeMember: (memberId: string) => boolean;
  /**
   * 创建家庭账本并切过去。
   *
   * 已有家庭账本时不会创建第二个（两人各记各的比没有更糟），而是直接切到已有的那个。
   * @returns 是否真的新建了
   */
  createFamilyLedger: (name: string) => boolean;
  setLedgerUuid: (uuid: string) => void;
  /** 通知所有页面数据已变 */
  notifyChanged: () => void;
  /**
   * 从备份恢复后调用：成员与账本可能整体换掉了，
   * 必须重新从库里读一遍，否则界面还停在恢复前的状态。
   */
  reload: () => void;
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
      // 记住上次选的账本：两台手机的账本可能同名，靠列表顺序决定默认账本并不可靠。
      // 没有记住的选择时优先停在家庭账本——两人共用，不必再手动切换。
      const saved = new SyncMeta(driverInstance).getCurrentLedgerUuid();
      setLedgerUuidState(pickStartupLedger(ledgers, saved));
      setReady(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setReady(true);
    }
  }, []);

  /**
   * 重新从库里读成员与账本。
   *
   * 只在「数据被整体替换」时用（目前只有从备份恢复）：
   * 恢复后成员可能变了、原来的账本可能不存在了，
   * 沿用内存里的旧值会让界面显示一份已经不存在的数据。
   */
  const reload = useCallback(() => {
    if (repos === null || driver === null) return;
    setMember(repos.getMe());
    const ledgers = repos.listLedgers();
    const saved = new SyncMeta(driver).getCurrentLedgerUuid();
    setLedgerUuidState(pickStartupLedger(ledgers, saved));
    setRefreshTick((n) => n + 1);
  }, [repos, driver]);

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
        avatar: DEFAULT_MEMBER_AVATAR,
        isMe: true,
        createdAt: now,
      };
      repos.saveMe(newMember);
      // 同步给对端用：只写本地 members 的话，对端拿到的账目只剩一串成员 ID
      repos.saveMemberProfile({
        uuid: newMember.id,
        updatedAt: now,
        deletedAt: null,
        memberId: newMember.id,
        nickname: newMember.nickname,
        avatar: newMember.avatar,
      });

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

  const updateMyNickname = useCallback(
    (nickname: string): boolean => {
      if (repos === null || member === null) return false;
      const nextMember = repos.renameMyMember(member.id, nickname, Date.now());
      if (nextMember === null) return false;

      setMember(nextMember);
      notifyChanged();
      return true;
    },
    [repos, member, notifyChanged],
  );

  const updateMyAvatar = useCallback(
    (avatar: string): boolean => {
      if (repos === null || member === null) return false;
      const nextMember = repos.updateMyAvatar(member.id, avatar, Date.now());
      if (nextMember === null) return false;

      setMember(nextMember);
      notifyChanged();
      return true;
    },
    [repos, member, notifyChanged],
  );

  const switchMember = useCallback(
    (memberId: string): Member | null => {
      if (repos === null) return null;
      const nextMember = repos.switchMyMember(memberId, Date.now());
      if (nextMember === null) return null;

      setMember(nextMember);
      const ledgers = repos.listLedgers();
      const targetLedger =
        ledgers.find(
          (item) => item.type === 'personal' && item.ownerMemberId === nextMember.id,
        ) ??
        findFamilyLedger(ledgers) ??
        ledgers[0];
      if (targetLedger !== undefined) {
        setLedgerUuidState(targetLedger.uuid);
        if (driver !== null) new SyncMeta(driver).setCurrentLedgerUuid(targetLedger.uuid);
      }
      notifyChanged();
      return nextMember;
    },
    [repos, driver, notifyChanged],
  );

  const removeMember = useCallback(
    (memberId: string): boolean => {
      if (repos === null || member === null || memberId === member.id) return false;
      if (!repos.removeMemberIdentity(memberId, Date.now())) return false;

      const ledgers = repos.listLedgers();
      // 当前正在看的刚好是被清理的个人账本时，落回自己的个人账本，
      // 没有就回家庭账本，避免页面停在一个已经不存在（墓碑）的账本上。
      if (ledgerUuid === null || !ledgers.some((ledger) => ledger.uuid === ledgerUuid)) {
        const fallback =
          ledgers.find(
            (item) => item.type === 'personal' && item.ownerMemberId === member.id,
          ) ??
          findFamilyLedger(ledgers) ??
          ledgers[0];
        if (fallback !== undefined) {
          setLedgerUuidState(fallback.uuid);
          if (driver !== null) new SyncMeta(driver).setCurrentLedgerUuid(fallback.uuid);
        } else {
          setLedgerUuidState(null);
        }
      }
      notifyChanged();
      return true;
    },
    [repos, member, ledgerUuid, driver, notifyChanged],
  );

  const setLedgerUuid = useCallback(
    (uuid: string) => {
      setLedgerUuidState(uuid);
      if (driver !== null) new SyncMeta(driver).setCurrentLedgerUuid(uuid);
    },
    [driver],
  );

  const createFamilyLedger = useCallback(
    (name: string): boolean => {
      if (repos === null || member === null) return false;
      const normalized = normalizeLedgerName(name);
      if (normalized === null) return false;

      const { ledger, created } = repos.createFamilyLedger({
        memberId: member.id,
        ledgerUuid: genUuid(),
        ledgerName: normalized,
        categories: buildCategorySeeds(),
        accounts: buildAccountSeeds(),
        now: Date.now(),
      });

      // 无论新建还是已存在，都切过去：用户的意图就是「我要用家庭账本」
      setLedgerUuidState(ledger.uuid);
      if (driver !== null) new SyncMeta(driver).setCurrentLedgerUuid(ledger.uuid);
      notifyChanged();
      return created;
    },
    [repos, member, driver, notifyChanged],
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
      updateMyNickname,
      updateMyAvatar,
      switchMember,
      removeMember,
      createFamilyLedger,
      setLedgerUuid,
      notifyChanged,
      reload,
    }),
    [
      ready, error, member, ledgerUuid, refreshTick, repos, driver,
      createMember, updateMyNickname, updateMyAvatar, switchMember, removeMember, createFamilyLedger, setLedgerUuid, notifyChanged, reload,
    ],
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
