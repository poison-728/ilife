/**
 * 日期工具。
 *
 * 记账日期一律用**本地日历日字符串**（YYYY-MM-DD），不做时区换算。
 * 原因：用户记「今天中午花了 30」，指的是他所在时区的今天。
 * 若用 UTC 时间戳存日期，跨时区或夏令时会出现「昨天记的账显示成今天」。
 * 时间戳（createdAt / updatedAt）才用 UTC 毫秒，用于排序与同步裁决。
 */

/** 两位补零 */
function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** 本地今天，格式 YYYY-MM-DD */
export function todayString(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

/** 本地当前月份，格式 YYYY-MM */
export function currentMonth(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 校验并解析 YYYY-MM-DD；非法返回 null */
export function parseDateString(value: string): { year: number; month: number; day: number } | null {
  const match = DATE_PATTERN.exec(value);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  // 拒绝 2026-02-30 这类「格式对但不存在」的日期
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return { year, month, day };
}

export function isValidDateString(value: string): boolean {
  return parseDateString(value) !== null;
}

/** 取日期串的月份，格式 YYYY-MM；非法返回 null */
export function monthOf(dateString: string): string | null {
  const parsed = parseDateString(dateString);
  if (parsed === null) return null;
  return `${parsed.year}-${pad2(parsed.month)}`;
}

/** 月份加减，格式 YYYY-MM */
export function addMonths(month: string, delta: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (match === null) throw new Error(`月份格式非法: ${month}`);
  const year = Number(match[1]);
  const m = Number(match[2]);
  const d = new Date(year, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}

/** 该月最后一天，格式 YYYY-MM-DD */
export function lastDayOfMonth(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (match === null) throw new Error(`月份格式非法: ${month}`);
  const year = Number(match[1]);
  const m = Number(match[2]);
  const d = new Date(year, m, 0); // 第 0 天 = 上月最后一天
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** 明细页的日期标题，如 "12月10日 周四"；今天/昨天用相对词 */
export function dateLabel(dateString: string, now: Date = new Date()): string {
  const parsed = parseDateString(dateString);
  if (parsed === null) return dateString;
  const d = new Date(parsed.year, parsed.month - 1, parsed.day);
  const weekday = WEEKDAYS[d.getDay()] ?? '';

  const today = todayString(now);
  if (dateString === today) return `今天 · ${parsed.month}月${parsed.day}日`;

  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (dateString === todayString(yesterday)) return `昨天 · ${parsed.month}月${parsed.day}日`;

  // 跨年时补上年份，避免「1月3日」看不出是哪一年
  if (parsed.year !== now.getFullYear()) {
    return `${parsed.year}年${parsed.month}月${parsed.day}日 ${weekday}`;
  }
  return `${parsed.month}月${parsed.day}日 ${weekday}`;
}

/**
 * 数字键盘里的短日期标签，如「今天」「昨天」「12月8日」。
 *
 * 与 dateLabel 分开是因为键盘格子只有 1/4 屏宽，
 * 放「今天 · 12月10日」会被截断成「今天 · 12…」，反而读不出日期。
 */
export function dateShortLabel(dateString: string, now: Date = new Date()): string {
  const parsed = parseDateString(dateString);
  if (parsed === null) return dateString;

  const today = todayString(now);
  if (dateString === today) return '今天';

  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (dateString === todayString(yesterday)) return '昨天';

  if (parsed.year !== now.getFullYear()) {
    return `${parsed.year}年${parsed.month}月${parsed.day}日`;
  }
  return `${parsed.month}月${parsed.day}日`;
}

/** 月份标题，如 "2026年12月" */
export function monthLabel(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (match === null) return month;
  return `${match[1]}年${Number(match[2])}月`;
}

/** 日期串比较（字典序即时间序，格式固定时可安全比较） */
export function compareDateStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// ── 日历面板（自绘日期选择器用）─────────────────────────────────
// 不引入日期选择器库：计划书验收标准是「直接依赖 ≤ 15」，当前已正好 15 个。

/** 某年某月的天数 */
export function daysInMonth(year: number, month: number): number {
  // 第 0 天 = 上月最后一天；month 是 1–12
  return new Date(year, month, 0).getDate();
}

/**
 * 生成某个月的日历网格（按周对齐，每行 7 天）。
 *
 * 月首之前用 null 补齐，方便 UI 直接 map 渲染成空格。
 * 结果长度一定是 7 的倍数。
 */
export function monthGrid(year: number, month: number): (string | null)[] {
  const total = daysInMonth(year, month);
  const firstWeekday = new Date(year, month - 1, 1).getDay(); // 0=周日
  const cells: (string | null)[] = Array.from({ length: firstWeekday }, () => null);
  for (let day = 1; day <= total; day += 1) {
    cells.push(`${year}-${pad2(month)}-${pad2(day)}`);
  }
  while (cells.length % 7 !== 0) cells.push(null);
  return cells;
}

/** 日期加减天数，返回 YYYY-MM-DD */
export function addDays(dateString: string, delta: number): string {
  const parsed = parseDateString(dateString);
  if (parsed === null) throw new Error(`日期格式非法: ${dateString}`);
  const d = new Date(parsed.year, parsed.month - 1, parsed.day + delta);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * 该日期所在周的**周一**（本地日历日）。
 *
 * 国内习惯以周一为一周起点，所以周日算上一周的最后一天（往前退 6 天），
 * 而不是下一周的第一天。
 */
export function startOfWeek(dateString: string): string {
  const parsed = parseDateString(dateString);
  if (parsed === null) return dateString;
  const weekday = new Date(parsed.year, parsed.month - 1, parsed.day).getDay(); // 0=周日
  const offset = weekday === 0 ? -6 : 1 - weekday;
  return addDays(dateString, offset);
}

/** 是否晚于今天（本地时区）。记账不允许选未来日期 */
export function isFutureDate(dateString: string, now: Date = new Date()): boolean {
  return dateString > todayString(now);
}

/** 月份首日，格式 YYYY-MM-DD */
export function firstDayOfMonth(month: string): string {
  return `${month}-01`;
}
