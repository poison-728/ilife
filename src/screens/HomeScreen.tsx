import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { useApp } from '../core/context';
import { NumberPad } from '../components/NumberPad';
import { accountTypeEmoji } from '../constants/presets';
import { COLORS, FONT_SIZE, RADIUS, SPACING } from '../constants/theme';
import { genUuid } from '../constants/uuid';
import { subCategoriesOf, topLevelCategories, validateCategoryPair } from '../domain/categories';
import { todayString } from '../domain/date';
import { evaluateAmountExpression, formatCents } from '../domain/money';
import type { Account, Category, Transaction, TransactionType } from '../domain/types';

const TYPE_OPTIONS: { key: TransactionType; label: string }[] = [
  { key: 'expense', label: '支出' },
  { key: 'income', label: '收入' },
  { key: 'transfer', label: '转账' },
];

/**
 * 记一笔。
 *
 * 目标：≤ 5 步完成。默认支出 + 默认今天 + 默认账户，
 * 用户实际只需要「输金额 → 点分类 → 保存」三步。
 */
export function HomeScreen(): React.JSX.Element {
  const { repos, ledgerUuid, member, refreshTick, notifyChanged } = useApp();

  const [type, setType] = useState<TransactionType>('expense');
  const [expression, setExpression] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categoryUuid, setCategoryUuid] = useState<string | null>(null);
  const [subCategoryUuid, setSubCategoryUuid] = useState<string | null>(null);
  const [accountUuid, setAccountUuid] = useState<string | null>(null);
  const [toAccountUuid, setToAccountUuid] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [showNote, setShowNote] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (repos === null || ledgerUuid === null) return;
    const cats = repos.listCategories(ledgerUuid);
    const accs = repos.listAccounts(ledgerUuid);
    setCategories(cats);
    setAccounts(accs);

    // 切换账本后原选择可能失效，重置到首个可用项
    const kind = type === 'income' ? 'income' : 'expense';
    const usable = topLevelCategories(cats, kind);
    setCategoryUuid((prev) => (usable.some((c) => c.uuid === prev) ? prev : (usable[0]?.uuid ?? null)));
    setAccountUuid((prev) => (accs.some((a) => a.uuid === prev) ? prev : (accs[0]?.uuid ?? null)));
    setToAccountUuid((prev) => (accs.some((a) => a.uuid === prev) ? prev : (accs[1]?.uuid ?? null)));
  }, [repos, ledgerUuid, refreshTick, type]);

  /** 主分类网格只显示顶级分类；子分类单独一行 */
  const visibleCategories = useMemo(
    () => topLevelCategories(categories, type === 'income' ? 'income' : 'expense'),
    [categories, type],
  );

  /** 当前主分类下的子分类；没有子分类时为空数组，界面不显示这一行 */
  const subCategories = useMemo(
    () => (categoryUuid === null ? [] : subCategoriesOf(categories, categoryUuid)),
    [categories, categoryUuid],
  );

  const selectedCategory = useMemo(
    () => (categoryUuid === null ? null : (categories.find((c) => c.uuid === categoryUuid) ?? null)),
    [categories, categoryUuid],
  );

  // 切换主分类后，原来的子分类不再属于它，必须清掉，否则统计口径会错
  useEffect(() => {
    setSubCategoryUuid((prev) =>
      prev !== null && subCategories.some((s) => s.uuid === prev) ? prev : null,
    );
  }, [subCategories]);

  const amountCents = useMemo(() => evaluateAmountExpression(expression), [expression]);
  const amountValid = amountCents !== null && amountCents > 0;

  const pairError = useMemo(
    () => validateCategoryPair(categoryUuid, subCategoryUuid, categories),
    [categoryUuid, subCategoryUuid, categories],
  );

  const canSubmit =
    amountValid &&
    accountUuid !== null &&
    pairError === null &&
    (type === 'transfer' ? toAccountUuid !== null && toAccountUuid !== accountUuid : categoryUuid !== null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    setTimeout(() => setToast(null), 1600);
  }, []);

  const handleDigit = useCallback((digit: string) => {
    setExpression((prev) => {
      if (digit === '.') {
        // 同一个数字里只允许一个小数点
        const lastNumber = prev.split(/[+\-×÷]/).pop() ?? '';
        if (lastNumber.includes('.')) return prev;
        return prev === '' || /[+\-×÷]$/.test(prev) ? `${prev}0.` : `${prev}.`;
      }
      return prev === '0' ? digit : prev + digit;
    });
  }, []);

  const handleOperator = useCallback((op: string) => {
    setExpression((prev) => {
      if (prev === '') return '';
      // 连续输入运算符时替换掉上一个，而不是叠加
      if (/[+\-×÷]$/.test(prev)) return prev.slice(0, -1) + op;
      return prev + op;
    });
  }, []);

  const handleBackspace = useCallback(() => {
    setExpression((prev) => prev.slice(0, -1));
  }, []);

  const handleSubmit = useCallback(() => {
    if (repos === null || ledgerUuid === null || member === null) return;
    if (!canSubmit || amountCents === null) return;

    const now = Date.now();
    const tx: Transaction = {
      uuid: genUuid(),
      updatedAt: now,
      deletedAt: null,
      ledgerUuid,
      accountUuid: accountUuid!,
      toAccountUuid: type === 'transfer' ? toAccountUuid : null,
      categoryUuid: type === 'transfer' ? null : categoryUuid,
      subCategoryUuid: type === 'transfer' ? null : subCategoryUuid,
      type,
      amount: amountCents,
      occurredOn: todayString(new Date(now)),
      note: note.trim(),
      createdBy: member.id,
      updatedBy: member.id,
      createdAt: now,
    };

    repos.saveTransaction(tx);
    setExpression('');
    setNote('');
    setShowNote(false);
    notifyChanged();
    showToast(`已记 ${formatCents(amountCents)}`);
  }, [
    repos, ledgerUuid, member, canSubmit, amountCents, accountUuid, toAccountUuid,
    categoryUuid, subCategoryUuid, type, note, notifyChanged, showToast,
  ]);

  return (
    <View style={styles.container}>
      {/* 类型切换 */}
      <View style={styles.typeBar}>
        {TYPE_OPTIONS.map((opt) => (
          <Pressable
            key={opt.key}
            style={[styles.typeTab, type === opt.key && styles.typeTabActive]}
            onPress={() => setType(opt.key)}
            accessibilityRole="button"
          >
            <Text style={[styles.typeText, type === opt.key && styles.typeTextActive]}>
              {opt.label}
            </Text>
          </Pressable>
        ))}
      </View>

      {/* 金额 */}
      <View style={styles.amountArea}>
        <Text
          style={[
            styles.amount,
            type === 'income' && styles.amountIncome,
            type === 'expense' && styles.amountExpense,
          ]}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {expression === '' ? '0.00' : expression}
        </Text>
        {expression !== '' && amountCents !== null && expression !== formatCents(amountCents, { symbol: '' }) && (
          <Text style={styles.amountHint}>= {formatCents(amountCents)}</Text>
        )}
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.scrollContent}>
        {/* 分类（转账时换成目标账户） */}
        {type === 'transfer' ? (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>转到</Text>
            <View style={styles.chipRow}>
              {accounts.map((acc) => (
                <Pressable
                  key={acc.uuid}
                  style={[styles.chip, toAccountUuid === acc.uuid && styles.chipActive]}
                  onPress={() => setToAccountUuid(acc.uuid)}
                >
                  <Text style={[styles.chipText, toAccountUuid === acc.uuid && styles.chipTextActive]}>
                    {accountTypeEmoji(acc.type)} {acc.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>分类</Text>
            <View style={styles.categoryGrid}>
              {visibleCategories.map((cat) => (
                <Pressable
                  key={cat.uuid}
                  style={[styles.categoryItem, categoryUuid === cat.uuid && styles.categoryItemActive]}
                  onPress={() => setCategoryUuid(cat.uuid)}
                  accessibilityRole="button"
                  accessibilityLabel={cat.name}
                >
                  <Text style={styles.categoryEmoji}>{cat.icon}</Text>
                  <Text style={styles.categoryName} numberOfLines={1}>
                    {cat.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        {/* 子分类：仅当所选主分类下有子分类时才出现，不选也能直接保存 */}
        {type !== 'transfer' && subCategories.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>
              {selectedCategory?.name ?? '分类'} · 细分（可选）
            </Text>
            <View style={styles.chipRow}>
              {subCategories.map((sub) => (
                <Pressable
                  key={sub.uuid}
                  style={[styles.chip, subCategoryUuid === sub.uuid && styles.chipActive]}
                  onPress={() =>
                    setSubCategoryUuid((prev) => (prev === sub.uuid ? null : sub.uuid))
                  }
                  accessibilityRole="button"
                  accessibilityLabel={sub.name}
                >
                  <Text
                    style={[styles.chipText, subCategoryUuid === sub.uuid && styles.chipTextActive]}
                  >
                    {sub.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        {/* 账户 */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{type === 'transfer' ? '从' : '账户'}</Text>
          <View style={styles.chipRow}>
            {accounts.map((acc) => (
              <Pressable
                key={acc.uuid}
                style={[styles.chip, accountUuid === acc.uuid && styles.chipActive]}
                onPress={() => setAccountUuid(acc.uuid)}
              >
                <Text style={[styles.chipText, accountUuid === acc.uuid && styles.chipTextActive]}>
                  {accountTypeEmoji(acc.type)} {acc.name}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        {/* 备注 */}
        <View style={styles.section}>
          {showNote ? (
            <TextInput
              style={styles.noteInput}
              value={note}
              onChangeText={setNote}
              placeholder="添加备注"
              placeholderTextColor={COLORS.textTertiary}
              maxLength={60}
              returnKeyType="done"
              onSubmitEditing={() => setShowNote(false)}
            />
          ) : (
            <Pressable style={styles.noteToggle} onPress={() => setShowNote(true)}>
              <Text style={styles.noteToggleText}>＋ 添加备注</Text>
            </Pressable>
          )}
        </View>
      </ScrollView>

      {toast !== null && (
        <View style={styles.toast}>
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      )}

      <NumberPad
        onDigit={handleDigit}
        onOperator={handleOperator}
        onBackspace={handleBackspace}
        onClear={() => setExpression('')}
        onSubmit={handleSubmit}
        submitLabel="保存"
        submitDisabled={!canSubmit}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  typeBar: {
    flexDirection: 'row',
    padding: SPACING.sm,
    gap: SPACING.sm,
    backgroundColor: COLORS.background,
  },
  typeTab: {
    flex: 1,
    height: 40,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.bgAlt,
  },
  typeTabActive: { backgroundColor: COLORS.accent },
  typeText: { fontSize: FONT_SIZE.md, color: COLORS.textSecondary },
  typeTextActive: { color: COLORS.white, fontWeight: '500' },

  amountArea: {
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    alignItems: 'flex-end',
  },
  amount: { fontSize: FONT_SIZE.display, fontWeight: '500', color: COLORS.text },
  amountExpense: { color: COLORS.expense },
  amountIncome: { color: COLORS.income },
  amountHint: { fontSize: FONT_SIZE.sm, color: COLORS.textTertiary, marginTop: SPACING.xs },

  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: SPACING.md, paddingBottom: SPACING.md },
  section: { marginBottom: SPACING.md },
  sectionTitle: {
    fontSize: FONT_SIZE.sm,
    color: COLORS.textSecondary,
    marginBottom: SPACING.sm,
  },

  categoryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
  categoryItem: {
    // 一行 5 个：14 个支出分类只占 3 行（原来 4 行），
    // 把省下的高度留给下面的「细分」行——它才是新增的必见信息。
    width: '18%',
    aspectRatio: 1,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  categoryItemActive: { borderColor: COLORS.accent, backgroundColor: COLORS.surfaceAlt },
  categoryEmoji: { fontSize: 20 },
  categoryName: { fontSize: FONT_SIZE.xs, color: COLORS.textSecondary, marginTop: 2 },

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

  noteToggle: { height: 40, justifyContent: 'center' },
  noteToggleText: { fontSize: FONT_SIZE.sm, color: COLORS.textTertiary },
  noteInput: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.md,
    height: 40,
    fontSize: FONT_SIZE.md,
    color: COLORS.text,
  },

  toast: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 300,
    alignItems: 'center',
  },
  toastText: {
    backgroundColor: COLORS.overlay,
    color: COLORS.white,
    fontSize: FONT_SIZE.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.pill,
  },
});
