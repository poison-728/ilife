import React, { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, RADIUS, SPACING, themedStyles, type ThemeColors } from '../constants/theme';
import { useApp } from '../core/context';
import type { Ledger } from '../domain/types';

/**
 * 当前账本的常驻标识。
 *
 * 家庭账本和个人账本用同一套分类、同一套界面，若不一直标明正在记哪一本，
 * 用户很容易把家用记进自己的个人账本（或反过来），事后很难发现。
 * 所以它既是标识，也是快捷入口：点一下就能在已同步到本机的账本之间切换。
 */
export function LedgerBar({ compact = false }: { compact?: boolean } = {}): React.JSX.Element | null {
  const { repos, ledgerUuid, refreshTick, setLedgerUuid } = useApp();
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (repos === null) {
      setLedgers([]);
      return;
    }
    setLedgers(repos.listLedgers());
  }, [repos, refreshTick]);

  const current = ledgers.find((ledger) => ledger.uuid === ledgerUuid) ?? null;
  if (current === null) return null;

  const isFamily = current.type === 'family';
  const canSwitch = ledgers.length > 1;

  const openPicker = () => {
    if (repos !== null) setLedgers(repos.listLedgers());
    setOpen(true);
  };

  const choose = (uuid: string) => {
    setLedgerUuid(uuid);
    setOpen(false);
  };

  return (
    <>
      <Pressable
        style={[
          compact ? styles.compactBar : styles.bar,
          isFamily && (compact ? styles.compactBarFamily : styles.barFamily),
        ]}
        onPress={openPicker}
        accessibilityRole="button"
        accessibilityLabel={`当前账本：${current.name}，${
          isFamily ? '家庭账本，两人共用' : '个人账本，仅自己'
        }，点按${canSwitch ? '切换' : '查看'}账本`}
      >
        {compact ? (
          <>
            <Text style={styles.compactIcon}>{isFamily ? '🏠' : '📒'}</Text>
            <Text style={[styles.compactLabel, isFamily && styles.compactLabelFamily]} numberOfLines={1}>
              {isFamily ? '家庭' : '个人'}
            </Text>
            <Text style={[styles.compactSwitch, isFamily && styles.compactLabelFamily]}>›</Text>
          </>
        ) : (
          <>
            <View style={[styles.barIcon, isFamily && styles.barIconFamily]}>
              <Text style={styles.barIconText}>{isFamily ? '🏠' : '📒'}</Text>
            </View>
            <View style={styles.barBody}>
              <Text style={styles.barName} numberOfLines={1}>
                {current.name}
              </Text>
              <Text style={[styles.barSub, isFamily && styles.barSubFamily]}>
                {isFamily ? '家庭账本 · 两人共用' : '个人账本 · 仅自己'}
              </Text>
            </View>
            <Text style={styles.barSwitch}>{canSwitch ? '切换 ›' : '查看 ›'}</Text>
          </>
        )}
      </Pressable>

      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(false)}
      >
        <View style={styles.modalRoot}>
          <Pressable
            style={styles.backdrop}
            onPress={() => setOpen(false)}
            accessibilityRole="button"
            accessibilityLabel="关闭账本选择"
          />
          <View style={styles.sheet}>
            <View style={styles.sheetHandle} />
            <Text style={styles.sheetTitle}>切换账本</Text>
            <Text style={styles.sheetHint}>记一笔会记入选中的账本，不会自动跟着切换</Text>

            <ScrollView style={styles.optionList} showsVerticalScrollIndicator={false}>
              {ledgers.map((ledger) => {
                const selected = ledger.uuid === ledgerUuid;
                const family = ledger.type === 'family';
                return (
                  <Pressable
                    key={ledger.uuid}
                    style={[styles.option, selected && styles.optionActive]}
                    onPress={() => choose(ledger.uuid)}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`${ledger.name}，${
                      family ? '家庭账本，两人共用' : '个人账本'
                    }${selected ? '，当前账本' : ''}`}
                  >
                    <Text style={styles.optionIcon}>{family ? '🏠' : '📒'}</Text>
                    <View style={styles.optionBody}>
                      <Text style={styles.optionName} numberOfLines={1}>
                        {ledger.name}
                      </Text>
                      <Text style={[styles.optionSub, selected && styles.optionSubActive]}>
                        {family ? '家庭账本 · 两人共用' : '个人账本 · 仅自己'}
                        {selected ? ' · 当前' : ''}
                      </Text>
                    </View>
                    {selected && <Text style={styles.optionCheck}>✓</Text>}
                  </Pressable>
                );
              })}
            </ScrollView>

            <Pressable
              style={styles.sheetClose}
              onPress={() => setOpen(false)}
              accessibilityRole="button"
            >
              <Text style={styles.sheetCloseText}>关闭</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </>
  );
}

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    borderLeftWidth: 4,
    borderLeftColor: 'transparent',
    minHeight: 56,
  },
  barFamily: {
    backgroundColor: COLORS.surfaceAlt,
    borderLeftColor: COLORS.accent,
    borderBottomColor: COLORS.borderSubtle,
  },
  barIcon: {
    width: 32,
    height: 32,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.bgAlt,
    marginRight: SPACING.sm,
  },
  barIconFamily: { backgroundColor: COLORS.accent },
  barIconText: { fontSize: 16 },
  barBody: { flex: 1 },
  barName: { fontSize: FONT_SIZE.md, fontWeight: '600', color: COLORS.text },
  barSub: { fontSize: FONT_SIZE.xs, color: COLORS.textSecondary, marginTop: 1 },
  barSubFamily: { color: COLORS.accentDark, fontWeight: '500' },
  barSwitch: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.accentDark,
    fontWeight: '500',
    marginLeft: SPACING.sm,
  },
  /** 明细页日期切换器左侧的紧凑入口，点击后仍打开完整账本选择面板 */
  compactBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    minHeight: 36,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
  },
  compactBarFamily: {
    backgroundColor: COLORS.surfaceAlt,
    borderColor: COLORS.accent,
  },
  compactIcon: { fontSize: 13 },
  compactLabel: { fontSize: FONT_SIZE.xs, fontWeight: '500', color: COLORS.textSecondary },
  compactLabelFamily: { color: COLORS.accentDark },
  compactSwitch: { fontSize: FONT_SIZE.xs, color: COLORS.textSecondary, marginLeft: 1 },

  modalRoot: { flex: 1, justifyContent: 'flex-end' },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: COLORS.overlay,
  },
  sheet: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: RADIUS.xl,
    borderTopRightRadius: RADIUS.xl,
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.lg,
  },
  sheetHandle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.borderSubtle,
    marginBottom: SPACING.md,
  },
  sheetTitle: { fontSize: FONT_SIZE.lg, fontWeight: '600', color: COLORS.text },
  sheetHint: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textTertiary,
    marginTop: 2,
    marginBottom: SPACING.md,
  },
  optionList: { maxHeight: 280 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: MIN_TOUCH_SIZE + 10,
    padding: SPACING.sm,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.bgAlt,
    marginBottom: SPACING.xs,
  },
  optionActive: {
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderColor: COLORS.accent,
  },
  optionIcon: { fontSize: 22, marginRight: SPACING.sm },
  optionBody: { flex: 1 },
  optionName: { fontSize: FONT_SIZE.md, fontWeight: '500', color: COLORS.text },
  optionSub: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 2 },
  optionSubActive: { color: COLORS.accentDark },
  optionCheck: {
    fontSize: FONT_SIZE.lg,
    fontWeight: '700',
    color: COLORS.accentDark,
    marginLeft: SPACING.sm,
  },
  sheetClose: {
    height: MIN_TOUCH_SIZE,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.bgAlt,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: SPACING.sm,
  },
  sheetCloseText: { fontSize: FONT_SIZE.md, color: COLORS.textSecondary, fontWeight: '500' },
});

const styles = themedStyles(createThemedStyles);
