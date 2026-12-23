import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { TransactionRow } from '../components/TransactionRow';
import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, RADIUS, SPACING, themedStyles, type ThemeColors } from '../constants/theme';
import { useApp } from '../core/context';
import { dateLabel } from '../domain/date';
import { memberShortName } from '../domain/members';
import { formatCents } from '../domain/money';
import { searchTransactions } from '../domain/search';
import { isDerivedSplitTransaction } from '../domain/split';
import { groupByDay, type DayGroup } from '../domain/stats';
import type { Account, Category, MemberProfile, Transaction } from '../domain/types';

export interface SearchScreenProps {
  onClose: () => void;
  /** 点击某笔账：进入编辑 */
  onEdit: (tx: Transaction) => void;
}

/**
 * 账单搜索：按主分类名、子分类名或备注找记录。
 *
 * 范围是整个账本的所有月份（不限于明细页当前选中的月份），
 * 结果按日分组，行样式与明细页一致：点击编辑、长按删除。
 */
export function SearchScreen({ onClose, onEdit }: SearchScreenProps): React.JSX.Element {
  const { repos, ledgerUuid, member, refreshTick, notifyChanged } = useApp();

  const [keyword, setKeyword] = useState('');
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [categories, setCategories] = useState<Map<string, Category>>(new Map());
  const [accounts, setAccounts] = useState<Map<string, Account>>(new Map());
  const [profiles, setProfiles] = useState<MemberProfile[]>([]);
  const [isFamilyLedger, setIsFamilyLedger] = useState(false);

  useEffect(() => {
    if (repos === null || ledgerUuid === null) return;
    setTransactions(repos.listTransactions(ledgerUuid));
    setCategories(new Map(repos.listCategories(ledgerUuid).map((c) => [c.uuid, c])));
    setAccounts(new Map(repos.listAccounts(ledgerUuid).map((a) => [a.uuid, a])));
    setProfiles(repos.listMemberProfiles());
    setIsFamilyLedger(repos.getLedger(ledgerUuid)?.type === 'family');
  }, [repos, ledgerUuid, refreshTick]);

  /** 参与匹配的文本：主分类名、子分类名、备注 */
  const textsOf = useCallback(
    (tx: Transaction): string[] => [
      tx.categoryUuid === null ? '' : (categories.get(tx.categoryUuid)?.name ?? ''),
      tx.subCategoryUuid === null ? '' : (categories.get(tx.subCategoryUuid)?.name ?? ''),
      tx.note,
    ],
    [categories],
  );

  const groups = useMemo(
    () => groupByDay(searchTransactions(transactions, keyword, textsOf)),
    [transactions, keyword, textsOf],
  );

  const showDerivedNotice = useCallback(() => {
    Alert.alert(
      '家庭分摊记录',
      '这笔账由家庭支出自动生成。请切换到家庭账本修改或删除原支出，这里的记录会自动跟着更新。',
    );
  }, []);

  const handlePress = useCallback(
    (tx: Transaction) => {
      if (isDerivedSplitTransaction(tx)) {
        showDerivedNotice();
        return;
      }
      onEdit(tx);
    },
    [onEdit, showDerivedNotice],
  );

  const handleDelete = useCallback(
    (tx: Transaction) => {
      if (repos === null || member === null) return;
      if (isDerivedSplitTransaction(tx)) {
        showDerivedNotice();
        return;
      }
      Alert.alert('删除这笔账？', `${formatCents(tx.amount)} · ${tx.note || '无备注'}`, [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: () => {
            repos.softDeleteTransaction(tx.uuid, Date.now(), member.id);
            notifyChanged();
          },
        },
      ]);
    },
    [repos, member, notifyChanged, showDerivedNotice],
  );

  const renderItem = useCallback(
    ({ item }: { item: DayGroup }) => (
      <View style={styles.dayGroup}>
        <View style={styles.dayHeader}>
          <Text style={styles.dayTitle}>{dateLabel(item.date)}</Text>
          <Text style={styles.dayTotal}>
            {item.expense > 0 && `支 ${formatCents(item.expense)}`}
            {item.expense > 0 && item.income > 0 && '  '}
            {item.income > 0 && `收 ${formatCents(item.income)}`}
          </Text>
        </View>
        {item.transactions.map((tx) => (
          <TransactionRow
            key={tx.uuid}
            tx={tx}
            category={tx.categoryUuid === null ? null : (categories.get(tx.categoryUuid) ?? null)}
            subCategory={
              tx.subCategoryUuid === null ? null : (categories.get(tx.subCategoryUuid) ?? null)
            }
            account={accounts.get(tx.accountUuid) ?? null}
            toAccount={tx.toAccountUuid === null ? null : (accounts.get(tx.toAccountUuid) ?? null)}
            recorderName={
              isFamilyLedger ? memberShortName(tx.createdBy, member, profiles) : null
            }
            payerName={
              isFamilyLedger && tx.paidByMemberId != null && tx.paidByMemberId !== ''
                ? memberShortName(tx.paidByMemberId, member, profiles)
                : null
            }
            onPress={() => handlePress(tx)}
            onLongPress={() => handleDelete(tx)}
          />
        ))}
      </View>
    ),
    [categories, accounts, isFamilyLedger, member, profiles, handleDelete, handlePress],
  );

  const trimmed = keyword.trim();

  return (
    <View style={styles.container}>
      <View style={styles.searchBar}>
        <View style={styles.inputWrap}>
          <Text style={styles.searchIcon}>🔍</Text>
          <TextInput
            style={styles.input}
            value={keyword}
            onChangeText={setKeyword}
            placeholder="搜索分类、子分类或备注"
            placeholderTextColor={COLORS.textTertiary}
            autoFocus
            autoCorrect={false}
            returnKeyType="search"
          />
          {keyword !== '' && (
            <Pressable
              onPress={() => setKeyword('')}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="清空"
            >
              <Text style={styles.clear}>×</Text>
            </Pressable>
          )}
        </View>
        <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button">
          <Text style={styles.cancel}>取消</Text>
        </Pressable>
      </View>

      {trimmed === '' ? (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>输入分类、子分类或备注开始搜索</Text>
          <Text style={styles.emptyHint}>会搜整个账本的所有月份</Text>
        </View>
      ) : groups.length === 0 ? (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>没有找到匹配的账单</Text>
        </View>
      ) : (
        <FlatList
          data={groups}
          keyExtractor={(g) => g.date}
          renderItem={renderItem}
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
        />
      )}
    </View>
  );
}

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },

  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    backgroundColor: COLORS.surface,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  inputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.bgAlt,
    borderRadius: RADIUS.pill,
    paddingHorizontal: SPACING.sm,
    height: MIN_TOUCH_SIZE,
  },
  searchIcon: { fontSize: 16, marginRight: SPACING.xs },
  input: { flex: 1, fontSize: FONT_SIZE.md, color: COLORS.text, paddingVertical: 0 },
  clear: { fontSize: FONT_SIZE.xl, color: COLORS.textTertiary, paddingHorizontal: SPACING.xs },
  cancel: { fontSize: FONT_SIZE.md, color: COLORS.accentDark },

  listContent: { padding: SPACING.md, paddingBottom: SPACING.xl },
  dayGroup: { marginBottom: SPACING.md },
  dayHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.xs,
    paddingHorizontal: SPACING.xs,
  },
  dayTitle: { fontSize: FONT_SIZE.sm, color: COLORS.textSecondary, fontWeight: '500' },
  dayTotal: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary },

  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: SPACING.lg },
  emptyText: { fontSize: FONT_SIZE.md, color: COLORS.textSecondary },
  emptyHint: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: SPACING.xs },
});

const styles = themedStyles(createThemedStyles);
