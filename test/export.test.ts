import { describe, expect, it } from 'vitest';

import {
  BACKUP_VERSION,
  CSV_HEADER,
  UTF8_BOM,
  buildTransactionCsvRows,
  countBackupRecords,
  escapeCsvField,
  parseBackup,
  serializeBackup,
  toCsv,
  type BackupFile,
  type CsvLookups,
} from '../src/domain/export';
import { ENTITY_TYPES, type SyncEntity } from '../src/sync/types';
import type { Transaction } from '../src/domain/types';

function tx(overrides: Partial<Transaction> = {}): Transaction {
  return {
    uuid: overrides.uuid ?? 't1',
    updatedAt: 1000,
    deletedAt: null,
    ledgerUuid: 'l1',
    accountUuid: 'a1',
    toAccountUuid: null,
    categoryUuid: 'c1',
    subCategoryUuid: null,
    type: 'expense',
    amount: 3500,
    occurredOn: '2026-12-11',
    note: '',
    createdBy: 'm1',
    updatedBy: 'm1',
    createdAt: 1000,
    ...overrides,
  };
}

const lookups: CsvLookups = {
  categoryName: (uuid) =>
    uuid === 'c1' ? '餐饮' : uuid === 's1' ? '午餐' : uuid === null ? null : '未知',
  accountName: (uuid) => (uuid === 'a1' ? '微信' : uuid === 'a2' ? '招商银行' : null),
  memberName: (id) => (id === 'm1' ? '我' : id === 'm2' ? '对象' : null),
};

describe('CSV 转义', () => {
  it('普通字段不加引号', () => {
    expect(escapeCsvField('餐饮')).toBe('餐饮');
    expect(escapeCsvField('35.00')).toBe('35.00');
  });

  it('含逗号的字段必须整体加引号，否则 Excel 列会错位', () => {
    expect(escapeCsvField('午饭,加餐')).toBe('"午饭,加餐"');
  });

  it('含引号的字段：引号翻倍并整体加引号', () => {
    expect(escapeCsvField('他说"贵"')).toBe('"他说""贵"""');
  });

  it('含换行的字段必须加引号，否则会多出一行', () => {
    expect(escapeCsvField('第一行\n第二行')).toBe('"第一行\n第二行"');
    expect(escapeCsvField('第一行\r\n第二行')).toBe('"第一行\r\n第二行"');
  });

  it('空串原样返回', () => {
    expect(escapeCsvField('')).toBe('');
  });
});

describe('toCsv：文件级格式', () => {
  it('必须带 UTF-8 BOM，否则 Excel 打开中文乱码', () => {
    const csv = toCsv(CSV_HEADER, []);
    expect(csv.startsWith(UTF8_BOM)).toBe(true);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
  });

  it('行尾用 CRLF，兼容 Excel 与旧版工具', () => {
    const csv = toCsv(['a', 'b'], [['1', '2']]);
    expect(csv).toBe(`${UTF8_BOM}a,b\r\n1,2`);
  });

  it('只有表头时也带 BOM 且无多余空行', () => {
    expect(toCsv(['a'], [])).toBe(`${UTF8_BOM}a`);
  });
});

