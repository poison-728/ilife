/**
 * 存量数据的补齐迁移（v3）。
 *
 * 为什么单独成文件：这两件事都不是纯 SQL 能完成的——
 *   1. 给已有顶级分类补建预设子分类：需要「按分类名匹配预设」并生成新 uuid
 *   2. 把旧的默认账户「电子钱包」换成微信/支付宝：需要判断是否已有同名账户
 * 写成 SQL 会把这些判断硬编码进迁移语句，一旦预设调整就再也读不懂。
 *
 * 两条都是**只增不改业务语义**：
 *   - 子分类是新增行，不动任何已有分类，已有交易的统计口径不变
 *   - 电子钱包→微信是同一条记录改名（uuid 不变），引用它的交易不受影响
 */

import {
  EXPENSE_CATEGORY_PRESETS,
  INCOME_CATEGORY_PRESETS,
  SUB_CATEGORY_PRESETS,
} from '../constants/presets';
import { genUuid } from '../constants/uuid';
import type { SqliteDriver } from './driver';

/** 子分类统一用标签图标，颜色跟随父分类 */
const SUB_CATEGORY_ICON = '🏷️';

interface PresetRow {
  key: string;
  label: string;
  color: string;
  kind: 'expense' | 'income';
}

const ALL_PRESETS: PresetRow[] = [
  ...EXPENSE_CATEGORY_PRESETS.map((p) => ({ ...p, kind: 'expense' as const })),
  ...INCOME_CATEGORY_PRESETS.map((p) => ({ ...p, kind: 'income' as const })),
];

/**
 * 给已有顶级分类补建预设子分类。
 *
 * 匹配规则：顶级分类的 (kind, name) 命中预设，才补建对应的子分类。
 * 用户自建的分类名不在预设里，原样不动。
 * 已存在的子分类（按名字判断）不重复添加——用户可能在管理页自己加过同名的。
 *
 * @returns 新增的子分类条数
 */
