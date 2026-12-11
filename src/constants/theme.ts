/**
 * 设计令牌。
 *
 * 配色与尺度借鉴 TapLedger（Apache-2.0）的暖色治愈风格：
 * 暖米白背景 + 柔和靛蓝强调 + 薄荷绿收入 / 暖橙支出。
 * 选它不是为了好看，而是因为这套配色已经过真机验证，
 * 且支出用暖橙、收入用薄荷绿，与国内记账习惯一致。
 *
 * 深色模式由 M5 统一处理，此处先只做浅色。
 */

export const COLORS = {
  background: '#F8F6F3',
  bgAlt: '#F3EFE9',
  surface: '#FFFFFF',
  surfaceAlt: '#FFF9F5',
  text: '#2D2D2D',
  textSecondary: '#6E6E6E',
  textTertiary: '#857F78',
  border: '#F0EDE8',
  borderSubtle: '#E8E4DE',
  accent: '#7986CB',
  accentDark: '#5C6BC0',
  income: '#81C784',
  expense: '#FF8A65',
  transfer: '#4DB6AC',
  danger: '#E57373',
  white: '#FFFFFF',
  overlay: 'rgba(45,45,45,0.35)',
  /** 日历热力图 0–3 级（暖橙=消费语义，与选中靛蓝区分） */
  heatmap: ['#FFE0B2', '#FFB74D', '#FF8A65', '#F4511E'],
} as const;

export const SPACING = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32, xxl: 48 } as const;

export const RADIUS = { xs: 8, sm: 12, md: 16, lg: 20, xl: 24, pill: 999 } as const;

export const FONT_SIZE = {
  xs: 11,
  sm: 13,
  md: 15,
  lg: 18,
  xl: 22,
  xxl: 28,
  xxxl: 36,
  /** 记账页金额大字号 */
  display: 44,
} as const;

/** 自定义分类可选色板 */
export const CATEGORY_COLORS = [
  '#FFB74D',
  '#7986CB',
  '#F48FB1',
  '#4DB6AC',
  '#A1887F',
  '#9575CD',
  '#E57373',
  '#64B5F6',
  '#FFD54F',
  '#90A4AE',
] as const;

/** 触控热区下限：两大平台的可点尺寸下限都在 44–48dp，低于这个值第一下经常点空 */
export const MIN_TOUCH_SIZE = 44;
