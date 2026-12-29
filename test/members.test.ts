import { describe, expect, it } from 'vitest';

import {
  DEFAULT_MEMBER_AVATAR,
  MEMBER_AVATAR_OPTIONS,
  MEMBER_NICKNAME_MAX,
  familyMemberDisplays,
  memberDisplay,
  memberIdentityCandidates,
  memberShortName,
  normalizeMemberAvatar,
  normalizeMemberNickname,
  pickRandomMemberAvatar,
} from '../src/domain/members';
import { memberContributionsInPeriod } from '../src/domain/stats';
import type { Ledger, Member, MemberProfile, Transaction } from '../src/domain/types';

const ME: Member = {
  id: 'me-000001',
  nickname: '小苗',
  avatar: '🐰',
  isMe: true,
  createdAt: 1000,
};

const PARTNER_ID = 'partner-0002';
const NOW = new Date(2026, 11, 23, 10, 0, 0).getTime();

function profile(
  memberId: string,
  nickname: string,
  overrides: Partial<MemberProfile> = {},
): MemberProfile {
  return {
    uuid: memberId,
    updatedAt: NOW,
    deletedAt: null,
    memberId,
    nickname,
    avatar: '🙂',
    ...overrides,
  };
}

function tx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    uuid: overrides.uuid ?? Math.random().toString(36).slice(2),
    updatedAt: NOW,
    deletedAt: null,
    ledgerUuid: 'family-ledger',
    accountUuid: 'account-1',
    toAccountUuid: null,
    categoryUuid: 'category-food',
    subCategoryUuid: null,
    type: 'expense',
    amount: 1000,
    occurredOn: '2026-12-10',
    note: '',
    createdBy: 'me-000001',
    updatedBy: 'me-000001',
    createdAt: NOW,
    ...overrides,
  };
}

const DECEMBER: { kind: 'month'; value: string } = { kind: 'month', value: '2026-12' };

describe('成员昵称：normalizeMemberNickname', () => {
  it('去掉首尾空白，12 个字以内可用', () => {
    expect(normalizeMemberNickname('  小苗  ')).toBe('小苗');
    expect(normalizeMemberNickname('小 苗')).toBe('小 苗');
    const twelve = '一二三四五六七八九十一二';
    expect(twelve).toHaveLength(MEMBER_NICKNAME_MAX);
    expect(normalizeMemberNickname(twelve)).toBe(twelve);
  });

  it('空白、全空白和超过 12 个字都不合法', () => {
    expect(normalizeMemberNickname('')).toBeNull();
    expect(normalizeMemberNickname('   ')).toBeNull();
    expect(normalizeMemberNickname('一二三四五六七八九十一二三')).toBeNull();
  });
});

describe('成员头像：预设池、校验与随机选择', () => {
  it('预设池有 36 款且不重复，默认头像在池内且都能通过校验', () => {
    expect(MEMBER_AVATAR_OPTIONS).toHaveLength(36);
    expect(new Set(MEMBER_AVATAR_OPTIONS).size).toBe(36);
    expect(MEMBER_AVATAR_OPTIONS).toContain(DEFAULT_MEMBER_AVATAR);
    for (const option of MEMBER_AVATAR_OPTIONS) {
      expect(normalizeMemberAvatar(`  ${option} `)).toBe(option);
      expect(option.length).toBeLessThanOrEqual(8);
    }
  });

  it('拒绝非预设、空白或超长字符串，避免把头像列当任意文本用', () => {
    for (const bad of ['', '   ', '🚀', 'abc', '🙂🙂🙂🙂🙂']) {
      expect(normalizeMemberAvatar(bad)).toBeNull();
    }
  });

  it('随机一个总是返回池内头像，且避开当前草稿；极端随机值也不越界', () => {
    const first = MEMBER_AVATAR_OPTIONS[0]!;
    expect(pickRandomMemberAvatar(first, () => 0)).not.toBe(first);
    for (const r of [0, 0.5, 0.9999999, -1, 1, Number.NaN]) {
      const picked = pickRandomMemberAvatar(first, () => r);
      expect(MEMBER_AVATAR_OPTIONS).toContain(picked);
      expect(picked).not.toBe(first);
    }
    expect(pickRandomMemberAvatar(null, () => 0)).toBe(MEMBER_AVATAR_OPTIONS[0]);
  });
});

