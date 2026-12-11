/**
 * 金额工具。
 *
 * 铁律：金额在系统内部**一律是整数「分」**。
 * 任何环节出现浮点元都会引入精度误差，累积起来就是「账面和显示对不上」。
 * 因此这里的解析与格式化都做整数运算，不经过浮点元。
 */

/** 分 → 元字符串，固定两位小数，如 1250 → "12.50" */
export function centsToYuanString(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(Math.trunc(cents));
  const yuan = Math.floor(abs / 100);
  const fen = abs % 100;
  return `${negative ? '-' : ''}${yuan}.${String(fen).padStart(2, '0')}`;
}

/** 分 → 带货币符号与千分位的字符串，如 1234567 → "¥12,345.67" */
export function formatCents(cents: number, options?: { showSign?: boolean; symbol?: string }): string {
  const symbol = options?.symbol ?? '¥';
  const negative = cents < 0;
  const abs = Math.abs(Math.trunc(cents));
  const yuan = Math.floor(abs / 100);
  const fen = abs % 100;
  const yuanWithSep = String(yuan).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const body = `${symbol}${yuanWithSep}.${String(fen).padStart(2, '0')}`;
  if (negative) return `-${body}`;
  if (options?.showSign && cents > 0) return `+${body}`;
  return body;
}

/**
 * 分 → 紧凑元字符串，给日历格子这类放不下两位小数的地方用。
 *
 * 整数元不带小数（1250 → "12.5"、1200 → "12"），一律**整数运算**：
 * 以「角」为单位四舍五入，不经过浮点元。
 */
export function compactYuan(cents: number): string {
  const negative = cents < 0;
  const tenths = Math.round(Math.abs(Math.trunc(cents)) / 10);
  const yuan = Math.floor(tenths / 10);
  const tenth = tenths % 10;
  const body = tenth === 0 ? String(yuan) : `${yuan}.${tenth}`;
  return negative ? `-${body}` : body;
}

/**
 * 解析用户输入的元金额 → 分。
 *
 * 严格模式：最多两位小数，超过则返回 null。
 * 不做静默截断——把 "12.555" 悄悄变成 1255 会让用户以为记错了。
 *
 * @returns 分；输入非法时返回 null
 */
export function parseYuanInput(input: string): number | null {
  const trimmed = input.trim().replace(/[,，\s]/g, '').replace(/^[¥￥]/, '');
  if (trimmed === '') return null;

  const match = /^(\d+)(?:\.(\d{0,2}))?$/.exec(trimmed);
  if (match === null) return null;

  const yuanPart = match[1]!;
  const fenPart = (match[2] ?? '').padEnd(2, '0');

  // 用字符串拼出整数，避免 Number(yuan) * 100 在大数上的浮点误差
  const cents = Number(`${yuanPart}${fenPart}`);
  if (!Number.isSafeInteger(cents)) return null;
  return cents;
}

/**
 * 记账键盘的四则运算求值。
 *
 * 支持 + - × ÷ 与小数，按「先乘除后加减」求值，全程整数分运算。
 * 不用 eval：表达式来自键盘输入，eval 会把输入变成代码执行面。
 *
 * @returns 分；表达式非法或除数为零时返回 null
 */
export function evaluateAmountExpression(input: string): number | null {
  const normalized = input.replace(/[xX*×]/g, '*').replace(/[÷/]/g, '/').replace(/\s/g, '');
  if (normalized === '') return null;

  // 切分为「数字 | 运算符」序列
  const tokens: string[] = [];
  let buffer = '';
  for (const ch of normalized) {
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/') {
      // 开头的负号属于数字，不是运算符
      if (buffer === '' && ch === '-' && tokens.length === 0) {
        buffer += ch;
        continue;
      }
      if (buffer === '') return null; // 连续运算符或运算符结尾
      tokens.push(buffer);
      tokens.push(ch);
      buffer = '';
    } else {
      buffer += ch;
    }
  }
  if (buffer === '') return null;
  tokens.push(buffer);

  // 第一趟：乘除
  const afterMulDiv: (string | number)[] = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!;
    if (token === '*' || token === '/') {
      const left = afterMulDiv.pop();
      const right = tokens[i + 1];
      if (typeof left !== 'number' || right === undefined) return null;
      const rightCents = parseYuanInput(right);
      if (rightCents === null) return null;
      if (token === '*') {
        // 乘法结果可能超出「分」的整数范围，需四舍五入回分
        afterMulDiv.push(Math.round((left * rightCents) / 100));
      } else {
        if (rightCents === 0) return null; // 除数为零
        afterMulDiv.push(Math.round((left * 100) / rightCents));
      }
      i += 1; // 跳过已消费的右操作数
    } else if (token === '+' || token === '-') {
      afterMulDiv.push(token);
    } else {
      const cents = parseYuanInput(token);
      if (cents === null) return null;
      afterMulDiv.push(cents);
    }
  }

  // 第二趟：加减
  let result: number | null = null;
  let pendingOp: '+' | '-' | null = null;
  for (const token of afterMulDiv) {
    if (token === '+' || token === '-') {
      pendingOp = token;
      continue;
    }
    if (typeof token !== 'number') return null;
    if (result === null) {
      result = token;
    } else if (pendingOp === '+') {
      result += token;
    } else if (pendingOp === '-') {
      result -= token;
    } else {
      return null;
    }
    pendingOp = null;
  }

  if (result === null || !Number.isSafeInteger(result)) return null;
  return result;
}

/** 金额相加。走函数而非直接 +，便于将来统一加断言或审计。 */
export function addCents(a: number, b: number): number {
  return a + b;
}

/** 安全求和：忽略非有限值，避免一个脏数据污染整张报表 */
export function sumCents(values: readonly number[]): number {
  let total = 0;
  for (const v of values) {
    if (Number.isFinite(v)) total += v;
  }
  return total;
}
