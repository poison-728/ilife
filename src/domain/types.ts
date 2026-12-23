/**
 * 业务实体类型。
 *
 * 所有实体都继承同步契约（uuid / updatedAt / deletedAt），
 * 这样同步引擎对它们一视同仁，新增实体类型无需改同步代码。
 */

import type { SyncEntity } from '../sync/types';
import type { AccountTypeKey } from '../constants/presets';

export type LedgerType = 'personal' | 'family';
export type TransactionType = 'expense' | 'income' | 'transfer';
export type CategoryKind = 'expense' | 'income';
export type GoalStatus = 'active' | 'done' | 'archived';

/** 一笔家庭支出里某个成员承担的份额；金额为整数「分」 */
export interface SplitShare {
  memberId: string;
  amount: number;
}

export interface Ledger extends SyncEntity {
  type: LedgerType;
  /** 个人账本必填；家庭账本为 null */
  ownerMemberId: string | null;
  name: string;
  currency: 'CNY';
}

export interface Account extends SyncEntity {
  ledgerUuid: string;
  name: string;
  type: AccountTypeKey;
  /** 初始余额（分）。负债类账户表示初始欠款 */
  initialBalance: number;
  sortOrder: number;
}

export interface Category extends SyncEntity {
  ledgerUuid: string;
  /** 父分类；顶级分类为 null。子分类的 kind 继承自父分类 */
  parentUuid: string | null;
  name: string;
  kind: CategoryKind;
  icon: string;
  color: string;
  sortOrder: number;
}

export interface Transaction extends SyncEntity {
  ledgerUuid: string;
  accountUuid: string;
  /** 转账目标账户；非转账时为 null */
  toAccountUuid: string | null;
  /** 主分类；转账时为 null */
  categoryUuid: string | null;
  /**
   * 子分类（可选）。
   * 与主分类并列存放而非「只存子分类、父分类靠推导」——
   * 后者在子分类改归属时会让历史数据的统计口径跟着变。
   * 约束：非空时，其父分类必须等于 categoryUuid。
   */
  subCategoryUuid: string | null;
  type: TransactionType;
  /** 金额（分），恒为正数；方向由 type 决定 */
  amount: number;
  /** 记账日期，格式 YYYY-MM-DD（本地日历日，不做时区换算） */
  occurredOn: string;
  note: string;
  createdBy: string;
  updatedBy: string;
  createdAt: number;
  /**
   * 家庭支出：谁实际付的钱。独立于 `createdBy`（谁记的账）。
   * 旧数据和未分摊支出为 null / undefined。
   */
  paidByMemberId?: string | null;
  /**
   * 家庭支出：各成员承担的整数分金额，总和必须等于 amount。
   * null / undefined 表示不分摊，不会进入任何人的个人账本。
   */
  splitShares?: SplitShare[] | null;
  /**
   * 只读派生条目标记，仅用于个人账本展示，不落库也不同步。
   * 有值时表示这条是由该 uuid 的家庭支出按比例派生出来的。
   */
  derivedFromTransactionUuid?: string | null;
}

export interface Goal extends SyncEntity {
  ledgerUuid: string;
  name: string;
  targetAmount: number;
  currentAmount: number;
  /** 格式 YYYY-MM-DD，可为空 */
  deadline: string | null;
  status: GoalStatus;
}

/**
 * 账本预算：每个账本一条。
 *
 * 金额是整数「分」，**0 表示未设置**（不区分 null，省得两套口径）。
 */
export interface Budget extends SyncEntity {
  ledgerUuid: string;
  /** 每日预算（分）；0 = 未设置 */
  dailyAmount: number;
  /** 每月预算（分）；0 = 未设置 */
  monthlyAmount: number;
}

/** 本地成员标识（不同步） */
export interface Member {
  id: string;
  nickname: string;
  avatar: string;
  isMe: boolean;
  createdAt: number;
}

/**
 * 成员资料（**可同步**）。
 *
 * 与本地 `members` 表分工：
 *   - `Member` 回答「这台设备是谁」，带 is_me，不同步
 *   - `MemberProfile` 回答「这个成员 ID 叫什么名字」，要同步给对端
 *
 * uuid 直接取成员 ID：天然保证「一人一条」，两台设备各自生成也不会撞出两条。
 * 改名靠 updatedAt 走 LWW，不需要额外的冲突规则。
 */
export interface MemberProfile extends SyncEntity {
  memberId: string;
  nickname: string;
  avatar: string;
}

/** 未删除的实体集合，供业务层使用 */
export function isLive(entity: SyncEntity): boolean {
  return entity.deletedAt === null;
}
