/**
 * 家庭成员显示信息。
 *
 * 同一个成员在不同手机上可能只有 ID（对方还没升级、资料还没同步），
 * 这里统一决定「怎么称呼、用什么头像」，界面不再各自拼字符串。
 * 纯函数也方便测：缺失昵称时要回退成成员 ID，而不是空白。
 */

import type { Member, MemberProfile, Transaction } from './types';

/** 昵称上限，和首次启动输入框的 maxLength 保持一致 */
export const MEMBER_NICKNAME_MAX = 12;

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

/** 账目行里的简写：自己显示「你」，对方显示昵称；缺昵称时回退成员 ID */
export function memberShortName(
  memberId: string,
  self: Member | null,
  profiles: readonly MemberProfile[],
): string {
  const display = memberDisplay(memberId, self, profiles);
  return display.isSelf ? '你' : display.nickname;
}
