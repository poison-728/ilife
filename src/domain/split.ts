/**
 * 家庭账本 AA 分摊。
 *
 * 家庭账本里的源交易保存「谁付的钱」和「每个人承担多少分」，仍是唯一真相；
 * 个人账本里的分摊记录只是读取时按份额派生出来的视图，不落库、不参与同步。
 * 这样修改/删除源交易时个人份额自动跟随，也不会在同步时产生重复记录。
 */

import type { Account, Category, SplitShare, Transaction } from './types';

export const FAMILY_SPLIT_ACCOUNT_NAME = '家庭分摊';
export const FAMILY_SPLIT_ACCOUNT_PREFIX = 'family-split:';
export const FAMILY_SPLIT_ENTRY_PREFIX = 'family-split-entry:';

export interface SplitWeight {
  memberId: string;
  /** 非负整数权重，例如平分时为 1，按百分比时为我承担的比例 */
  weight: number;
}

/** 派生记录在个人账本里应引用的分类；个人账本没有对应分类时置 null（显示未分类） */
export interface SplitCategoryMapping {
  categoryUuid: string | null;
  subCategoryUuid: string | null;
}

/**
 * 把整数「分」按权重分完，绝不产生小数分。
 *
 * 先取整，余下的分按小数余数从大到小各补 1 分（最大余数法），
 * 余数相同按传入顺序；保证每份都是非负整数且合计严格等于 total。
 */
export function allocateCents(total: number, weights: readonly SplitWeight[]): SplitShare[] | null {
  if (!Number.isSafeInteger(total) || total <= 0 || weights.length === 0) return null;

  const seen = new Set<string>();
  let totalWeight = 0;
  for (const item of weights) {
    if (item.memberId === '' || seen.has(item.memberId)) return null;
    if (!Number.isSafeInteger(item.weight) || item.weight < 0) return null;
    seen.add(item.memberId);
    totalWeight += item.weight;
    if (!Number.isSafeInteger(totalWeight)) return null;
  }
  if (totalWeight <= 0) return null;

  const rows: { memberId: string; amount: number; remainder: number; index: number }[] = [];
  for (let index = 0; index < weights.length; index += 1) {
    const item = weights[index]!;
    const numerator = total * item.weight;
    if (!Number.isSafeInteger(numerator)) return null;
    const amount = Math.floor(numerator / totalWeight);
    rows.push({ memberId: item.memberId, amount, remainder: numerator % totalWeight, index });
  }

  let leftover = total - rows.reduce((sum, row) => sum + row.amount, 0);
  const order = [...rows].sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (let i = 0; i < order.length && leftover > 0; i += 1) {
    const row = order[i]!;
    rows[row.index]!.amount += 1;
    leftover -= 1;
  }
  if (leftover !== 0) return null;

  return rows.map((row) => ({ memberId: row.memberId, amount: row.amount }));
}

/** 平分；除不尽的分按成员顺序给前几位各补 1 分 */
export function splitEqually(total: number, memberIds: readonly string[]): SplitShare[] | null {
  return allocateCents(
    total,
    memberIds.map((memberId) => ({ memberId, weight: 1 })),
  );
}

/** 两人按「我承担 selfPercent%」分配；两人可分别承担 0% / 100% */
export function splitBySelfPercent(
  total: number,
  selfMemberId: string,
  otherMemberId: string,
  selfPercent: number,
): SplitShare[] | null {
  if (
    !Number.isSafeInteger(selfPercent) ||
    selfPercent < 0 ||
    selfPercent > 100 ||
    selfMemberId === otherMemberId
  ) {
    return null;
  }
  return allocateCents(total, [
    { memberId: selfMemberId, weight: selfPercent },
    { memberId: otherMemberId, weight: 100 - selfPercent },
  ]);
}

