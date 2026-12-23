import React, { useEffect, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { COLORS, FONT_SIZE, MIN_TOUCH_SIZE, RADIUS, SPACING, themedStyles, type ThemeColors } from '../constants/theme';
import { useSync } from '../core/sync';
import { DEFAULT_WEBDAV_URL } from '../sync/credentials';
import { parseSyncShare, serializeSyncShare, SYNC_SHARE_PREFIX } from '../sync/share';

/** 时间戳 → 本地时间文案 */
function formatTime(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 云同步配置与状态。
 *
 * 这里只做「收集输入 + 展示状态」，判断与调度都在 core/sync.tsx。
 * 凭证保存后立即同步一次，用户能马上看到结果，而不是等下次打开 App。
 */
export function SyncSettingsScreen({ onClose }: { onClose: () => void }): React.JSX.Element {
  const {
    credentialsLoaded,
    credentials,
    status,
    lastSyncedAt,
    message,
    clockWarning,
    lastReport,
    syncNow,
    testConnection,
    saveCredentials,
    clearCredentials,
  } = useSync();

  const [baseUrl, setBaseUrl] = useState(DEFAULT_WEBDAV_URL);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  /** 测试连接 / 保存 的即时反馈 */
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');

  useEffect(() => {
    if (credentials === null) return;
    setBaseUrl(credentials.baseUrl);
    setUsername(credentials.username);
    setPassword(credentials.password);
  }, [credentials]);

  const syncing = status === 'syncing';
  const formReady = baseUrl.trim() !== '' && username.trim() !== '' && password !== '';

  const handleTest = async () => {
    if (!formReady || busy) return;
    setBusy(true);
    setFeedback(null);
    const error = await testConnection({
      baseUrl: baseUrl.trim(),
      username: username.trim(),
      password,
    });
    setBusy(false);
    setFeedback(error === null ? { ok: true, text: '连接成功，账号与密码可用' } : { ok: false, text: error });
  };

  const handleSave = async () => {
    if (!formReady || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await saveCredentials({ baseUrl: baseUrl.trim(), username: username.trim(), password });
      // 同步结果（成功或失败）由上面的状态卡展示，这里不重复下结论
      setFeedback({ ok: true, text: '配置已保存' });
    } catch (e) {
      setFeedback({ ok: false, text: `保存失败：${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(false);
    }
  };

  const handleSyncNow = async () => {
    if (syncing || busy) return;
    setFeedback(null);
    await syncNow();
  };

  const shareSavedCredentials = async () => {
    if (credentials === null || busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      const result = await Share.share(
        { message: serializeSyncShare(credentials) },
        { dialogTitle: '分享云同步配置' },
      );
      setFeedback({
        ok: true,
        text:
          result.action === Share.dismissedAction
            ? '已取消分享，没有发送任何内容'
            : '已打开系统分享面板，请只发给对方',
      });
    } catch (e) {
      setFeedback({ ok: false, text: `分享失败：${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(false);
    }
  };

  const handleSharePress = () => {
    if (credentials === null || busy) return;
    Alert.alert(
      '分享同步配置？',
      '分享文本包含云盘地址、账号和应用密码（明文）。只发给对方，不要发到群里、公开保存或交给不信任的人。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '继续分享',
          onPress: () => {
            void shareSavedCredentials();
          },
        },
      ],
    );
  };

  const handleImport = () => {
    if (busy) return;
    const parsed = parseSyncShare(importText);
    if (!parsed.ok) {
      setFeedback({ ok: false, text: parsed.error });
      return;
    }
    setBaseUrl(parsed.credentials.baseUrl);
    setUsername(parsed.credentials.username);
    setPassword(parsed.credentials.password);
    // 导入成功后就地清掉粘贴框里的明文，配置只保留在待保存的表单中。
    setImportText('');
    setImportOpen(false);
    setFeedback({ ok: true, text: '已识别并填入配置。请核对后点「测试连接」或「保存并同步」。' });
  };

  const handleToggleImport = () => {
    if (busy) return;
    if (importOpen) setImportText('');
    setImportOpen(!importOpen);
  };

  const handleClear = async () => {
    if (busy) return;
    setBusy(true);
    setFeedback(null);
    try {
      await clearCredentials();
      setUsername('');
      setPassword('');
      setFeedback({ ok: true, text: '已清除本机保存的账号密码，云盘上的数据没有动' });
    } catch (e) {
      setFeedback({ ok: false, text: `清除失败：${e instanceof Error ? e.message : String(e)}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>云同步</Text>
        <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button">
          <Text style={styles.headerAction}>完成</Text>
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {/* 状态 */}
        <Text style={styles.sectionTitle}>状态</Text>
        <View style={styles.card}>
          <View style={styles.statusRow}>
            <Text style={styles.statusLabel}>云盘账号</Text>
            <Text style={styles.statusValue}>
              {!credentialsLoaded
                ? '读取中…'
                : credentials === null
                  ? '未配置'
                  : credentials.username}
            </Text>
          </View>
          <View style={[styles.statusRow, styles.statusRowBorder]}>
            <Text style={styles.statusLabel}>上次同步</Text>
            <Text style={styles.statusValue}>
              {lastSyncedAt === null ? '尚未成功同步' : formatTime(lastSyncedAt)}
            </Text>
          </View>
          {lastReport !== null && (
            <View style={[styles.statusRow, styles.statusRowBorder]}>
              <Text style={styles.statusLabel}>最近一次</Text>
              <Text style={styles.statusValue}>
                拉取 {lastReport.pulled} · 推送 {lastReport.pushed} · 跳过 {lastReport.skipped} 个未变化文件
                {lastReport.conflicts > 0 ? ` · 冲突重试 ${lastReport.conflicts}` : ''}
              </Text>
            </View>
          )}
          {syncing && <Text style={styles.syncing}>正在同步…</Text>}
          {message !== null && <Text style={styles.error}>{message}</Text>}
        </View>

        {clockWarning !== null && (
          <View style={styles.clockCard}>
            <Text style={styles.clockTitle}>时钟偏差提醒</Text>
            <Text style={styles.clockText}>{clockWarning}</Text>
          </View>
        )}

        {/* 配置 */}
        <Text style={styles.sectionTitle}>坚果云 WebDAV</Text>
        <View style={styles.card}>
          <Text style={styles.label}>地址</Text>
          <TextInput
            style={styles.input}
            value={baseUrl}
            onChangeText={setBaseUrl}
            placeholder={DEFAULT_WEBDAV_URL}
            placeholderTextColor={COLORS.textTertiary}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
          />

          <Text style={styles.label}>账号（注册邮箱）</Text>
          <TextInput
            style={styles.input}
            value={username}
            onChangeText={setUsername}
            placeholder="you@example.com"
            placeholderTextColor={COLORS.textTertiary}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
          />

          <Text style={styles.label}>应用密码</Text>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            placeholder="不是登录密码"
            placeholderTextColor={COLORS.textTertiary}
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
          />

          <Text style={styles.hint}>
            应用密码生成路径：坚果云 → 账户信息 → 安全选项 → 第三方应用管理 → 添加应用密码。
            密码只显示一次，请当场复制。凭证只存在本机的加密存储里，不会写进数据库。
          </Text>
        </View>

        <Text style={styles.sectionTitle}>分享给对方 / 换新手机</Text>
        <View style={styles.card}>
          <Text style={styles.shareIntro}>
            可以把已保存的云同步配置发给对方。对方在云同步页粘贴导入后，无需再手输地址、账号和应用密码。
          </Text>
          {credentials === null ? (
            <Text style={styles.shareUnavailable}>先保存云同步配置，才能生成分享文本。</Text>
          ) : (
            <>
              <Text style={styles.shareWarning}>
                分享文本包含明文应用密码，只发给对方，不要公开发布。
              </Text>
              <Pressable
                style={[styles.button, styles.buttonGhost, busy && styles.buttonDisabled]}
                onPress={handleSharePress}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel="分享当前保存的云同步配置给对方"
              >
                <Text style={styles.buttonGhostText}>{busy ? '处理中…' : '分享同步配置给对方'}</Text>
              </Pressable>
            </>
          )}

          <Pressable
            style={[styles.importToggle, busy && styles.buttonDisabled]}
            onPress={handleToggleImport}
            disabled={busy}
            accessibilityRole="button"
            accessibilityState={{ expanded: importOpen }}
          >
            <Text style={styles.importToggleText}>{importOpen ? '收起导入框' : '从分享文本导入'}</Text>
          </Pressable>

          {importOpen && (
            <View style={styles.importPanel}>
              <Text style={styles.importHint}>
                粘贴对方分享的整段内容。识别后只会填入上方表单，不会自动保存；核对后再点「保存并同步」。
              </Text>
              <TextInput
                style={styles.importInput}
                value={importText}
                onChangeText={setImportText}
                placeholder={`粘贴包含 ${SYNC_SHARE_PREFIX} 的分享文本`}
                placeholderTextColor={COLORS.textTertiary}
                multiline
                textAlignVertical="top"
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={5000}
                accessibilityLabel="粘贴云同步配置分享文本"
              />
              <Pressable
                style={[
                  styles.button,
                  (importText.trim() === '' || busy) && styles.buttonDisabled,
                ]}
                onPress={handleImport}
                disabled={importText.trim() === '' || busy}
                accessibilityRole="button"
              >
                <Text style={styles.buttonText}>识别并填入</Text>
              </Pressable>
            </View>
          )}
        </View>

        {feedback !== null && (
          <Text style={feedback.ok ? styles.ok : styles.error}>{feedback.text}</Text>
        )}

        <Pressable
          style={[styles.button, styles.buttonGhost, (!formReady || busy) && styles.buttonDisabled]}
          onPress={handleTest}
          disabled={!formReady || busy}
          accessibilityRole="button"
        >
          <Text style={styles.buttonGhostText}>测试连接</Text>
        </Pressable>

        <Pressable
          style={[styles.button, (!formReady || busy) && styles.buttonDisabled]}
          onPress={handleSave}
          disabled={!formReady || busy}
          accessibilityRole="button"
        >
          <Text style={styles.buttonText}>保存并同步</Text>
        </Pressable>

        {credentials !== null && (
          <>
            <Pressable
              style={[styles.button, styles.buttonGhost, (syncing || busy) && styles.buttonDisabled]}
              onPress={handleSyncNow}
              disabled={syncing || busy}
              accessibilityRole="button"
            >
              <Text style={styles.buttonGhostText}>{syncing ? '正在同步…' : '立即同步'}</Text>
            </Pressable>

            <Pressable
              style={[styles.button, styles.buttonGhost, busy && styles.buttonDisabled]}
              onPress={handleClear}
              disabled={busy}
              accessibilityRole="button"
            >
              <Text style={styles.dangerText}>清除本机保存的账号密码</Text>
            </Pressable>
          </>
        )}

        <Text style={styles.footer}>
          同步发生在打开 App 时和手动点击时。坚果云免费版每 30 分钟限 600 次请求，
          所以记账时不会自动同步。
        </Text>
      </ScrollView>
    </View>
  );
}

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  title: { fontSize: FONT_SIZE.lg, fontWeight: '500', color: COLORS.text },
  headerAction: { fontSize: FONT_SIZE.md, color: COLORS.accentDark, minWidth: 40 },

  content: { padding: SPACING.md, paddingBottom: SPACING.xl },
  sectionTitle: {
    fontSize: FONT_SIZE.sm,
    color: COLORS.textSecondary,
    fontWeight: '500',
    marginBottom: SPACING.sm,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    padding: SPACING.md,
    marginBottom: SPACING.md,
  },

  statusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: SPACING.xs,
  },
  statusRowBorder: { borderTopWidth: 1, borderTopColor: COLORS.border },
  statusLabel: { fontSize: FONT_SIZE.sm, color: COLORS.textSecondary, marginRight: SPACING.sm },
  statusValue: { flex: 1, fontSize: FONT_SIZE.sm, color: COLORS.text, textAlign: 'right' },
  syncing: { fontSize: FONT_SIZE.xs, color: COLORS.accentDark, marginTop: SPACING.sm },
  error: { fontSize: FONT_SIZE.xs, color: COLORS.danger, marginTop: SPACING.sm, lineHeight: 18 },
  ok: { fontSize: FONT_SIZE.xs, color: COLORS.income, marginTop: SPACING.sm, lineHeight: 18 },
  clockCard: {
    backgroundColor: COLORS.surfaceAlt,
    borderLeftWidth: 3,
    borderLeftColor: COLORS.accent,
    borderRadius: RADIUS.sm,
    padding: SPACING.md,
    marginBottom: SPACING.md,
  },
  clockTitle: { fontSize: FONT_SIZE.sm, color: COLORS.accentDark, fontWeight: '600' },
  clockText: { fontSize: FONT_SIZE.xs, color: COLORS.textSecondary, lineHeight: 18, marginTop: SPACING.xs },

  label: {
    fontSize: FONT_SIZE.sm,
    color: COLORS.textSecondary,
    fontWeight: '500',
    marginTop: SPACING.sm,
    marginBottom: SPACING.xs,
  },
  input: {
    backgroundColor: COLORS.bgAlt,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.md,
    height: MIN_TOUCH_SIZE,
    fontSize: FONT_SIZE.md,
    color: COLORS.text,
  },
  hint: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: SPACING.sm, lineHeight: 18 },

  shareIntro: { fontSize: FONT_SIZE.sm, color: COLORS.textSecondary, lineHeight: 21 },
  shareWarning: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.danger,
    lineHeight: 18,
    marginTop: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  shareUnavailable: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textTertiary,
    lineHeight: 18,
    marginTop: SPACING.sm,
    marginBottom: SPACING.xs,
  },
  importToggle: {
    minHeight: MIN_TOUCH_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: SPACING.xs,
  },
  importToggleText: { fontSize: FONT_SIZE.sm, color: COLORS.accentDark, fontWeight: '500' },
  importPanel: { marginTop: SPACING.xs },
  importHint: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textTertiary,
    lineHeight: 18,
    marginBottom: SPACING.sm,
  },
  importInput: {
    backgroundColor: COLORS.bgAlt,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    minHeight: 112,
    maxHeight: 220,
    fontSize: FONT_SIZE.sm,
    color: COLORS.text,
    lineHeight: 20,
    textAlignVertical: 'top',
    marginBottom: SPACING.sm,
  },

  button: {
    height: MIN_TOUCH_SIZE + 4,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACING.sm,
  },
  buttonGhost: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.borderSubtle },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: COLORS.white, fontSize: FONT_SIZE.md, fontWeight: '500' },
  buttonGhostText: { color: COLORS.accentDark, fontSize: FONT_SIZE.md },
  dangerText: { color: COLORS.danger, fontSize: FONT_SIZE.md },

  footer: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textTertiary,
    lineHeight: 18,
    marginTop: SPACING.sm,
  },
});

const styles = themedStyles(createThemedStyles);
