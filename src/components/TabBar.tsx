import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, SPACING, themedStyles, type ThemeColors } from '../constants/theme';

export type TabKey = 'home' | 'stats' | 'discover' | 'manage';

export interface TabBarProps {
  active: TabKey;
  onChange: (tab: TabKey) => void;
  /** 点中间加号：打开记账页 */
  onAdd: () => void;
}

const LEFT_TABS: { key: TabKey; label: string; icon: string }[] = [
  { key: 'home', label: '明细', icon: '📋' },
  { key: 'stats', label: '图表', icon: '📊' },
];

const RIGHT_TABS: { key: TabKey; label: string; icon: string }[] = [
  { key: 'discover', label: '发现', icon: '🧭' },
  { key: 'manage', label: '我的', icon: '👤' },
];

/**
 * 底部导航：明细 / 图表 / ＋记账 / 发现 / 我的。
 *
 * 记账不放进 Tab 而是做成中间的加号：它是「新增」动作而非一个页面，
 * 放中间既符合参考图，也让四个 Tab 位置留给浏览类页面。
 */
export function TabBar({ active, onChange, onAdd }: TabBarProps): React.JSX.Element {
  return (
    <View style={styles.bar}>
      {LEFT_TABS.map((tab) => (
        <TabButton key={tab.key} tab={tab} active={active === tab.key} onPress={() => onChange(tab.key)} />
      ))}

      <View style={styles.addWrap}>
        <Pressable
          style={({ pressed }) => [styles.addButton, pressed && styles.addPressed]}
          onPress={onAdd}
          accessibilityRole="button"
          accessibilityLabel="记一笔"
        >
          <Text style={styles.addIcon}>＋</Text>
        </Pressable>
        <Text style={styles.addLabel}>记账</Text>
      </View>

      {RIGHT_TABS.map((tab) => (
        <TabButton key={tab.key} tab={tab} active={active === tab.key} onPress={() => onChange(tab.key)} />
      ))}
    </View>
  );
}

interface TabButtonProps {
  tab: { key: TabKey; label: string; icon: string };
  active: boolean;
  onPress: () => void;
}

function TabButton({ tab, active, onPress }: TabButtonProps): React.JSX.Element {
  return (
    <Pressable
      style={styles.tab}
      onPress={onPress}
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      accessibilityLabel={tab.label}
    >
      <Text style={[styles.icon, active && styles.iconActive]}>{tab.icon}</Text>
      <Text style={[styles.label, active && styles.labelActive]}>{tab.label}</Text>
    </Pressable>
  );
}

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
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

  addWrap: { flex: 1, alignItems: 'center' },
  addButton: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
    // 向上凸出一截，符合参考图的浮动加号
    marginTop: -18,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 4,
  },
  addPressed: { opacity: 0.8 },
  addIcon: { fontSize: 26, color: COLORS.white, fontWeight: '400', lineHeight: 30 },
  addLabel: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 2 },
});

const styles = themedStyles(createThemedStyles);
