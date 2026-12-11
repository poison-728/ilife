import { describe, expect, it } from 'vitest';

import { accountBalance, deltaForAccount, netWorth } from '../src/domain/balance';
import {
  addMonths,
  compareDateStrings,
  currentMonth,
  dateLabel,
  dateShortLabel,
  isValidDateString,
  lastDayOfMonth,
  monthOf,
  parseDateString,
  todayString,
} from '../src/domain/date';
import {
  centsToYuanString,
  compactYuan,
  evaluateAmountExpression,
  formatCents,
  parseYuanInput,
  sumCents,
} from '../src/domain/money';
import {
  byCategory,
  byMember,
  groupByDay,
  monthlySummary,
  monthlyTrend,
} from '../src/domain/stats';
import type { Account, Transaction } from '../src/domain/types';

const LEDGER = 'ledger-1';

function account(
  uuid: string,
  type: Account['type'],
  initialBalance = 0,
): Account {
  return {
    uuid,
    updatedAt: 1,
    deletedAt: null,
    ledgerUuid: LEDGER,
    name: uuid,
    type,
    initialBalance,
    sortOrder: 0,
  };
}

function tx(
  uuid: string,
  type: Transaction['type'],
  amount: number,
  occurredOn: string,
  overrides: Partial<Transaction> = {},
): Transaction {
  return {
    uuid,
    updatedAt: 1,
    deletedAt: null,
    ledgerUuid: LEDGER,
    accountUuid: 'acc-cash',
    toAccountUuid: null,
    categoryUuid: 'cat-food',
    subCategoryUuid: null,
    type,
    amount,
    occurredOn,
    note: '',
    createdBy: 'member-a',
    updatedBy: 'member-a',
    createdAt: 1,
    ...overrides,
  };
}

describe('money：分与元的换算', () => {
  it('分 → 元字符串，固定两位小数', () => {
    expect(centsToYuanString(1250)).toBe('12.50');
    expect(centsToYuanString(5)).toBe('0.05');
    expect(centsToYuanString(0)).toBe('0.00');
    expect(centsToYuanString(100)).toBe('1.00');
    expect(centsToYuanString(-1250)).toBe('-12.50');
  });

  it('带千分位与货币符号', () => {
    expect(formatCents(1234567)).toBe('¥12,345.67');
    expect(formatCents(0)).toBe('¥0.00');
    expect(formatCents(-500)).toBe('-¥5.00');
    expect(formatCents(500, { showSign: true })).toBe('+¥5.00');
    expect(formatCents(500, { symbol: '' })).toBe('5.00');
  });

  it('解析用户输入：最多两位小数，超出即拒绝', () => {
    expect(parseYuanInput('12.5')).toBe(1250);
    expect(parseYuanInput('12.50')).toBe(1250);
    expect(parseYuanInput('12')).toBe(1200);
    expect(parseYuanInput('0.05')).toBe(5);
    expect(parseYuanInput('0.5')).toBe(50);
    expect(parseYuanInput('.5')).toBeNull(); // 缺整数部分
    expect(parseYuanInput('12.555')).toBeNull(); // 超两位小数，不静默截断
    expect(parseYuanInput('abc')).toBeNull();
    expect(parseYuanInput('')).toBeNull();
    expect(parseYuanInput('  ')).toBeNull();
    expect(parseYuanInput('-5')).toBeNull(); // 金额方向由类型决定，不接受负号
  });

  it('容忍货币符号、千分位与全角逗号', () => {
    expect(parseYuanInput('¥12.50')).toBe(1250);
    expect(parseYuanInput('1,234.50')).toBe(123450);
    expect(parseYuanInput('1，234.50')).toBe(123450);
    expect(parseYuanInput(' 12.5 ')).toBe(1250);
  });

  it('大额不产生浮点误差', () => {
    // 0.1 + 0.2 的经典浮点问题：这里必须精确
    expect(parseYuanInput('0.1')! + parseYuanInput('0.2')!).toBe(30);
    expect(parseYuanInput('99999999.99')).toBe(9999999999);
  });

  it('安全求和忽略非有限值', () => {
    expect(sumCents([100, 200, 300])).toBe(600);
    expect(sumCents([100, Number.NaN, 200])).toBe(300);
    expect(sumCents([100, Number.POSITIVE_INFINITY, 200])).toBe(300);
    expect(sumCents([])).toBe(0);
  });
});