/** 全部分摊校验：成员不重复、每份非负整数、总和严格等于支出总额 */
export function isValidSplitShares(
  total: number,
  shares: readonly SplitShare[] | null | undefined,
): shares is SplitShare[] {
  if (!Number.isSafeInteger(total) || total <= 0 || !Array.isArray(shares) || shares.length === 0) {
    return false;
  }
  const seen = new Set<string>();
  let sum = 0;
  for (const share of shares) {
    if (share.memberId === '' || seen.has(share.memberId)) return false;
    if (!Number.isSafeInteger(share.amount) || share.amount < 0) return false;
    seen.add(share.memberId);
    sum += share.amount;
  }
  return sum === total;
}

/** 付款人必须是参与这笔分摊的成员之一（允许自己承担 0 分，例如替对方垫付） */
export function isValidSplitPayer(
  shares: readonly SplitShare[] | null | undefined,
  paidByMemberId: string | null | undefined,
): boolean {
  if (typeof paidByMemberId !== 'string' || paidByMemberId === '') return false;
  return Array.isArray(shares) && shares.some((share) => share.memberId === paidByMemberId);
}

/**
 * 把数据库里的 JSON 文本还原成分摊。格式非法时当作未分摊，
 * 不让同步过来的一条坏数据把整个列表查询打崩。
 */
export function parseSplitShares(raw: unknown): SplitShare[] | null {
  if (typeof raw !== 'string' || raw === '') return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(value) || value.length === 0) return null;
  const seen = new Set<string>();
  const shares: SplitShare[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) return null;
    const memberId = (item as { memberId?: unknown }).memberId;
    const amount = (item as { amount?: unknown }).amount;
    if (typeof memberId !== 'string' || memberId === '' || seen.has(memberId)) return null;
    if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount < 0) return null;
    seen.add(memberId);
    shares.push({ memberId, amount });
  }
  return shares;
}

export function serializeSplitShares(shares: readonly SplitShare[] | null | undefined): string | null {
  return shares === null || shares === undefined || shares.length === 0
    ? null
    : JSON.stringify(shares.map((share) => ({ memberId: share.memberId, amount: share.amount })));
}

export function familySplitEntryUuid(sourceUuid: string): string {
  return `${FAMILY_SPLIT_ENTRY_PREFIX}${sourceUuid}`;
}

export function familySplitAccountUuid(personalLedgerUuid: string): string {
  return `${FAMILY_SPLIT_ACCOUNT_PREFIX}${personalLedgerUuid}`;
}

export function isFamilySplitAccount(account: Pick<Account, 'uuid'>): boolean {
  return account.uuid.startsWith(FAMILY_SPLIT_ACCOUNT_PREFIX);
}

export function isDerivedSplitTransaction(
  tx: Pick<Transaction, 'derivedFromTransactionUuid'>,
): boolean {
  return typeof tx.derivedFromTransactionUuid === 'string' && tx.derivedFromTransactionUuid !== '';
}

/**
 * 把家庭账本的分类映射到个人账本里「同名同类型」的分类。
 *
 * 每个账本创建时都会用 genUuid() 独立播种默认分类，所以家庭账本和个人账本的
 * 「餐饮」不是同一个 uuid。派生记录如果原样复制家庭分类 uuid，个人账本的分类
 * 映射和分类统计都查不到它，只能显示成「未分类」。这里优先认 uuid（如果两个
 * 账本确实共用），否则按父分类 → 子分类的同名路径匹配。
 *
 * 个人账本里没有对应的自定义分类时不硬塞一个 uuid，两个字段都返回 null，
 * 由界面显示「未分类」；不要为了显示分类去修改任意一边的分类数据。
 */
