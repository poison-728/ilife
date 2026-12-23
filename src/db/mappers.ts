/**
 * 行 ↔ 实体的映射。
 *
 * 库用 snake_case，TS 用 camelCase，转换集中在这里。
 * 每张表都要显式列出业务列——同步的 upsert 是**整行替换**，
 * 少列一列就会把远端数据里那一列抹成默认值。
 */

import type { SyncEntity, EntityType } from '../sync/types';
import type { SqlParam } from './driver';
import { parseSplitShares, serializeSplitShares } from '../domain/split';
import type {
  Account,
  Budget,
  Category,
  Goal,
  Ledger,
  MemberProfile,
  Transaction,
} from '../domain/types';

export interface EntitySpec<T extends SyncEntity = SyncEntity> {
  table: string;
  /** 业务列名（库里的 snake_case），不含 uuid / updated_at / deleted_at */
  columns: readonly string[];
  fromRow(row: Record<string, unknown>): T;
  toRow(entity: T): Record<string, SqlParam>;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function num(value: unknown): number {
  return typeof value === 'number' ? value : 0;
}

function nullableStr(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function nullableNum(value: unknown): number | null {
  return typeof value === 'number' ? value : null;
}

const LEDGER_SPEC: EntitySpec<Ledger> = {
  table: 'ledgers',
  columns: ['type', 'owner_member_id', 'name', 'currency'],
  fromRow: (r) => ({
    uuid: str(r['uuid']),
    updatedAt: num(r['updated_at']),
    deletedAt: nullableNum(r['deleted_at']),
    type: str(r['type']) === 'family' ? 'family' : 'personal',
    ownerMemberId: nullableStr(r['owner_member_id']),
    name: str(r['name']),
    currency: 'CNY',
  }),
  toRow: (e) => ({
    type: e.type,
    owner_member_id: e.ownerMemberId,
    name: e.name,
    currency: e.currency,
  }),
};

const ACCOUNT_SPEC: EntitySpec<Account> = {
  table: 'accounts',
  columns: ['ledger_uuid', 'name', 'type', 'initial_balance', 'sort_order'],
  fromRow: (r) => ({
    uuid: str(r['uuid']),
    updatedAt: num(r['updated_at']),
    deletedAt: nullableNum(r['deleted_at']),
    ledgerUuid: str(r['ledger_uuid']),
    name: str(r['name']),
    type: str(r['type']) as Account['type'],
    initialBalance: num(r['initial_balance']),
    sortOrder: num(r['sort_order']),
  }),
  toRow: (e) => ({
    ledger_uuid: e.ledgerUuid,
    name: e.name,
    type: e.type,
    initial_balance: e.initialBalance,
    sort_order: e.sortOrder,
  }),
};

const CATEGORY_SPEC: EntitySpec<Category> = {
  table: 'categories',
  columns: ['ledger_uuid', 'parent_uuid', 'name', 'kind', 'icon', 'color', 'sort_order'],
  fromRow: (r) => ({
    uuid: str(r['uuid']),
    updatedAt: num(r['updated_at']),
    deletedAt: nullableNum(r['deleted_at']),
    ledgerUuid: str(r['ledger_uuid']),
    parentUuid: nullableStr(r['parent_uuid']),
    name: str(r['name']),
    kind: str(r['kind']) === 'income' ? 'income' : 'expense',
    icon: str(r['icon']),
    color: str(r['color']),
    sortOrder: num(r['sort_order']),
  }),
  toRow: (e) => ({
    ledger_uuid: e.ledgerUuid,
    parent_uuid: e.parentUuid,
    name: e.name,
    kind: e.kind,
    icon: e.icon,
    color: e.color,
    sort_order: e.sortOrder,
  }),
};

const TRANSACTION_SPEC: EntitySpec<Transaction> = {
  table: 'transactions',
  columns: [
    'ledger_uuid',
    'account_uuid',
    'to_account_uuid',
    'category_uuid',
    'sub_category_uuid',
    'type',
    'amount',
    'occurred_on',
    'note',
    'created_by',
    'updated_by',
    'created_at',
    'paid_by_member_id',
    'split_shares',
  ],
  fromRow: (r) => ({
    uuid: str(r['uuid']),
    updatedAt: num(r['updated_at']),
    deletedAt: nullableNum(r['deleted_at']),
    ledgerUuid: str(r['ledger_uuid']),
    accountUuid: str(r['account_uuid']),
    toAccountUuid: nullableStr(r['to_account_uuid']),
    categoryUuid: nullableStr(r['category_uuid']),
    subCategoryUuid: nullableStr(r['sub_category_uuid']),
    type: str(r['type']) as Transaction['type'],
    amount: num(r['amount']),
    occurredOn: str(r['occurred_on']),
    note: str(r['note']),
    createdBy: str(r['created_by']),
    updatedBy: str(r['updated_by']),
    createdAt: num(r['created_at']),
    paidByMemberId: nullableStr(r['paid_by_member_id']),
    splitShares: parseSplitShares(r['split_shares']),
  }),
  toRow: (e) => ({
    ledger_uuid: e.ledgerUuid,
    account_uuid: e.accountUuid,
    to_account_uuid: e.toAccountUuid,
    category_uuid: e.categoryUuid,
    sub_category_uuid: e.subCategoryUuid,
    type: e.type,
    amount: e.amount,
    occurred_on: e.occurredOn,
    note: e.note,
    created_by: e.createdBy,
    updated_by: e.updatedBy,
    created_at: e.createdAt,
    paid_by_member_id: e.paidByMemberId ?? null,
    split_shares: serializeSplitShares(e.splitShares),
  }),
};

const GOAL_SPEC: EntitySpec<Goal> = {
  table: 'goals',
  columns: ['ledger_uuid', 'name', 'target_amount', 'current_amount', 'deadline', 'status'],
  fromRow: (r) => ({
    uuid: str(r['uuid']),
    updatedAt: num(r['updated_at']),
    deletedAt: nullableNum(r['deleted_at']),
    ledgerUuid: str(r['ledger_uuid']),
    name: str(r['name']),
    targetAmount: num(r['target_amount']),
    currentAmount: num(r['current_amount']),
    deadline: nullableStr(r['deadline']),
    status: str(r['status']) as Goal['status'],
  }),
  toRow: (e) => ({
    ledger_uuid: e.ledgerUuid,
    name: e.name,
    target_amount: e.targetAmount,
    current_amount: e.currentAmount,
    deadline: e.deadline,
    status: e.status,
  }),
};

const BUDGET_SPEC: EntitySpec<Budget> = {
  table: 'budgets',
  columns: ['ledger_uuid', 'daily_amount', 'monthly_amount'],
  fromRow: (r) => ({
    uuid: str(r['uuid']),
    updatedAt: num(r['updated_at']),
    deletedAt: nullableNum(r['deleted_at']),
    ledgerUuid: str(r['ledger_uuid']),
    dailyAmount: num(r['daily_amount']),
    monthlyAmount: num(r['monthly_amount']),
  }),
  toRow: (e) => ({
    ledger_uuid: e.ledgerUuid,
    daily_amount: e.dailyAmount,
    monthly_amount: e.monthlyAmount,
  }),
};

/**
 * 成员资料。
 *
 * uuid 就是成员 ID，所以「一人一条」由主键保证，不需要额外的唯一索引。
 */
const MEMBER_PROFILE_SPEC: EntitySpec<MemberProfile> = {
  table: 'member_profiles',
  columns: ['member_id', 'nickname', 'avatar'],
  fromRow: (r) => ({
    uuid: str(r['uuid']),
    updatedAt: num(r['updated_at']),
    deletedAt: nullableNum(r['deleted_at']),
    memberId: str(r['member_id']),
    nickname: str(r['nickname']),
    avatar: str(r['avatar']),
  }),
  toRow: (e) => ({
    member_id: e.memberId,
    nickname: e.nickname,
    avatar: e.avatar,
  }),
};

/**
 * 按实体类型索引的映射表，供同步引擎使用（它不关心具体实体形状）。
 * 需要具体类型的业务代码请用下面的 SPECS。
 */
export const ENTITY_SPECS: Record<EntityType, EntitySpec> = {
  ledgers: LEDGER_SPEC as EntitySpec,
  accounts: ACCOUNT_SPEC as EntitySpec,
  categories: CATEGORY_SPEC as EntitySpec,
  transactions: TRANSACTION_SPEC as EntitySpec,
  goals: GOAL_SPEC as EntitySpec,
  budgets: BUDGET_SPEC as EntitySpec,
  memberProfiles: MEMBER_PROFILE_SPEC as EntitySpec,
};

/** 保留具体类型的映射表，供 repositories 使用 */
export const SPECS = {
  ledgers: LEDGER_SPEC,
  accounts: ACCOUNT_SPEC,
  categories: CATEGORY_SPEC,
  transactions: TRANSACTION_SPEC,
  goals: GOAL_SPEC,
  budgets: BUDGET_SPEC,
  memberProfiles: MEMBER_PROFILE_SPEC,
} as const;

/** 同步契约的三列，所有表共有 */
export const SYNC_COLUMNS = ['uuid', 'updated_at', 'deleted_at'] as const;
