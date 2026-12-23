import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { useApp } from '../core/context';
import { DatePicker } from '../components/DatePicker';
import { NumberPad } from '../components/NumberPad';
import { accountTypeEmoji } from '../constants/presets';
import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, RADIUS, SPACING, themedStyles, type ThemeColors } from '../constants/theme';
import { genUuid } from '../constants/uuid';
import { subCategoriesOf, topLevelCategories, validateCategoryPair } from '../domain/categories';
import { dateShortLabel, todayString } from '../domain/date';
import { familyMemberDisplays, type MemberDisplay } from '../domain/members';
import { evaluateAmountExpression, formatCents } from '../domain/money';
import { isValidSplitPayer, splitBySelfPercent, splitEqually } from '../domain/split';
import type { Account, Category, Ledger, Transaction, TransactionType } from '../domain/types';

const TYPE_OPTIONS: { key: TransactionType; label: string }[] = [
  { key: 'expense', label: '支出' },
  { key: 'income', label: '收入' },
  { key: 'transfer', label: '转账' },
];

const MAX_SUB_NAME_LENGTH = 12;

/** 两人家庭账本的分摊方式；每笔都可以单独选择是否启用 */
type SplitMode = 'equal' | 'selfAll' | 'otherAll';

const SPLIT_MODE_OPTIONS: { key: SplitMode; label: string }[] = [
  { key: 'equal', label: '平分' },
  { key: 'selfAll', label: '我全承担' },
  { key: 'otherAll', label: '对方全承担' },
];

function initialSplitMode(
  editing: Transaction | null,
  selfMemberId: string | undefined,
): SplitMode {
  const shares = editing?.splitShares;
  if (!Array.isArray(shares) || selfMemberId === undefined) return 'equal';
  const selfShare = shares.find((share) => share.memberId === selfMemberId);
  if (selfShare === undefined) return 'equal';
  if (selfShare.amount === 0) return 'otherAll';
  if (selfShare.amount === editing?.amount) return 'selfAll';
  return 'equal';
}

export interface EntryScreenProps {
  /** 传入则为编辑模式；不传为新增 */
  editing?: Transaction | null;
  onClose: () => void;
}

/**
 * 记账 / 编辑账目。
 *
 * 布局按「主类别 → 子标签 → 账户 → 金额 → 日期 → 备注」自上而下分区，
 * 与参考图一致：一屏内按顺序填，不必逐步跳转。
 *
 * 子标签必选：分类体系的价值在于能下钻分析，
 * 「其他」这类兜底分类也配了预设，且可在此页内联添加，不会卡住。
 *
 * 编辑模式复用同一套 UI：传入 existing 即预填，保存时按原 uuid 覆盖。
 * 余额由交易推导，所以改金额/账户会自动反映到净资产，无需额外处理。
 */