describe('money：四则运算求值', () => {
  it('加减乘除按优先级求值', () => {
    expect(evaluateAmountExpression('35+12.5')).toBe(4750);
    expect(evaluateAmountExpression('100-30')).toBe(7000);
    expect(evaluateAmountExpression('10*2')).toBe(2000);
    expect(evaluateAmountExpression('10*2+5')).toBe(2500);
    expect(evaluateAmountExpression('5+10*2')).toBe(2500);
    expect(evaluateAmountExpression('100/4')).toBe(2500);
  });

  it('兼容全角运算符', () => {
    expect(evaluateAmountExpression('10×2')).toBe(2000);
    expect(evaluateAmountExpression('100÷4')).toBe(2500);
    expect(evaluateAmountExpression('10x2')).toBe(2000);
  });

  it('除不尽时四舍五入到分', () => {
    expect(evaluateAmountExpression('10/3')).toBe(333);
  });

  it('非法表达式返回 null', () => {
    expect(evaluateAmountExpression('')).toBeNull();
    expect(evaluateAmountExpression('1+')).toBeNull();
    expect(evaluateAmountExpression('+1')).toBeNull();
    expect(evaluateAmountExpression('1++2')).toBeNull();
    expect(evaluateAmountExpression('1+*2')).toBeNull();
    expect(evaluateAmountExpression('abc')).toBeNull();
    expect(evaluateAmountExpression('10/0')).toBeNull(); // 除数为零
  });

  it('不支持 eval：输入不会被当作代码执行', () => {
    expect(evaluateAmountExpression('1+1;alert(1)')).toBeNull();
    expect(evaluateAmountExpression('process.exit()')).toBeNull();
  });
});

describe('date：本地日历日', () => {
  it('todayString 用本地日期而非 UTC', () => {
    // 构造一个本地时间 23:30 的时刻；若误用 UTC 会差一天
    const d = new Date(2026, 11, 10, 23, 30, 0);
    expect(todayString(d)).toBe('2026-12-10');
    expect(currentMonth(d)).toBe('2026-12');
  });

  it('校验日期串，拒绝「格式对但不存在」的日期', () => {
    expect(isValidDateString('2026-12-10')).toBe(true);
    expect(isValidDateString('2026-02-28')).toBe(true);
    expect(isValidDateString('2024-02-29')).toBe(true); // 闰年
    expect(isValidDateString('2026-02-29')).toBe(false); // 平年无 29 日
    expect(isValidDateString('2026-02-30')).toBe(false);
    expect(isValidDateString('2026-13-01')).toBe(false);
    expect(isValidDateString('2026-00-01')).toBe(false);
    expect(isValidDateString('2026-12-32')).toBe(false);
    expect(isValidDateString('2026/12/10')).toBe(false);
    expect(isValidDateString('2026-1-1')).toBe(false);
    expect(isValidDateString('')).toBe(false);
  });

  it('monthOf 取月份', () => {
    expect(monthOf('2026-12-10')).toBe('2026-12');
    expect(monthOf('2026-01-05')).toBe('2026-01');
    expect(monthOf('bad')).toBeNull();
  });

  it('addMonths 跨年正确', () => {
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-06', -6)).toBe('2025-12');
    expect(addMonths('2026-06', 6)).toBe('2026-12');
    expect(addMonths('2026-06', 0)).toBe('2026-06');
  });

  it('lastDayOfMonth 处理闰年与大小月', () => {
    expect(lastDayOfMonth('2026-02')).toBe('2026-02-28');
    expect(lastDayOfMonth('2024-02')).toBe('2024-02-29');
    expect(lastDayOfMonth('2026-01')).toBe('2026-01-31');
    expect(lastDayOfMonth('2026-04')).toBe('2026-04-30');
    expect(lastDayOfMonth('2026-12')).toBe('2026-12-31');
  });

  it('dateLabel 今天/昨天用相对词，跨年补年份', () => {
    const now = new Date(2026, 11, 10, 12, 0, 0);
    expect(dateLabel('2026-12-10', now)).toBe('今天 · 12月10日');
    expect(dateLabel('2026-12-09', now)).toBe('昨天 · 12月9日');
    expect(dateLabel('2026-12-08', now)).toBe('12月8日 周二');
    expect(dateLabel('2025-12-08', now)).toContain('2025年');
  });

  it('日期串字典序即时间序', () => {
    expect(compareDateStrings('2026-01-01', '2026-01-02')).toBeLessThan(0);
    expect(compareDateStrings('2026-12-31', '2026-01-01')).toBeGreaterThan(0);
    expect(compareDateStrings('2026-01-01', '2026-01-01')).toBe(0);
  });
});