describe('账目 → CSV 行', () => {
  it('支出：金额换算成元，分类与账户显示名字', () => {
    const rows = buildTransactionCsvRows([tx()], lookups);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual([
      '2026-12-11',
      '支出',
      '35.00',
      '餐饮',
      '',
      '微信',
      '',
      '',
      '我',
    ]);
  });

  it('收入与转账的类型标签正确', () => {
    const rows = buildTransactionCsvRows(
      [tx({ uuid: 't2', type: 'income' }), tx({ uuid: 't3', type: 'transfer', toAccountUuid: 'a2', categoryUuid: null })],
      lookups,
    );
    expect(rows[0]![1]).toBe('收入');
    expect(rows[1]![1]).toBe('转账');
  });

  it('转账：分类列留空，转入账户有值', () => {
    const rows = buildTransactionCsvRows(
      [tx({ type: 'transfer', toAccountUuid: 'a2', categoryUuid: null })],
      lookups,
    );
    expect(rows[0]![3]).toBe(''); // 主分类
    expect(rows[0]![5]).toBe('微信'); // 账户
    expect(rows[0]![6]).toBe('招商银行'); // 转入账户
  });

  it('子标签有值时导出', () => {
    const rows = buildTransactionCsvRows([tx({ subCategoryUuid: 's1' })], lookups);
    expect(rows[0]![4]).toBe('午餐');
  });

  it('金额恒为正，方向由类型列表达（与数据模型一致）', () => {
    const rows = buildTransactionCsvRows(
      [tx({ type: 'expense', amount: 3500 }), tx({ uuid: 't2', type: 'income', amount: 3500 })],
      lookups,
    );
    expect(rows[0]![2]).toBe('35.00');
    expect(rows[1]![2]).toBe('35.00');
    expect(rows[0]![2]!.startsWith('-')).toBe(false);
  });

  it('已删除的账目不导出——导出来会让人以为这笔还在', () => {
    const rows = buildTransactionCsvRows([tx({ uuid: 't1' }), tx({ uuid: 't2', deletedAt: 2000 })], lookups);
    expect(rows).toHaveLength(1);
    expect(rows[0]![0]).toBe('2026-12-11');
  });

  it('查不到名字时给出可读兜底，而不是空串或 uuid', () => {
    const rows = buildTransactionCsvRows(
      [tx({ categoryUuid: 'c-gone', accountUuid: 'a-gone', createdBy: 'm-gone' })],
      lookups,
    );
    expect(rows[0]![3]).toBe('未知');
    expect(rows[0]![5]).toBe('未知账户');
    // 记账人查不到时退回 ID：宁可难看，也不能让人对不上是哪台设备记的
    expect(rows[0]![8]).toBe('m-gone');
  });

  it('行数与未删除账目数一致（验收标准）', () => {
    const txs = [
      tx({ uuid: 'a' }),
      tx({ uuid: 'b' }),
      tx({ uuid: 'c', deletedAt: 1 }),
      tx({ uuid: 'd' }),
    ];
    expect(buildTransactionCsvRows(txs, lookups)).toHaveLength(3);
  });

  it('备注里的逗号不会让列错位（转义在 toCsv 里生效）', () => {
    const csv = toCsv(
      CSV_HEADER,
      buildTransactionCsvRows([tx({ note: '午饭,加餐' })], lookups),
    );
    const dataLine = csv.split('\r\n')[1]!;
    // 备注被引号包住，整行仍是 9 列
    expect(dataLine).toContain('"午饭,加餐"');
    expect(CSV_HEADER).toHaveLength(9);
  });
});

