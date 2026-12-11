import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, SPACING } from '../constants/theme';

export type TabKey = 'home' | 'ledger' | 'stats' | 'manage';

export interface TabBarProps {
  active: TabKey;
  onChange: (tab: TabKey) => void;
}

const TABS: { key: TabKey; label: string; icon: string }[] = [
  { key: 'home', label: '记账', icon: '✏️' },
  { key: 'ledger', label: '明细', icon: '📋' },
  { key: 'stats', label: '统计', icon: '📊' },
  { key: 'manage', label: '我的', icon: '👤' },
];

/** 底部导航。用 emoji 当图标，省掉一个图标库依赖。 */
export function TabBar({ active, onChange }: TabBarProps): React.JSX.Element {
  return (
    <View style={styles.bar}>
      {TABS.map((tab) => {
        const isActive = tab.key === active;
        return (
          <Pressable
            key={tab.key}
            style={styles.tab}
            onPress={() => onChange(tab.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: isActive }}
            accessibilityLabel={tab.label}
          >
            <Text style={[styles.icon, isActive && styles.iconActive]}>{tab.icon}</Text>
            <Text style={[styles.label, isActive && styles.labelActive]}>{tab.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingBottom: SPACING.xs,
  },
  tab: {
    flex: 1,
    minHeight: MIN_TOUCH_SIZE + 6,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: SPACING.xs,
  },
  icon: { fontSize: 20, opacity: 0.45 },
  iconActive: { opacity: 1 },
  label: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 2 },
  labelActive: { color: COLORS.accentDark, fontWeight: '500' },
});