describe('balance：余额与净资产', () => {
  const cash = account('acc-cash', 'cash', 10000); // 初始 100 元
  const card = account('acc-card', 'credit', 0); // 信用卡，初始无欠款

  it('资产账户：收入增加、支出减少', () => {
    const txs = [tx('t1', 'income', 5000, '2026-12-01'), tx('t2', 'expense', 3000, '2026-12-02')];
    expect(accountBalance(cash, txs)).toBe(10000 + 5000 - 3000);
  });

  it('负债账户：消费使欠款增加', () => {
    const txs = [tx('t1', 'expense', 3000, '2026-12-01', { accountUuid: 'acc-card' })];
    expect(accountBalance(card, txs)).toBe(3000); // 欠 30 元
  });

  it('转账：两端变化，净资产不变', () => {
    // 真实场景：信用卡先消费欠 30 元，再从储蓄卡还款 30 元
    const consume = tx('t1', 'expense', 3000, '2026-12-01', { accountUuid: 'acc-card' });
    const repay = tx('t2', 'transfer', 3000, '2026-12-02', {
      accountUuid: 'acc-cash',
      toAccountUuid: 'acc-card',
      categoryUuid: null,
    });

    expect(accountBalance(card, [consume])).toBe(3000); // 欠 30 元
    expect(accountBalance(card, [consume, repay])).toBe(0); // 还清
    expect(accountBalance(cash, [consume, repay])).toBe(10000 - 3000);

    // 还款只改变资产结构，不改变净资产
    const afterConsume = netWorth([cash, card], [consume]);
    const afterRepay = netWorth([cash, card], [consume, repay]);
    expect(afterRepay.net).toBe(afterConsume.net);
    expect(afterRepay.liabilities).toBe(0);
  });

  it('向无欠款的信用卡转账会产生溢缴款（负欠款）', () => {
    const overpay = tx('t1', 'transfer', 3000, '2026-12-01', {
      accountUuid: 'acc-cash',
      toAccountUuid: 'acc-card',
      categoryUuid: null,
    });
    // 卡里本无欠款，多还 30 元即为溢缴款
    expect(accountBalance(card, [overpay])).toBe(-3000);
  });

  it('信用卡消费使净资产减少', () => {
    const txs = [tx('t1', 'expense', 3000, '2026-12-01', { accountUuid: 'acc-card' })];
    const result = netWorth([cash, card], txs);
    expect(result.assets).toBe(10000);
    expect(result.liabilities).toBe(3000);
    expect(result.net).toBe(7000);
  });

  it('已删除的账户与交易不计入', () => {
    const deletedTx = tx('t1', 'expense', 3000, '2026-12-01', { deletedAt: 999 });
    const deletedAccount = account('acc-old', 'cash', 50000);
    deletedAccount.deletedAt = 999;

    expect(accountBalance(cash, [deletedTx])).toBe(10000);
    expect(netWorth([cash, deletedAccount], []).assets).toBe(10000);
  });

  it('其他账本的交易不影响本账本余额', () => {
    const otherLedgerTx = tx('t1', 'expense', 3000, '2026-12-01', { ledgerUuid: 'ledger-2' });
    expect(accountBalance(cash, [otherLedgerTx])).toBe(10000);
  });

  it('deltaForAccount 对负债账户符号取反', () => {
    const expenseOnCard = tx('t1', 'expense', 3000, '2026-12-01', { accountUuid: 'acc-card' });
    const expenseOnCash = tx('t2', 'expense', 3000, '2026-12-01', { accountUuid: 'acc-cash' });
    expect(deltaForAccount(expenseOnCard, card)).toBe(3000); // 欠款增加
    expect(deltaForAccount(expenseOnCash, cash)).toBe(-3000); // 余额减少
  });
});

