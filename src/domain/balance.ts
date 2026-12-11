/**
 * 余额与净资产计算。
 *
 * 约定（务必统一，否则资产页和明细页会对不上）：
 *   - 所有账户的余额都用「正数」表示
 *   - 资产类账户：正数 = 有钱
 *   - 负债类账户：正数 = 欠款
 *   - 净资产 = Σ资产余额 − Σ负债余额
 *
 * 余额一律由交易推导，**不在库里存冗余余额字段**——
 * 冗余字段一旦和交易不同步，就会出现「明细和资产页对不上」且无从排查。
 */

import { isLiabilityAccount } from '../constants/presets';
import type { Account, Transaction } from './types';
import { isLive } from './types';

/**
 * 单笔交易对某个账户余额的影响（带符号）。
 *
 * 返回值是「余额的变化量」，余额的语义对两类账户不同：
 *   - 资产类：正数 = 有多少钱
 *   - 负债类：正数 = 欠多少钱
 *
 * 因此负债账户的符号要取反：消费让欠款增加（余额上升），
 * 还款让欠款减少（余额下降）。
 *
 * 注意：符号翻转**只在这里做一次**，accountBalance 不得再翻一次。
 */
export function deltaForAccount(tx: Transaction, account: Account): number {
  if (!isLive(tx)) return 0;

  let raw = 0;
  if (tx.type === 'income' && tx.accountUuid === account.uuid) {
    raw = tx.amount;
  } else if (tx.type === 'expense' && tx.accountUuid === account.uuid) {
    raw = -tx.amount;
  } else if (tx.type === 'transfer') {
    if (tx.accountUuid === account.uuid) raw = -tx.amount;
    else if (tx.toAccountUuid === account.uuid) raw = tx.amount;
  }

  return isLiabilityAccount(account.type) ? -raw : raw;
}

/**
 * 单个账户的当前余额（分）。
 * 资产类返回持有金额，负债类返回欠款金额（正数）。
 */
export function accountBalance(account: Account, transactions: readonly Transaction[]): number {
  if (!isLive(account)) return 0;

  let delta = 0;
  for (const tx of transactions) {
    if (tx.ledgerUuid !== account.ledgerUuid) continue;
    delta += deltaForAccount(tx, account);
  }

  return account.initialBalance + delta;
}

export interface NetWorth {
  /** 资产类账户余额合计 */
  assets: number;
  /** 负债类账户欠款合计 */
  liabilities: number;
  /** 净资产 = 资产 − 负债 */
  net: number;
}

export function netWorth(
  accounts: readonly Account[],
  transactions: readonly Transaction[],
): NetWorth {
  let assets = 0;
  let liabilities = 0;

  for (const account of accounts) {
    if (!isLive(account)) continue;
    const balance = accountBalance(account, transactions);
    if (isLiabilityAccount(account.type)) {
      liabilities += balance;
    } else {
      assets += balance;
    }
  }

  return { assets, liabilities, net: assets - liabilities };
}
