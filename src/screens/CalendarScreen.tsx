import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { COLORS, FONT_SIZE, RADIUS, SPACING, themedStyles, type ThemeColors } from '../constants/theme';
import { useApp } from '../core/context';
import { dailyBudgetFor, monthlyBudgetStatus, type BudgetAmounts } from '../domain/budget';
import { buildMonthCells, type DayCell } from '../domain/calendar';
import { addMonths, currentMonth, daysInMonth, monthLabel, todayString } from '../domain/date';
import { compactYuan, formatCents } from '../domain/money';
import { monthlySummary } from '../domain/stats';
import type { Transaction } from '../domain/types';

/** 与 monthGrid 一致：周日起始 */
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

export interface CalendarScreenProps {
  onClose: () => void;
  /** 点某一天：回到明细页并定位到那天 */
  onPickDate: (date: string) => void;
}

/**
 * 日历：每天的收支 + 是否超出当日预算。
 *
 * 预算口径：优先每日预算；没设则用「每月预算 ÷ 当月天数」；都没设就不标色。
 * 点某一天回到明细页并定位到那天。
 */
export function CalendarScreen({ onClose, onPickDate }: CalendarScreenProps): React.JSX.Element {
  const { repos, ledgerUuid, refreshTick } = useApp();

  const [month, setMonth] = useState(() => currentMonth());
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [budget, setBudget] = useState<BudgetAmounts | null>(null);

  useEffect(() => {
    if (repos === null || ledgerUuid === null) return;
    setTransactions(repos.listTransactions(ledgerUuid));
    const saved = repos.getBudget(ledgerUuid);
    setBudget(saved === null ? null : { daily: saved.dailyAmount, monthly: saved.monthlyAmount });
  }, [repos, ledgerUuid, refreshTick]);

  const match = /^(\d{4})-(\d{2})$/.exec(month);
  const total = match === null ? 0 : daysInMonth(Number(match[1]), Number(match[2]));
  const dailyBudget = dailyBudgetFor(budget, total);

  const cells = useMemo(
    () => buildMonthCells(transactions, month, dailyBudget),
    [transactions, month, dailyBudget],
  );
  const summary = useMemo(() => monthlySummary(transactions, month), [transactions, month]);
  const status = monthlyBudgetStatus(budget, summary.expense);
  const today = todayString();

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button">
          <Text style={styles.headerAction}>返回</Text>
        </Pressable>
        <View style={styles.monthRow}>
          <Pressable
            onPress={() => setMonth((m) => addMonths(m, -1))}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="上个月"
          >
            <Text style={styles.monthArrow}>‹</Text>
          </Pressable>
          <Text style={styles.monthTitle}>{monthLabel(month)}</Text>
          <Pressable
            onPress={() => setMonth((m) => addMonths(m, 1))}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="下个月"
          >
            <Text style={styles.monthArrow}>›</Text>
          </Pressable>
        </View>
        <Pressable onPress={() => setMonth(currentMonth())} hitSlop={8} accessibilityRole="button">
          <Text style={styles.headerAction}>今天</Text>
        </Pressable>
      </View>

      <View style={styles.weekRow}>
        {WEEKDAYS.map((w) => (
          <Text key={w} style={styles.weekday}>
            {w}
          </Text>
        ))}
      </View>

      <View style={styles.grid}>
        {cells.map((cell, index) => (
          <CalendarCell
            key={cell.date ?? `pad-${index}`}
            cell={cell}
            isToday={cell.date === today}
            onPress={() => {
              if (cell.date !== null) onPickDate(cell.date);
            }}
          />
        ))}
      </View>

      <View style={styles.footer}>
        <Text style={styles.footerText}>
          {dailyBudget === null ? '还没有设置预算（我的 → 预算设置）' : `日均预算：${formatCents(dailyBudget)}`}
        </Text>
        {status !== null && (
          <Text style={[styles.footerText, status.over && styles.overText]}>
            本月预算 {formatCents(status.budget)} · 已用 {formatCents(status.used)} ·{' '}
            {status.over ? `超支 ${formatCents(-status.remaining)}` : `剩余 ${formatCents(status.remaining)}`}
          </Text>
        )}
        <View style={styles.legend}>
          <View style={[styles.legendDot, styles.overTint]} />
          <Text style={styles.legendText}>超出预算</Text>
          <View style={[styles.legendDot, styles.okTint]} />
          <Text style={styles.legendText}>未超出预算</Text>
        </View>
      </View>
    </View>
  );
}

interface CellProps {
  cell: DayCell;
  isToday: boolean;
  onPress: () => void;
}

function CalendarCell({ cell, isToday, onPress }: CellProps): React.JSX.Element {
  // 网格首尾的补位格：占位但不可点
  if (cell.date === null) {
    return <View style={styles.cell} />;
  }

  return (
    <Pressable
      style={[
        styles.cell,
        cell.overBudget && styles.overTint,
        !cell.overBudget && cell.expense > 0 && styles.okTint,
        isToday && styles.cellToday,
      ]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${cell.date}，支出 ${formatCents(cell.expense)}，收入 ${formatCents(cell.income)}${
        cell.overBudget ? '，超出预算' : ''
      }`}
    >
      <Text style={styles.cellDay}>{cell.day}</Text>
      {cell.expense > 0 && (
        <Text style={styles.cellExpense} numberOfLines={1}>
          -{compactYuan(cell.expense)}
        </Text>
      )}
      {cell.income > 0 && (
        <Text style={styles.cellIncome} numberOfLines={1}>
          +{compactYuan(cell.income)}
        </Text>
      )}
    </Pressable>
  );
}

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },

  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surface,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  headerAction: { fontSize: FONT_SIZE.md, color: COLORS.accentDark, minWidth: 40 },
  monthRow: { flexDirection: 'row', alignItems: 'center' },
  monthArrow: { fontSize: FONT_SIZE.xxl, color: COLORS.textSecondary, paddingHorizontal: SPACING.sm },
  monthTitle: { fontSize: FONT_SIZE.lg, fontWeight: '500', color: COLORS.text, minWidth: 120, textAlign: 'center' },

  weekRow: {
    flexDirection: 'row',
    paddingHorizontal: SPACING.sm,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.xs,
  },
  weekday: { width: '14.2857%', textAlign: 'center', fontSize: FONT_SIZE.xs, color: COLORS.textTertiary },

  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: SPACING.sm },
  cell: {
    width: '14.2857%',
    height: 62,
    alignItems: 'center',
    paddingTop: SPACING.xs,
    borderRadius: RADIUS.xs,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  cellToday: { borderColor: COLORS.accent },
  cellDay: { fontSize: FONT_SIZE.sm, color: COLORS.text },
  cellExpense: { fontSize: FONT_SIZE.xs, color: COLORS.expense, marginTop: 2 },
  cellIncome: { fontSize: FONT_SIZE.xs, color: COLORS.income },

  overTint: { backgroundColor: COLORS.danger + '22' },
  okTint: { backgroundColor: COLORS.income + '22' },

  footer: { padding: SPACING.md, marginTop: SPACING.sm },
  footerText: { fontSize: FONT_SIZE.sm, color: COLORS.textSecondary, marginBottom: SPACING.xs },
  overText: { color: COLORS.danger },
  legend: { flexDirection: 'row', alignItems: 'center', marginTop: SPACING.xs },
  legendDot: { width: 12, height: 12, borderRadius: 3, marginRight: SPACING.xs },
  legendText: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginRight: SPACING.md },
});

const styles = themedStyles(createThemedStyles);
