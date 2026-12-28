import React, { useCallback, useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import { COLORS, FONT_SIZE, SPACING, themedStyles, type ThemeColors } from '../constants/theme';
import { useApp } from '../core/context';
import { SyncMeta } from '../db/syncState';
import {
  describeBackupReminder,
  getBackupReminderStatus,
  type BackupReminderState,
} from '../domain/backupReminder';

interface BackupReminderBannerProps {
  onOpenBackup: () => void;
  /** 全局备份弹窗关闭后 +1，让本组件立即读到刚更新的上次导出时间 */
  refreshToken: number;
}

/**
 * 定期备份提醒条：到周期才出现，可一键去备份或推迟 3 天。
 * 本机状态存 `sync_meta`，不随云盘同步给对方。
 */
export function BackupReminderBanner({
  onOpenBackup,
  refreshToken,
}: BackupReminderBannerProps): React.JSX.Element | null {
  const { driver, member, refreshTick } = useApp();
  const [snapshot, setSnapshot] = useState<{ state: BackupReminderState; now: number } | null>(null);

  const refresh = useCallback(() => {
    if (driver === null) return;
    const now = Date.now();
    const state = new SyncMeta(driver).getBackupReminderState(now, member?.createdAt);
    setSnapshot({ state, now });
  }, [driver, member?.createdAt]);

  useEffect(() => {
    refresh();
  }, [refresh, refreshTick, refreshToken]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  if (driver === null || snapshot === null) return null;
  const status = getBackupReminderStatus(snapshot.state, snapshot.now);
  if (!status.due) return null;

  const handleSnooze = () => {
    const now = Date.now();
    const state = new SyncMeta(driver).snoozeBackupReminder(now);
    setSnapshot({ state, now });
  };

  return (
    <View style={styles.banner}>
      <Text style={styles.text} numberOfLines={3}>
        {describeBackupReminder(snapshot.state, snapshot.now)}
      </Text>
      <Pressable
        onPress={onOpenBackup}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="去导出备份"
      >
        <Text style={styles.action}>去备份</Text>
      </Pressable>
      <Pressable
        onPress={handleSnooze}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="3 天后再提醒"
      >
        <Text style={styles.actionMuted}>3天后</Text>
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
  text: { flex: 1, fontSize: FONT_SIZE.xs, color: COLORS.accentDark, lineHeight: 18 },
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
