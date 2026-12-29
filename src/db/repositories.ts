/**
 * 业务查询。
 *
 * 与同步存储的分工：
 *   - syncStore.ts  —— 给同步引擎用，读全部（含墓碑）、整行替换
 *   - 本文件        —— 给界面用，默认排除已删除记录，提供按账本/月份等维度的查询
 *
 * 余额、统计等计算**不在这里**做，那些是 domain 层的纯函数。
 * 这里只负责存取，不负责算——把计算和存取分开，才能对计算写单元测试。
 */

import type { SqliteDriver, SqlParam } from './driver';
import { SPECS } from './mappers';
import type { Member, MemberProfile } from '../domain/types';
import type { Account, Budget, Category, Goal, Ledger, Transaction } from '../domain/types';
import {
  memberIdentityCandidates,
  normalizeMemberAvatar,
  normalizeMemberNickname,
  type MemberIdentityCandidate,
} from '../domain/members';
import {
  buildFamilySplitAccount,
  derivePersonalSplitEntry,
  FAMILY_SPLIT_ENTRY_PREFIX,
  isValidSplitPayer,
  isValidSplitShares,
  mapSplitCategoriesToPersonal,
  serializeSplitShares,
} from '../domain/split';

function mapAll<T>(rows: Record<string, unknown>[], fromRow: (r: Record<string, unknown>) => T): T[] {
  return rows.map(fromRow);
}

export class Repositories {
  constructor(private readonly db: SqliteDriver) {}

  // ── 成员（本地，不同步）────────────────────────────────────────

  getMe(): Member | null {
    const row = this.db.get<Record<string, unknown>>(
      `SELECT * FROM members WHERE is_me = 1 LIMIT 1`,
    );
    if (row === null) return null;
    return {
      id: String(row['id']),
      nickname: String(row['nickname']),
      avatar: String(row['avatar'] ?? ''),
      isMe: true,
      createdAt: Number(row['created_at']),
    };
  }

  saveMe(member: Member): void {
    this.db.transaction(() => {
      this.db.run(`DELETE FROM members WHERE is_me = 1`);
      this.db.run(
        `INSERT INTO members (id, nickname, avatar, is_me, created_at) VALUES (?, ?, ?, 1, ?)`,
        [member.id, member.nickname, member.avatar, member.createdAt],
      );
    });
  }

  /**
   * 修改本机成员的昵称。
   *
   * 同一次事务里更新本地 members 和可同步的 member_profiles：
   *   - 成员 ID、头像、创建时间都保持不变，不会新建成员；
   *   - updatedAt 严格大于旧资料，确保下次同步能按 LWW 胜过旧名字；
   *   - 本机还没有资料行（例如异常恢复的旧库）时顺手补建，避免只改了本地一半。
   *
   * 昵称不合法或本机成员已变化时返回 null，不写任何数据。
   */
  renameMyMember(memberId: string, nickname: string, now: number): Member | null {
    const normalized = normalizeMemberNickname(nickname);
    if (normalized === null) return null;

    return this.db.transaction(() => {
      const me = this.getMe();
      if (me === null || me.id !== memberId) return null;

      const oldProfile = this.getMemberProfile(memberId);
      const updatedAt = Math.max(now, (oldProfile?.updatedAt ?? 0) + 1);
      const nextMember: Member = { ...me, nickname: normalized };

      this.saveMe(nextMember);
      this.saveMemberProfile({
        uuid: oldProfile?.uuid ?? memberId,
        updatedAt,
        deletedAt: null,
        memberId,
        nickname: normalized,
        avatar: oldProfile?.avatar || me.avatar || '🙂',
      });
      return nextMember;
    });
  }

