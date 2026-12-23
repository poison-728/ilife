import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { DatePicker } from '../components/DatePicker';
import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, RADIUS, SPACING, themedStyles, type ThemeColors } from '../constants/theme';
import { genUuid } from '../constants/uuid';
import { useApp } from '../core/context';
import {
  GOAL_NAME_MAX,
  effectiveGoalStatus,
  goalDeadlineInfo,
  goalProgress,
  orderGoals,
  validateGoalDraft,
} from '../domain/goals';
import { centsToYuanString, formatCents } from '../domain/money';
import type { Goal, GoalStatus } from '../domain/types';

const STATUS_LABEL: Record<GoalStatus, string> = {
  active: '进行中',
  done: '已达成',
  archived: '已归档',
};

function formatDate(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  return m === null ? date : `${m[1]}年${Number(m[2])}月${Number(m[3])}日`;
}

/**
 * 账本目标：列表 + 新增 / 编辑 / 软删除。
 *
 * 每个目标属于当前账本（ledgerUuid），已存金额由用户手动更新；
 * 进度百分比、达成状态、剩余金额与截止日期文案都由 domain/goals 纯函数推导。
 * 目标沿已有的同步实体通道随云盘同步，无需修改同步引擎或迁移。
 */
export function GoalsScreen({ onClose }: { onClose: () => void }): React.JSX.Element {
  const { repos, ledgerUuid, refreshTick, notifyChanged } = useApp();

  const [goals, setGoals] = useState<Goal[]>([]);
  const [ledgerName, setLedgerName] = useState('');
  /** null 列表态；'new' 新增；否则是正在编辑的目标 uuid */
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [name, setName] = useState('');
  const [targetText, setTargetText] = useState('');
  const [currentText, setCurrentText] = useState('');
  const [deadline, setDeadline] = useState<string | null>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);

  useEffect(() => {
    if (repos === null || ledgerUuid === null) return;
    setGoals(repos.listGoals(ledgerUuid));
    setLedgerName(repos.getLedger(ledgerUuid)?.name ?? '');
  }, [repos, ledgerUuid, refreshTick]);

  const orderedGoals = useMemo(() => orderGoals(goals), [goals]);
  const editingGoal = useMemo(
    () =>
      editing === null || editing === 'new'
        ? null
        : (goals.find((g) => g.uuid === editing) ?? null),
    [editing, goals],
  );

  // 正在编辑的目标若被对端删除（墓碑同步过来），退出编辑态，避免把旧内容又存成一个新目标
  useEffect(() => {
    if (editing !== null && editing !== 'new' && editingGoal === null) {
      setEditing(null);
    }
  }, [editing, editingGoal]);

  const validation = useMemo(
    () => validateGoalDraft({ name, targetText, currentText, deadline }),
    [name, targetText, currentText, deadline],
  );

  const startCreate = () => {
    setEditing('new');
    setName('');
    setTargetText('');
    setCurrentText('');
    setDeadline(null);
    setShowDatePicker(false);
  };

  const startEdit = (goal: Goal) => {
    setEditing(goal.uuid);
    setName(goal.name);
    setTargetText(centsToYuanString(goal.targetAmount));
    setCurrentText(goal.currentAmount === 0 ? '' : centsToYuanString(goal.currentAmount));
    setDeadline(goal.deadline);
    setShowDatePicker(false);
  };

  const handleSave = () => {
    if (
      repos === null ||
      ledgerUuid === null ||
      !validation.valid ||
      validation.targetAmount === null ||
      validation.currentAmount === null
    ) {
      return;
    }
    if (editing !== null && editing !== 'new' && editingGoal === null) return;

    const now = Date.now();
    const status: GoalStatus = effectiveGoalStatus({
      status: editingGoal?.status === 'archived' ? 'archived' : 'active',
      targetAmount: validation.targetAmount,
      currentAmount: validation.currentAmount,
    });

    repos.saveGoal({
      uuid: editingGoal?.uuid ?? genUuid(),
      // 编辑必须让 updatedAt 前进，否则对端 LWW 会判本机版本更旧，修改推不上去
      updatedAt: Math.max(now, (editingGoal?.updatedAt ?? 0) + 1),
      deletedAt: null,
      ledgerUuid,
      name: validation.name,
      targetAmount: validation.targetAmount,
      currentAmount: validation.currentAmount,
      deadline: validation.deadline,
      status,
    });

    setEditing(null);
    setShowDatePicker(false);
    notifyChanged();
  };

  const handleDelete = (goal: Goal) => {
    if (repos === null) return;
    Alert.alert(
      `删除目标「${goal.name}」？`,
      '这只是删除攒钱目标，不会动账户余额，也不会删除任何账目。删除会同步给家人。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: () => {
            // 用墓碑软删除；更新时间必须比编辑时大，删除才能在对端 LWW 胜出
            repos.softDeleteGoal(goal.uuid, Math.max(Date.now(), goal.updatedAt + 1));
            setEditing(null);
            notifyChanged();
          },
        },
      ],
    );
  };

  // ── 新增 / 编辑态 ──────────────────────────────────────────────
  if (editing !== null) {
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <Pressable
            onPress={() => {
              setEditing(null);
              setShowDatePicker(false);
            }}
            hitSlop={8}
            accessibilityRole="button"
          >
            <Text style={styles.headerAction}>取消</Text>
          </Pressable>
          <Text style={styles.title}>{editing === 'new' ? '新增目标' : '编辑目标'}</Text>
          <Pressable
            onPress={handleSave}
            hitSlop={8}
            disabled={!validation.valid}
            accessibilityRole="button"
            accessibilityState={{ disabled: !validation.valid }}
          >
            <Text style={[styles.headerAction, !validation.valid && styles.headerActionDisabled]}>
              保存
            </Text>
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.formContent} keyboardShouldPersistTaps="handled">
          <Text style={styles.label}>目标名称</Text>
          <TextInput
            style={styles.input}
            value={name}
            onChangeText={setName}
            placeholder="例如：旅行基金"
            placeholderTextColor={COLORS.textTertiary}
            maxLength={GOAL_NAME_MAX}
            returnKeyType="next"
          />
          {validation.errors.name !== undefined && (
            <Text style={styles.warn}>{validation.errors.name}</Text>
          )}

          <Text style={styles.label}>目标金额（元）</Text>
          <TextInput
            style={styles.input}
            value={targetText}
            onChangeText={setTargetText}
            placeholder="例如：5000"
            placeholderTextColor={COLORS.textTertiary}
            keyboardType="numbers-and-punctuation"
            returnKeyType="next"
          />
          {validation.errors.targetAmount !== undefined && (
            <Text style={styles.warn}>{validation.errors.targetAmount}</Text>
          )}

          <Text style={styles.label}>已存金额（元，可留空）</Text>
          <TextInput
            style={styles.input}
            value={currentText}
            onChangeText={setCurrentText}
            placeholder="0"
            placeholderTextColor={COLORS.textTertiary}
            keyboardType="numbers-and-punctuation"
            returnKeyType="done"
          />
          {validation.errors.currentAmount !== undefined && (
            <Text style={styles.warn}>{validation.errors.currentAmount}</Text>
          )}
          <Text style={styles.hint}>手动更新已存金额；它只是攒钱目标，不会自动从账户扣款。</Text>

          <Text style={styles.label}>截止日期（可选）</Text>
          <View style={styles.dateRow}>
            <Pressable
              style={styles.dateButton}
              onPress={() => {
                Keyboard.dismiss();
                setShowDatePicker(true);
              }}
              accessibilityRole="button"
              accessibilityLabel="选择截止日期"
            >
              <Text style={[styles.dateText, deadline === null && styles.datePlaceholder]}>
                {deadline === null ? '不设截止日期' : formatDate(deadline)}
              </Text>
              <Text style={styles.dateIcon}>📅</Text>
            </Pressable>
            {deadline !== null && (
              <Pressable
                style={styles.clearDate}
                onPress={() => setDeadline(null)}
                hitSlop={8}
                accessibilityRole="button"
              >
                <Text style={styles.clearDateText}>清除</Text>
              </Pressable>
            )}
          </View>
          <Text style={styles.hint}>截止日期可以选未来；已逾期仍未达成的目标会在列表中标出来。</Text>

          <Text style={styles.ruleHint}>
            已存金额达到目标金额时自动标记为「已达成」；把目标金额改高后会回到「进行中」。
          </Text>

          {editingGoal !== null && (
            <Pressable
              style={styles.deleteBtn}
              onPress={() => handleDelete(editingGoal)}
              accessibilityRole="button"
            >
              <Text style={styles.deleteText}>删除这个目标</Text>
            </Pressable>
          )}
        </ScrollView>

        <DatePicker
          visible={showDatePicker}
          value={deadline ?? ''}
          allowFuture
          onSelect={setDeadline}
          onClose={() => setShowDatePicker(false)}
        />
      </View>
    );
  }

  // ── 列表态 ──────────────────────────────────────────────────────
  const activeCount = goals.filter((g) => effectiveGoalStatus(g) === 'active').length;
  const doneCount = goals.filter((g) => effectiveGoalStatus(g) === 'done').length;

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <View>
          <Text style={styles.title}>账本目标</Text>
          <Text style={styles.subtitle}>{ledgerName || '当前账本'} · CNY</Text>
        </View>
        <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button">
          <Text style={styles.headerAction}>完成</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.listContent}>
        {goals.length === 0 ? (
          <View style={styles.empty}>
            <Text style={styles.emptyEmoji}>🎯</Text>
            <Text style={styles.emptyTitle}>还没有目标</Text>
            <Text style={styles.emptyText}>
              给这个账本定一个攒钱目标，{'\n'}比如旅行基金、换手机或家庭应急金。
            </Text>
          </View>
        ) : (
          <>
            <View style={styles.counts}>
              <Text style={styles.countText}>进行中 {activeCount}</Text>
              <Text style={styles.countDot}>·</Text>
              <Text style={styles.countText}>已达成 {doneCount}</Text>
              {goals.length > activeCount + doneCount && (
                <>
                  <Text style={styles.countDot}>·</Text>
                  <Text style={styles.countText}>已归档 {goals.length - activeCount - doneCount}</Text>
                </>
              )}
            </View>
            {orderedGoals.map((goal) => (
              <GoalCard key={goal.uuid} goal={goal} onPress={() => startEdit(goal)} />
            ))}
          </>
        )}

        <Pressable style={styles.addButton} onPress={startCreate} accessibilityRole="button">
          <Text style={styles.addButtonText}>＋ 添加目标</Text>
        </Pressable>

        <Text style={styles.listHint}>
          目标属于当前账本，会随云盘同步给家人。已存金额需要手动更新，修改目标不会改动账目或账户余额。
        </Text>
      </ScrollView>
    </View>
  );
}

