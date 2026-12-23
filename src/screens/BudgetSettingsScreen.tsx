import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, RADIUS, SPACING, themedStyles, type ThemeColors } from '../constants/theme';
import { genUuid } from '../constants/uuid';
import { useApp } from '../core/context';
import { centsToYuanString, parseYuanInput } from '../domain/money';
import type { Budget } from '../domain/types';

/**
 * 预算设置：每日预算 + 每月预算，按账本保存并随云盘同步。
 *
 * 留空 = 未设置。日历判定「超出预算」的顺序：
 * 每日预算 → 每月预算 ÷ 当月天数 → 都没设就不标色。
 */
export function BudgetSettingsScreen({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { repos, ledgerUuid, refreshTick, notifyChanged } = useApp();

  const [existing, setExisting] = useState<Budget | null>(null);
  const [dailyText, setDailyText] = useState('');
  const [monthlyText, setMonthlyText] = useState('');

  useEffect(() => {
    if (repos === null || ledgerUuid === null) return;
    const saved = repos.getBudget(ledgerUuid);
    setExisting(saved);
    setDailyText(saved === null || saved.dailyAmount === 0 ? '' : centsToYuanString(saved.dailyAmount));
    setMonthlyText(saved === null || saved.monthlyAmount === 0 ? '' : centsToYuanString(saved.monthlyAmount));
  }, [repos, ledgerUuid, refreshTick]);

  const parse = (text: string): number | null => {
    const trimmed = text.trim();
    if (trimmed === '') return 0; // 留空 = 未设置
    return parseYuanInput(trimmed);
  };

  const daily = parse(dailyText);
  const monthly = parse(monthlyText);
  const canSave = daily !== null && monthly !== null;

  const handleSave = () => {
    if (repos === null || ledgerUuid === null || daily === null || monthly === null) return;
    repos.saveBudget({
      // 复用已有 uuid：换 uuid 会让同步对端多出一条预算，两边各显示各的
      uuid: existing?.uuid ?? genUuid(),
      updatedAt: Date.now(),
      deletedAt: null,
      ledgerUuid,
      dailyAmount: daily,
      monthlyAmount: monthly,
    });
    notifyChanged();
    onClose();
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button">
          <Text style={styles.headerAction}>取消</Text>
        </Pressable>
        <Text style={styles.title}>预算设置</Text>
        <Pressable onPress={handleSave} hitSlop={8} disabled={!canSave} accessibilityRole="button">
          <Text style={[styles.headerAction, !canSave && styles.headerActionDisabled]}>保存</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.label}>每日预算（元，可留空）</Text>
        <TextInput
          style={styles.input}
          value={dailyText}
          onChangeText={setDailyText}
          placeholder="未设置"
          placeholderTextColor={COLORS.textTertiary}
          keyboardType="numbers-and-punctuation"
          returnKeyType="done"
        />
        {daily === null && <Text style={styles.warn}>金额格式不对，最多两位小数</Text>}

        <Text style={styles.label}>每月预算（元，可留空）</Text>
        <TextInput
          style={styles.input}
          value={monthlyText}
          onChangeText={setMonthlyText}
          placeholder="未设置"
          placeholderTextColor={COLORS.textTertiary}
          keyboardType="numbers-and-punctuation"
          returnKeyType="done"
        />
        {monthly === null && <Text style={styles.warn}>金额格式不对，最多两位小数</Text>}

        <Text style={styles.hint}>
          预算按当前账本保存，并会随云盘同步给家人，两边看到的超支提示一致。{'\n\n'}
          日历上「超出预算」的判定顺序：先看每日预算；没设每日预算就用「每月预算 ÷ 当月天数」；两个都没设就不标色。
        </Text>
      </ScrollView>
    </View>
  );
}

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  title: { fontSize: FONT_SIZE.lg, fontWeight: '500', color: COLORS.text },
  headerAction: { fontSize: FONT_SIZE.md, color: COLORS.accentDark, minWidth: 40 },
  headerActionDisabled: { color: COLORS.textTertiary },

  content: { padding: SPACING.md, paddingBottom: SPACING.xl },
  label: {
    fontSize: FONT_SIZE.sm,
    color: COLORS.textSecondary,
    fontWeight: '500',
    marginTop: SPACING.md,
    marginBottom: SPACING.sm,
  },
  input: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.md,
    height: MIN_TOUCH_SIZE,
    fontSize: FONT_SIZE.md,
    color: COLORS.text,
  },
  warn: { fontSize: FONT_SIZE.xs, color: COLORS.danger, marginTop: SPACING.xs },
  hint: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: SPACING.lg, lineHeight: 18 },
});

const styles = themedStyles(createThemedStyles);