export function mapSplitCategoriesToPersonal(
  sourceCategoryUuid: string | null,
  sourceSubCategoryUuid: string | null,
  sourceCategories: readonly Category[],
  personalCategories: readonly Category[],
): SplitCategoryMapping {
  const empty: SplitCategoryMapping = { categoryUuid: null, subCategoryUuid: null };
  if (sourceCategoryUuid === null) return empty;

  const sourceParent = sourceCategories.find((category) => category.uuid === sourceCategoryUuid);
  const targetCategories = personalCategories.filter((category) => category.deletedAt === null);
  const kind = sourceParent?.kind ?? 'expense';

  let targetParent = targetCategories.find(
    (category) =>
      category.kind === kind && category.parentUuid === null && category.uuid === sourceCategoryUuid,
  );
  if (targetParent === undefined && sourceParent !== undefined && sourceParent.parentUuid === null) {
    targetParent = targetCategories.find(
      (category) =>
        category.kind === sourceParent.kind &&
        category.parentUuid === null &&
        category.name === sourceParent.name,
    );
  }
  if (targetParent === undefined) return empty;

  if (sourceSubCategoryUuid === null) {
    return { categoryUuid: targetParent.uuid, subCategoryUuid: null };
  }

  let targetSub = targetCategories.find(
    (category) =>
      category.kind === kind &&
      category.parentUuid === targetParent.uuid &&
      category.uuid === sourceSubCategoryUuid,
  );
  if (targetSub === undefined) {
    const sourceSub = sourceCategories.find((category) => category.uuid === sourceSubCategoryUuid);
    if (sourceSub !== undefined && sourceSub.parentUuid === sourceParent?.uuid) {
      targetSub = targetCategories.find(
        (category) =>
          category.kind === sourceSub.kind &&
          category.parentUuid === targetParent.uuid &&
          category.name === sourceSub.name,
      );
    }
  }

  return {
    categoryUuid: targetParent.uuid,
    subCategoryUuid: targetSub?.uuid ?? null,
  };
}

/** 虚拟的「家庭分摊」负债账户：只存在于读取结果，不落库也不同步 */
export function buildFamilySplitAccount(personalLedgerUuid: string): Account {
  return {
    uuid: familySplitAccountUuid(personalLedgerUuid),
    updatedAt: 0,
    deletedAt: null,
    ledgerUuid: personalLedgerUuid,
    name: FAMILY_SPLIT_ACCOUNT_NAME,
    type: 'debt',
    initialBalance: 0,
    sortOrder: Number.MAX_SAFE_INTEGER,
  };
}

function splitEntryNote(note: string): string {
  const trimmed = note.trim();
  return trimmed === '' ? FAMILY_SPLIT_ACCOUNT_NAME : `${trimmed} · ${FAMILY_SPLIT_ACCOUNT_NAME}`;
}

/**
 * 从一笔家庭支出派生某位成员个人账本里的那条分摊记录。
 *
 * 源交易已删除、不是支出、份额非法、该成员份额为 0 时返回 null。
 * 派生条目的 uuid 固定，不会占用家庭源交易的 uuid，也不写入数据库。
 */
export function derivePersonalSplitEntry(
  source: Transaction,
  personalLedgerUuid: string,
  ownerMemberId: string,
  categoryMapping?: SplitCategoryMapping,
): Transaction | null {
  if (source.type !== 'expense' || source.deletedAt !== null) return null;
  if (!isValidSplitShares(source.amount, source.splitShares)) return null;
  const share = source.splitShares.find((item) => item.memberId === ownerMemberId);
  if (share === undefined || share.amount <= 0) return null;

  return {
    uuid: familySplitEntryUuid(source.uuid),
    updatedAt: source.updatedAt,
    deletedAt: null,
    ledgerUuid: personalLedgerUuid,
    accountUuid: familySplitAccountUuid(personalLedgerUuid),
    toAccountUuid: null,
    categoryUuid: categoryMapping === undefined ? source.categoryUuid : categoryMapping.categoryUuid,
    subCategoryUuid:
      categoryMapping === undefined ? source.subCategoryUuid : categoryMapping.subCategoryUuid,
    type: 'expense',
    amount: share.amount,
    occurredOn: source.occurredOn,
    note: splitEntryNote(source.note),
    createdBy: source.createdBy,
    updatedBy: source.updatedBy,
    createdAt: source.createdAt,
    paidByMemberId: null,
    splitShares: null,
    derivedFromTransactionUuid: source.uuid,
  };
}