export function EntryScreen({ editing = null, onClose }: EntryScreenProps): React.JSX.Element {
  const { repos, ledgerUuid, member, refreshTick, notifyChanged } = useApp();

  const [type, setType] = useState<TransactionType>(editing?.type ?? 'expense');
  const [expression, setExpression] = useState(
    editing === null ? '' : formatCents(editing.amount, { symbol: '' }),
  );
  const [categories, setCategories] = useState<Category[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [categoryUuid, setCategoryUuid] = useState<string | null>(editing?.categoryUuid ?? null);
  const [subCategoryUuid, setSubCategoryUuid] = useState<string | null>(editing?.subCategoryUuid ?? null);
  const [accountUuid, setAccountUuid] = useState<string | null>(editing?.accountUuid ?? null);
  const [toAccountUuid, setToAccountUuid] = useState<string | null>(editing?.toAccountUuid ?? null);
  const [occurredOn, setOccurredOn] = useState(editing?.occurredOn ?? todayString());
  const [note, setNote] = useState(editing?.note ?? '');
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showSubInput, setShowSubInput] = useState(false);
  const [newSubName, setNewSubName] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  /** 仅家庭账本的支出可选启用 AA 分摊；普通支出保持原流程 */
  const [splitEnabled, setSplitEnabled] = useState(
    editing !== null && Array.isArray(editing.splitShares) && editing.splitShares.length > 0,
  );
  const [splitMode, setSplitMode] = useState<SplitMode>(() =>
    initialSplitMode(editing, member?.id),
  );
  const [paidByMemberId, setPaidByMemberId] = useState<string | null>(
    editing?.paidByMemberId ?? null,
  );
  const [familyMembers, setFamilyMembers] = useState<MemberDisplay[]>([]);
  /**
   * 系统键盘是否已弹出。
   *
   * 自绘数字键盘与系统键盘**必须互斥**：同时占屏会把上方的分类区挤到 0 高度，
   * 备注输入框的光标手柄还会压在数字键上（用户真机截图里的现象）。
   * 参考做法是：平时用自绘键盘，点备注时系统键盘顶上来、数字键盘让位。
   */
  const [systemKeyboardUp, setSystemKeyboardUp] = useState(false);

  useEffect(() => {
    const showSub = Keyboard.addListener('keyboardDidShow', () => setSystemKeyboardUp(true));
    const hideSub = Keyboard.addListener('keyboardDidHide', () => setSystemKeyboardUp(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  useEffect(() => {
    if (repos === null || ledgerUuid === null) return;
    const cats = repos.listCategories(ledgerUuid);
    const accs = repos.listAccounts(ledgerUuid);
    const currentLedger = repos.getLedger(ledgerUuid);
    setCategories(cats);
    setAccounts(accs);
    setLedger(currentLedger);
    setFamilyMembers(
      currentLedger?.type === 'family'
        ? familyMemberDisplays(repos.listTransactions(ledgerUuid), repos.listMemberProfiles(), member)
        : [],
    );

    // 切换账本/类型后原选择可能失效，重置到首个可用项
    const kind = type === 'income' ? 'income' : 'expense';
    const usable = topLevelCategories(cats, kind);
    setCategoryUuid((prev) => (usable.some((c) => c.uuid === prev) ? prev : (usable[0]?.uuid ?? null)));
    setAccountUuid((prev) => (accs.some((a) => a.uuid === prev) ? prev : (accs[0]?.uuid ?? null)));
    setToAccountUuid((prev) => (accs.some((a) => a.uuid === prev) ? prev : (accs[1]?.uuid ?? null)));
  }, [repos, ledgerUuid, refreshTick, type, member]);

  /** 主类别网格只显示顶级分类；子标签单独一行 */
  const visibleCategories = useMemo(
    () => topLevelCategories(categories, type === 'income' ? 'income' : 'expense'),
    [categories, type],
  );

  const subCategories = useMemo(
    () => (categoryUuid === null ? [] : subCategoriesOf(categories, categoryUuid)),
    [categories, categoryUuid],
  );

  const selectedCategory = useMemo(
    () => (categoryUuid === null ? null : (categories.find((c) => c.uuid === categoryUuid) ?? null)),
    [categories, categoryUuid],
  );

  // 切换主类别后，原来的子标签不再属于它，必须清掉，否则统计口径会错
  useEffect(() => {
    setSubCategoryUuid((prev) =>
      prev !== null && subCategories.some((s) => s.uuid === prev) ? prev : null,
    );
    setShowSubInput(false);
    setNewSubName('');
  }, [categoryUuid, subCategories]);

  const amountCents = useMemo(() => evaluateAmountExpression(expression), [expression]);
  const amountValid = amountCents !== null && amountCents > 0;

  const selfDisplay = useMemo(
    () => familyMembers.find((display) => display.isSelf) ?? null,
    [familyMembers],
  );
  const otherDisplay = useMemo(
    () => familyMembers.find((display) => !display.isSelf) ?? null,
    [familyMembers],
  );
  /** 两位成员都已识别时，才允许设置分摊；对方未同步昵称但历史账目里有 ID 也足够 */
  const splitAvailable =
    type === 'expense' &&
    ledger?.type === 'family' &&
    selfDisplay !== null &&
    otherDisplay !== null;
  const splitActive = splitAvailable && splitEnabled;

  const splitShares = useMemo(() => {
    if (!splitActive || !amountValid || amountCents === null || !splitAvailable) return null;
    if (selfDisplay === null || otherDisplay === null) return null;
    if (splitMode === 'equal') {
      // 按成员 ID 排序后再分，保证两台手机各自打开编辑页时，平分余下的 1 分不会跟着“谁是本机”换人。
      return splitEqually(amountCents, [selfDisplay.memberId, otherDisplay.memberId].sort());
    }
    return splitBySelfPercent(
      amountCents,
      selfDisplay.memberId,
      otherDisplay.memberId,
      splitMode === 'selfAll' ? 100 : 0,
    );
  }, [splitActive, amountValid, amountCents, splitAvailable, selfDisplay, otherDisplay, splitMode]);

  // 首次启用分摊、或同步后成员列表变化时，保证付款人仍是当前两位成员之一。
  useEffect(() => {
    if (!splitActive || selfDisplay === null || otherDisplay === null) return;
    if (paidByMemberId !== selfDisplay.memberId && paidByMemberId !== otherDisplay.memberId) {
      setPaidByMemberId(selfDisplay.memberId);
    }
  }, [splitActive, selfDisplay, otherDisplay, paidByMemberId]);

  const handleToggleSplit = useCallback(() => {
    if (!splitAvailable || selfDisplay === null) return;
    const next = !splitEnabled;
    setSplitEnabled(next);
    if (next && (paidByMemberId === null || paidByMemberId === '')) {
      setPaidByMemberId(selfDisplay.memberId);
    }
  }, [splitAvailable, selfDisplay, splitEnabled, paidByMemberId]);

  const pairError = useMemo(
    () => validateCategoryPair(categoryUuid, subCategoryUuid, categories),
    [categoryUuid, subCategoryUuid, categories],
  );

  /** 子标签必选：转账没有分类，单独判定 */
  const needsCategory = type !== 'transfer';
  const subValid = !needsCategory || subCategoryUuid !== null;

  const splitValid =
    !splitActive || (splitShares !== null && isValidSplitPayer(splitShares, paidByMemberId));

  const canSubmit =
    amountValid &&
    accountUuid !== null &&
    pairError === null &&
    subValid &&
    splitValid &&
    (type === 'transfer' ? toAccountUuid !== null && toAccountUuid !== accountUuid : categoryUuid !== null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    setTimeout(() => setToast(null), 1600);
  }, []);

  const handleDigit = useCallback((digit: string) => {
    setExpression((prev) => {
      if (digit === '.') {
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
      if (/[+\-×÷]$/.test(prev)) return prev.slice(0, -1) + op;
      return prev + op;
    });
  }, []);

  const handleBackspace = useCallback(() => {
    setExpression((prev) => prev.slice(0, -1));
  }, []);

  /** 内联添加子标签：省得为加一个标签跳去管理页再回来 */
  const handleAddSub = useCallback(() => {
    if (repos === null || selectedCategory === null) return;
    const name = newSubName.trim();
    if (name === '') return;
    if (name.length > MAX_SUB_NAME_LENGTH) {
      showToast(`子标签最多 ${MAX_SUB_NAME_LENGTH} 个字`);
      return;
    }
    if (subCategories.some((s) => s.name === name)) {
      showToast('这个子标签已经存在');
      return;
    }

    const now = Date.now();
    const uuid = genUuid();
    repos.saveCategory({
      uuid,
      updatedAt: now,
      deletedAt: null,
      ledgerUuid: selectedCategory.ledgerUuid,
      parentUuid: selectedCategory.uuid,
      name,
      kind: selectedCategory.kind,
      icon: '🏷️',
      color: selectedCategory.color,
      sortOrder: subCategories.length,
    });
    setNewSubName('');
    setShowSubInput(false);
    notifyChanged();
    // 新建的立刻选中，省一次点击
    setSubCategoryUuid(uuid);
  }, [repos, selectedCategory, newSubName, subCategories, notifyChanged, showToast]);

  const handleSubmit = useCallback(() => {
    if (repos === null || ledgerUuid === null || member === null) return;
    if (!canSubmit || amountCents === null) return;

    const useSplit = splitActive && type === 'expense' && ledger?.type === 'family';
    const sharesForSave = useSplit ? splitShares : null;
    if (useSplit && (sharesForSave === null || !isValidSplitPayer(sharesForSave, paidByMemberId))) {
      return;
    }

    const now = Date.now();
    const tx: Transaction = {
      // 编辑时沿用原 uuid：saveTransaction 按 uuid 覆盖，不会产生重复记录
      uuid: editing?.uuid ?? genUuid(),
      updatedAt: now,
      deletedAt: null,
      ledgerUuid,
      accountUuid: accountUuid!,
      toAccountUuid: type === 'transfer' ? toAccountUuid : null,
      categoryUuid: type === 'transfer' ? null : categoryUuid,
      subCategoryUuid: type === 'transfer' ? null : subCategoryUuid,
      type,
      amount: amountCents,
      occurredOn,
      note: note.trim(),
      createdBy: editing?.createdBy ?? member.id,
      updatedBy: member.id,
      createdAt: editing?.createdAt ?? now,
      paidByMemberId: useSplit ? paidByMemberId : null,
      splitShares: sharesForSave,
    };

    repos.saveTransaction(tx);
    notifyChanged();
    showToast(editing === null ? `已记 ${formatCents(amountCents)}` : '已保存');
    if (editing === null) {
      setExpression('');
      setNote('');
    } else {
      onClose();
    }
  }, [
    repos, ledgerUuid, member, canSubmit, amountCents, editing, accountUuid,
    toAccountUuid, categoryUuid, subCategoryUuid, type, occurredOn, note,
    splitActive, ledger, splitShares, paidByMemberId,
    notifyChanged, showToast, onClose,
  ]);

  return (
    <View style={styles.container}>
      {/* 顶栏：类型切换 + 取消 */}
      <View style={styles.header}>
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
        <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button">
          <Text style={styles.close}>取消</Text>
        </Pressable>
      </View>

      {/* 记账前先明确钱记到哪本账：个人 / 家庭共用一套界面，不写清楚很容易记错 */}
      {ledger !== null && (
        <View
          style={[styles.ledgerHint, ledger.type === 'family' && styles.ledgerHintFamily]}
          accessible
          accessibilityLabel={`${editing === null ? '记入' : '所属账本'}：${ledger.name}，${
            ledger.type === 'family' ? '家庭账本，两人共用' : '个人账本，仅自己'
          }`}
        >
          <Text style={styles.ledgerHintLabel}>{editing === null ? '记入' : '所属'}</Text>
          <Text style={styles.ledgerHintName} numberOfLines={1}>
            {ledger.type === 'family' ? '🏠 ' : '📒 '}
            {ledger.name}
          </Text>
          <View
            style={[
              styles.ledgerHintTag,
              ledger.type === 'family' && styles.ledgerHintTagFamily,
            ]}
          >
            <Text
              style={[
                styles.ledgerHintTagText,
                ledger.type === 'family' && styles.ledgerHintTagTextFamily,
              ]}
            >
              {ledger.type === 'family' ? '两人共用' : '仅自己'}
            </Text>
          </View>
        </View>
      )}

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        // 系统键盘弹起时，点分类/账户要一次生效，而不是第一次只收键盘
        keyboardShouldPersistTaps="handled"
      >
        {/* ① 主类别 */}
        {type !== 'transfer' && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>主类别</Text>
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

        {/* ② 子标签（必选） */}
        {type !== 'transfer' && categoryUuid !== null && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>
              {selectedCategory?.name ?? '分类'} · 子标签
              {subCategoryUuid === null && <Text style={styles.required}> *</Text>}
            </Text>
            <View style={styles.chipRow}>
              {subCategories.map((sub) => (
                <Pressable
                  key={sub.uuid}
                  style={[styles.chip, subCategoryUuid === sub.uuid && styles.chipActive]}
                  onPress={() => setSubCategoryUuid(sub.uuid)}
                  accessibilityRole="button"
                  accessibilityLabel={sub.name}
                >
                  <Text style={[styles.chipText, subCategoryUuid === sub.uuid && styles.chipTextActive]}>
                    {sub.name}
                  </Text>
                </Pressable>
              ))}
              <Pressable
                style={styles.addChip}
                onPress={() => setShowSubInput((v) => !v)}
                accessibilityRole="button"
              >
                <Text style={styles.addChipText}>＋ 添加</Text>
              </Pressable>
            </View>

            {showSubInput && (
              <View style={styles.subInputRow}>
                <TextInput
                  style={styles.subInput}
                  value={newSubName}
                  onChangeText={setNewSubName}
                  placeholder={`给「${selectedCategory?.name ?? ''}」加一个子标签`}
                  placeholderTextColor={COLORS.textTertiary}
                  maxLength={MAX_SUB_NAME_LENGTH}
                  autoFocus
                  returnKeyType="done"
                  onSubmitEditing={handleAddSub}
                />
                <Pressable
                  style={[styles.subAddBtn, newSubName.trim() === '' && styles.subAddBtnDisabled]}
                  onPress={handleAddSub}
                  disabled={newSubName.trim() === ''}
                >
                  <Text style={styles.subAddBtnText}>添加</Text>
                </Pressable>
              </View>
            )}
          </View>
        )}

        {/* ③ 账户 */}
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

        {type === 'transfer' && (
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
        )}

        {/* 家庭账本专属：可选 AA 分摊。普通个人账本完全不显示这一块 */}
        {type === 'expense' && ledger?.type === 'family' && (
          <View style={styles.section}>
            <View style={styles.splitHeader}>
              <View style={styles.splitHeaderText}>
                <Text style={styles.splitTitle}>家庭分摊</Text>
                <Text style={styles.splitIntro}>可选 · 按各自承担的份额记入个人账本</Text>
              </View>
              <Pressable
                style={[
                  styles.splitToggle,
                  splitEnabled && styles.splitToggleActive,
                  !splitAvailable && styles.splitToggleDisabled,
                ]}
                onPress={handleToggleSplit}
                disabled={!splitAvailable}
                accessibilityRole="switch"
                accessibilityLabel="家庭分摊"
                accessibilityState={{ checked: splitEnabled, disabled: !splitAvailable }}
              >
                <Text
                  style={[
                    styles.splitToggleText,
                    splitEnabled && styles.splitToggleTextActive,
                    !splitAvailable && styles.splitToggleTextDisabled,
                  ]}
                >
                  {splitEnabled ? '已启用' : '启用'}
                </Text>
              </Pressable>
            </View>

            {selfDisplay === null || otherDisplay === null ? (
              <Text style={styles.splitHint}>
                另一位家庭成员同步后，就可以选择谁付钱、两人怎么分。
              </Text>
            ) : splitEnabled ? (
              <>
                <Text style={styles.splitLabel}>谁付的钱</Text>
                <View style={styles.chipRow}>
                  {[selfDisplay, otherDisplay].map((display) => {
                    const selected = paidByMemberId === display.memberId;
                    return (
                      <Pressable
                        key={display.memberId}
                        style={[styles.chip, selected && styles.chipActive]}
                        onPress={() => setPaidByMemberId(display.memberId)}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        accessibilityLabel={`${display.nickname}付的钱`}
                      >
                        <Text style={[styles.chipText, selected && styles.chipTextActive]}>
                          {display.avatar} {display.isSelf ? '你' : display.nickname}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <Text style={styles.splitLabel}>怎么分</Text>
                <View style={styles.splitModeRow}>
                  {SPLIT_MODE_OPTIONS.map((opt) => {
                    const selected = splitMode === opt.key;
                    return (
                      <Pressable
                        key={opt.key}
                        style={[styles.splitModeChip, selected && styles.chipActive]}
                        onPress={() => setSplitMode(opt.key)}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                      >
                        <Text style={[styles.chipText, selected && styles.chipTextActive]}>
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {amountCents !== null && amountValid && splitShares !== null ? (
                  <View style={styles.splitPreview}>
                    {splitShares.map((share) => {
                      const display =
                        share.memberId === selfDisplay.memberId ? selfDisplay : otherDisplay;
                      return (
                        <View key={share.memberId} style={styles.splitShareRow}>
                          <Text style={styles.splitShareName} numberOfLines={1}>
                            {display.avatar} {display.isSelf ? '你' : display.nickname}承担
                          </Text>
                          <Text style={styles.splitShareAmount}>{formatCents(share.amount)}</Text>
                        </View>
                      );
                    })}
                    {splitMode === 'equal' &&
                      splitShares.length === 2 &&
                      splitShares[0]!.amount !== splitShares[1]!.amount && (
                        <Text style={styles.splitRounding}>
                          平分除不尽的 1 分已按成员顺序补齐，两边承担金额仍合计为总额。
                        </Text>
                      )}
                    <Text style={styles.splitNote}>
                      家庭账本仍按 {formatCents(amountCents)} 记一笔；各人的份额会自动出现在自己的个人账本「家庭分摊」中，无需再记。
                    </Text>
                  </View>
                ) : (
                  <Text style={styles.splitHint}>填好金额后，这里会显示各自承担的金额。</Text>
                )}
              </>
            ) : (
              <Text style={styles.splitHint}>启用后可以选择谁付的钱、两人各承担多少。</Text>
            )}
          </View>
        )}
      </ScrollView>

      {/* ④ 金额 + ⑥ 备注（固定在底部，键盘之上） */}
      <View style={styles.bottom}>
        {/* 点金额区收起系统键盘，回到自绘键盘 */}
        <Pressable
          style={styles.amountRow}
          onPress={Keyboard.dismiss}
          accessibilityRole="button"
          accessibilityLabel="金额输入区"
        >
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
        </Pressable>

        {expression !== '' && amountCents !== null && expression !== formatCents(amountCents, { symbol: '' }) && (
          <Text style={styles.amountHint}>= {formatCents(amountCents)}</Text>
        )}

        <TextInput
          style={styles.noteInput}
          value={note}
          onChangeText={setNote}
          placeholder="备注：点击填写备注"
          placeholderTextColor={COLORS.textTertiary}
          maxLength={60}
          returnKeyType="done"
          onSubmitEditing={Keyboard.dismiss}
          blurOnSubmit
        />

        {!canSubmit && amountValid && type !== 'transfer' && subCategoryUuid === null && (
          <Text style={styles.hint}>还需要选一个子标签</Text>
        )}
      </View>

      {toast !== null && (
        <View style={styles.toast}>
          <Text style={styles.toastText}>{toast}</Text>
        </View>
      )}

      {/* 系统键盘弹起时让位：两个键盘同时占屏会把分类区挤没 */}
      {!systemKeyboardUp && (
        <NumberPad
          onDigit={handleDigit}
          onOperator={handleOperator}
          onBackspace={handleBackspace}
          onClear={() => setExpression('')}
          onSubmit={handleSubmit}
          onDatePress={() => setShowDatePicker(true)}
          dateLabel={dateShortLabel(occurredOn)}
          submitLabel={editing === null ? '完成' : '保存'}
          submitDisabled={!canSubmit}
        />
      )}

      <DatePicker
        visible={showDatePicker}
        value={occurredOn}
        onSelect={setOccurredOn}
        onClose={() => setShowDatePicker(false)}
      />
    </View>
  );
}

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.sm,
    gap: SPACING.sm,
  },
  typeBar: { flex: 1, flexDirection: 'row', gap: SPACING.sm },
  typeTab: {
    flex: 1,
    height: 38,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.bgAlt,
  },
  typeTabActive: { backgroundColor: COLORS.accent },
  typeText: { fontSize: FONT_SIZE.md, color: COLORS.textSecondary },
  typeTextActive: { color: COLORS.white, fontWeight: '500' },
  close: { fontSize: FONT_SIZE.md, color: COLORS.textSecondary, paddingHorizontal: SPACING.sm },

  ledgerHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
    marginHorizontal: SPACING.md,
    marginBottom: SPACING.sm,
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.sm,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  ledgerHintFamily: { backgroundColor: COLORS.surfaceAlt, borderColor: COLORS.accent },
  ledgerHintLabel: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary },
  ledgerHintName: { flex: 1, fontSize: FONT_SIZE.sm, fontWeight: '600', color: COLORS.text },
  ledgerHintTag: {
    paddingHorizontal: SPACING.xs,
    paddingVertical: 1,
    borderRadius: RADIUS.xs,
    backgroundColor: COLORS.bgAlt,
  },
  ledgerHintTagFamily: { backgroundColor: COLORS.accent },
  ledgerHintTagText: { fontSize: FONT_SIZE.xs, color: COLORS.textSecondary },
  ledgerHintTagTextFamily: { color: COLORS.white, fontWeight: '500' },

  splitHeader: { flexDirection: 'row', alignItems: 'center', gap: SPACING.sm },
  splitHeaderText: { flex: 1 },
  splitTitle: { fontSize: FONT_SIZE.sm, fontWeight: '500', color: COLORS.textSecondary },
  splitIntro: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 2 },
  splitToggle: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  splitToggleActive: { backgroundColor: COLORS.accent },
  splitToggleDisabled: { opacity: 0.45 },
  splitToggleText: { fontSize: FONT_SIZE.xs, fontWeight: '500', color: COLORS.accentDark },
  splitToggleTextActive: { color: COLORS.white },
  splitToggleTextDisabled: { color: COLORS.textTertiary },
  splitHint: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textTertiary,
    lineHeight: 18,
    marginTop: SPACING.sm,
  },
  splitLabel: {
    fontSize: FONT_SIZE.sm,
    color: COLORS.textSecondary,
    marginTop: SPACING.md,
    marginBottom: SPACING.sm,
  },
  splitModeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
  splitModeChip: {
    paddingHorizontal: SPACING.md,
    height: 36,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  splitPreview: {
    marginTop: SPACING.sm,
    padding: SPACING.sm,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
  },
  splitShareRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    marginBottom: SPACING.xs,
  },
  splitShareName: { flex: 1, fontSize: FONT_SIZE.sm, color: COLORS.text },
  splitShareAmount: { fontSize: FONT_SIZE.md, fontWeight: '600', color: COLORS.accentDark },
  splitRounding: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, lineHeight: 18 },
  splitNote: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textTertiary,
    lineHeight: 18,
    marginTop: SPACING.xs,
  },

  scroll: { flex: 1 },
  scrollContent: { paddingHorizontal: SPACING.md, paddingBottom: SPACING.md },
  section: { marginBottom: SPACING.md },
  sectionTitle: {
    fontSize: FONT_SIZE.sm,
    color: COLORS.textSecondary,
    marginBottom: SPACING.sm,
  },
  required: { color: COLORS.danger },

  categoryGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm },
  categoryItem: {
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

  addChip: {
    paddingHorizontal: SPACING.md,
    height: 36,
    borderRadius: RADIUS.pill,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addChipText: { fontSize: FONT_SIZE.sm, color: COLORS.textTertiary },

  subInputRow: { flexDirection: 'row', gap: SPACING.sm, marginTop: SPACING.sm },
  subInput: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.md,
    height: MIN_TOUCH_SIZE,
    fontSize: FONT_SIZE.md,
    color: COLORS.text,
  },
  subAddBtn: {
    paddingHorizontal: SPACING.lg,
    height: MIN_TOUCH_SIZE,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subAddBtnDisabled: { backgroundColor: COLORS.borderSubtle },
  subAddBtnText: { fontSize: FONT_SIZE.md, color: COLORS.white, fontWeight: '500' },

  bottom: {
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
    backgroundColor: COLORS.background,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  amountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    minHeight: 52,
  },
  amount: { flex: 1, textAlign: 'right', fontSize: FONT_SIZE.display, fontWeight: '500', color: COLORS.text },
  amountExpense: { color: COLORS.expense },
  amountIncome: { color: COLORS.income },
  amountHint: { textAlign: 'right', fontSize: FONT_SIZE.sm, color: COLORS.textTertiary, marginTop: 2 },

  noteInput: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.md,
    height: 40,
    fontSize: FONT_SIZE.sm,
    color: COLORS.text,
    marginTop: SPACING.sm,
  },
  hint: { fontSize: FONT_SIZE.xs, color: COLORS.danger, marginTop: SPACING.xs },

  toast: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 240,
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

const styles = themedStyles(createThemedStyles);
