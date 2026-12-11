import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { COLORS, FONT_SIZE, SPACING } from '../constants/theme';
import { useSync } from '../core/sync';

/**
 * 同步失败时的全局提示条。
 *
 * 「绝不静默失败」的落点：同步失败可能发生在启动时，用户未必会去翻「我的 → 云同步」。
 * 所以失败文案必须出现在任何页面都能看到的地方；看过了可以手动收起。
 */
export function SyncBanner(): React.JSX.Element | null {
  const { status, message } = useSync();
  const [dismissed, setDismissed] = useState<string | null>(null);

  // 新的一条失败出现时，旧的收起状态自动失效
  if (status !== 'error' || message === null || dismissed === message) return null;

  return (
    <View style={styles.banner}>
      <Text style={styles.text}>{message}</Text>
      <Pressable onPress={() => setDismissed(message)} hitSlop={8} accessibilityRole="button">
        <Text style={styles.action}>知道了</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FDECEA',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  text: { flex: 1, fontSize: FONT_SIZE.xs, color: COLORS.danger, lineHeight: 18 },
  action: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.accentDark,
    marginLeft: SPACING.sm,
    paddingVertical: SPACING.xs,
  },
});