function GoalCard({ goal, onPress }: { goal: Goal; onPress: () => void }): React.JSX.Element {
  const status = effectiveGoalStatus(goal);
  const progress = goalProgress(goal);
  const deadlineInfo = goalDeadlineInfo(goal);
  const barWidth = `${progress.percent}%` as `${number}%`;

  return (
    <Pressable
      style={[styles.card, status === 'archived' && styles.cardArchived]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`编辑目标 ${goal.name}`}
    >
      <View style={styles.cardHeader}>
        <View style={styles.cardTitleWrap}>
          <Text style={styles.cardName} numberOfLines={1}>
            {goal.name}
          </Text>
          <View
            style={[
              styles.statusBadge,
              status === 'active' && styles.statusActive,
              status === 'done' && styles.statusDone,
              status === 'archived' && styles.statusArchived,
            ]}
          >
            <Text
              style={[
                styles.statusText,
                status === 'active' && styles.statusTextActive,
                status === 'done' && styles.statusTextDone,
                status === 'archived' && styles.statusTextArchived,
              ]}
            >
              {STATUS_LABEL[status]}
            </Text>
          </View>
        </View>
        <Text style={styles.percent}>{progress.percent}%</Text>
      </View>

      <View style={styles.progressTrack}>
        <View
          style={[
            styles.progressFill,
            { width: barWidth },
            status === 'done' && styles.progressFillDone,
            status === 'archived' && styles.progressFillArchived,
          ]}
        />
      </View>

      <View style={styles.amountRow}>
        <Text style={styles.amountSaved}>已存 {formatCents(progress.saved)}</Text>
        <Text style={styles.amountTarget}>目标 {formatCents(progress.target)}</Text>
      </View>

      {status === 'active' && (
        <Text style={styles.remaining}>还差 {formatCents(progress.remaining)}</Text>
      )}
      {status === 'done' && (
        <Text style={styles.doneText}>
          {progress.over > 0 ? `已达成 · 超出目标 ${formatCents(progress.over)}` : '已达成目标'}
        </Text>
      )}
      {status === 'archived' && <Text style={styles.archivedText}>已归档，不再提醒截止日期</Text>}

      {deadlineInfo !== null && (
        <Text style={[styles.deadline, deadlineInfo.overdue && styles.deadlineOverdue]}>
          {deadlineInfo.text}
        </Text>
      )}
    </Pressable>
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
  subtitle: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 2 },
  headerAction: { fontSize: FONT_SIZE.md, color: COLORS.accentDark, minWidth: 40, textAlign: 'right' },
  headerActionDisabled: { color: COLORS.textTertiary },

  listContent: { padding: SPACING.md, paddingBottom: SPACING.xl },
  formContent: { padding: SPACING.md, paddingBottom: SPACING.xl },

  counts: { flexDirection: 'row', alignItems: 'center', marginBottom: SPACING.sm },
  countText: { fontSize: FONT_SIZE.xs, color: COLORS.textSecondary },
  countDot: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginHorizontal: SPACING.xs },

  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.md,
    marginBottom: SPACING.sm,
  },
  cardArchived: { opacity: 0.68 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardTitleWrap: { flex: 1, flexDirection: 'row', alignItems: 'center', marginRight: SPACING.sm },
  cardName: { flexShrink: 1, fontSize: FONT_SIZE.lg, fontWeight: '500', color: COLORS.text },
  percent: { fontSize: FONT_SIZE.xl, fontWeight: '500', color: COLORS.text },
  statusBadge: {
    marginLeft: SPACING.sm,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  statusActive: { backgroundColor: COLORS.surfaceAlt },
  statusDone: { backgroundColor: COLORS.bgAlt },
  statusArchived: { backgroundColor: COLORS.background },
  statusText: { fontSize: FONT_SIZE.xs, fontWeight: '500' },
  statusTextActive: { color: COLORS.accentDark },
  statusTextDone: { color: COLORS.textSecondary },
  statusTextArchived: { color: COLORS.textTertiary },

  progressTrack: {
    height: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.bgAlt,
    overflow: 'hidden',
    marginTop: SPACING.md,
  },
  progressFill: { height: '100%', borderRadius: RADIUS.pill, backgroundColor: COLORS.accent },
  progressFillDone: { backgroundColor: COLORS.income },
  progressFillArchived: { backgroundColor: COLORS.borderSubtle },

  amountRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: SPACING.sm,
  },
  amountSaved: { fontSize: FONT_SIZE.sm, color: COLORS.text },
  amountTarget: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary },
  remaining: { fontSize: FONT_SIZE.xs, color: COLORS.textSecondary, marginTop: SPACING.xs },
  doneText: { fontSize: FONT_SIZE.xs, color: COLORS.textSecondary, marginTop: SPACING.xs },
  archivedText: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: SPACING.xs },
  deadline: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: SPACING.xs },
  deadlineOverdue: { color: COLORS.danger },

  empty: { alignItems: 'center', paddingVertical: SPACING.xl },
  emptyEmoji: { fontSize: 44, marginBottom: SPACING.sm },
  emptyTitle: { fontSize: FONT_SIZE.lg, fontWeight: '500', color: COLORS.text },
  emptyText: {
    fontSize: FONT_SIZE.sm,
    color: COLORS.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
    marginTop: SPACING.sm,
  },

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
  hint: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: SPACING.xs, lineHeight: 18 },
  ruleHint: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textTertiary,
    marginTop: SPACING.lg,
    lineHeight: 18,
  },

  dateRow: { flexDirection: 'row', alignItems: 'center' },
  dateButton: {
    flex: 1,
    height: MIN_TOUCH_SIZE,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    paddingHorizontal: SPACING.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dateText: { fontSize: FONT_SIZE.md, color: COLORS.text },
  datePlaceholder: { color: COLORS.textTertiary },
  dateIcon: { fontSize: 18 },
  clearDate: { paddingHorizontal: SPACING.md, paddingVertical: SPACING.sm },
  clearDateText: { fontSize: FONT_SIZE.sm, color: COLORS.accentDark },

  deleteBtn: {
    marginTop: SPACING.xl,
    height: MIN_TOUCH_SIZE,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  deleteText: { fontSize: FONT_SIZE.md, color: COLORS.danger },

  addButton: {
    height: MIN_TOUCH_SIZE + 4,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: SPACING.xs,
  },
  addButtonText: { fontSize: FONT_SIZE.md, color: COLORS.accentDark },
  listHint: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textTertiary,
    lineHeight: 18,
    marginTop: SPACING.md,
  },
});

const styles = themedStyles(createThemedStyles);
