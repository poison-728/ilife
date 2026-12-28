import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, RADIUS, SPACING, themedStyles, type ThemeColors } from '../constants/theme';
import { useApp } from '../core/context';
import { MEMBER_NICKNAME_MAX, normalizeMemberNickname } from '../domain/members';

/**
 * 首次启动：起昵称 → 创建成员 + 播种默认账本/分类/账户。
 * 全程不需要联网、不需要注册。
 */
export function FirstRunScreen(): React.JSX.Element {
  const { createMember } = useApp();
  const [nickname, setNickname] = useState('');

  const canSubmit = normalizeMemberNickname(nickname) !== null;

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.content}>
        <Text style={styles.emoji}>📒</Text>
        {/* 与 app.json 的 expo.name 保持一致 */}
        <Text style={styles.title}>欢迎使用 Instant</Text>
        <Text style={styles.subtitle}>
          先起个昵称。记的每一笔账都会标上这个名字，{'\n'}以后和家人一起记时一眼能看出谁记的。
        </Text>

        <TextInput
          style={styles.input}
          value={nickname}
          onChangeText={setNickname}
          placeholder="例如：小明"
          placeholderTextColor={COLORS.textTertiary}
          maxLength={MEMBER_NICKNAME_MAX}
          autoFocus
          returnKeyType="done"
          onSubmitEditing={() => {
            if (canSubmit) createMember(nickname);
          }}
        />

        <Pressable
          style={[styles.button, !canSubmit && styles.buttonDisabled]}
          onPress={() => createMember(nickname)}
          disabled={!canSubmit}
          accessibilityRole="button"
          accessibilityLabel="开始使用"
        >
          <Text style={styles.buttonText}>开始使用</Text>
        </Pressable>

        <Text style={styles.hint}>不需要注册，也不需要联网。数据只存在这台手机上。</Text>
      </View>
    </SafeAreaView>
  );
}

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  content: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: SPACING.lg,
  },
  emoji: { fontSize: 56, textAlign: 'center', marginBottom: SPACING.md },
  title: {
    fontSize: FONT_SIZE.xxl,
    fontWeight: '500',
    color: COLORS.text,
    textAlign: 'center',
    marginBottom: SPACING.sm,
  },
  subtitle: {
    fontSize: FONT_SIZE.sm,
    color: COLORS.textSecondary,
    textAlign: 'center',
    lineHeight: 21,
    marginBottom: SPACING.xl,
  },
  input: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: SPACING.md,
    height: 52,
    fontSize: FONT_SIZE.lg,
    color: COLORS.text,
    marginBottom: SPACING.md,
  },
  button: {
    backgroundColor: COLORS.accent,
    borderRadius: RADIUS.md,
    height: 52,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonDisabled: { backgroundColor: COLORS.borderSubtle },
  buttonText: { color: COLORS.white, fontSize: FONT_SIZE.lg, fontWeight: '500' },
  hint: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textTertiary,
    textAlign: 'center',
    marginTop: SPACING.lg,
  },
});

export const TOUCH_MIN = MIN_TOUCH_SIZE;

const styles = themedStyles(createThemedStyles);