describe('成员显示：memberDisplay', () => {
  it('自己永远用本机昵称和头像，不被成员资料里的旧名字覆盖', () => {
    expect(
      memberDisplay(ME.id, ME, [
        profile(ME.id, '同步来的旧名字', { avatar: '👴', updatedAt: NOW + 999 }),
      ]),
    ).toEqual({
      memberId: ME.id,
      nickname: '小苗',
      avatar: '🐰',
      isSelf: true,
      known: true,
    });
  });

  it('对方有已同步的成员资料时显示昵称和头像', () => {
    expect(memberDisplay(PARTNER_ID, ME, [profile(PARTNER_ID, '小伴', { avatar: '🐻' })])).toEqual({
      memberId: PARTNER_ID,
      nickname: '小伴',
      avatar: '🐻',
      isSelf: false,
      known: true,
    });
  });

  it('对方资料还没同步时回退为「成员 + ID 前 8 位」', () => {
    expect(memberDisplay(PARTNER_ID, ME, [])).toEqual({
      memberId: PARTNER_ID,
      nickname: `成员 ${PARTNER_ID.slice(0, 8)}`,
      avatar: '👤',
      isSelf: false,
      known: false,
    });
  });

  it('空成员 ID 也有可读回退，不会显示空名字', () => {
    const display = memberDisplay('', ME, []);
    expect(display.nickname).toBe('成员 未知');
    expect(display.known).toBe(false);
  });

  it('已软删的资料不参与显示，空白昵称同样回退', () => {
    const deleted = profile(PARTNER_ID, '旧昵称', { deletedAt: NOW });
    expect(memberDisplay(PARTNER_ID, ME, [deleted]).known).toBe(false);
    expect(memberDisplay(PARTNER_ID, ME, [deleted]).nickname).toBe(`成员 ${PARTNER_ID.slice(0, 8)}`);

    const blank = profile(PARTNER_ID, '   ');
    expect(memberDisplay(PARTNER_ID, ME, [blank]).known).toBe(false);
  });

  it('头像为空时，自己和对方分别用各自的默认头像', () => {
    const selfNoAvatar: Member = { ...ME, avatar: '' };
    expect(memberDisplay(ME.id, selfNoAvatar, []).avatar).toBe('🙂');
    expect(memberDisplay(PARTNER_ID, ME, [profile(PARTNER_ID, '小伴', { avatar: '' })]).avatar).toBe(
      '👤',
    );
  });

  it('没有本机成员记录时仍可从成员资料查到名字', () => {
    expect(memberDisplay(PARTNER_ID, null, [profile(PARTNER_ID, '小伴')])).toMatchObject({
      nickname: '小伴',
      isSelf: false,
      known: true,
    });
  });
});

describe('账本成员名单：familyMemberDisplays', () => {
  it('合并自己、资料、记账人和最后修改人，去重并保持稳定顺序', () => {
    const transactions = [
      tx({ uuid: 't1', createdBy: PARTNER_ID, updatedBy: 'visitor-0003' }),
      tx({ uuid: 't2', createdBy: '', updatedBy: PARTNER_ID }),
    ];
    const profiles = [
      profile(ME.id, '同步旧名'),
      profile(PARTNER_ID, '小伴'),
      profile('former-0004', '已离开', { deletedAt: NOW }),
      profile('', '空成员'),
    ];

    const displays = familyMemberDisplays(transactions, profiles, ME);
    expect(displays.map((d) => d.memberId)).toEqual([ME.id, PARTNER_ID, 'visitor-0003']);
    expect(displays[0]).toMatchObject({ nickname: '小苗', isSelf: true });
    expect(displays[2]).toMatchObject({
      nickname: '成员 visitor-',
      known: false,
      isSelf: false,
    });
  });

  it('没有本机记录、资料或账目时返回空名单', () => {
    expect(familyMemberDisplays([], [], null)).toEqual([]);
  });

  it('只有自己时也返回一位成员，界面据此保留另一半的占位', () => {
    const displays = familyMemberDisplays([], [], ME);
    expect(displays).toHaveLength(1);
    expect(displays[0]?.memberId).toBe(ME.id);
  });
});

