import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { COLORS, FONT_SIZE, SPACING, themedStyles, type ThemeColors } from '../constants/theme';
import { useSync } from '../core/sync';

/**
 * 同步失败时的全局提示条。
 *
 * 「绝不静默失败」的落点：同步失败可能发生在启动时，用户未必会去翻「我的 → 云同步」。
 * 所以失败文案必须出现在任何页面都能看到的地方；看过了可以手动收起。
 */
export function SyncBanner(): React.JSX.Element | null {
  const { status, message, clockWarning } = useSync();
  const [dismissed, setDismissed] = useState<string | null>(null);

  // 新的一条失败出现时，旧的收起状态自动失效
  const errorText = status === 'error' ? message : null;
  // 错误优先；没有错误时，时钟偏差作为不影响同步完成的提醒展示。
  const notice = errorText ?? clockWarning;
  if (notice === null || dismissed === notice) return null;
  const isError = errorText !== null;

  return (
    <View style={[styles.banner, !isError && styles.bannerWarning]}>
      <Text style={[styles.text, !isError && styles.warningText]}>{notice}</Text>
      <Pressable onPress={() => setDismissed(notice)} hitSlop={8} accessibilityRole="button">
        <Text style={styles.action}>知道了</Text>
      </Pressable>
    </View>
  );
}

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.dangerSurface,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  bannerWarning: { backgroundColor: COLORS.surfaceAlt },
  text: { flex: 1, fontSize: FONT_SIZE.xs, color: COLORS.danger, lineHeight: 18 },
  warningText: { color: COLORS.accentDark },
  action: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.accentDark,
    marginLeft: SPACING.sm,
    paddingVertical: SPACING.xs,
  },
});

const styles = themedStyles(createThemedStyles);
