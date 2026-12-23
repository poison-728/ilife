import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { useApp } from '../core/context';
import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, RADIUS, SPACING, themedStyles, type ThemeColors } from '../constants/theme';
import { genUuid } from '../constants/uuid';
import { subCategoriesOf, topLevelCategories } from '../domain/categories';
import type { Category } from '../domain/types';

/**
 * 子分类管理：给某个主分类增删子分类。
 *
 * 删除用软删除而非物理删除——已记的交易仍然引用这个 uuid，
 * 物理删除会让明细页显示「未知」，而且同步时对端会把它当成从未存在。
 */
export function SubCategoryManageScreen({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { repos, ledgerUuid, refreshTick, notifyChanged } = useApp();

  const [categories, setCategories] = useState<Category[]>([]);
  const [parentUuid, setParentUuid] = useState<string | null>(null);
  const [newName, setNewName] = useState('');

  useEffect(() => {
    if (repos === null || ledgerUuid === null) return;
    const all = repos.listCategories(ledgerUuid);
    setCategories(all);
    const tops = [...topLevelCategories(all, 'expense'), ...topLevelCategories(all, 'income')];
    setParentUuid((prev) => (prev !== null && tops.some((t) => t.uuid === prev) ? prev : (tops[0]?.uuid ?? null)));
  }, [repos, ledgerUuid, refreshTick]);

  const topCategories = useMemo(
    () => [...topLevelCategories(categories, 'expense'), ...topLevelCategories(categories, 'income')],
    [categories],
  );

  const subs = useMemo(
    () => (parentUuid === null ? [] : subCategoriesOf(categories, parentUuid)),
    [categories, parentUuid],
  );

  const parent = useMemo(
    () => (parentUuid === null ? null : (categories.find((c) => c.uuid === parentUuid) ?? null)),
    [categories, parentUuid],
  );

  const handleAdd = useCallback(() => {
    if (repos === null || parentUuid === null || parent === null) return;
    const name = newName.trim();
    if (name === '') return;
    if (name.length > 12) {
      Alert.alert('名称太长', '子分类名称最多 12 个字');
      return;
    }
    if (subs.some((s) => s.name === name)) {
      Alert.alert('已存在', `「${name}」已经是这个分类下的子分类了`);
      return;
    }

    const now = Date.now();
    repos.saveCategory({
      uuid: genUuid(),
      updatedAt: now,
      deletedAt: null,
      ledgerUuid: parent.ledgerUuid,
      parentUuid,
      name,
      kind: parent.kind,
      icon: '🏷️',
      color: parent.color,
      sortOrder: subs.length,
    });
    setNewName('');
    notifyChanged();
  }, [repos, parentUuid, parent, newName, subs, notifyChanged]);

  const handleDelete = useCallback(
    (sub: Category) => {
      if (repos === null) return;
      Alert.alert(
        `删除「${sub.name}」？`,
        '已经记过的账会保留，但不再显示这个细分标签。',
        [
          { text: '取消', style: 'cancel' },
          {
            text: '删除',
            style: 'destructive',
            onPress: () => {
              const now = Date.now();
              repos.saveCategory({ ...sub, updatedAt: now, deletedAt: now });
              notifyChanged();
            },
          },
        ],
      );
    },
    [repos, notifyChanged],
  );

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>子分类管理</Text>
        <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button">
          <Text style={styles.close}>完成</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.label}>选择主分类</Text>
        <View style={styles.chipRow}>
          {topCategories.map((cat) => (
            <Pressable
              key={cat.uuid}
              style={[styles.chip, parentUuid === cat.uuid && styles.chipActive]}
              onPress={() => setParentUuid(cat.uuid)}
            >
              <Text style={[styles.chipText, parentUuid === cat.uuid && styles.chipTextActive]}>
                {cat.icon} {cat.name}
              </Text>
            </Pressable>
          ))}
        </View>

        <Text style={styles.label}>
          {parent?.name ?? ''} 的子分类（{subs.length}）
        </Text>
        {subs.length === 0 ? (
          <Text style={styles.empty}>还没有子分类，在下面加一个</Text>
        ) : (
          subs.map((sub) => (
            <View key={sub.uuid} style={styles.subRow}>
              <Text style={styles.subName}>{sub.name}</Text>
              <Pressable
                style={styles.deleteBtn}
                onPress={() => handleDelete(sub)}
                accessibilityRole="button"
                accessibilityLabel={`删除 ${sub.name}`}
              >
                <Text style={styles.deleteText}>删除</Text>
              </Pressable>
            </View>
          ))
        )}

        <View style={styles.addRow}>
          <TextInput
            style={styles.input}
            value={newName}
            onChangeText={setNewName}
            placeholder="新子分类名称"
            placeholderTextColor={COLORS.textTertiary}
            maxLength={12}
            returnKeyType="done"
            onSubmitEditing={handleAdd}
          />
          <Pressable
            style={[styles.addBtn, newName.trim() === '' && styles.addBtnDisabled]}
            onPress={handleAdd}
            disabled={newName.trim() === ''}
          >
            <Text style={styles.addBtnText}>添加</Text>
          </Pressable>
        </View>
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
  close: { fontSize: FONT_SIZE.md, color: COLORS.accentDark },

  content: { padding: SPACING.md },
  label: {
    fontSize: FONT_SIZE.sm,
    color: COLORS.textSecondary,
    fontWeight: '500',
    marginTop: SPACING.md,
    marginBottom: SPACING.sm,
  },

  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
  chip: {
    paddingHorizontal: SPACING.md,
    height: 36,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  chipActive: { borderColor: COLORS.accent, backgroundColor: COLORS.surfaceAlt },
  chipText: { fontSize: FONT_SIZE.sm, color: COLORS.textSecondary },
  chipTextActive: { color: COLORS.accentDark, fontWeight: '500' },

  subRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    minHeight: MIN_TOUCH_SIZE,
    marginBottom: SPACING.xs,
  },
  subName: { fontSize: FONT_SIZE.md, color: COLORS.text },
  deleteBtn: { paddingHorizontal: SPACING.sm, paddingVertical: SPACING.xs },
  deleteText: { fontSize: FONT_SIZE.sm, color: COLORS.danger },

  empty: { fontSize: FONT_SIZE.sm, color: COLORS.textTertiary, paddingVertical: SPACING.md },

  addRow: { flexDirection: 'row', gap: SPACING.sm, marginTop: SPACING.md },
  input: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.md,
    height: MIN_TOUCH_SIZE,
    fontSize: FONT_SIZE.md,
    color: COLORS.text,
  },
  addBtn: {
    paddingHorizontal: SPACING.lg,
    height: MIN_TOUCH_SIZE,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addBtnDisabled: { backgroundColor: COLORS.borderSubtle },
  addBtnText: { fontSize: FONT_SIZE.md, color: COLORS.white, fontWeight: '500' },
});

const styles = themedStyles(createThemedStyles);