describe('账目行记账人：memberShortName', () => {
  it('自己显示「你」，对方显示昵称，缺昵称回退成员 ID', () => {
    const profiles = [profile(PARTNER_ID, '小伴')];
    expect(memberShortName(ME.id, ME, profiles)).toBe('你');
    expect(memberShortName(PARTNER_ID, ME, profiles)).toBe('小伴');
    expect(memberShortName('unknown-123456', ME, profiles)).toBe('成员 unknown-');
  });
});

describe('找回旧成员：memberIdentityCandidates', () => {
  function ledger(overrides: Partial<Ledger> = {}): Ledger {
    return {
      uuid: 'ledger-0001',
      updatedAt: NOW,
      deletedAt: null,
      type: 'personal',
      ownerMemberId: PARTNER_ID,
      name: '小伴的账本',
      currency: 'CNY',
      ...overrides,
    };
  }

  it('排除自己和已删除资料，合并成员资料与个人账本归属并去重', () => {
    const profiles = [
      profile(ME.id, '当前成员旧资料'),
      profile(PARTNER_ID, '小伴', { avatar: '🐻' }),
      profile('former-0004', '已删除', { deletedAt: NOW }),
      profile('', '空成员'),
    ];
    const ledgers = [
      ledger({ uuid: 'mine', ownerMemberId: ME.id, name: '我的账本' }),
      ledger({ uuid: 'partner-first', ownerMemberId: PARTNER_ID, name: '小伴的账本' }),
      ledger({ uuid: 'partner-second', ownerMemberId: PARTNER_ID, name: '小伴的副账本' }),
      ledger({ uuid: 'legacy', ownerMemberId: 'legacy-0005', name: '旧成员账本' }),
      ledger({ uuid: 'family', type: 'family', ownerMemberId: null, name: '家庭账本' }),
      ledger({
        uuid: 'deleted',
        ownerMemberId: 'gone-0006',
        name: '已删除账本',
        deletedAt: NOW,
      }),
    ];

    const candidates = memberIdentityCandidates(profiles, ledgers, ME);

    expect(candidates.map((item) => item.memberId)).toEqual([PARTNER_ID, 'legacy-0005']);
    expect(candidates[0]).toEqual({
      memberId: PARTNER_ID,
      nickname: '小伴',
      avatar: '🐻',
      isSelf: false,
      known: true,
      personalLedgerName: '小伴的账本',
    });
    // 资料缺失（例如旧客户端只同步过账本）仍能找回，昵称回退 ID 前 8 位
    expect(candidates[1]).toEqual({
      memberId: 'legacy-0005',
      nickname: '成员 legacy-0',
      avatar: '👤',
      isSelf: false,
      known: false,
      personalLedgerName: '旧成员账本',
    });
  });

  it('成员资料存在但没有个人账本时仍可切换，账本名返回 null', () => {
    const candidates = memberIdentityCandidates(
      [profile(PARTNER_ID, '小伴')],
      [ledger({ ownerMemberId: null })],
      ME,
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      memberId: PARTNER_ID,
      nickname: '小伴',
      personalLedgerName: null,
    });
  });

  it('只有当前成员、没有资料或账本时返回空列表', () => {
    expect(memberIdentityCandidates([], [], ME)).toEqual([]);
    expect(memberIdentityCandidates([profile(ME.id, '我')], [], ME)).toEqual([]);
  });

  it('没有当前成员时仍列出已有资料；不修改输入列表', () => {
    const profiles = [profile(PARTNER_ID, '小伴')];
    const ledgers = [ledger()];
    const beforeProfiles = profiles.map((item) => item.uuid);
    const beforeLedgers = ledgers.map((item) => item.uuid);

    expect(memberIdentityCandidates(profiles, ledgers, null).map((item) => item.memberId)).toEqual([
      PARTNER_ID,
    ]);
    expect(profiles.map((item) => item.uuid)).toEqual(beforeProfiles);
    expect(ledgers.map((item) => item.uuid)).toEqual(beforeLedgers);
  });
});

