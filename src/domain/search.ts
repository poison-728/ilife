/**
 * 账单搜索（纯函数）。
 *
 * 搜索范围是整个账本的所有月份；匹配对象是主分类名、子分类名与备注。
 * 大小写不敏感（对英文有效，中文不受影响）。
 * 关键词为空时返回空数组——「还没输入就列全部」由界面决定，不由这里猜。
 */

import { isLive, type Transaction } from './types';

/**
 * @param textsOf 取出一笔账参与匹配的文本（主分类名、子分类名、备注）
 * @returns 匹配的记录，按日期降序、同日按创建时间降序（与明细页一致）
 */
export function searchTransactions(
  transactions: readonly Transaction[],
  keyword: string,
  textsOf: (tx: Transaction) => readonly string[],
): Transaction[] {
  const query = keyword.trim().toLowerCase();
  if (query === '') return [];

  return transactions
    .filter((tx) => isLive(tx) && textsOf(tx).some((text) => text.toLowerCase().includes(query)))
    .sort((a, b) =>
      a.occurredOn < b.occurredOn ? 1 : a.occurredOn > b.occurredOn ? -1 : b.createdAt - a.createdAt,
    );
}
