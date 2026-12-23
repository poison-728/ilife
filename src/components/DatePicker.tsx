import React, { useMemo, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, RADIUS, SPACING, themedStyles, type ThemeColors } from '../constants/theme';
import { isFutureDate, monthGrid, todayString } from '../domain/date';

const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'];

export interface DatePickerProps {
  visible: boolean;
  /** 当前选中日期，YYYY-MM-DD */
  value: string;
  onSelect: (date: string) => void;
  onClose: () => void;
  /**
   * 是否允许选择晚于今天的日期。
   *
   * 默认 false：记账日期不能是未来（「明天花了多少」没有意义）。
   * 目标截止日期是另一回事：它本来就该选未来，所以由调用方显式打开。
   */
  allowFuture?: boolean;
}

/**
 * 自绘日期选择器。
 *
 * 不引入 @react-native-community/datetimepicker：计划书验收标准是
 * 「直接依赖 ≤ 15」，当前已正好 15 个，装库就超了。
 *
 * 约束：**不允许选未来日期**——记一笔「明天花了多少」没有意义，
 * 却会让「本月支出」这类统计在当天看是虚高的。
 */
export function DatePicker({
  visible,
  value,
  onSelect,
  onClose,
  allowFuture = false,
}: DatePickerProps): React.JSX.Element {
  const today = todayString();

  // 打开时定位到已选日期所在月，而不是永远从当月开始
  const [viewYear, setViewYear] = useState(() => {
    const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(value);
    return m === null ? new Date().getFullYear() : Number(m[1]);
  });
  const [viewMonth, setViewMonth] = useState(() => {
    const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(value);
    return m === null ? new Date().getMonth() + 1 : Number(m[2]);
  });

  const cells = useMemo(() => monthGrid(viewYear, viewMonth), [viewYear, viewMonth]);

  const shiftMonth = (delta: number): void => {
    const d = new Date(viewYear, viewMonth - 1 + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth() + 1);
  };

  /** 是否已到当月：记账选日期时禁止翻到未来月份 */
  const atCurrentMonth = viewYear === new Date().getFullYear() && viewMonth === new Date().getMonth() + 1;
  const nextDisabled = !allowFuture && atCurrentMonth;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        {/* 阻止点击面板本身时关闭 */}
        <Pressable style={styles.panel} onPress={() => {}}>
          <View style={styles.header}>
            <Pressable onPress={() => shiftMonth(-1)} hitSlop={8} accessibilityRole="button">
              <Text style={styles.arrow}>‹</Text>
            </Pressable>
            <Text style={styles.title}>
              {viewYear}年{viewMonth}月
            </Text>
            <Pressable
              onPress={() => shiftMonth(1)}
              hitSlop={8}
              disabled={nextDisabled}
              accessibilityRole="button"
            >
              <Text style={[styles.arrow, nextDisabled && styles.arrowDisabled]}>›</Text>
            </Pressable>
          </View>

          <View style={styles.weekRow}>
            {WEEKDAY_LABELS.map((w) => (
              <Text key={w} style={styles.weekday}>
                {w}
              </Text>
            ))}
          </View>

          <View style={styles.grid}>
            {cells.map((cell, index) => {
              if (cell === null) {
                return <View key={`empty-${index}`} style={styles.cell} />;
              }
              const selected = cell === value;
              const isToday = cell === today;
              const disabled = !allowFuture && isFutureDate(cell);
              return (
                <Pressable
                  key={cell}
                  style={[styles.cell, selected && styles.cellSelected]}
                  disabled={disabled}
                  onPress={() => {
                    onSelect(cell);
                    onClose();
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={cell}
                  accessibilityState={{ selected, disabled }}
                >
                  <Text
                    style={[
                      styles.dayText,
                      selected && styles.dayTextSelected,
                      isToday && !selected && styles.dayTextToday,
                      disabled && styles.dayTextDisabled,
                    ]}
                  >
                    {Number(cell.slice(8, 10))}
                  </Text>
                  {isToday && !selected && <View style={styles.todayDot} />}
                </Pressable>
              );
            })}
          </View>

          <View style={styles.footer}>
            <Pressable
              style={styles.footerBtn}
              onPress={() => {
                onSelect(today);
                onClose();
              }}
              accessibilityRole="button"
            >
              <Text style={styles.footerText}>今天</Text>
            </Pressable>
            <Pressable style={styles.footerBtn} onPress={onClose} accessibilityRole="button">
              <Text style={[styles.footerText, styles.footerCancel]}>取消</Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: COLORS.overlay,
    justifyContent: 'center',
    padding: SPACING.lg,
  },
  panel: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.xl,
    padding: SPACING.md,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.sm,
  },
  title: { fontSize: FONT_SIZE.lg, fontWeight: '500', color: COLORS.text },
  arrow: { fontSize: FONT_SIZE.xxl, color: COLORS.accentDark, paddingHorizontal: SPACING.md },
  arrowDisabled: { color: COLORS.borderSubtle },

  weekRow: { flexDirection: 'row', marginBottom: SPACING.xs },
  weekday: {
    flex: 1,
    textAlign: 'center',
    fontSize: FONT_SIZE.xs,
    color: COLORS.textTertiary,
  },

  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: {
    width: '14.28%',
    height: MIN_TOUCH_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cellSelected: { backgroundColor: COLORS.accent, borderRadius: RADIUS.pill },
  dayText: { fontSize: FONT_SIZE.md, color: COLORS.text },
  dayTextSelected: { color: COLORS.white, fontWeight: '600' },
  dayTextToday: { color: COLORS.accentDark, fontWeight: '600' },
  dayTextDisabled: { color: COLORS.borderSubtle },
  todayDot: {
    position: 'absolute',
    bottom: 6,
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: COLORS.accentDark,
  },

  footer: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: SPACING.sm,
    marginTop: SPACING.sm,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: SPACING.sm,
  },
  footerBtn: { paddingHorizontal: SPACING.md, paddingVertical: SPACING.sm },
  footerText: { fontSize: FONT_SIZE.md, color: COLORS.accentDark },
  footerCancel: { color: COLORS.textSecondary },
});

const styles = themedStyles(createThemedStyles);