  /**
   * 修改本机成员头像（预设 Emoji）。
   *
   * 与改名同一套安全口径：一个事务里同时改本地 `members` 与可同步的 `member_profiles`，
   * 保留成员 ID、昵称与创建时间；`updatedAt` 严格大于旧资料，确保 LWW 把新头像推给对端。
   * 头像不在预设池、目标不是当前本机成员时返回 null，不写任何数据。
   */
  updateMyAvatar(memberId: string, avatar: string, now: number): Member | null {
    const normalized = normalizeMemberAvatar(avatar);
    if (normalized === null) return null;

    return this.db.transaction(() => {
      const me = this.getMe();
      if (me === null || me.id !== memberId) return null;

      const oldProfile = this.getMemberProfile(memberId);
      const updatedAt = Math.max(now, (oldProfile?.updatedAt ?? 0) + 1);
      const nextMember: Member = { ...me, avatar: normalized };

      this.saveMe(nextMember);
      this.saveMemberProfile({
        uuid: oldProfile?.uuid ?? memberId,
        updatedAt,
        deletedAt: null,
        memberId,
        nickname: me.nickname,
        avatar: normalized,
      });
      return nextMember;
    });
  }

  /**
   * 本机可以切换到的已有成员：云同步拉回来的成员资料，或旧账本归属人。
   *
   * 当前正在使用的成员排除在外。这里只读，不会创建新账号或修改数据。
   */
  listSwitchableMembers(): MemberIdentityCandidate[] {
    return memberIdentityCandidates(
      this.listMemberProfiles(),
      this.listLedgers(),
      this.getMe(),
    );
  }

  /**
   * 把这台手机当前使用的成员切到已有的另一个成员。
   *
   * 只替换本地 members 表中的「当前是谁」，历史账目、成员资料和账本都不动：
   *   - 目标必须能从本机成员资料或仍存在的个人账本归属里找到；
   *   - 目标就是当前成员、成员 ID 为空或不存在时返回 null，不写任何数据；
   *   - 之后新记的账会用目标成员 ID；随时可以再切回来。
   */
  switchMyMember(memberId: string, now: number): Member | null {
    if (memberId === '') return null;

    return this.db.transaction(() => {
      const me = this.getMe();
      if (me !== null && me.id === memberId) return null;

      const target = this.listSwitchableMembers().find((item) => item.memberId === memberId);
      if (target === undefined) return null;

      const nextMember: Member = {
        id: target.memberId,
        nickname: target.nickname,
        avatar: target.avatar,
        isMe: true,
        createdAt: now,
      };
      this.saveMe(nextMember);
      return nextMember;
    });
  }

  /**
   * 清理一个误建的临时成员：软删除其成员资料和名下个人账本。
   *
   * 只处理非当前成员；只清理 personal 账本以及账本内的
   * 账户、分类、交易、目标、预算。家庭账本和其他成员的数据一律不动，
   * 对方在这个成员名下记过的家庭账目也保留（昵称会回退为成员标识）。
   * 所有墓碑的 updatedAt 都严格大于旧值，下一次同步会把这些删除带给其他设备。
   */
  removeMemberIdentity(memberId: string, now: number): boolean {
    if (memberId === '') return false;

    return this.db.transaction(() => {
      const me = this.getMe();
      if (me !== null && me.id === memberId) return false;

      const profiles = this.db.all<{ uuid: string; updated_at: number }>(
        `SELECT uuid, updated_at FROM member_profiles
         WHERE member_id = ? AND deleted_at IS NULL`,
        [memberId],
      );
      const personalLedgers = this.db.all<{ uuid: string; updated_at: number }>(
        `SELECT uuid, updated_at FROM ledgers
         WHERE type = 'personal' AND owner_member_id = ? AND deleted_at IS NULL`,
        [memberId],
      );
      if (profiles.length === 0 && personalLedgers.length === 0) return false;

      let stamp = now;
      for (const row of [...profiles, ...personalLedgers]) {
        const old = Number(row.updated_at);
        if (Number.isFinite(old) && old >= stamp) stamp = old + 1;
      }
      // 账本本身没改动过，里面的账目/账户却可能比账本和资料更新（例如刚播种）。
      // 墓碑时间必须严格晚于每一个将被软删除的行，否则 LWW 可能把旧数据留下。
      for (const ledger of personalLedgers) {
        for (const table of ['accounts', 'categories', 'transactions', 'goals', 'budgets']) {
          const maxRow = this.db.get<{ max_updated: number | null }>(
            `SELECT MAX(updated_at) AS max_updated FROM ${table}
             WHERE ledger_uuid = ? AND deleted_at IS NULL`,
            [ledger.uuid],
          );
          const old = Number(maxRow?.max_updated ?? 0);
          if (Number.isFinite(old) && old >= stamp) stamp = old + 1;
        }
      }

      // 这些表都通过 ledger_uuid 归属到个人账本；只更新仍未删除的行，
      // 保留已有墓碑更晚的版本，避免误把对端刚记下的账复活。
      for (const ledger of personalLedgers) {
        for (const table of ['accounts', 'categories', 'transactions', 'goals', 'budgets']) {
          this.db.run(
            `UPDATE ${table} SET deleted_at = ?, updated_at = ?
             WHERE ledger_uuid = ? AND deleted_at IS NULL`,
            [stamp, stamp, ledger.uuid],
          );
        }
        this.db.run(
          `UPDATE ledgers SET deleted_at = ?, updated_at = ?
           WHERE uuid = ? AND deleted_at IS NULL`,
          [stamp, stamp, ledger.uuid],
        );
      }
      this.db.run(
        `UPDATE member_profiles SET deleted_at = ?, updated_at = ?
         WHERE member_id = ? AND deleted_at IS NULL`,
        [stamp, stamp, memberId],
      );
      return true;
    });
  }

