import { createRequire } from 'node:module';

import { afterEach, describe, expect, it } from 'vitest';

import {
  COLORS,
  DARK_COLORS,
  LIGHT_COLORS,
  getActiveTheme,
  parseThemePreference,
  resolveThemePreference,
  setActiveTheme,
  themedStyles,
  type ThemeColors,
} from '../src/constants/theme';
import type { SqliteDriver, SqlParam } from '../src/db/driver';
import { migrate } from '../src/db/schema';
import { SyncMeta } from '../src/db/syncState';

const nodeRequire = createRequire(import.meta.url);
const { DatabaseSync } = nodeRequire('node:sqlite') as typeof import('node:sqlite');

class NodeSqliteDriver implements SqliteDriver {
  private readonly db = new DatabaseSync(':memory:');

  exec(sql: string): void {
    this.db.exec(sql);
  }

  run(sql: string, params: readonly SqlParam[] = []): void {
    this.db.prepare(sql).run(...(params as SqlParam[]));
  }

  get<T = Record<string, unknown>>(sql: string, params: readonly SqlParam[] = []): T | null {
    const row = this.db.prepare(sql).get(...(params as SqlParam[]));
    return (row as T | undefined) ?? null;
  }

  all<T = Record<string, unknown>>(sql: string, params: readonly SqlParam[] = []): T[] {
    return this.db.prepare(sql).all(...(params as SqlParam[])) as T[];
  }

  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}

afterEach(() => {
  setActiveTheme('light');
});

describe('深浅色主题解析', () => {
  it('跟随系统时只认 dark 为深色，null 或未知值回退浅色', () => {
    expect(resolveThemePreference('system', 'dark')).toBe('dark');
    expect(resolveThemePreference('system', 'light')).toBe('light');
    expect(resolveThemePreference('system', null)).toBe('light');
    expect(resolveThemePreference('system', 'unspecified')).toBe('light');
  });

  it('手动浅色/深色优先于系统', () => {
    expect(resolveThemePreference('light', 'dark')).toBe('light');
    expect(resolveThemePreference('dark', 'light')).toBe('dark');
  });

  it('损坏或旧版偏好值回到跟随系统', () => {
    expect(parseThemePreference('dark')).toBe('dark');
    expect(parseThemePreference('light')).toBe('light');
    expect(parseThemePreference('system')).toBe('system');
    expect(parseThemePreference(null)).toBe('system');
    expect(parseThemePreference('')).toBe('system');
    expect(parseThemePreference('purple')).toBe('system');
  });

  it('浅色与深色两个色板包含相同令牌且每个值非空', () => {
    expect(Object.keys(DARK_COLORS).sort()).toEqual(Object.keys(LIGHT_COLORS).sort());
    for (const [key, value] of Object.entries(DARK_COLORS)) {
      const lightValue = LIGHT_COLORS[key as keyof ThemeColors];
      if (Array.isArray(value)) {
        expect(value).toHaveLength(4);
        expect(lightValue).toHaveLength(4);
        continue;
      }
      expect(typeof value).toBe('string');
      expect(value.length).toBeGreaterThan(0);
      // white 是两种主题下都保持纯白的按钮前景色，其余令牌必须随主题调整。
      if (key !== 'white') expect(lightValue).not.toBe(value);
    }
  });
});

describe('渲染期动态令牌与样式表', () => {
  it('COLORS 直接读取时随当前主题变化，按钮白字保持白色', () => {
    setActiveTheme('light');
    expect(COLORS.background).toBe(LIGHT_COLORS.background);
    expect(getActiveTheme()).toBe('light');
    setActiveTheme('dark');
    expect(COLORS.background).toBe(DARK_COLORS.background);
    expect(COLORS.text).toBe(DARK_COLORS.text);
    expect(COLORS.accentDark).toBe(DARK_COLORS.accentDark);
    expect(COLORS.white).toBe('#FFFFFF');
    expect(COLORS.heatmap).toEqual(DARK_COLORS.heatmap);
  });

  it('themedStyles 为浅色/深色分别生成样式，并区分 surface 与 white 的同值令牌', () => {
    const styles = themedStyles((colors) => ({
      card: { backgroundColor: colors.surface, borderColor: colors.border },
      whiteText: { color: colors.white },
    }));
    setActiveTheme('light');
    const lightCard = styles.card;
    expect(lightCard).toEqual({
      backgroundColor: LIGHT_COLORS.surface,
      borderColor: LIGHT_COLORS.border,
    });
    expect(styles.whiteText.color).toBe('#FFFFFF');

    setActiveTheme('dark');
    const darkCard = styles.card;
    expect(darkCard).toEqual({
      backgroundColor: DARK_COLORS.surface,
      borderColor: DARK_COLORS.border,
    });
    expect(darkCard).not.toEqual(lightCard);
    expect(styles.whiteText.color).toBe('#FFFFFF');
    expect(styles.card).toBe(darkCard);

    setActiveTheme('light');
    expect(styles.card).toBe(lightCard);
  });

  it('不同工厂的缓存互不串用', () => {
    const first = themedStyles((colors) => ({ label: { color: colors.text } }));
    const second = themedStyles((colors) => ({ label: { color: colors.accent } }));
    setActiveTheme('dark');
    expect(first.label.color).toBe(DARK_COLORS.text);
    expect(second.label.color).toBe(DARK_COLORS.accent);
  });
});

describe('外观偏好本机保存', () => {
  it('未保存时为 null；保存后重启仍读到上次选择，不进入同步实体', () => {
    const db = new NodeSqliteDriver();
    migrate(db);
    const meta = new SyncMeta(db);
    expect(meta.getThemePreference()).toBeNull();
    meta.setThemePreference('dark');
    expect(new SyncMeta(db).getThemePreference()).toBe('dark');
    meta.setThemePreference('light');
    expect(new SyncMeta(db).getThemePreference()).toBe('light');
    expect(parseThemePreference(meta.getThemePreference())).toBe('light');
  });
});
