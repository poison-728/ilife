import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { COLORS, FONT_SIZE, SPACING, themedStyles, type ThemeColors } from '../constants/theme';
import { useApp } from '../core/context';
import { SyncMeta } from '../db/syncState';
import { findNewFamilyLedger } from '../domain/ledger';
import type { Ledger } from '../domain/types';

/**
 * 「发现家庭账本」提示条。
 *
 * 对方创建家庭账本后，同步会把它带进本机。这里**只提示、不自动切**：
 * 自动切会让正在记账的人把账记进另一个账本，而这种错在界面上很难发现。
 *
 * 点掉之后记住（写进 `sync_meta`），否则每次同步拉到数据都会重新弹一次，
 * 比不提示更烦人。
 */
export function FamilyLedgerBanner(): React.JSX.Element | null {
  const { repos, driver, ledgerUuid, refreshTick, setLedgerUuid } = useApp();
  const [found, setFound] = useState<Ledger | null>(null);

  useEffect(() => {
    if (repos === null || driver === null) return;
    const dismissed = new SyncMeta(driver).getDismissedFamilyLedgers();
    setFound(findNewFamilyLedger(repos.listLedgers(), ledgerUuid, dismissed));
  }, [repos, driver, ledgerUuid, refreshTick]);

  if (found === null || driver === null) return null;

  const dismiss = () => {
    new SyncMeta(driver).dismissFamilyLedger(found.uuid);
    setFound(null);
  };

  return (
    <View style={styles.banner}>
      <Text style={styles.text} numberOfLines={2}>
        对方创建了家庭账本「{found.name}」，切过去一起记？
      </Text>
      <Pressable
        onPress={() => {
          setLedgerUuid(found.uuid);
          setFound(null);
        }}
        hitSlop={8}
        accessibilityRole="button"
      >
        <Text style={styles.action}>切换</Text>
      </Pressable>
      <Pressable onPress={dismiss} hitSlop={8} accessibilityRole="button">
        <Text style={styles.actionMuted}>不用</Text>
      </Pressable>
    </View>
  );
}

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surfaceAlt,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  text: { flex: 1, fontSize: FONT_SIZE.xs, color: COLORS.text, lineHeight: 18 },
  action: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.accentDark,
    fontWeight: '500',
    marginLeft: SPACING.sm,
    paddingVertical: SPACING.xs,
  },
  actionMuted: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textTertiary,
    marginLeft: SPACING.sm,
    paddingVertical: SPACING.xs,
  },
});

const styles = themedStyles(createThemedStyles);
