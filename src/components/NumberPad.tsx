import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, SPACING, themedStyles, type ThemeColors } from '../constants/theme';

export interface NumberPadProps {
  onDigit: (digit: string) => void;
  onOperator: (op: string) => void;
  onBackspace: () => void;
  /** 长按退格触发：一次清空 */
  onClear: () => void;
  onSubmit: () => void;
  onDatePress: () => void;
  /** 日期键上的短标签，如「今天」「昨天」「12月8日」 */
  dateLabel: string;
  submitLabel: string;
  submitDisabled: boolean;
}

const KEY_HEIGHT = MIN_TOUCH_SIZE + 10;

type KeyVariant = 'digit' | 'operator' | 'date' | 'submit';

interface PadKeyProps {
  label: string;
  onPress: () => void;
  onLongPress?: () => void;
  variant?: KeyVariant;
  /** 该键是否为本行最后一列（不画右分隔线） */
  lastInRow?: boolean;
  /** 该键是否为最后一行（不画下分隔线） */
  lastRow?: boolean;
  disabled?: boolean;
}

/**
 * 自定义数字键盘。
 *
 * 不用系统键盘输入金额的原因：记账是高频动作，系统键盘每次弹出有延迟，
 * 且会顶起半个屏幕。自绘键盘热区固定、点一下就记。
 *
 * 布局为 4 行 × 4 列，右列自上而下是「日期 / + / − / 完成」：
 *   - 日期键并入键盘，省掉金额行左侧的日期按钮，金额可以完整占满一行
 *   - 只有加减：记账场景里「35+12.5」是绝对主流，乘除几乎用不到，
 *     去掉它们换来少一行的高度，让上方分类区多露出一截
 *   - 清空改为长按退格：低频操作不该占一个常驻按键
 *
 * 与系统键盘的关系：**互斥**。备注输入框获得焦点时本组件不渲染
 * （由 EntryScreen 监听 keyboardDidShow 控制），否则两个键盘会同时占屏。
 */
export function NumberPad({
  onDigit,
  onOperator,
  onBackspace,
  onClear,
  onSubmit,
  onDatePress,
  dateLabel,
  submitLabel,
  submitDisabled,
}: NumberPadProps): React.JSX.Element {
  return (
    <View style={styles.pad}>
      <View style={styles.row}>
        <PadKey label="7" onPress={() => onDigit('7')} />
        <PadKey label="8" onPress={() => onDigit('8')} />
        <PadKey label="9" onPress={() => onDigit('9')} />
        <PadKey label={`📅 ${dateLabel}`} onPress={onDatePress} variant="date" lastInRow />
      </View>
      <View style={styles.row}>
        <PadKey label="4" onPress={() => onDigit('4')} />
        <PadKey label="5" onPress={() => onDigit('5')} />
        <PadKey label="6" onPress={() => onDigit('6')} />
        <PadKey label="+" onPress={() => onOperator('+')} variant="operator" lastInRow />
      </View>
      <View style={styles.row}>
        <PadKey label="1" onPress={() => onDigit('1')} />
        <PadKey label="2" onPress={() => onDigit('2')} />
        <PadKey label="3" onPress={() => onDigit('3')} />
        <PadKey label="−" onPress={() => onOperator('-')} variant="operator" lastInRow />
      </View>
      <View style={styles.row}>
        <PadKey label="." onPress={() => onDigit('.')} lastRow />
        <PadKey label="0" onPress={() => onDigit('0')} lastRow />
        <PadKey
          label="⌫"
          onPress={onBackspace}
          onLongPress={onClear}
          variant="operator"
          lastRow
        />
        <PadKey
          label={submitLabel}
          onPress={onSubmit}
          variant="submit"
          disabled={submitDisabled}
          lastInRow
          lastRow
        />
      </View>
    </View>
  );
}

function PadKey({
  label,
  onPress,
  onLongPress,
  variant = 'digit',
  lastInRow = false,
  lastRow = false,
  disabled = false,
}: PadKeyProps): React.JSX.Element {
  return (
    <Pressable
      style={({ pressed }) => [
        styles.key,
        !lastInRow && styles.keyBorderRight,
        !lastRow && styles.keyBorderBottom,
        variant === 'operator' && styles.keyOperator,
        variant === 'date' && styles.keyDate,
        variant === 'submit' && styles.keySubmit,
        disabled && styles.keyDisabled,
        pressed && styles.keyPressed,
      ]}
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Text
        style={[
          styles.keyText,
          variant === 'operator' && styles.keyTextOperator,
          variant === 'date' && styles.keyTextDate,
          variant === 'submit' && styles.keyTextSubmit,
        ]}
        numberOfLines={1}
        adjustsFontSizeToFit={variant === 'date'}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
  pad: {
    backgroundColor: COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  row: { flexDirection: 'row' },
  key: {
    flex: 1,
    height: KEY_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.surface,
  },
  keyBorderRight: { borderRightWidth: 1, borderRightColor: COLORS.border },
  keyBorderBottom: { borderBottomWidth: 1, borderBottomColor: COLORS.border },
  keyOperator: { backgroundColor: COLORS.bgAlt },
  keyDate: { backgroundColor: COLORS.bgAlt },
  keySubmit: { backgroundColor: COLORS.accent },
  keyDisabled: { backgroundColor: COLORS.borderSubtle },
  keyPressed: { backgroundColor: COLORS.surfaceAlt },

  keyText: { fontSize: FONT_SIZE.xl, color: COLORS.text, fontWeight: '500' },
  keyTextOperator: { color: COLORS.accentDark },
  keyTextDate: { fontSize: FONT_SIZE.sm, color: COLORS.textSecondary, paddingHorizontal: SPACING.xs },
  keyTextSubmit: { color: COLORS.white, fontSize: FONT_SIZE.lg },
});

const styles = themedStyles(createThemedStyles);