describe('stats：统计口径', () => {
  const txs: Transaction[] = [
    tx('t1', 'expense', 3000, '2026-12-01', { categoryUuid: 'cat-food' }),
    tx('t2', 'expense', 2000, '2026-12-01', { categoryUuid: 'cat-food' }),
    tx('t3', 'expense', 5000, '2026-12-02', { categoryUuid: 'cat-fun' }),
    tx('t4', 'income', 10000, '2026-12-01', { categoryUuid: 'cat-salary' }),
    tx('t5', 'transfer', 4000, '2026-12-01', { categoryUuid: null, toAccountUuid: 'acc-card' }),
    tx('t6', 'expense', 1000, '2026-11-30', { categoryUuid: 'cat-food' }),
  ];

  it('转账不计入收支统计', () => {
    const s = monthlySummary(txs, '2026-12');
    expect(s.income).toBe(10000);
    expect(s.expense).toBe(3000 + 2000 + 5000); // 不含 4000 的转账
    expect(s.net).toBe(10000 - 10000);
    expect(s.count).toBe(4); // 不含转账
  });

  it('只统计指定月份', () => {
    expect(monthlySummary(txs, '2026-11').expense).toBe(1000);
    expect(monthlySummary(txs, '2026-10').expense).toBe(0);
  });

  it('已删除的交易不计入', () => {
    const withDeleted = [...txs, tx('t9', 'expense', 9999, '2026-12-05', { deletedAt: 1 })];
    expect(monthlySummary(withDeleted, '2026-12').expense).toBe(10000);
  });

  it('分类占比按金额降序，比例合计为 1', () => {
    const stats = byCategory(txs, 'expense', '2026-12');
    expect(stats[0]!.categoryUuid).toBe('cat-food'); // 5000 > 5000? 餐饮 3000+2000=5000，娱乐 5000
    // 金额相同时按 uuid 升序保证稳定
    expect(stats.map((s) => s.categoryUuid).sort()).toEqual(['cat-food', 'cat-fun']);
    const totalRatio = stats.reduce((sum, s) => sum + s.ratio, 0);
    expect(totalRatio).toBeCloseTo(1, 10);
  });

  it('分类统计可限定月份', () => {
    const stats = byCategory(txs, 'expense', null);
    expect(stats.find((s) => s.categoryUuid === 'cat-food')!.amount).toBe(6000); // 含 11 月的 1000
  });

  it('按日分组：日期降序，日合计不含转账', () => {
    const groups = groupByDay(txs);
    expect(groups[0]!.date).toBe('2026-12-02');
    expect(groups[1]!.date).toBe('2026-12-01');

    const dec1 = groups.find((g) => g.date === '2026-12-01')!;
    expect(dec1.income).toBe(10000);
    expect(dec1.expense).toBe(5000); // 3000+2000，不含转账 4000
  });

  it('组内按创建时间降序', () => {
    const groups = groupByDay([
      tx('a', 'expense', 100, '2026-12-01', { createdAt: 100 }),
      tx('b', 'expense', 100, '2026-12-01', { createdAt: 300 }),
      tx('c', 'expense', 100, '2026-12-01', { createdAt: 200 }),
    ]);
    expect(groups[0]!.transactions.map((t) => t.uuid)).toEqual(['b', 'c', 'a']);
  });

  it('按成员统计，转账不计', () => {
    const multi = [
      tx('t1', 'expense', 3000, '2026-12-01', { createdBy: 'member-a' }),
      tx('t2', 'expense', 5000, '2026-12-01', { createdBy: 'member-b' }),
      tx('t3', 'transfer', 9000, '2026-12-01', { createdBy: 'member-b', categoryUuid: null }),
    ];
    const stats = byMember(multi, '2026-12');
    expect(stats[0]!.memberId).toBe('member-b'); // 按支出降序
    expect(stats[0]!.expense).toBe(5000);
    expect(stats[1]!.memberId).toBe('member-a');
    expect(stats[1]!.expense).toBe(3000);
  });

  it('趋势补齐缺失月份，图表不塌', () => {
    const trend = monthlyTrend(txs, '2026-12', 3);
    expect(trend).toHaveLength(3);
    expect(trend.map((p) => p.month)).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(trend[0]!.expense).toBe(0); // 10 月无数据，补 0
    expect(trend[1]!.expense).toBe(1000);
    expect(trend[2]!.expense).toBe(10000);
  });
});

describe('dateShortLabel：数字键盘日期键的短标签', () => {
  const now = new Date(2026, 11, 11, 12, 0, 0);

  it('今天/昨天只显示相对词，不带日期', () => {
    expect(dateShortLabel('2026-12-11', now)).toBe('今天');
    expect(dateShortLabel('2026-12-10', now)).toBe('昨天');
  });

  it('本年其他日期只显示月日', () => {
    expect(dateShortLabel('2026-12-08', now)).toBe('12月8日');
    expect(dateShortLabel('2026-01-03', now)).toBe('1月3日');
  });

  it('跨年补上年份，否则看不出是哪一年', () => {
    expect(dateShortLabel('2025-12-08', now)).toBe('2025年12月8日');
  });

  it('非法日期串原样返回，不抛错', () => {
    expect(dateShortLabel('2026-02-30', now)).toBe('2026-02-30');
    expect(dateShortLabel('乱码', now)).toBe('乱码');
  });

  it('标签长度始终适合 1/4 屏宽的按键', () => {
    const samples = ['2026-12-11', '2026-12-10', '2026-12-08', '2025-12-08'];
    for (const s of samples) {
      expect(dateShortLabel(s, now).length).toBeLessThanOrEqual(11);
    }
  });
});

describe('compactYuan：日历格子的紧凑金额', () => {
  it('整数元不带小数', () => {
    expect(compactYuan(1200)).toBe('12');
    expect(compactYuan(0)).toBe('0');
    expect(compactYuan(100000)).toBe('1000');
  });

  it('有角时保留一位小数，四舍五入', () => {
    expect(compactYuan(1250)).toBe('12.5');
    expect(compactYuan(1240)).toBe('12.4');
    expect(compactYuan(1255)).toBe('12.6'); // 55 分 → 6 角
    expect(compactYuan(995)).toBe('10'); // 9.95 → 10
  });

  it('负数带负号', () => {
    expect(compactYuan(-1250)).toBe('-12.5');
  });
});
