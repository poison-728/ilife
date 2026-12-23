import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useColorScheme } from 'react-native';

import {
  parseThemePreference,
  resolveThemePreference,
  setActiveTheme,
  type ResolvedTheme,
  type ThemePreference,
} from '../constants/theme';
import { SyncMeta } from '../db/syncState';
import { useApp } from './context';

export interface ThemeState {
  /** 用户选择：跟随系统 / 始终浅色 / 始终深色 */
  preference: ThemePreference;
  /** 当前真正生效的色板 */
  resolved: ResolvedTheme;
  setPreference: (next: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeState | null>(null);

/**
 * 外观偏好放在本机 SQLite，避免为保存一个枚举引入新依赖。
 * 读取失败或值损坏时回到跟随系统，不影响账本启动。
 */
export function ThemeProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { driver } = useApp();
  const systemScheme = useColorScheme();
  const [preference, setPreferenceState] = useState<ThemePreference>('system');
  const resolved = resolveThemePreference(preference, systemScheme);

  // 必须在 Root 及所有子组件渲染前更新，themedStyles / COLORS 才能读到本次主题。
  setActiveTheme(resolved);

  useEffect(() => {
    if (driver === null) return;
    try {
      setPreferenceState(parseThemePreference(new SyncMeta(driver).getThemePreference()));
    } catch {
      // 偏好只是显示选项，读取失败沿用当前值，不阻断应用。
    }
  }, [driver]);

  const setPreference = useCallback(
    (next: ThemePreference) => {
      setPreferenceState(next);
      if (driver === null) return;
      try {
        new SyncMeta(driver).setThemePreference(next);
      } catch {
        // 写偏好失败仍让本次立即生效；下次启动可能回到之前的选择。
      }
    },
    [driver],
  );

  const value = useMemo<ThemeState>(
    () => ({ preference, resolved, setPreference }),
    [preference, resolved, setPreference],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeState {
  const value = useContext(ThemeContext);
  if (value === null) throw new Error('useTheme 必须在 ThemeProvider 内使用');
  return value;
}
