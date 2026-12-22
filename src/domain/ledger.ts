/**
 * 账本相关的纯函数。
 *
 * 抽出来而不是写在界面里，是因为「默认该停在哪个账本」这类判断
 * 一旦写错，用户会记到错误的账本里——而这种错在界面上很难看出来，
 * 只有纯函数 + 单测能锁住。
 */

import type { Ledger } from './types';

export const LEDGER_NAME_MAX = 20;
export const DEFAULT_FAMILY_LEDGER_NAME = '家庭账本';

/**
 * 规范化账本名：去首尾空白、压缩中间连续空白。
 *
 * 返回 null 表示不合法（空或超长），由调用方提示用户，不静默截断——
 * 截断会让「招商银行」变成「招商银」这种看不出原意的名字。
 */
export function normalizeLedgerName(input: string): string | null {
  const collapsed = input.trim().replace(/\s+/g, ' ');
  if (collapsed === '') return null;
  if (collapsed.length > LEDGER_NAME_MAX) return null;
  return collapsed;
}

/** 是否已有家庭账本（含同步过来的） */
export function findFamilyLedger(ledgers: readonly Ledger[]): Ledger | null {
  return ledgers.find((l) => l.type === 'family') ?? null;
}

/**
 * 启动时该停在哪个账本。
 *
 * 优先级：
 *   1. **用户明确选过且仍然存在的账本**——尊重选择，绝不自动改掉。
 *      自动切账本会让人把账记进错误的账本，这是最坏的结果。
 *   2. 家庭账本——两人共用的默认账本（这正是 M3 的目标：不必再手动切换）。
 *   3. 列表第一个——兜底。
 *
 * @param savedUuid 上次记住的选择（`sync_meta.current_ledger_uuid`），没有则传 null
 */
export function pickStartupLedger(
  ledgers: readonly Ledger[],
  savedUuid: string | null,
): string | null {
  if (ledgers.length === 0) return null;

  if (savedUuid !== null) {
    const saved = ledgers.find((l) => l.uuid === savedUuid);
    if (saved !== undefined) return saved.uuid;
  }

  return findFamilyLedger(ledgers)?.uuid ?? ledgers[0]!.uuid;
}

/**
 * 同步拉到了「本机还没见过」的家庭账本。
 *
 * 用来在界面上提示「发现家庭账本，点这里切过去」，而不是自动切——
 * 自动切会让正在记账的人把账记进另一个账本。
 *
 * @param knownUuids 提示已展示过（用户已忽略）的账本 uuid，避免反复提示
 */
export function findNewFamilyLedger(
  ledgers: readonly Ledger[],
  currentUuid: string | null,
  knownUuids: readonly string[],
): Ledger | null {
  const known = new Set(knownUuids);
  return (
    ledgers.find(
      (l) => l.type === 'family' && l.uuid !== currentUuid && !known.has(l.uuid),
    ) ?? null
  );
}
