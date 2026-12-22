import { describe, expect, it } from 'vitest';

import {
  DEFAULT_FAMILY_LEDGER_NAME,
  LEDGER_NAME_MAX,
  findFamilyLedger,
  findNewFamilyLedger,
  normalizeLedgerName,
  pickStartupLedger,
} from '../src/domain/ledger';
import type { Ledger } from '../src/domain/types';

function ledger(overrides: Partial<Ledger> = {}): Ledger {
  return {
    uuid: overrides.uuid ?? 'l-1',
    updatedAt: 1000,
    deletedAt: null,
    type: overrides.type ?? 'personal',
    ownerMemberId: overrides.ownerMemberId ?? 'm-1',
    name: overrides.name ?? '我的账本',
    currency: 'CNY',
    ...overrides,
  };
}

describe('账本名规范化', () => {
  it('去首尾空白', () => {
    expect(normalizeLedgerName('  家庭账本  ')).toBe('家庭账本');
  });

  it('压缩中间连续空白，避免出现「家  庭」这种怪名字', () => {
    expect(normalizeLedgerName('家  庭   账本')).toBe('家 庭 账本');
  });

  it('空串与纯空白不合法', () => {
    expect(normalizeLedgerName('')).toBeNull();
    expect(normalizeLedgerName('   ')).toBeNull();
  });

  it('超长不合法——静默截断会让「招商银行」变成看不出原意的名字', () => {
    expect(normalizeLedgerName('a'.repeat(LEDGER_NAME_MAX))).toHaveLength(LEDGER_NAME_MAX);
    expect(normalizeLedgerName('a'.repeat(LEDGER_NAME_MAX + 1))).toBeNull();
  });

  it('默认家庭账本名本身合法', () => {
    expect(normalizeLedgerName(DEFAULT_FAMILY_LEDGER_NAME)).toBe(DEFAULT_FAMILY_LEDGER_NAME);
  });
});

describe('启动时停在哪个账本', () => {
  const personal = ledger({ uuid: 'p-1', type: 'personal' });
  const family = ledger({ uuid: 'f-1', type: 'family', name: '家庭账本' });

  it('用户明确选过且仍存在 → 尊重选择，绝不自动改掉', () => {
    expect(pickStartupLedger([personal, family], 'p-1')).toBe('p-1');
  });

  it('没选过时优先家庭账本——两人共用，不必再手动切换', () => {
    expect(pickStartupLedger([personal, family], null)).toBe('f-1');
  });

  it('选过的账本已被删除 → 退回家庭账本，而不是列表第一个', () => {
    expect(pickStartupLedger([personal, family], 'gone')).toBe('f-1');
  });

  it('没有家庭账本时退回第一个', () => {
    expect(pickStartupLedger([personal, ledger({ uuid: 'p-2' })], null)).toBe('p-1');
  });

  it('空列表返回 null', () => {
    expect(pickStartupLedger([], null)).toBeNull();
  });

  it('只有一个账本时就是它', () => {
    expect(pickStartupLedger([family], null)).toBe('f-1');
  });

  it('两个家庭账本（异常状态）也只返回一个确定的', () => {
    const a = ledger({ uuid: 'f-a', type: 'family' });
    const b = ledger({ uuid: 'f-b', type: 'family' });
    expect(pickStartupLedger([a, b], null)).toBe('f-a');
  });
});

describe('发现家庭账本', () => {
  const personal = ledger({ uuid: 'p-1' });
  const family = ledger({ uuid: 'f-1', type: 'family' });

  it('找到家庭账本', () => {
    expect(findFamilyLedger([personal, family])?.uuid).toBe('f-1');
  });

  it('没有家庭账本时返回 null', () => {
    expect(findFamilyLedger([personal])).toBeNull();
  });

  it('同步拉来本机没有的家庭账本 → 需要提示', () => {
    expect(findNewFamilyLedger([personal, family], 'p-1', [])?.uuid).toBe('f-1');
  });

  it('已经在家庭账本里 → 不提示', () => {
    expect(findNewFamilyLedger([family], 'f-1', [])).toBeNull();
  });

  it('用户已忽略过 → 不再提示（否则每次同步都弹，比不提示更烦）', () => {
    expect(findNewFamilyLedger([personal, family], 'p-1', ['f-1'])).toBeNull();
  });

  it('只有个人账本时不提示', () => {
    expect(findNewFamilyLedger([personal], 'p-1', [])).toBeNull();
  });
});
