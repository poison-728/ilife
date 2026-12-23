/**
 * 设计令牌。
 *
 * 配色与尺度借鉴 TapLedger（Apache-2.0）的暖色治愈风格：
 * 暖米白背景 + 柔和靛蓝强调 + 薄荷绿收入 / 暖橙支出。
 * 支出用暖橙、收入用薄荷绿，与国内记账习惯一致。
 *
 * 深色不是把浅色简单反相：背景保留一点暖棕，正文和次要文字逐级降低亮度，
 * 强调色在深色底上需要更亮才能读清。按钮上的白字仍用白字，配深一点的主强调色。
 */

export interface ThemeColors {
  readonly background: string;
  readonly bgAlt: string;
  readonly surface: string;
  readonly surfaceAlt: string;
  readonly text: string;
  readonly textSecondary: string;
  readonly textTertiary: string;
  readonly border: string;
  readonly borderSubtle: string;
  readonly accent: string;
  readonly accentDark: string;
  readonly income: string;
  readonly expense: string;
  readonly transfer: string;
  readonly danger: string;
  /** 同步失败等错误提示条的底色；比 danger 文字更柔和 */
  readonly dangerSurface: string;
  readonly white: string;
  readonly overlay: string;
  readonly heatmap: readonly [string, string, string, string];
}

export const LIGHT_COLORS: ThemeColors = {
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
  dangerSurface: '#FDECEA',
  white: '#FFFFFF',
  overlay: 'rgba(45,45,45,0.35)',
  /** 日历热力图 0–3 级（暖橙=消费语义，与选中靛蓝区分） */
  heatmap: ['#FFE0B2', '#FFB74D', '#FF8A65', '#F4511E'],
};

export const DARK_COLORS: ThemeColors = {
  background: '#171614',
  bgAlt: '#22201D',
  surface: '#25221F',
  surfaceAlt: '#302B27',
  text: '#F4EFE9',
  textSecondary: '#C9C1B9',
  textTertiary: '#A39A91',
  border: '#38322D',
  borderSubtle: '#4B433B',
  accent: '#5668C2',
  accentDark: '#B7C2FF',
  income: '#86D293',
  expense: '#FFA184',
  transfer: '#67C8BE',
  danger: '#FF9292',
  dangerSurface: '#3B2525',
  white: '#FFFFFF',
  overlay: 'rgba(0,0,0,0.62)',
  heatmap: ['#3A2C24', '#6A452F', '#A05F3F', '#D98255'],
};

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

/** 系统未返回颜色（个别平台/测试）时按浅色处理，偏好本身仍可保存。 */
export function resolveThemePreference(
  preference: ThemePreference,
  systemScheme: string | null | undefined,
): ResolvedTheme {
  if (preference === 'system') return systemScheme === 'dark' ? 'dark' : 'light';
  return preference;
}

/** 本地配置可能来自旧版本或损坏的值；未知内容回到跟随系统。 */
export function parseThemePreference(raw: string | null | undefined): ThemePreference {
  return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : 'system';
}

let activeTheme: ResolvedTheme = 'light';

/**
 * 切换当前渲染用的色板。
 *
 * 由 ThemeProvider 在每次渲染时同步设置；页面组件无需重新挂载，
 * 直接从 COLORS 和 themedStyles 读取当前值。
 */
export function setActiveTheme(theme: ResolvedTheme): void {
  activeTheme = theme;
}

export function getActiveTheme(): ResolvedTheme {
  return activeTheme;
}

function activePalette(): ThemeColors {
  return activeTheme === 'dark' ? DARK_COLORS : LIGHT_COLORS;
}

/**
 * 供渲染期直接取色的动态令牌。
 *
 * 注意：`StyleSheet.create` 在模块加载时就求值，不能让它直接捕获这里的值。
 * 样式统一交给下面的 `themedStyles`，为浅/深两套色板各自生成一次样式表。
 */
export const COLORS: ThemeColors = new Proxy({} as ThemeColors, {
  get(_target, property) {
    if (typeof property !== 'string') return undefined;
    return activePalette()[property as keyof ThemeColors];
  },
});

type StyleFactory<T> = (COLORS: ThemeColors) => T;

const themedStyleCache = new WeakMap<StyleFactory<object>, Partial<Record<ResolvedTheme, object>>>();

function stylesFor<T extends object>(factory: StyleFactory<T>, theme: ResolvedTheme): T {
  const key = factory as unknown as StyleFactory<object>;
  let cache = themedStyleCache.get(key);
  if (cache === undefined) {
    cache = {};
    themedStyleCache.set(key, cache);
  }
  let styles = cache[theme] as T | undefined;
  if (styles === undefined) {
    styles = factory(theme === 'dark' ? DARK_COLORS : LIGHT_COLORS);
    cache[theme] = styles;
  }
  return styles;
}

/**
 * 动态样式表：同一份 StyleSheet 定义分别按浅色、深色色板生成。
 *
 * 返回的 Proxy 在每次 `styles.foo` 读取时按当前主题取对应缓存，
 * 因此组件照常写 `styles.foo`，切主题时 Root 重渲染即可即时换色。
 */
export function themedStyles<T extends object>(factory: StyleFactory<T>): T {
  return new Proxy({} as T, {
    get(_target, property): unknown {
      if (typeof property !== 'string') return undefined;
      return (stylesFor(factory, activeTheme) as Record<string, unknown>)[property];
    },
    has(_target, property): boolean {
      return typeof property === 'string' && property in stylesFor(factory, activeTheme);
    },
    ownKeys(): ArrayLike<string | symbol> {
      return Reflect.ownKeys(stylesFor(factory, activeTheme));
    },
    getOwnPropertyDescriptor(_target, property): PropertyDescriptor | undefined {
      if (typeof property !== 'string') return undefined;
      const value = (stylesFor(factory, activeTheme) as Record<string, unknown>)[property];
      if (value === undefined) return undefined;
      return { configurable: true, enumerable: true, value };
    },
  });
}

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