  // ── 成员资料（可同步）──────────────────────────────────────────

  /** 全部成员资料（含对端同步过来的），用于把成员 ID 换成名字 */
  listMemberProfiles(): MemberProfile[] {
    const rows = this.db.all<Record<string, unknown>>(
      `SELECT * FROM member_profiles WHERE deleted_at IS NULL ORDER BY uuid`,
    );
    return mapAll(rows, SPECS.memberProfiles.fromRow);
  }

  getMemberProfile(memberId: string): MemberProfile | null {
    const row = this.db.get<Record<string, unknown>>(
      `SELECT * FROM member_profiles WHERE member_id = ? AND deleted_at IS NULL LIMIT 1`,
      [memberId],
    );
    return row === null ? null : SPECS.memberProfiles.fromRow(row);
  }

  /**
   * 保存成员资料。
   *
   * 调用方负责带上正确的 updatedAt：改名必须让时间前进，
   * 否则 LWW 会判本机版本更旧，对端的修改就推不上去。
   */
  saveMemberProfile(profile: MemberProfile): void {
    this.db.run(
      `INSERT INTO member_profiles (uuid, member_id, nickname, avatar, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(uuid) DO UPDATE SET
         member_id = excluded.member_id, nickname = excluded.nickname,
         avatar = excluded.avatar,
         updated_at = excluded.updated_at, deleted_at = excluded.deleted_at`,
      [
        profile.uuid,
        profile.memberId,
        profile.nickname,
        profile.avatar,
        profile.updatedAt,
        profile.deletedAt,
      ],
    );
  }

  // ── 账本 ──────────────────────────────────────────────────────

  listLedgers(): Ledger[] {
    const rows = this.db.all<Record<string, unknown>>(
      `SELECT * FROM ledgers WHERE deleted_at IS NULL ORDER BY type DESC, name`,
    );
    return mapAll(rows, SPECS.ledgers.fromRow);
  }

  getLedger(uuid: string): Ledger | null {
    const row = this.db.get<Record<string, unknown>>(
      `SELECT * FROM ledgers WHERE uuid = ? AND deleted_at IS NULL`,
      [uuid],
    );
    return row === null ? null : (SPECS.ledgers.fromRow(row) as Ledger);
  }

  saveLedger(ledger: Ledger): void {
    this.db.run(
      `INSERT INTO ledgers (uuid, type, owner_member_id, name, currency, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(uuid) DO UPDATE SET
         type = excluded.type, owner_member_id = excluded.owner_member_id,
         name = excluded.name, currency = excluded.currency,
         updated_at = excluded.updated_at, deleted_at = excluded.deleted_at`,
      [
        ledger.uuid,
        ledger.type,
        ledger.ownerMemberId,
        ledger.name,
        ledger.currency,
        ledger.updatedAt,
        ledger.deletedAt,
      ],
    );
  }

  // ── 账户 ──────────────────────────────────────────────────────

