/**
 * 定期备份提醒的纯计算规则。
 *
 * 只提醒，不自动导出，也不依赖系统推送或后台任务：
 * 安卓未开推送权限时同样有效，重新打开 App 或回到前台时按本机时间判断。
 * 偏好与时间记录存 `sync_meta`，属于本机状态，不同步、不进 JSON 备份。
 */

export const BACKUP_REMINDER_INTERVALS = [0, 7, 14, 30] as const;
export type BackupReminderIntervalDays = (typeof BACKUP_REMINDER_INTERVALS)[number];

/** 默认每 7 天提醒一次；首次启用给一个周期的宽限，避免刚装完就催。 */
export const DEFAULT_BACKUP_REMINDER_DAYS: BackupReminderIntervalDays = 7;
/** 「稍后提醒」默认推迟 3 天。 */
export const BACKUP_REMINDER_SNOOZE_DAYS = 3;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface BackupReminderState {
  /** 提醒间隔天数；0 表示关闭 */
  intervalDays: BackupReminderIntervalDays;
  /** 当前提醒周期的计时起点（上次完整备份导出时间，或首次启用时间） */
  baselineAt: number;
  /** 最近一次通过 JSON 完整备份导出的时间；CSV 导出不更新它 */
  lastExportedAt: number | null;
  /** 「稍后提醒」截止时间；过期后自动失效 */
  snoozedUntil: number | null;
}

export interface BackupReminderStatus {
  enabled: boolean;
  due: boolean;
  snoozed: boolean;
  /** 关闭提醒时为 null；稍后提醒期间取自然到期与暂缓截止中的较晚者 */
  nextDueAt: number | null;
  /** 自计时起点经过的整天数（不足一天按 0） */
  elapsedDays: number;
}

function cleanTimestamp(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

export function isBackupReminderIntervalDays(value: unknown): value is BackupReminderIntervalDays {
  return BACKUP_REMINDER_INTERVALS.some((option) => option === value);
}

export function createDefaultBackupReminderState(
  now: number,
  initialBaselineAt?: number,
): BackupReminderState {
  const safeNow = cleanTimestamp(now) ?? 0;
  return {
    intervalDays: DEFAULT_BACKUP_REMINDER_DAYS,
    baselineAt: cleanTimestamp(initialBaselineAt) ?? safeNow,
    lastExportedAt: null,
    snoozedUntil: null,
  };
}

/** 解析本地存储值；损坏或字段非法时逐项回退，绝不抛错影响启动。 */
export function parseBackupReminderState(
  raw: string | null | undefined,
  now: number,
  initialBaselineAt?: number,
): BackupReminderState {
  if (raw === null || raw === undefined) {
    return createDefaultBackupReminderState(now, initialBaselineAt);
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return createDefaultBackupReminderState(now, initialBaselineAt);
    }
    const record = parsed as Record<string, unknown>;
    return {
      intervalDays: isBackupReminderIntervalDays(record.intervalDays)
        ? record.intervalDays
        : DEFAULT_BACKUP_REMINDER_DAYS,
      baselineAt:
        cleanTimestamp(record.baselineAt) ??
        cleanTimestamp(initialBaselineAt) ??
        (cleanTimestamp(now) ?? 0),
      lastExportedAt: cleanTimestamp(record.lastExportedAt),
      snoozedUntil: cleanTimestamp(record.snoozedUntil),
    };
  } catch {
    return createDefaultBackupReminderState(now, initialBaselineAt);
  }
}

export function getBackupReminderStatus(
  state: BackupReminderState,
  now: number,
): BackupReminderStatus {
  const elapsedDays = Math.max(0, Math.floor((now - state.baselineAt) / DAY_MS));
  if (state.intervalDays === 0) {
    return { enabled: false, due: false, snoozed: false, nextDueAt: null, elapsedDays };
  }

  const naturalDueAt = state.baselineAt + state.intervalDays * DAY_MS;
  const snoozed = state.snoozedUntil !== null && now < state.snoozedUntil;
  const nextDueAt =
    snoozed && state.snoozedUntil !== null
      ? Math.max(naturalDueAt, state.snoozedUntil)
      : naturalDueAt;

  return {
    enabled: true,
    due: !snoozed && now >= naturalDueAt,
    snoozed,
    nextDueAt,
    elapsedDays,
  };
}

/** 切换间隔时保留原计时起点（切到更短周期能立即生效），并清掉旧的暂缓。 */
export function setBackupReminderInterval(
  state: BackupReminderState,
  intervalDays: BackupReminderIntervalDays,
): BackupReminderState {
  return { ...state, intervalDays, snoozedUntil: null };
}

export function snoozeBackupReminder(
  state: BackupReminderState,
  now: number,
  days: number = BACKUP_REMINDER_SNOOZE_DAYS,
): BackupReminderState {
  const safeDays = Number.isInteger(days) && days > 0 ? days : BACKUP_REMINDER_SNOOZE_DAYS;
  return { ...state, snoozedUntil: now + safeDays * DAY_MS };
}

/** 只有完整 JSON 备份导出流程成功返回后才调用；CSV 导出不算完整备份。 */
export function markBackupExported(state: BackupReminderState, now: number): BackupReminderState {
  return { ...state, baselineAt: now, lastExportedAt: now, snoozedUntil: null };
}

export function formatLocalDateTime(timestamp: number | null): string {
  if (timestamp === null || cleanTimestamp(timestamp) === null) return '从未';
  const date = new Date(timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** 首页提醒条文案。 */
export function describeBackupReminder(state: BackupReminderState, now: number): string {
  const status = getBackupReminderStatus(state, now);
  if (state.lastExportedAt === null) {
    return `已有 ${status.elapsedDays} 天未记录完整备份，建议导出一份存到网盘或电脑。`;
  }
  return `距上次导出完整备份已 ${status.elapsedDays} 天，建议再导出一份备用。`;
}

/** 备份页设置卡摘要。 */
export function describeBackupReminderSummary(
  state: BackupReminderState,
  now: number,
): string {
  const status = getBackupReminderStatus(state, now);
  if (!status.enabled) return '定期提醒已关闭';
  if (status.due) return '已到定期备份时间';
  if (status.snoozed && status.nextDueAt !== null) {
    return `已稍后提醒，${formatLocalDateTime(status.nextDueAt)} 后再次提醒`;
  }
  return `每 ${state.intervalDays} 天提醒 · 下次约 ${status.nextDueAt === null ? '' : formatLocalDateTime(status.nextDueAt)}`;
}
