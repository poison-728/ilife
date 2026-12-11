import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, RADIUS, SPACING } from '../constants/theme';

export interface NumberPadProps {
  onDigit: (digit: string) => void;
  onOperator: (op: string) => void;
  onBackspace: () => void;
  onClear: () => void;
  onSubmit: () => void;
  submitLabel: string;
  submitDisabled: boolean;
}

const DIGITS = ['7', '8', '9', '4', '5', '6', '1', '2', '3'];

/**
 * 自定义数字键盘。
 *
 * 不用系统键盘的原因：记账是高频动作，系统键盘会顶起半个屏幕且每次弹出有延迟。
 * 自绘键盘可以做到点一下就记，且热区固定、不会误触。
 */
export function NumberPad({
  onDigit,
  onOperator,
  onBackspace,
  onClear,
  onSubmit,
  submitLabel,
  submitDisabled,
}: NumberPadProps): React.JSX.Element {
  return (
    <View style={styles.pad}>
      <View style={styles.row}>
        {DIGITS.slice(0, 3).map((d) => (
          <PadKey key={d} label={d} onPress={() => onDigit(d)} />
        ))}
        <PadKey label="÷" onPress={() => onOperator('÷')} variant="operator" />
      </View>
      <View style={styles.row}>
        {DIGITS.slice(3, 6).map((d) => (
          <PadKey key={d} label={d} onPress={() => onDigit(d)} />
        ))}
        <PadKey label="×" onPress={() => onOperator('×')} variant="operator" />
      </View>
      <View style={styles.row}>
        {DIGITS.slice(6, 9).map((d) => (
          <PadKey key={d} label={d} onPress={() => onDigit(d)} />
        ))}
        <PadKey label="−" onPress={() => onOperator('-')} variant="operator" />
      </View>
      <View style={styles.row}>
        <PadKey label="." onPress={() => onDigit('.')} />
        <PadKey label="0" onPress={() => onDigit('0')} />
        <PadKey label="⌫" onPress={onBackspace} variant="operator" />
        <PadKey label="+" onPress={() => onOperator('+')} variant="operator" />
      </View>
      <View style={styles.row}>
        <PadKey label="清空" onPress={onClear} variant="operator" wide={2} />
        <PadKey
          label={submitLabel}
          onPress={onSubmit}
          variant="submit"
          wide={2}
          disabled={submitDisabled}
        />
      </View>
    </View>
  );
}

interface PadKeyProps {
  label: string;
  onPress: () => void;
  variant?: 'digit' | 'operator' | 'submit';
  wide?: number;
  disabled?: boolean;
}

function PadKey({ label, onPress, variant = 'digit', wide = 1, disabled = false }: PadKeyProps): React.JSX.Element {
  return (
    <Pressable
      style={({ pressed }) => [
        styles.key,
        wide === 2 && styles.keyWide,
        variant === 'operator' && styles.keyOperator,
        variant === 'submit' && styles.keySubmit,
        disabled && styles.keyDisabled,
        pressed && styles.keyPressed,
      ]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Text
        style={[
          styles.keyText,
          variant === 'operator' && styles.keyTextOperator,
          variant === 'submit' && styles.keyTextSubmit,
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pad: {
    paddingHorizontal: SPACING.sm,
    paddingBottom: SPACING.sm,
    backgroundColor: COLORS.bgAlt,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  row: { flexDirection: 'row', gap: SPACING.xs, marginTop: SPACING.xs },
  key: {
    flex: 1,
    height: MIN_TOUCH_SIZE + 8,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyWide: { flex: 2 },
  keyOperator: { backgroundColor: COLORS.surfaceAlt },
  keySubmit: { backgroundColor: COLORS.accent },
  keyDisabled: { backgroundColor: COLORS.borderSubtle },
  keyPressed: { opacity: 0.6 },
  keyText: { fontSize: FONT_SIZE.xl, color: COLORS.text, fontWeight: '500' },
  keyTextOperator: { color: COLORS.accentDark },
  keyTextSubmit: { color: COLORS.white },
});