  listAccounts(ledgerUuid: string): Account[] {
    const rows = this.db.all<Record<string, unknown>>(
      `SELECT * FROM accounts
       WHERE ledger_uuid = ? AND deleted_at IS NULL
       ORDER BY sort_order, uuid`,
      [ledgerUuid],
    );
    const accounts = mapAll(rows, SPECS.accounts.fromRow);
    const ledger = this.getLedger(ledgerUuid);
    if (
      ledger?.type === 'personal' &&
      ledger.ownerMemberId !== null &&
      this.listPersonalSplitEntries(ledgerUuid, ledger.ownerMemberId).length > 0
    ) {
      // 虚拟负债账户只在读取时出现：不落库，因此不会同步到对方手机，
      // 也不会因为源交易删除而在数据库里留下需要清理的记录。
      accounts.push(buildFamilySplitAccount(ledgerUuid));
    }
    return accounts;
  }

  saveAccount(account: Account): void {
    this.db.run(
      `INSERT INTO accounts (uuid, ledger_uuid, name, type, initial_balance, sort_order, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(uuid) DO UPDATE SET
         ledger_uuid = excluded.ledger_uuid, name = excluded.name, type = excluded.type,
         initial_balance = excluded.initial_balance, sort_order = excluded.sort_order,
         updated_at = excluded.updated_at, deleted_at = excluded.deleted_at`,
      [
        account.uuid,
        account.ledgerUuid,
        account.name,
        account.type,
        account.initialBalance,
        account.sortOrder,
        account.updatedAt,
        account.deletedAt,
      ],
    );
  }

  /**
   * 软删除账户。
   *
   * 物理删除会让同步对端把「删除」当成「从未存在」重新插回来；
   * 而且已记的交易仍然引用这个 uuid，物理删除后明细页只能显示「账户」。
   * 软删除保留记录，界面上按 deleted_at 过滤即可。
   */
  softDeleteAccount(uuid: string, now: number): void {
    this.db.run(`UPDATE accounts SET deleted_at = ?, updated_at = ? WHERE uuid = ?`, [
      now,
      now,
      uuid,
    ]);
  }

