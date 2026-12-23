import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { COLORS, FONT_SIZE, SPACING, themedStyles, type ThemeColors } from '../constants/theme';

/**
 * 发现页：占位。
 *
 * 参考图的底部导航有五个位置，这里保留位置但不做内容——
 * 当前版本没有「发现」类功能（账单导入、AA 分摊、报销等都在 Out of Scope）。
 *
 * 刻意不做成「点了没反应的假按钮」：计划书里写死了这条原则。
 * 宁可明说这一页还没做，也不要让人点进去找功能。
 */
export function DiscoverScreen(): React.JSX.Element {
  return (
    <View style={styles.container}>
      <Text style={styles.emoji}>🧭</Text>
      <Text style={styles.title}>发现</Text>
      <Text style={styles.hint}>
        这一页留给以后的功能（账单导入、分摊、报销等）。{'\n'}
        当前版本不在范围内，所以这里暂时是空的。
      </Text>
    </View>
  );
}

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: SPACING.xl,
  },
  emoji: { fontSize: 48, marginBottom: SPACING.md },
  title: { fontSize: FONT_SIZE.xl, fontWeight: '500', color: COLORS.text, marginBottom: SPACING.sm },
  hint: {
    fontSize: FONT_SIZE.sm,
    color: COLORS.textTertiary,
    textAlign: 'center',
    lineHeight: 21,
  },
});

const styles = themedStyles(createThemedStyles);
