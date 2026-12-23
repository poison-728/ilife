/**
 * 表结构与迁移。
 *
 * 设计要点：
 *   - 所有业务表统一带 uuid / updated_at / deleted_at，这是同步契约
 *   - 金额一律 INTEGER（分），绝不用 REAL
 *   - 软删除：不物理删除，靠 deleted_at 墓碑同步
 *   - CHECK 约束把非法值挡在库外，不依赖应用层自觉
 *
 * 迁移策略：按版本号顺序执行，已执行的跳过。
 * 改表结构必须新增一个迁移，不要改已有迁移——已装机的用户跑不到旧版本。
 */

import type { SqliteDriver } from './driver';
import { backfillMemberProfiles, backfillSubCategories, migrateDefaultAccounts } from './backfill';

/** 当前 schema 版本。新增迁移时 +1。 */
export const SCHEMA_VERSION = 8;

interface Migration {
  version: number;
  name: string;
  /** 纯 SQL 迁移。数据补齐这类需要判断逻辑的迁移用 run，两者二选一。 */
  sql?: string;
  /** 需要应用层判断的迁移（生成 uuid、按名字匹配预设等） */
  run?: (db: SqliteDriver, now: number) => void;
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: '初始表结构',
    sql: `
      CREATE TABLE IF NOT EXISTS members (
        id          TEXT PRIMARY KEY,
        nickname    TEXT NOT NULL,
        avatar      TEXT NOT NULL DEFAULT '',
        is_me       INTEGER NOT NULL DEFAULT 0 CHECK (is_me IN (0, 1)),
        created_at  INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ledgers (
        uuid            TEXT PRIMARY KEY,
        type            TEXT NOT NULL CHECK (type IN ('personal', 'family')),
        owner_member_id TEXT,
        name            TEXT NOT NULL,
        currency        TEXT NOT NULL DEFAULT 'CNY',
        updated_at      INTEGER NOT NULL,
        deleted_at      INTEGER
      );

      CREATE TABLE IF NOT EXISTS accounts (
        uuid            TEXT PRIMARY KEY,
        ledger_uuid     TEXT NOT NULL,
        name            TEXT NOT NULL,
        type            TEXT NOT NULL,
        initial_balance INTEGER NOT NULL DEFAULT 0,
        sort_order      INTEGER NOT NULL DEFAULT 0,
        updated_at      INTEGER NOT NULL,
        deleted_at      INTEGER
      );

      CREATE TABLE IF NOT EXISTS categories (
        uuid        TEXT PRIMARY KEY,
        ledger_uuid TEXT NOT NULL,
        parent_uuid TEXT,
        name        TEXT NOT NULL,
        kind        TEXT NOT NULL CHECK (kind IN ('expense', 'income')),
        icon        TEXT NOT NULL DEFAULT '',
        color       TEXT NOT NULL DEFAULT '',
        sort_order  INTEGER NOT NULL DEFAULT 0,
        updated_at  INTEGER NOT NULL,
        deleted_at  INTEGER
      );

      CREATE TABLE IF NOT EXISTS transactions (
        uuid            TEXT PRIMARY KEY,
        ledger_uuid     TEXT NOT NULL,
        account_uuid    TEXT NOT NULL,
        to_account_uuid TEXT,
        category_uuid   TEXT,
        type            TEXT NOT NULL CHECK (type IN ('expense', 'income', 'transfer')),
        amount          INTEGER NOT NULL CHECK (amount > 0),
        occurred_on     TEXT NOT NULL,
        note            TEXT NOT NULL DEFAULT '',
        created_by      TEXT NOT NULL,
        updated_by      TEXT NOT NULL,
        created_at      INTEGER NOT NULL,
        updated_at      INTEGER NOT NULL,
        deleted_at      INTEGER
      );

      CREATE TABLE IF NOT EXISTS goals (
        uuid           TEXT PRIMARY KEY,
        ledger_uuid    TEXT NOT NULL,
        name           TEXT NOT NULL,
        target_amount  INTEGER NOT NULL CHECK (target_amount > 0),
        current_amount INTEGER NOT NULL DEFAULT 0,
        deadline       TEXT,
        status         TEXT NOT NULL DEFAULT 'active'
                       CHECK (status IN ('active', 'done', 'archived')),
        updated_at     INTEGER NOT NULL,
        deleted_at     INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_tx_ledger_date
        ON transactions(ledger_uuid, occurred_on);
      CREATE INDEX IF NOT EXISTS idx_tx_ledger_creator
        ON transactions(ledger_uuid, created_by);
      CREATE INDEX IF NOT EXISTS idx_tx_ledger_category
        ON transactions(ledger_uuid, category_uuid);
      CREATE INDEX IF NOT EXISTS idx_accounts_ledger
        ON accounts(ledger_uuid);
      CREATE INDEX IF NOT EXISTS idx_categories_ledger
        ON categories(ledger_uuid, parent_uuid);
      CREATE INDEX IF NOT EXISTS idx_goals_ledger
        ON goals(ledger_uuid);
    `,
  },
  {
    version: 2,
    name: '交易增加子分类',
    sql: `
      -- 子分类是「更详细的标签」，与主分类并列存放在交易上。
      -- 不采用「只存子分类、父分类靠 parent_uuid 推导」的做法：
      -- 那样一旦子分类改归属，历史数据的统计口径会跟着变。
      ALTER TABLE transactions ADD COLUMN sub_category_uuid TEXT;

      CREATE INDEX IF NOT EXISTS idx_tx_ledger_subcategory
        ON transactions(ledger_uuid, sub_category_uuid);
    `,
  },
  {
    version: 3,
    name: '补齐子分类预设与默认账户',
    run: (db, now) => {
      // v2 只给交易表加了列，没有给「已经播种过的分类」补建子分类。
      // 存量用户升级后子分类是空的，记账页因此不显示细分行——这里补上。
      backfillSubCategories(db, now);
      // 默认账户从「现金/银行卡/电子钱包」改为「现金/微信/支付宝」。
      // 旧「电子钱包」就地改名为微信（uuid 不变，已有交易照常指向它）。
      migrateDefaultAccounts(db, now);
    },
  },
  {
    version: 4,
    name: '兜底分类补子标签',
    run: (db, now) => {
      // 记账流程改为「子标签必选」后，「其他」这类原本没有子分类预设的
      // 兜底分类会让用户卡在第二步。这里再跑一次补齐——
      // backfillSubCategories 对已存在的子分类是幂等的，不会重复添加，
      // 也不会复活用户删除过的（按墓碑判断）。
      backfillSubCategories(db, now);
    },
  },
  {
    version: 5,
    name: '同步的 ETag 缓存与本地同步状态',
    sql: `
      -- 记录「这份远端文件上次下载并合并完成时的 ETag」。
      -- 刻意放在库里而不是别处：本地数据被清空/恢复时缓存必须一并失效，
      -- 否则会把「还没合并过」误判成「已合并过」，把远端数据漏在门外。
      CREATE TABLE IF NOT EXISTS sync_etag_cache (
        path TEXT PRIMARY KEY,
        etag TEXT NOT NULL
      );

      -- 同步的本地状态（上次成功同步时间等），同样随库同生共死
      CREATE TABLE IF NOT EXISTS sync_meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `,
  },
  {
    version: 6,
    name: '账本预算',
    sql: `
      -- 每个账本一条预算；金额是整数「分」，0 表示未设置。
      -- 带 uuid / updated_at / deleted_at，所以它和账目一样能同步给对端，
      -- 两台手机看到的超支提示才一致。
      CREATE TABLE IF NOT EXISTS budgets (
        uuid           TEXT PRIMARY KEY,
        ledger_uuid    TEXT NOT NULL,
        daily_amount   INTEGER NOT NULL DEFAULT 0,
        monthly_amount INTEGER NOT NULL DEFAULT 0,
        updated_at     INTEGER NOT NULL,
        deleted_at     INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_budgets_ledger
        ON budgets(ledger_uuid);
    `,
  },
  {
    version: 7,
    name: '成员资料（可同步）',
    sql: `
      -- 此前成员只存在本地 members 表里，不参与同步：对端的账目到了本机
      -- 只剩一串成员 ID，CSV 导出与成员对比都认不出是谁记的。
      -- 这张表把「成员 ID → 昵称/头像」变成可同步实体。
      --
      -- uuid 直接取成员 ID：主键即保证「一人一条」，两台设备各自生成也不会撞出两条。
      CREATE TABLE IF NOT EXISTS member_profiles (
        uuid       TEXT PRIMARY KEY,
        member_id  TEXT NOT NULL,
        nickname   TEXT NOT NULL,
        avatar     TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL,
        deleted_at INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_member_profiles_member
        ON member_profiles(member_id);
    `,
    run: (db, now) => {
      // 存量用户：本机成员也要有资料，否则本机推给对端时仍然没有名字
      backfillMemberProfiles(db, now);
    },
  },
  {
    version: 8,
    name: '家庭支出分摊',
    run: (db) => {
      // 家庭账本源交易上的 AA 信息；旧数据和未分摊支出保持 NULL。
      // paid_by_member_id：谁实际付的钱，与 created_by（记账人）无关。
      // split_shares：JSON 数组 [{ memberId, amount }]，金额是整数分且合计等于 amount。
      // 个人账本里的分摊记录由读取时按份额派生，不写入这张表，避免同步重复。
      //
      // 逐列检查后再添加：历史升级测试会先把最新库回拨版本号再重跑迁移，
      // 幂等的补列也能修复曾经中途落下一列的旧包，不会因 duplicate column 卡住启动。
      const columns = new Set(
        db.all<{ name: string }>('PRAGMA table_info(transactions)').map((row) => row.name),
      );
      if (!columns.has('paid_by_member_id')) {
        db.exec('ALTER TABLE transactions ADD COLUMN paid_by_member_id TEXT;');
      }
      if (!columns.has('split_shares')) {
        db.exec('ALTER TABLE transactions ADD COLUMN split_shares TEXT;');
      }
    },
  },
];

/** 应用所有未执行的迁移，返回最终版本号 */
export function migrate(db: SqliteDriver): number {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_meta (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  const row = db.get<{ value: string }>(
    `SELECT value FROM schema_meta WHERE key = 'version'`,
  );
  const current = row === null ? 0 : Number(row.value);

  const pending = MIGRATIONS.filter((m) => m.version > current).sort(
    (a, b) => a.version - b.version,
  );

  for (const migration of pending) {
    // 每个迁移单独一个事务：失败时该迁移整体回滚，不会留下半截表
    db.transaction(() => {
      if (migration.sql !== undefined) {
        db.exec(migration.sql);
      }
      if (migration.run !== undefined) {
        migration.run(db, Date.now());
      }
      db.run(
        `INSERT INTO schema_meta (key, value) VALUES ('version', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [String(migration.version)],
      );
    });
  }

  return pending.length === 0 ? current : pending[pending.length - 1]!.version;
}