describe('备份：序列化与解析', () => {
  const entity = (uuid: string, extra: Record<string, unknown> = {}): SyncEntity =>
    ({ uuid, updatedAt: 1000, deletedAt: null, ...extra }) as SyncEntity;

  const baseBackup = (): BackupFile => ({
    version: BACKUP_VERSION,
    exportedAt: 1700000000000,
    schemaVersion: 6,
    member: { id: 'm1', nickname: '我', avatar: '🙂', isMe: true, createdAt: 900 },
    entities: {
      ledgers: [entity('l1', { type: 'personal', name: '我的账本' })],
      transactions: [entity('t1', { amount: 3500, occurredOn: '2026-12-11' })],
    },
  });

  it('往返一致：序列化后再解析得到相同内容', () => {
    const original = baseBackup();
    expect(parseBackup(serializeBackup(original))).toEqual(original);
  });

  it('备份必须保留墓碑——丢了的话对端会把已删除的重新插回来', () => {
    const backup = baseBackup();
    backup.entities['transactions'] = [entity('t1', { deletedAt: 2000 })];
    const parsed = parseBackup(serializeBackup(backup));
    expect(parsed.entities['transactions']![0]!.deletedAt).toBe(2000);
  });

  it('不是 JSON 时抛可读错误，而不是当成空数据', () => {
    expect(() => parseBackup('这不是 JSON')).toThrow(/不是合法的 JSON/);
  });

  it('版本不支持时拒绝', () => {
    const raw = JSON.stringify({ ...baseBackup(), version: 99 });
    expect(() => parseBackup(raw)).toThrow(/不支持的备份版本/);
  });

  it('顶层不是对象时拒绝', () => {
    expect(() => parseBackup('[]')).toThrow(/顶层不是对象/);
    expect(() => parseBackup('"字符串"')).toThrow(/顶层不是对象/);
  });

  it('entities 缺失或类型不对时拒绝', () => {
    expect(() => parseBackup(JSON.stringify({ version: 1, exportedAt: 1, schemaVersion: 1 }))).toThrow(
      /entities 字段非法/,
    );
    const bad = { ...baseBackup(), entities: { transactions: '不是数组' } };
    expect(() => parseBackup(JSON.stringify(bad))).toThrow(/不是数组/);
  });

  it('记录缺同步契约字段时拒绝，绝不静默丢弃', () => {
    const bad = baseBackup();
    bad.entities['transactions'] = [{ uuid: 't1' } as unknown as SyncEntity];
    expect(() => parseBackup(serializeBackup(bad))).toThrow(/不合规记录/);
  });

  it('updatedAt 非有限数时拒绝', () => {
    const bad = baseBackup();
    bad.entities['transactions'] = [{ uuid: 't1', updatedAt: Number.NaN, deletedAt: null } as unknown as SyncEntity];
    expect(() => parseBackup(JSON.stringify(bad))).toThrow(/不合规记录/);
  });

  it('未知实体类型被忽略（来自更新版本的备份）', () => {
    const raw = JSON.stringify({
      ...baseBackup(),
      entities: { ...baseBackup().entities, futureType: [entity('x')] },
    });
    const parsed = parseBackup(raw);
    expect(Object.keys(parsed.entities).sort()).toEqual(['ledgers', 'transactions']);
  });

  it('重复 uuid 保留后出现的那条', () => {
    const backup = baseBackup();
    backup.entities['transactions'] = [
      entity('t1', { amount: 100 }),
      entity('t1', { amount: 200 }),
    ];
    const parsed = parseBackup(serializeBackup(backup));
    expect(parsed.entities['transactions']).toHaveLength(1);
    expect((parsed.entities['transactions']![0] as unknown as { amount: number }).amount).toBe(200);
  });

  it('member 为 null 是合法的（没有成员时也能导出）', () => {
    const backup = { ...baseBackup(), member: null };
    expect(parseBackup(serializeBackup(backup)).member).toBeNull();
  });

  it('member 字段非法时拒绝', () => {
    const bad = { ...baseBackup(), member: { id: '', nickname: 'x', createdAt: 1 } };
    expect(() => parseBackup(JSON.stringify(bad))).toThrow(/member\.id 非法/);
  });

  it('countBackupRecords 统计全部类型含墓碑', () => {
    const backup = baseBackup();
    backup.entities['transactions'] = [entity('t1'), entity('t2', { deletedAt: 5 })];
    expect(countBackupRecords(backup)).toBe(3); // 1 账本 + 2 交易
  });

  it('覆盖全部已登记的实体类型', () => {
    const backup = baseBackup();
    for (const type of ENTITY_TYPES) backup.entities[type] = [entity(`${type}-1`)];
    expect(countBackupRecords(backup)).toBe(ENTITY_TYPES.length);
    expect(parseBackup(serializeBackup(backup)).entities['budgets']).toHaveLength(1);
  });
});