describe('成员贡献：memberContributionsInPeriod', () => {
  it('两人都有记录时同时给出金额、笔数及各自占比，默认按金额排', () => {
    const transactions = [
      tx({ uuid: 'alice-1', createdBy: 'alice', amount: 6000 }),
      tx({ uuid: 'bob-1', createdBy: 'bob', amount: 1000 }),
      tx({ uuid: 'bob-2', createdBy: 'bob', amount: 1000 }),
      tx({ uuid: 'bob-3', createdBy: 'bob', amount: 1000 }),
      tx({ uuid: 'bob-4', createdBy: 'bob', amount: 1000 }),
    ];

    const rows = memberContributionsInPeriod(transactions, 'expense', DECEMBER, ['alice', 'bob']);

    expect(rows.map((r) => r.memberId)).toEqual(['alice', 'bob']);
    expect(rows[0]).toMatchObject({
      amount: 6000,
      count: 1,
      ratio: 0.6,
      amountRatio: 0.6,
      countRatio: 0.2,
    });
    expect(rows[1]).toMatchObject({
      amount: 4000,
      count: 4,
      ratio: 0.4,
      amountRatio: 0.4,
      countRatio: 0.8,
    });
    expect(rows[0]!.ratio).toBe(rows[0]!.amountRatio);
    expect(rows.reduce((sum, r) => sum + r.amountRatio, 0)).toBeCloseTo(1);
    expect(rows.reduce((sum, r) => sum + r.countRatio, 0)).toBeCloseTo(1);
  });

  it('按笔数排时笔数多的人在前，金额和占比口径不变', () => {
    const transactions = [
      tx({ createdBy: 'alice', amount: 6000 }),
      tx({ createdBy: 'bob', amount: 1000 }),
      tx({ createdBy: 'bob', amount: 1000 }),
      tx({ createdBy: 'bob', amount: 1000 }),
      tx({ createdBy: 'bob', amount: 1000 }),
    ];

    const rows = memberContributionsInPeriod(
      transactions,
      'expense',
      DECEMBER,
      ['alice', 'bob'],
      'count',
    );

    expect(rows.map((r) => [r.memberId, r.amount, r.count])).toEqual([
      ['bob', 4000, 4],
      ['alice', 6000, 1],
    ]);
    expect(rows[0]!.amountRatio).toBeCloseTo(0.4);
    expect(rows[0]!.countRatio).toBeCloseTo(0.8);
  });

  it('本期只有一人记账时，另一位已知成员补 0 行而不是整块消失', () => {
    const transactions = [tx({ createdBy: ME.id, amount: 3000 })];

    const rows = memberContributionsInPeriod(transactions, 'expense', DECEMBER, [
      ME.id,
      PARTNER_ID,
    ]);

    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      memberId: ME.id,
      amount: 3000,
      count: 1,
      ratio: 1,
      amountRatio: 1,
      countRatio: 1,
    });
    expect(rows[1]).toEqual({
      memberId: PARTNER_ID,
      amount: 0,
      count: 0,
      ratio: 0,
      amountRatio: 0,
      countRatio: 0,
    });
  });

  it('整期没有记录时所有成员都是 0，占比为 0，按成员 ID 稳定排序并忽略重复/空 ID', () => {
    const rows = memberContributionsInPeriod([], 'expense', DECEMBER, [
      'zoe',
      'amy',
      'zoe',
      '',
    ]);

    expect(rows.map((r) => r.memberId)).toEqual(['amy', 'zoe']);
    expect(rows.every((r) => r.amount === 0 && r.count === 0)).toBe(true);
    expect(rows.every((r) => r.ratio === 0 && r.amountRatio === 0 && r.countRatio === 0)).toBe(true);
  });

  it('成员名单没覆盖到的记账人也会自动加入，不会漏账', () => {
    const rows = memberContributionsInPeriod(
      [tx({ createdBy: 'ghost', amount: 2500 })],
      'expense',
      DECEMBER,
      [ME.id],
    );

    expect(rows.map((r) => [r.memberId, r.amount, r.count])).toEqual([
      ['ghost', 2500, 1],
      [ME.id, 0, 0],
    ]);
  });

  it('月视图只统计当月、当前类型的未删除账目，转账/收入/已删除/其他月份都不计入', () => {
    const transactions = [
      tx({ uuid: 'live', createdBy: 'me', amount: 3000, occurredOn: '2026-12-10' }),
      tx({
        uuid: 'deleted',
        createdBy: 'me',
        amount: 5000,
        occurredOn: '2026-12-11',
        deletedAt: NOW,
      }),
      tx({ uuid: 'transfer', createdBy: 'me', type: 'transfer', amount: 9000, categoryUuid: null }),
      tx({ uuid: 'income', createdBy: 'me', type: 'income', amount: 7000 }),
      tx({ uuid: 'november', createdBy: 'me', amount: 8000, occurredOn: '2026-11-30' }),
      tx({ uuid: 'partner-dec', createdBy: PARTNER_ID, amount: 4000, occurredOn: '2026-12-31' }),
      tx({ uuid: 'partner-jan', createdBy: PARTNER_ID, amount: 6000, occurredOn: '2027-01-01' }),
    ];

    const rows = memberContributionsInPeriod(transactions, 'expense', DECEMBER, [
      'me',
      PARTNER_ID,
    ]);

    expect(rows.map((r) => [r.memberId, r.amount, r.count])).toEqual([
      [PARTNER_ID, 4000, 1],
      ['me', 3000, 1],
    ]);
    // 两人都在 12 月有支出：默认按金额排序，partner 4000 在前、me 3000 在后，笔数各 1
    expect(rows[0]!.amountRatio).toBeCloseTo(4000 / 7000);
    expect(rows[0]!.countRatio).toBeCloseTo(0.5);
  });

  it('周视图按周一到周日的边界统计', () => {
    const transactions = [
      tx({ createdBy: 'me', amount: 1200, occurredOn: '2026-12-07' }),
      tx({ createdBy: 'me', amount: 1300, occurredOn: '2026-12-13' }),
      tx({ createdBy: 'partner', amount: 5000, occurredOn: '2026-12-06' }),
      tx({ createdBy: 'partner', amount: 7000, occurredOn: '2026-12-14' }),
    ];

    const rows = memberContributionsInPeriod(
      transactions,
      'expense',
      { kind: 'week', value: '2026-12-07' },
      ['me', 'partner'],
    );

    expect(rows.map((r) => [r.memberId, r.amount, r.count])).toEqual([
      ['me', 2500, 2],
      ['partner', 0, 0],
    ]);
  });

  it('年视图汇总全年，排除前后一年', () => {
    const transactions = [
      tx({ createdBy: 'me', amount: 1000, occurredOn: '2026-01-01' }),
      tx({ createdBy: 'me', amount: 2000, occurredOn: '2026-12-31' }),
      tx({ createdBy: 'partner', amount: 3000, occurredOn: '2025-12-31' }),
      tx({ createdBy: 'partner', amount: 4000, occurredOn: '2027-01-01' }),
    ];

    const rows = memberContributionsInPeriod(
      transactions,
      'expense',
      { kind: 'year', value: '2026' },
      ['me', 'partner'],
    );

    expect(rows.map((r) => [r.memberId, r.amount, r.count])).toEqual([
      ['me', 3000, 2],
      ['partner', 0, 0],
    ]);
  });

  it('日视图只统计指定日期', () => {
    const transactions = [
      tx({ createdBy: 'me', amount: 1000, occurredOn: '2026-12-10' }),
      tx({ createdBy: 'me', amount: 2000, occurredOn: '2026-12-11' }),
    ];

    const rows = memberContributionsInPeriod(
      transactions,
      'expense',
      { kind: 'day', value: '2026-12-10' },
      ['me'],
    );

    expect(rows.map((r) => [r.memberId, r.amount, r.count])).toEqual([['me', 1000, 1]]);
  });

  it('收入视图只看收入，金额占比与笔数占比分别计算', () => {
    const transactions = [
      tx({ createdBy: 'alice', type: 'income', amount: 2500 }),
      tx({ createdBy: 'bob', type: 'income', amount: 2500 }),
      tx({ createdBy: 'bob', type: 'income', amount: 2500 }),
      tx({ createdBy: 'bob', type: 'income', amount: 2500 }),
      tx({ createdBy: 'alice', type: 'expense', amount: 100000 }),
    ];

    const rows = memberContributionsInPeriod(transactions, 'income', DECEMBER, ['alice', 'bob']);

    expect(rows.map((r) => [r.memberId, r.amount, r.count])).toEqual([
      ['bob', 7500, 3],
      ['alice', 2500, 1],
    ]);
    expect(rows[0]!.amountRatio).toBeCloseTo(0.75);
    expect(rows[0]!.countRatio).toBeCloseTo(0.75);
    expect(rows[1]!.amountRatio).toBeCloseTo(0.25);
    expect(rows[1]!.countRatio).toBeCloseTo(0.25);
  });

  it('排序并列时按另一项指标、再按成员 ID 兜底', () => {
    // alice: 5000 / 1 笔；bob: 5000 / 2 笔；carol: 9000 / 2 笔
    const transactions = [
      tx({ createdBy: 'alice', amount: 5000 }),
      tx({ createdBy: 'bob', amount: 2500 }),
      tx({ createdBy: 'bob', amount: 2500 }),
      tx({ createdBy: 'carol', amount: 4500 }),
      tx({ createdBy: 'carol', amount: 4500 }),
    ];
    const ids = ['alice', 'bob', 'carol'];

    expect(
      memberContributionsInPeriod(transactions, 'expense', DECEMBER, ids, 'amount').map(
        (r) => r.memberId,
      ),
    ).toEqual(['carol', 'bob', 'alice']);
    expect(
      memberContributionsInPeriod(transactions, 'expense', DECEMBER, ids, 'count').map(
        (r) => r.memberId,
      ),
    ).toEqual(['carol', 'bob', 'alice']);

    // 金额、笔数完全相同，按成员 ID 升序，结果与传入顺序无关
    const tied = [tx({ createdBy: 'zoe', amount: 1000 }), tx({ createdBy: 'amy', amount: 1000 })];
    expect(
      memberContributionsInPeriod(tied, 'expense', DECEMBER, ['zoe', 'amy']).map((r) => r.memberId),
    ).toEqual(['amy', 'zoe']);
  });

  it('不修改传入的账目列表顺序', () => {
    const transactions = [
      tx({ createdBy: 'bob', amount: 1000, occurredOn: '2026-12-20' }),
      tx({ createdBy: 'alice', amount: 3000, occurredOn: '2026-12-02' }),
    ];
    const before = transactions.map((t) => t.uuid);
    memberContributionsInPeriod(transactions, 'expense', DECEMBER, ['alice', 'bob'], 'count');
    expect(transactions.map((t) => t.uuid)).toEqual(before);
  });
});
