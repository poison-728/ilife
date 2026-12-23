import React, { useState } from 'react';
import { ActivityIndicator, Modal, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
// 必须用 react-native-safe-area-context：react-native 自带的 SafeAreaView
// 在安卓上是空操作（就是个普通 View），会导致内容顶到状态栏下面。
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { AppProvider, useApp } from './src/core/context';
import { SyncProvider } from './src/core/sync';
import { FamilyLedgerBanner } from './src/components/FamilyLedgerBanner';
import { LedgerBar } from './src/components/LedgerBar';
import { SyncBanner } from './src/components/SyncBanner';
import { TabBar, type TabKey } from './src/components/TabBar';
import { COLORS, FONT_SIZE, SPACING } from './src/constants/theme';
import type { Transaction } from './src/domain/types';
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
      {/* 主流程常驻当前账本标识，避免把家用记进个人账本（反之亦然）；「我的」已有完整账本卡片 */}
      {tab !== 'manage' && <LedgerBar />}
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
    </SafeAreaView>
  );
}

export default function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <AppProvider>
        <SyncProvider>
          <StatusBar style="dark" />
          <Root />
        </SyncProvider>
      </AppProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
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
