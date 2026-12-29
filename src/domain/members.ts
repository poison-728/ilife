/**
 * 家庭成员显示信息。
 *
 * 同一个成员在不同手机上可能只有 ID（对方还没升级、资料还没同步），
 * 这里统一决定「怎么称呼、用什么头像」，界面不再各自拼字符串。
 * 纯函数也方便测：缺失昵称时要回退成成员 ID，而不是空白。
 */

import type { Ledger, Member, MemberProfile, Transaction } from './types';

/** 昵称上限，和首次启动输入框的 maxLength 保持一致 */
export const MEMBER_NICKNAME_MAX = 12;

/** 新成员的默认头像。 */
export const DEFAULT_MEMBER_AVATAR = '🙂';

/**
 * 可选头像池（36 款 Emoji）。
 *
 * 头像直接存 `member_profiles.avatar` 这个短字符串：同步与 JSON 备份早已带上它，
 * 不需要新迁移，也不会像大图 Base64 那样把云同步分片撑大。
 * 用固定预设而不是任意文本输入：不会出现超长字符串把成员标签挤坏，也不弹系统键盘。
 */
export const MEMBER_AVATAR_OPTIONS: readonly string[] = Object.freeze([
  '🙂', '😊', '😎', '🥳', '😄', '🤗',
  '😌', '🥰', '😺', '😼', '🤩', '🫡',
  '🐶', '🐱', '🐰', '🦊', '🐻', '🐼',
  '🐨', '🐯', '🦁', '🐸', '🐵', '🐧',
  '🌸', '🌻', '🍓', '🍊', '☕', '🧋',
  '🎮', '🎧', '🎨', '✨', '🔥', '🍀',
]);

/** 校验头像是否为内置预设之一；不在预设内（含空串或超长串）返回 null。 */
export function normalizeMemberAvatar(raw: string): string | null {
  const avatar = raw.trim();
  return MEMBER_AVATAR_OPTIONS.includes(avatar) ? avatar : null;
}

/** 「随机一个」：尽量不与当前头像相同；可注入随机数函数便于测试。 */
export function pickRandomMemberAvatar(
  currentAvatar: string | null | undefined,
  random: () => number = Math.random,
): string {
  const filtered = MEMBER_AVATAR_OPTIONS.filter((option) => option !== currentAvatar);
  const pool = filtered.length > 0 ? filtered : MEMBER_AVATAR_OPTIONS;
  const sample = random();
  const safe = Number.isFinite(sample) ? Math.min(Math.max(sample, 0), 0.999999999) : 0;
  const index = Math.floor(safe * pool.length);
  return pool[index]!;
}

/**
 * 校验并规整成员昵称。
 *
 * 昵称只是显示名，不参与身份识别；这里只去掉首尾空白并限制长度。
 * 空白或超长返回 null，调用方据此给出提示。
 */
export function normalizeMemberNickname(raw: string): string | null {
  const nickname = raw.trim();
  if (nickname === '' || nickname.length > MEMBER_NICKNAME_MAX) return null;
  return nickname;
}

export interface MemberDisplay {
  memberId: string;
  /** 能显示的名字；查不到资料时是「成员 + ID 前 8 位」 */
  nickname: string;
  avatar: string;
  isSelf: boolean;
  /** 昵称是否来自本机成员或已同步的成员资料 */
  known: boolean;
}

/** 一个可以切换使用的已有成员身份（只包含资料或账本已经在本机的成员） */
export interface MemberIdentityCandidate extends MemberDisplay {
  /** 该成员的个人账本名；找不到时为 null（仍然允许切回） */
  personalLedgerName: string | null;
}

function unknownName(memberId: string): string {
  return `成员 ${memberId.slice(0, 8) || '未知'}`;
}

/**
 * 成员 ID → 显示信息。
 *
 * 本机成员优先：自己改名后应立刻生效，不能被同步表里的旧版本覆盖。
 */
