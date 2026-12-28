import React, { useState } from 'react';
import { ActivityIndicator, Modal, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
// 必须用 react-native-safe-area-context：react-native 自带的 SafeAreaView
// 在安卓上是空操作（就是个普通 View），会导致内容顶到状态栏下面。
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { AppProvider, useApp } from './src/core/context';
import { SyncProvider } from './src/core/sync';
import { ThemeProvider, useTheme } from './src/core/theme';
import { FamilyLedgerBanner } from './src/components/FamilyLedgerBanner';
import { BackupReminderBanner } from './src/components/BackupReminderBanner';
import { SyncBanner } from './src/components/SyncBanner';
import { TabBar, type TabKey } from './src/components/TabBar';
import { COLORS, FONT_SIZE, SPACING, themedStyles, type ThemeColors } from './src/constants/theme';
import type { Transaction } from './src/domain/types';
import { BackupScreen } from './src/screens/BackupScreen';
import { DiscoverScreen } from './src/screens/DiscoverScreen';
import { EntryScreen } from './src/screens/EntryScreen';
import { FirstRunScreen } from './src/screens/FirstRunScreen';
import { LedgerScreen } from './src/screens/LedgerScreen';
import { ManageScreen } from './src/screens/ManageScreen';
import { StatsScreen } from './src/screens/StatsScreen';

function Root(): React.JSX.Element {
  const { ready, error, member } = useApp();
  const [tab, setTab] = useState<TabKey>('home');
  /** 记账页是否打开；非 null 时为编辑中的账目 */
  const [entryOpen, setEntryOpen] = useState(false);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [backupOpen, setBackupOpen] = useState(false);
  const [backupBannerTick, setBackupBannerTick] = useState(0);

  const closeBackup = () => {
    setBackupOpen(false);
    setBackupBannerTick((n) => n + 1);
  };

  if (!ready) {
    return (
      <View style={styles.center}>
        <ActivityIndicator color={COLORS.accent} />
      </View>
    );
  }

  if (error !== null) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorTitle}>启动失败</Text>
        <Text style={styles.errorText}>{error}</Text>
      </View>
    );
  }

  if (member === null) {
    return <FirstRunScreen />;
  }

  const closeEntry = () => {
    setEntryOpen(false);
    setEditing(null);
  };

  return (
    <SafeAreaView style={styles.root}>
      {/* 同步失败必须看得见：启动同步失败时用户未必会去看「我的 → 云同步」 */}
      <SyncBanner />
      {/* 对方建了家庭账本：只提示不自动切，自动切会让人记错账本 */}
      <FamilyLedgerBanner />
      {/* 定期备份提醒：到期才出现，不随云同步，不打扰未配置备份的新用户 */}
      <BackupReminderBanner
        refreshToken={backupBannerTick}
        onOpenBackup={() => setBackupOpen(true)}
      />
      {/* 当前账本入口收在明细页日期栏左侧；记账页另有账本提示，「我的」有完整账本卡片 */}
      <View style={styles.body}>
        {tab === 'home' && (
          <LedgerScreen
            onEdit={(tx) => {
              setEditing(tx);
              setEntryOpen(true);
            }}
          />
        )}
        {tab === 'stats' && <StatsScreen />}
        {tab === 'discover' && <DiscoverScreen />}
        {tab === 'manage' && <ManageScreen />}
      </View>

      <TabBar
        active={tab}
        onChange={setTab}
        onAdd={() => {
          setEditing(null);
          setEntryOpen(true);
        }}
      />

      {/* 记账 / 编辑用全屏弹层：它是「新增/修改」动作，做成独立页会破坏四个 Tab 的浏览结构 */}
      <Modal visible={entryOpen} animationType="slide" onRequestClose={closeEntry}>
        <SafeAreaView style={styles.root}>
          <EntryScreen editing={editing} onClose={closeEntry} />
        </SafeAreaView>
      </Modal>

      {backupOpen && (
        <Modal visible animationType="slide" onRequestClose={closeBackup}>
          <SafeAreaView style={styles.root}>
            <BackupScreen onClose={closeBackup} />
          </SafeAreaView>
        </Modal>
      )}
    </SafeAreaView>
  );
}

function ThemedApp(): React.JSX.Element {
  const { resolved } = useTheme();
  return (
    <>
      <StatusBar style={resolved === 'dark' ? 'light' : 'dark'} />
      <Root />
    </>
  );
}

export default function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <AppProvider>
        <ThemeProvider>
          <SyncProvider>
            <ThemedApp />
          </SyncProvider>
        </ThemeProvider>
      </AppProvider>
    </SafeAreaProvider>
  );
}

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
  root: { flex: 1, backgroundColor: COLORS.background },
  body: { flex: 1 },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.background,
    padding: SPACING.lg,
  },
  errorTitle: {
    fontSize: FONT_SIZE.lg,
    fontWeight: '500',
    color: COLORS.danger,
    marginBottom: SPACING.sm,
  },
  errorText: { fontSize: FONT_SIZE.sm, color: COLORS.textSecondary, textAlign: 'center' },
});

const styles = themedStyles(createThemedStyles);
