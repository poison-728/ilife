import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
// 必须用 react-native-safe-area-context：react-native 自带的 SafeAreaView
// 在安卓上是空操作（就是个普通 View），会导致内容顶到状态栏下面。
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';

import { AppProvider, useApp } from './src/core/context';
import { TabBar, type TabKey } from './src/components/TabBar';
import { COLORS, FONT_SIZE, SPACING } from './src/constants/theme';
import { FirstRunScreen } from './src/screens/FirstRunScreen';
import { HomeScreen } from './src/screens/HomeScreen';
import { LedgerScreen } from './src/screens/LedgerScreen';
import { ManageScreen } from './src/screens/ManageScreen';
import { StatsScreen } from './src/screens/StatsScreen';

function Root(): React.JSX.Element {
  const { ready, error, member } = useApp();
  const [tab, setTab] = useState<TabKey>('home');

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

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.body}>
        {tab === 'home' && <HomeScreen />}
        {tab === 'ledger' && <LedgerScreen />}
        {tab === 'stats' && <StatsScreen />}
        {tab === 'manage' && <ManageScreen />}
      </View>
      <TabBar active={tab} onChange={setTab} />
    </SafeAreaView>
  );
}

export default function App(): React.JSX.Element {
  return (
    <SafeAreaProvider>
      <AppProvider>
        <StatusBar style="dark" />
        <Root />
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