export function memberDisplay(
  memberId: string,
  self: Member | null,
  profiles: readonly MemberProfile[],
): MemberDisplay {
  if (self !== null && self.id === memberId) {
    return {
      memberId,
      nickname: self.nickname,
      avatar: self.avatar || '🙂',
      isSelf: true,
      known: true,
    };
  }

  const profile = profiles.find((p) => p.memberId === memberId && p.deletedAt === null);
  if (profile !== undefined && profile.nickname.trim() !== '') {
    return {
      memberId,
      nickname: profile.nickname,
      avatar: profile.avatar || '👤',
      isSelf: false,
      known: true,
    };
  }

  return {
    memberId,
    nickname: unknownName(memberId),
    avatar: '👤',
    isSelf: false,
    known: false,
  };
}

/**
 * 当前账本里出现过的成员：自己 + 已同步的成员资料 + 账目的记账人/最后修改人。
 *
 * 只从当前周期的账目统计里取人会漏掉「本期还没记账」的另一半，
 * 所以这里用整个账本的历史和资料表，再由统计函数补 0 行。
 */
export function familyMemberDisplays(
  transactions: readonly Transaction[],
  profiles: readonly MemberProfile[],
  self: Member | null,
): MemberDisplay[] {
  const ids = new Set<string>();
  if (self !== null && self.id !== '') ids.add(self.id);
  for (const profile of profiles) {
    if (profile.deletedAt === null && profile.memberId !== '') ids.add(profile.memberId);
  }
  for (const tx of transactions) {
    if (tx.createdBy !== '') ids.add(tx.createdBy);
    if (tx.updatedBy !== '') ids.add(tx.updatedBy);
    if (tx.paidByMemberId != null && tx.paidByMemberId !== '') ids.add(tx.paidByMemberId);
    for (const share of tx.splitShares ?? []) {
      if (share.memberId !== '') ids.add(share.memberId);
    }
  }
  return Array.from(ids, (id) => memberDisplay(id, self, profiles));
}

/**
 * 可以找回/切换的成员身份。
 *
 * 身份只能来自本机已经拿到的成员资料，或某个个人账本的 ownerMemberId。
 * 清除 App 数据后，本机 members 表重建了，但云同步拉回来的成员资料和账本
 * 仍然保存着原来的成员 ID；这个列表就是切回旧身份的入口。
 *
 * 不把当前成员列进去；相同 ID 的资料和个人账本只出现一次。
 */
export function memberIdentityCandidates(
  profiles: readonly MemberProfile[],
  ledgers: readonly Ledger[],
  self: Member | null,
): MemberIdentityCandidate[] {
  const ids = new Set<string>();
  for (const profile of profiles) {
    if (profile.deletedAt !== null || profile.memberId === '') continue;
    if (self !== null && profile.memberId === self.id) continue;
    ids.add(profile.memberId);
  }

  const personalLedgerNames = new Map<string, string>();
  for (const ledger of ledgers) {
    if (ledger.deletedAt !== null || ledger.type !== 'personal') continue;
    const ownerId = ledger.ownerMemberId;
    if (ownerId === null || ownerId === '') continue;
    if (self !== null && ownerId === self.id) continue;
    ids.add(ownerId);
    if (!personalLedgerNames.has(ownerId)) personalLedgerNames.set(ownerId, ledger.name);
  }

  return Array.from(ids, (memberId) => ({
    ...memberDisplay(memberId, self, profiles),
    personalLedgerName: personalLedgerNames.get(memberId) ?? null,
  }));
}

/** 账目行里的简写：自己显示「你」，对方显示昵称；缺昵称时回退成员 ID */
export function memberShortName(
  memberId: string,
  self: Member | null,
  profiles: readonly MemberProfile[],
): string {
  const display = memberDisplay(memberId, self, profiles);
  return display.isSelf ? '你' : display.nickname;
}
