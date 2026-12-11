/**
 * 分类层级。
 *
 * 层级约定：
 *   - 顶级分类：parentUuid === null
 *   - 子分类：parentUuid 指向某个顶级分类，kind 继承自父分类
 *   - 只支持两级，不做更深嵌套——两级足够表达「餐饮 → 早餐」，再深就是给用户增加负担
 */

import { monthOf } from './date';
import { inPeriod, type Period } from './stats';
import type { Category, CategoryKind, Transaction } from './types';
import { isLive } from './types';

/** 某类型下的顶级分类 */
export function topLevelCategories(
  categories: readonly Category[],
  kind: CategoryKind,
): Category[] {
  return categories
    .filter((c) => isLive(c) && c.parentUuid === null && c.kind === kind)
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.uuid < b.uuid ? -1 : 1));
}

/** 某个顶级分类下的子分类 */
export function subCategoriesOf(
  categories: readonly Category[],
  parentUuid: string,
): Category[] {
  return categories
    .filter((c) => isLive(c) && c.parentUuid === parentUuid)
    .sort((a, b) => a.sortOrder - b.sortOrder || (a.uuid < b.uuid ? -1 : 1));
}

/**
 * 校验交易上的主/子分类组合是否自洽。
 *
 * 这是「两个字段并列存放」方案必须付的代价：
 * 子分类的父分类必须恰好等于交易的主分类，否则统计口径会乱。
 * 校验放在写入前，不靠数据库外键——外键在同步场景下会因对端数据先到而误伤。
 *
 * @returns 错误描述；合法时返回 null
 */
export function validateCategoryPair(
  categoryUuid: string | null,
  subCategoryUuid: string | null,
  categories: readonly Category[],
): string | null {
  if (subCategoryUuid === null) return null; // 子分类可选

  if (categoryUuid === null) {
    return '有子分类时必须指定主分类';
  }

  const sub = categories.find((c) => c.uuid === subCategoryUuid && isLive(c));
  if (sub === undefined) {
    return '子分类不存在';
  }
  if (sub.parentUuid === null) {
    return '所选分类是顶级分类，不能作为子分类';
  }
  if (sub.parentUuid !== categoryUuid) {
    return '子分类不属于所选主分类';
  }
  return null;
}

/** 某主分类下的子分类支出/收入聚合，供统计页下钻 */
export interface SubCategoryStat {
  subCategoryUuid: string | null;
  amount: number;
  count: number;
  ratio: number;
}

/**
 * 按子分类聚合（仅统计指定主分类下的交易）。
 *
 * 未选子分类的交易归入 subCategoryUuid === null 那一档，
 * 保证「主分类总额 = 各子分类之和」，下钻时不会对不上账。
 */
export function bySubCategory(
  transactions: readonly Transaction[],
  parentCategoryUuid: string,
  month: string | null,
): SubCategoryStat[] {
  const buckets = new Map<string | null, { amount: number; count: number }>();
  let total = 0;

  for (const tx of transactions) {
    if (!isLive(tx)) continue;
    if (tx.categoryUuid !== parentCategoryUuid) continue;
    if (month !== null && monthOf(tx.occurredOn) !== month) continue;

    const key = tx.subCategoryUuid;
    const bucket = buckets.get(key) ?? { amount: 0, count: 0 };
    bucket.amount += tx.amount;
    bucket.count += 1;
    buckets.set(key, bucket);
    total += tx.amount;
  }

  return Array.from(buckets.entries())
    .map(([subCategoryUuid, b]) => ({
      subCategoryUuid,
      amount: b.amount,
      count: b.count,
      ratio: total === 0 ? 0 : b.amount / total,
    }))
    .sort((a, b) => b.amount - a.amount || (a.subCategoryUuid ?? '').localeCompare(b.subCategoryUuid ?? ''));
}

/** 按子分类聚合（周期版），供图表页按日/月/年下钻。口径与 bySubCategory 一致 */
export function bySubCategoryInPeriod(
  transactions: readonly Transaction[],
  parentCategoryUuid: string,
  period: Period,
): SubCategoryStat[] {
  const buckets = new Map<string | null, { amount: number; count: number }>();
  let total = 0;

  for (const tx of transactions) {
    if (!isLive(tx)) continue;
    if (tx.categoryUuid !== parentCategoryUuid) continue;
    if (!inPeriod(tx.occurredOn, period)) continue;

    const key = tx.subCategoryUuid;
    const bucket = buckets.get(key) ?? { amount: 0, count: 0 };
    bucket.amount += tx.amount;
    bucket.count += 1;
    buckets.set(key, bucket);
    total += tx.amount;
  }

  return Array.from(buckets.entries())
    .map(([subCategoryUuid, b]) => ({
      subCategoryUuid,
      amount: b.amount,
      count: b.count,
      ratio: total === 0 ? 0 : b.amount / total,
    }))
    .sort((a, b) => b.amount - a.amount || (a.subCategoryUuid ?? '').localeCompare(b.subCategoryUuid ?? ''));
}