export function backfillSubCategories(db: SqliteDriver, now: number): number {
  const parents = db.all<{
    uuid: string;
    ledger_uuid: string;
    name: string;
    kind: string;
    color: string;
  }>(
    `SELECT uuid, ledger_uuid, name, kind, color
       FROM categories
      WHERE parent_uuid IS NULL AND deleted_at IS NULL`,
  );

  let inserted = 0;

  for (const parent of parents) {
    const preset = ALL_PRESETS.find((p) => p.kind === parent.kind && p.label === parent.name);
    if (preset === undefined) continue;

    const subNames = SUB_CATEGORY_PRESETS[preset.key];
    if (subNames === undefined || subNames.length === 0) continue;

    // 含墓碑一起查：用户删掉过的子分类不应被迁移复活
    const existing = new Set(
      db
        .all<{ name: string }>(`SELECT name FROM categories WHERE parent_uuid = ?`, [parent.uuid])
        .map((r) => r.name),
    );

    // 续在已有子分类之后，避免 sort_order 从 0 开始把用户排的顺序打乱
    const maxRow = db.get<{ max_order: number | null }>(
      `SELECT MAX(sort_order) AS max_order FROM categories WHERE parent_uuid = ?`,
      [parent.uuid],
    );
    let sortOrder = (maxRow?.max_order ?? -1) + 1;

    for (const subName of subNames) {
      if (existing.has(subName)) continue;
      db.run(
        `INSERT INTO categories (
           uuid, ledger_uuid, parent_uuid, name, kind, icon, color, sort_order, updated_at, deleted_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        [
          genUuid(),
          parent.ledger_uuid,
          parent.uuid,
          subName,
          parent.kind,
          SUB_CATEGORY_ICON,
          parent.color,
          sortOrder,
          now,
        ],
      );
      sortOrder += 1;
      inserted += 1;
    }
  }

  return inserted;
}

/**
 * 默认账户迁移：电子钱包 → 微信，并补一个支付宝。
 *
 * 只改「名字恰好是默认名、类型是旧类型」的账户——用户自己改过名的一律不动。
 * 改成同一条记录（uuid 不变），所以已有交易仍然指向它，余额不会丢。
 *
 * @returns 变更说明，用于日志；无变更时返回空数组
 */
export function migrateDefaultAccounts(db: SqliteDriver, now: number): string[] {
  const changes: string[] = [];

  // 1. 电子钱包 → 微信
  const legacyWallets = db.all<{ uuid: string; ledger_uuid: string }>(
    `SELECT uuid, ledger_uuid FROM accounts
      WHERE type = 'ewallet' AND name = '电子钱包' AND deleted_at IS NULL`,
  );
  for (const wallet of legacyWallets) {
    // 同一账本里如果已经有「微信」，就只把旧的标记为已删除，避免出现两个微信
    const conflict = db.get<{ uuid: string }>(
      `SELECT uuid FROM accounts
        WHERE ledger_uuid = ? AND name = '微信' AND deleted_at IS NULL AND uuid != ?`,
      [wallet.ledger_uuid, wallet.uuid],
    );
    if (conflict !== null) {
      db.run(`UPDATE accounts SET deleted_at = ?, updated_at = ? WHERE uuid = ?`, [
        now,
        now,
        wallet.uuid,
      ]);
      changes.push('已有同名「微信」，旧「电子钱包」已归档');
    } else {
      db.run(`UPDATE accounts SET name = '微信', type = 'wechat', updated_at = ? WHERE uuid = ?`, [
        now,
        wallet.uuid,
      ]);
      changes.push('电子钱包 → 微信');
    }
  }

  // 2. 每个账本补一个支付宝（没有才补）
  const ledgers = db.all<{ uuid: string }>(
    `SELECT uuid FROM ledgers WHERE deleted_at IS NULL`,
  );
  for (const ledger of ledgers) {
    const exists = db.get<{ uuid: string }>(
      `SELECT uuid FROM accounts WHERE ledger_uuid = ? AND name = '支付宝' AND deleted_at IS NULL`,
      [ledger.uuid],
    );
    if (exists !== null) continue;

    const maxRow = db.get<{ max_order: number | null }>(
      `SELECT MAX(sort_order) AS max_order FROM accounts WHERE ledger_uuid = ?`,
      [ledger.uuid],
    );
    db.run(
      `INSERT INTO accounts (
         uuid, ledger_uuid, name, type, initial_balance, sort_order, updated_at, deleted_at
       ) VALUES (?, ?, '支付宝', 'alipay', 0, ?, ?, NULL)`,
      [genUuid(), ledger.uuid, (maxRow?.max_order ?? -1) + 1, now],
    );
    changes.push('新增「支付宝」');
  }

  return changes;
}

/**
 * 给本地成员补建可同步的资料行（迁移 v7）。
 *
 * 只补「还没有资料」的成员，绝不覆盖已有行：
 * 已有行可能是对端同步过来的更晚版本，覆盖它等于用本机的旧昵称把它挤掉。
 *
 * uuid 取成员 ID，与运行时写入保持同一口径，保证幂等——重复启动不会补出第二条。
 *
 * @returns 新建的资料条数
 */
export function backfillMemberProfiles(db: SqliteDriver, now: number): number {
  // 迁移绝不能让 App 起不来：库若缺 members 表（异常损坏或测试夹具），
  // 直接查会抛错并中断整次迁移。这里先探一下，缺表就跳过。
  const hasMembers = db.get<{ name: string }>(
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'members'`,
  );
  if (hasMembers === null) return 0;

  const members = db.all<{ id: string; nickname: string; avatar: string }>(
    `SELECT id, nickname, avatar FROM members`,
  );

  let inserted = 0;

  for (const member of members) {
    // 含墓碑一起查：已被删除的资料不应被迁移复活
    const existing = db.get<{ uuid: string }>(
      `SELECT uuid FROM member_profiles WHERE uuid = ?`,
      [member.id],
    );
    if (existing !== null) continue;

    db.run(
      `INSERT INTO member_profiles (
         uuid, member_id, nickname, avatar, updated_at, deleted_at
       ) VALUES (?, ?, ?, ?, ?, NULL)`,
      [member.id, member.id, member.nickname, member.avatar, now],
    );
    inserted += 1;
  }

  return inserted;
}