  /** 引用某账户的未删除交易笔数（作为付款方或转账目标），删除账户前用来提示用户 */
  countTransactionsForAccount(uuid: string): number {
    const row = this.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM transactions
        WHERE deleted_at IS NULL AND (account_uuid = ? OR to_account_uuid = ?)`,
      [uuid, uuid],
    );
    return row === null ? 0 : row.n;
  }

  // ── 分类 ──────────────────────────────────────────────────────

  listCategories(ledgerUuid: string): Category[] {
    const rows = this.db.all<Record<string, unknown>>(
      `SELECT * FROM categories
       WHERE ledger_uuid = ? AND deleted_at IS NULL
       ORDER BY sort_order, uuid`,
      [ledgerUuid],
    );
    return mapAll(rows, SPECS.categories.fromRow);
  }

  /** 含已删除分类：家庭源交易即使引用了刚被删除的分类，仍可按名字找到个人账本里的对应分类 */
  private listAllCategories(ledgerUuid: string): Category[] {
    const rows = this.db.all<Record<string, unknown>>(
      `SELECT * FROM categories WHERE ledger_uuid = ? ORDER BY sort_order, uuid`,
      [ledgerUuid],
    );
    return mapAll(rows, SPECS.categories.fromRow);
  }

  saveCategory(category: Category): void {
    this.db.run(
      `INSERT INTO categories (uuid, ledger_uuid, parent_uuid, name, kind, icon, color, sort_order, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(uuid) DO UPDATE SET
         ledger_uuid = excluded.ledger_uuid, parent_uuid = excluded.parent_uuid,
         name = excluded.name, kind = excluded.kind, icon = excluded.icon,
         color = excluded.color, sort_order = excluded.sort_order,
         updated_at = excluded.updated_at, deleted_at = excluded.deleted_at`,
      [
        category.uuid,
        category.ledgerUuid,
        category.parentUuid,
        category.name,
        category.kind,
        category.icon,
        category.color,
        category.sortOrder,
        category.updatedAt,
        category.deletedAt,
      ],
    );
  }

  // ── 交易 ──────────────────────────────────────────────────────

  listTransactions(ledgerUuid: string): Transaction[] {
    const rows = this.db.all<Record<string, unknown>>(
      `SELECT * FROM transactions
       WHERE ledger_uuid = ? AND deleted_at IS NULL
       ORDER BY occurred_on DESC, created_at DESC`,
      [ledgerUuid],
    );
    const own = mapAll(rows, SPECS.transactions.fromRow);
    const ledger = this.getLedger(ledgerUuid);
    if (ledger?.type !== 'personal' || ledger.ownerMemberId === null) return own;

    // 个人账本的分摊记录是派生视图：家庭账本里的源支出仍是唯一真相。
    return [...own, ...this.listPersonalSplitEntries(ledgerUuid, ledger.ownerMemberId)].sort(
      (a, b) => b.occurredOn.localeCompare(a.occurredOn) || b.createdAt - a.createdAt,
    );
  }

  /** 某个月份的交易，用于统计页 */
  listTransactionsInMonth(ledgerUuid: string, month: string): Transaction[] {
    // 走 listTransactions，保证个人账本里的家庭分摊份额也进入月度统计。
    return this.listTransactions(ledgerUuid).filter((tx) => tx.occurredOn.slice(0, 7) === month);
  }

  getTransaction(uuid: string): Transaction | null {
    // 派生条目不能被编辑/删除，按 uuid 也查不到一条可写回的源记录。
    if (uuid.startsWith(FAMILY_SPLIT_ENTRY_PREFIX)) return null;
    const row = this.db.get<Record<string, unknown>>(
      `SELECT * FROM transactions WHERE uuid = ?`,
      [uuid],
    );
    return row === null ? null : (SPECS.transactions.fromRow(row) as Transaction);
  }

  saveTransaction(tx: Transaction): void {
    if (tx.uuid.startsWith(FAMILY_SPLIT_ENTRY_PREFIX) || tx.derivedFromTransactionUuid != null) {
      throw new Error('家庭分摊条目是派生记录，不能直接保存；请修改家庭账本的源支出');
    }

    let splitShares: NonNullable<Transaction['splitShares']> | null = null;
    if (Array.isArray(tx.splitShares) && tx.splitShares.length > 0) {
      if (
        tx.type !== 'expense' ||
        !isValidSplitShares(tx.amount, tx.splitShares) ||
        !isValidSplitPayer(tx.splitShares, tx.paidByMemberId)
      ) {
        throw new Error('家庭分摊数据无效：份额必须为非负整数分且合计等于总额，并指定付款人');
      }
      splitShares = tx.splitShares.map((share) => ({ memberId: share.memberId, amount: share.amount }));
    }
    const paidByMemberId = splitShares === null ? null : (tx.paidByMemberId ?? null);

    this.db.run(
      `INSERT INTO transactions (
         uuid, ledger_uuid, account_uuid, to_account_uuid, category_uuid, sub_category_uuid,
         type, amount, occurred_on, note, created_by, updated_by,
         created_at, updated_at, deleted_at, paid_by_member_id, split_shares
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(uuid) DO UPDATE SET
         ledger_uuid = excluded.ledger_uuid, account_uuid = excluded.account_uuid,
         to_account_uuid = excluded.to_account_uuid, category_uuid = excluded.category_uuid,
         sub_category_uuid = excluded.sub_category_uuid,
         type = excluded.type, amount = excluded.amount, occurred_on = excluded.occurred_on,
         note = excluded.note, updated_by = excluded.updated_by,
         updated_at = excluded.updated_at, deleted_at = excluded.deleted_at,
         paid_by_member_id = excluded.paid_by_member_id,
         split_shares = excluded.split_shares`,
      [
        tx.uuid,
        tx.ledgerUuid,
        tx.accountUuid,
        tx.toAccountUuid,
        tx.categoryUuid,
        tx.subCategoryUuid,
        tx.type,
        tx.amount,
        tx.occurredOn,
        tx.note,
        tx.createdBy,
        tx.updatedBy,
        tx.createdAt,
        tx.updatedAt,
        tx.deletedAt,
        paidByMemberId,
        serializeSplitShares(splitShares),
      ],
    );
  }

  /** 软删除：只置墓碑，不物理删。物理删除会让对端把这条当成「从未存在」重新插入。 */
  softDeleteTransaction(uuid: string, now: number, updatedBy: string): void {
    // 派生份额随源交易自动消失，不能作为独立记录置墓碑（否则会失去“派生”语义）。
    if (uuid.startsWith(FAMILY_SPLIT_ENTRY_PREFIX)) return;
    this.db.run(
      `UPDATE transactions SET deleted_at = ?, updated_at = ?, updated_by = ? WHERE uuid = ?`,
      [now, now, updatedBy, uuid],
    );
  }

  // ── 目标 ──────────────────────────────────────────────────────

  listGoals(ledgerUuid: string): Goal[] {
    const rows = this.db.all<Record<string, unknown>>(
      `SELECT * FROM goals
       WHERE ledger_uuid = ? AND deleted_at IS NULL
       ORDER BY updated_at DESC`,
      [ledgerUuid],
    );
    return mapAll(rows, SPECS.goals.fromRow);
  }

  saveGoal(goal: Goal): void {
    this.db.run(
      `INSERT INTO goals (uuid, ledger_uuid, name, target_amount, current_amount, deadline, status, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(uuid) DO UPDATE SET
         ledger_uuid = excluded.ledger_uuid, name = excluded.name,
         target_amount = excluded.target_amount, current_amount = excluded.current_amount,
         deadline = excluded.deadline, status = excluded.status,
         updated_at = excluded.updated_at, deleted_at = excluded.deleted_at`,
      [
        goal.uuid,
        goal.ledgerUuid,
        goal.name,
        goal.targetAmount,
        goal.currentAmount,
        goal.deadline,
        goal.status,
        goal.updatedAt,
        goal.deletedAt,
      ],
    );
  }

  /**
   * 软删除目标。
   *
   * 和交易、账户一样只落墓碑，不物理删除：物理删除会让同步对端把这条
   * 当成「从未存在」，下一次合并又把它原样插回来。
   */
  softDeleteGoal(uuid: string, now: number): void {
    this.db.run(`UPDATE goals SET deleted_at = ?, updated_at = ? WHERE uuid = ?`, [
      now,
      now,
      uuid,
    ]);
  }

  // ── 预算 ──────────────────────────────────────────────────────

  /** 账本预算；没设过返回 null */
  getBudget(ledgerUuid: string): Budget | null {
    const row = this.db.get<Record<string, unknown>>(
      `SELECT * FROM budgets WHERE ledger_uuid = ? AND deleted_at IS NULL LIMIT 1`,
      [ledgerUuid],
    );
    return row === null ? null : (SPECS.budgets.fromRow(row) as Budget);
  }

  /**
   * 保存预算。
   *
   * 调用方负责复用同一账本已有的 uuid：换 uuid 会让同步对端多出一条预算，
   * 两台手机各显示各的。金额 0 表示「未设置」。
   */
  saveBudget(budget: Budget): void {
    this.db.run(
      `INSERT INTO budgets (uuid, ledger_uuid, daily_amount, monthly_amount, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(uuid) DO UPDATE SET
         ledger_uuid = excluded.ledger_uuid, daily_amount = excluded.daily_amount,
         monthly_amount = excluded.monthly_amount,
         updated_at = excluded.updated_at, deleted_at = excluded.deleted_at`,
      [
        budget.uuid,
        budget.ledgerUuid,
        budget.dailyAmount,
        budget.monthlyAmount,
        budget.updatedAt,
        budget.deletedAt,
      ],
    );
  }

  // ── 初始化 ────────────────────────────────────────────────────

  /**
   * 首次启动的种子数据：个人账本 + 默认分类 + 默认账户。
   * 幂等：已有账本时直接返回，不重复播种。
   */
  seedIfEmpty(params: {
    memberId: string;
    ledgerUuid: string;
    ledgerName: string;
    categories: readonly Omit<Category, 'ledgerUuid' | 'updatedAt' | 'deletedAt'>[];
    accounts: readonly Omit<Account, 'ledgerUuid' | 'updatedAt' | 'deletedAt'>[];
    now: number;
  }): boolean {
    if (this.listLedgers().length > 0) return false;

    this.db.transaction(() => {
      this.saveLedger({
        uuid: params.ledgerUuid,
        updatedAt: params.now,
        deletedAt: null,
        type: 'personal',
        ownerMemberId: params.memberId,
        name: params.ledgerName,
        currency: 'CNY',
      });

      for (const c of params.categories) {
        this.saveCategory({
          ...c,
          ledgerUuid: params.ledgerUuid,
          updatedAt: params.now,
          deletedAt: null,
        });
      }

      for (const a of params.accounts) {
        this.saveAccount({
          ...a,
          ledgerUuid: params.ledgerUuid,
          updatedAt: params.now,
          deletedAt: null,
        });
      }
    });

    return true;
  }

  /**
   * 创建家庭账本，并播种默认分类与账户。
   *
   * 与 `seedIfEmpty` 的区别：那个是「首次启动才播种」（已有账本就跳过），
   * 这个是「用户明确要新建一个家庭账本」，所以**不因已有账本而跳过**。
   *
   * 但仍然**幂等**：已有家庭账本时直接返回它，绝不创建第二个——
   * 两个家庭账本会让两人各记各的，比没有家庭账本更糟。
   *
   * 整个过程一个事务：账本、分类、账户要么全成功，要么全回滚。
   * 播种一半的账本是无法记账的（子标签必选，缺分类就卡住）。
   *
   * @returns 新建的账本；已有家庭账本时返回已存在的那一个
   */
  createFamilyLedger(params: {
    memberId: string;
    ledgerUuid: string;
    ledgerName: string;
    categories: readonly Omit<Category, 'ledgerUuid' | 'updatedAt' | 'deletedAt'>[];
    accounts: readonly Omit<Account, 'ledgerUuid' | 'updatedAt' | 'deletedAt'>[];
    now: number;
  }): { ledger: Ledger; created: boolean } {
    const existing = this.listLedgers().find((l) => l.type === 'family');
    if (existing !== undefined) return { ledger: existing, created: false };

    const ledger: Ledger = {
      uuid: params.ledgerUuid,
      updatedAt: params.now,
      deletedAt: null,
      type: 'family',
      // 家庭账本没有「所有者」：两人平等共用
      ownerMemberId: null,
      name: params.ledgerName,
      currency: 'CNY',
    };

    this.db.transaction(() => {
      this.saveLedger(ledger);

      for (const c of params.categories) {
        this.saveCategory({
          ...c,
          ledgerUuid: params.ledgerUuid,
          updatedAt: params.now,
          deletedAt: null,
        });
      }

      for (const a of params.accounts) {
        this.saveAccount({
          ...a,
          ledgerUuid: params.ledgerUuid,
          updatedAt: params.now,
          deletedAt: null,
        });
      }
    });

    return { ledger, created: true };
  }

  /** 统计记录数，用于调试与验收抽查 */
  countTransactions(ledgerUuid: string): number {
    return this.listTransactions(ledgerUuid).length;
  }

  /**
   * 某成员在个人账本里能看到的家庭分摊份额。
   *
   * 只读家庭账本里未删除的源支出；源交易删除后这里自然查不到，
   * 个人账本无需任何级联操作。份额总和/格式校验在派生函数里完成。
   */
  private listPersonalSplitEntries(ledgerUuid: string, ownerMemberId: string): Transaction[] {
    const rows = this.db.all<Record<string, unknown>>(
      `SELECT t.* FROM transactions t
       JOIN ledgers l ON l.uuid = t.ledger_uuid
       WHERE l.type = 'family' AND l.deleted_at IS NULL
         AND t.deleted_at IS NULL AND t.type = 'expense' AND t.split_shares IS NOT NULL`,
    );
    const sources = mapAll(rows, SPECS.transactions.fromRow);
    const personalCategories = this.listCategories(ledgerUuid);
    const familyCategoryCache = new Map<string, Category[]>();
    const derived: Transaction[] = [];
    for (const source of sources) {
      let familyCategories = familyCategoryCache.get(source.ledgerUuid);
      if (familyCategories === undefined) {
        familyCategories = this.listAllCategories(source.ledgerUuid);
        familyCategoryCache.set(source.ledgerUuid, familyCategories);
      }
      const categoryMapping = mapSplitCategoriesToPersonal(
        source.categoryUuid,
        source.subCategoryUuid,
        familyCategories,
        personalCategories,
      );
      const entry = derivePersonalSplitEntry(source, ledgerUuid, ownerMemberId, categoryMapping);
      if (entry !== null) derived.push(entry);
    }
    return derived;
  }
}

export type { SqlParam };
