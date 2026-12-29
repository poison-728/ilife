import React, { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { useApp } from '../core/context';
import { useSync } from '../core/sync';
import { useTheme } from '../core/theme';
import {
  COLORS,
  FONT_SIZE,
  MIN_TOUCH_SIZE,
  RADIUS,
  SPACING,
  themedStyles,
  type ThemeColors,
  type ThemePreference,
} from '../constants/theme';
import { netWorth } from '../domain/balance';
import { effectiveGoalStatus } from '../domain/goals';
import {
  DEFAULT_FAMILY_LEDGER_NAME,
  LEDGER_NAME_MAX,
  findFamilyLedger,
  normalizeLedgerName,
} from '../domain/ledger';
import {
  DEFAULT_MEMBER_AVATAR,
  MEMBER_AVATAR_OPTIONS,
  MEMBER_NICKNAME_MAX,
  familyMemberDisplays,
  memberIdentityCandidates,
  normalizeMemberAvatar,
  normalizeMemberNickname,
  pickRandomMemberAvatar,
  type MemberIdentityCandidate,
} from '../domain/members';
import { formatCents } from '../domain/money';
import type {
  Account,
  Budget,
  Goal,
  Ledger,
  MemberProfile,
  Transaction,
} from '../domain/types';
import { AccountManageScreen } from './AccountManageScreen';
import { AssetsScreen } from './AssetsScreen';
import { BackupScreen } from './BackupScreen';
import { BudgetSettingsScreen } from './BudgetSettingsScreen';
import { GoalsScreen } from './GoalsScreen';
import { SubCategoryManageScreen } from './SubCategoryManageScreen';
import { SyncSettingsScreen } from './SyncSettingsScreen';

const THEME_OPTIONS: { key: ThemePreference; label: string }[] = [
  { key: 'system', label: '跟随系统' },
  { key: 'light', label: '浅色' },
  { key: 'dark', label: '深色' },
];

/**
 * 我的：成员信息 + 当前账本 + 资产/目标入口 + 各类设置。
 *
 * 这里只放已经可用的功能，不做占位按钮——点了没反应比不显示更糟。
 */
export function ManageScreen(): React.JSX.Element {
  const {
    repos,
    ledgerUuid,
    member,
    refreshTick,
    setLedgerUuid,
    createFamilyLedger,
    updateMyNickname,
    updateMyAvatar,
    switchMember,
    removeMember,
  } = useApp();
  const { credentialsLoaded, credentials, status } = useSync();
  const {
    preference: themePreference,
    resolved: resolvedTheme,
    setPreference: setThemePreference,
  } = useTheme();
  const [managingSubs, setManagingSubs] = useState(false);
  const [managingAccounts, setManagingAccounts] = useState(false);
  const [managingSync, setManagingSync] = useState(false);
  const [managingBudget, setManagingBudget] = useState(false);
  const [managingBackup, setManagingBackup] = useState(false);
  const [managingAssets, setManagingAssets] = useState(false);
  const [managingGoals, setManagingGoals] = useState(false);
  const [pickingLedger, setPickingLedger] = useState(false);
  const [creatingFamily, setCreatingFamily] = useState(false);
  const [familyName, setFamilyName] = useState(DEFAULT_FAMILY_LEDGER_NAME);
  const [familyNameError, setFamilyNameError] = useState<string | null>(null);
  const [editingNickname, setEditingNickname] = useState(false);
  const [nicknameInput, setNicknameInput] = useState('');
  const [nicknameError, setNicknameError] = useState<string | null>(null);
  const [choosingAvatar, setChoosingAvatar] = useState(false);
  const [avatarDraft, setAvatarDraft] = useState(DEFAULT_MEMBER_AVATAR);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [avatarNotice, setAvatarNotice] = useState<string | null>(null);
  const [choosingMember, setChoosingMember] = useState(false);
  const [choosingTheme, setChoosingTheme] = useState(false);

  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [ledgers, setLedgers] = useState<Ledger[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [budget, setBudget] = useState<Budget | null>(null);
  const [goals, setGoals] = useState<Goal[]>([]);
  const [profiles, setProfiles] = useState<MemberProfile[]>([]);

  useEffect(() => {
    if (repos === null || ledgerUuid === null) return;
    setLedger(repos.getLedger(ledgerUuid));
    // 同步会把对方的账本带进本地库，这里要能看到全部账本才能切换
    setLedgers(repos.listLedgers());
    setAccounts(repos.listAccounts(ledgerUuid));
    setTransactions(repos.listTransactions(ledgerUuid));
    setBudget(repos.getBudget(ledgerUuid));
    setGoals(repos.listGoals(ledgerUuid));
    setProfiles(repos.listMemberProfiles());
  }, [repos, ledgerUuid, refreshTick]);

  // 从备份恢复后本机成员可能换了：退出编辑，避免把旧草稿保存到新成员上
  useEffect(() => {
    setEditingNickname(false);
    setNicknameInput('');
    setNicknameError(null);
    setChoosingAvatar(false);
    setAvatarDraft(DEFAULT_MEMBER_AVATAR);
    setAvatarError(null);
    setAvatarNotice(null);
    setChoosingMember(false);
  }, [member?.id]);

  const worth = netWorth(accounts, transactions);

  const familyLedger = findFamilyLedger(ledgers);
  const familyMembers =
    ledger?.type === 'family' ? familyMemberDisplays(transactions, profiles, member) : [];
  // 清数据后 members 表是新的；云同步拉回来的成员资料和账本归属仍保存着旧成员 ID
  const memberCandidates = memberIdentityCandidates(profiles, ledgers, member);

  const handleCreateFamily = () => {
    const normalized = normalizeLedgerName(familyName);
    if (normalized === null) {
      setFamilyNameError(
        familyName.trim() === '' ? '账本名不能为空' : `账本名最多 ${LEDGER_NAME_MAX} 个字`,
      );
      return;
    }
    createFamilyLedger(normalized);
    setCreatingFamily(false);
    setFamilyNameError(null);
  };

  const startEditNickname = () => {
    setChoosingMember(false);
    setChoosingAvatar(false);
    setAvatarError(null);
    setNicknameInput(member?.nickname ?? '');
    setNicknameError(null);
    setEditingNickname(true);
  };

  const startChooseAvatar = () => {
    setEditingNickname(false);
    setNicknameInput('');
    setNicknameError(null);
    setChoosingMember(false);
    setAvatarDraft(normalizeMemberAvatar(member?.avatar ?? '') ?? DEFAULT_MEMBER_AVATAR);
    setAvatarError(null);
    setAvatarNotice(null);
    setChoosingAvatar(true);
  };

  const cancelChooseAvatar = () => {
    setChoosingAvatar(false);
    setAvatarDraft(DEFAULT_MEMBER_AVATAR);
    setAvatarError(null);
  };

  const toggleChoosingAvatar = () => {
    if (choosingAvatar) cancelChooseAvatar();
    else startChooseAvatar();
  };

  const handleRandomAvatar = () => {
    setAvatarDraft((current) => pickRandomMemberAvatar(current));
    setAvatarError(null);
  };

  const handleSaveAvatar = () => {
    if (!updateMyAvatar(avatarDraft)) {
      setAvatarError('头像保存失败，请稍后再试');
      return;
    }
    setChoosingAvatar(false);
    setAvatarDraft(DEFAULT_MEMBER_AVATAR);
    setAvatarError(null);
    setAvatarNotice('头像已更新，云同步后对方手机也会看到。');
  };

  const toggleChoosingMember = () => {
    const next = !choosingMember;
    if (next) {
      setEditingNickname(false);
      setNicknameInput('');
      setNicknameError(null);
      setChoosingAvatar(false);
      setAvatarError(null);
    }
    setChoosingMember(next);
  };

  const handleSaveNickname = () => {
    const normalized = normalizeMemberNickname(nicknameInput);
    if (normalized === null) {
      setNicknameError(
        nicknameInput.trim() === ''
          ? '昵称不能为空'
          : `昵称最多 ${MEMBER_NICKNAME_MAX} 个字`,
      );
      return;
    }
    if (!updateMyNickname(normalized)) {
      setNicknameError('昵称保存失败，请稍后再试');
      return;
    }
    setEditingNickname(false);
    setNicknameInput('');
    setNicknameError(null);
  };

  const confirmSwitchMember = (candidate: MemberIdentityCandidate) => {
    if (status === 'syncing' || member === null) return;
    Alert.alert(
      '切换成员身份？',
      `这台手机当前是「${member.nickname}」，将切换为「${candidate.nickname}」。\n\n只改这台手机的当前身份，不会删除或合并任何账目，之后也可以切回。切换后新记的账会记在「${candidate.nickname}」名下。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '切换',
          onPress: () => {
            const switched = switchMember(candidate.memberId);
            if (switched === null) {
              Alert.alert('切换失败', '找不到这个成员的已有资料，可能数据有变化，请刷新后再试。');
              return;
            }
            setChoosingMember(false);
            Alert.alert(
              '已切换成员',
              `当前身份：${switched.nickname}。\n建议到「云同步」点一次「立即同步」，让这台手机和云端数据保持一致。`,
              [
                { text: '稍后', style: 'cancel' },
                { text: '去云同步', onPress: () => setManagingSync(true) },
              ],
            );
          },
        },
      ],
    );
  };

  const confirmRemoveMember = (candidate: MemberIdentityCandidate) => {
    if (status === 'syncing' || member === null) return;
    if (candidate.memberId === member.id) {
      Alert.alert(
        '先切换到要保留的成员',
        '不能清理当前正在使用的成员。请先点要保留的旧成员右侧的「切换」，再回来清理这个临时成员。',
      );
      return;
    }
    const ledgerPart =
      candidate.personalLedgerName !== null
        ? `及其名下个人账本「${candidate.personalLedgerName}」里的账目、账户、预算和目标`
        : '的成员资料';
    Alert.alert(
      '清理临时成员？',
      `将清理「${candidate.nickname}」（ID ${candidate.memberId.slice(0, 8)}）${ledgerPart}。\n\n不会删除家庭账本，也不会改动其他成员记的账；如果这个成员在家庭账本记过账，账目仍会保留。清理后其他设备同步时也会移除对应资料，不能撤销。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '确认清理',
          style: 'destructive',
          onPress: () => {
            const removed = removeMember(candidate.memberId);
            if (!removed) {
              Alert.alert('清理失败', '没有找到可清理的成员数据，或当前不能清理这个成员，请刷新后再试。');
              return;
            }
            setPickingLedger(false);
            Alert.alert(
              '已清理临时成员',
              `「${candidate.nickname}」的成员资料${candidate.personalLedgerName !== null ? '和个人账本' : ''}已移除。\n建议到「云同步」点一次「立即同步」，把这个清理操作同步到其他设备。`,
              [
                { text: '稍后', style: 'cancel' },
                { text: '去云同步', onPress: () => setManagingSync(true) },
              ],
            );
          },
        },
      ],
    );
  };

  const syncSummary = !credentialsLoaded
    ? '读取中…'
    : credentials === null
      ? '未配置，点这里填坚果云账号'
      : status === 'syncing'
        ? '正在同步…'
        : status === 'error'
          ? '上次同步失败，点进去看原因'
          : status === 'success'
            ? '上次同步成功'
            : '已配置';

  const budgetSummary =
    budget === null || (budget.dailyAmount === 0 && budget.monthlyAmount === 0)
      ? '未设置'
      : `每日 ${budget.dailyAmount === 0 ? '未设' : formatCents(budget.dailyAmount)} · 每月 ${
          budget.monthlyAmount === 0 ? '未设' : formatCents(budget.monthlyAmount)
        }`;

  const activeGoals = goals.filter((g) => effectiveGoalStatus(g) === 'active').length;
  const doneGoals = goals.filter((g) => effectiveGoalStatus(g) === 'done').length;
  const goalsSummary =
    goals.length === 0
      ? '还没有目标，添加一个攒钱目标'
      : `进行中 ${activeGoals} 个 · 已达成 ${doneGoals} 个${
          goals.length > activeGoals + doneGoals
            ? ` · 已归档 ${goals.length - activeGoals - doneGoals} 个`
            : ''
        }`;

  const themeSummary =
    themePreference === 'system'
      ? `跟随系统 · 当前${resolvedTheme === 'dark' ? '深色' : '浅色'}`
      : themePreference === 'dark'
        ? '深色'
        : '浅色';

  if (managingSubs) {
    return <SubCategoryManageScreen onClose={() => setManagingSubs(false)} />;
  }

  if (managingAccounts) {
    return <AccountManageScreen onClose={() => setManagingAccounts(false)} />;
  }

  if (managingSync) {
    return <SyncSettingsScreen onClose={() => setManagingSync(false)} />;
  }

  if (managingBudget) {
    return <BudgetSettingsScreen onClose={() => setManagingBudget(false)} />;
  }

  if (managingBackup) {
    return <BackupScreen onClose={() => setManagingBackup(false)} />;
  }

  if (managingAssets) {
    return <AssetsScreen onClose={() => setManagingAssets(false)} />;
  }

  if (managingGoals) {
    return <GoalsScreen onClose={() => setManagingGoals(false)} />;
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* 成员 */}
      <View style={styles.card}>
        <View style={styles.memberRow}>
          <Pressable
            style={[styles.avatarButton, choosingAvatar && styles.avatarButtonActive]}
            onPress={toggleChoosingAvatar}
            disabled={member === null}
            accessibilityRole="button"
            accessibilityLabel="更换我的头像"
          >
            <Text style={styles.avatarEmoji}>{member?.avatar ?? DEFAULT_MEMBER_AVATAR}</Text>
          </Pressable>
          <View style={styles.memberInfo}>
            <Text style={styles.nickname} numberOfLines={1}>{member?.nickname ?? '未命名'}</Text>
            <Text style={styles.memberSub} numberOfLines={1}>记账人标识 · {member?.id.slice(0, 8) ?? '-'}</Text>
          </View>
          {!editingNickname && !choosingAvatar && (
            <View style={styles.memberActionBtns}>
              <Pressable
                style={[styles.nicknameEditBtn, styles.compactEditBtn]}
                onPress={startChooseAvatar}
                disabled={member === null}
                accessibilityRole="button"
                accessibilityLabel="换头像"
              >
                <Text style={styles.nicknameEditBtnText}>换头像</Text>
              </Pressable>
              <Pressable
                style={[styles.nicknameEditBtn, styles.compactEditBtn]}
                onPress={startEditNickname}
                disabled={member === null}
                accessibilityRole="button"
                accessibilityLabel="修改我的昵称"
              >
                <Text style={styles.nicknameEditBtnText}>修改昵称</Text>
              </Pressable>
            </View>
          )}
        </View>

        {avatarNotice !== null && !choosingAvatar && (
          <Text style={styles.avatarNotice}>{avatarNotice}</Text>
        )}

        {editingNickname && (
          <View style={styles.nicknameForm}>
            <TextInput
              style={styles.nicknameInput}
              value={nicknameInput}
              onChangeText={(value) => {
                setNicknameInput(value);
                if (nicknameError !== null) setNicknameError(null);
              }}
              placeholder="例如：小明"
              placeholderTextColor={COLORS.textTertiary}
              maxLength={MEMBER_NICKNAME_MAX}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={handleSaveNickname}
              accessibilityLabel="新昵称"
            />
            <Text style={[styles.nicknameHint, nicknameError !== null && styles.nicknameError]}>
              {nicknameError ?? `最多 ${MEMBER_NICKNAME_MAX} 个字；只改显示名，不改变已有账目的记账人和成员身份`}
            </Text>
            <View style={styles.nicknameActions}>
              <Pressable
                style={[styles.nicknameBtn, styles.nicknameBtnGhost]}
                onPress={() => {
                  setEditingNickname(false);
                  setNicknameInput('');
                  setNicknameError(null);
                }}
                accessibilityRole="button"
              >
                <Text style={styles.nicknameBtnGhostText}>取消</Text>
              </Pressable>
              <Pressable
                style={[styles.nicknameBtn, styles.nicknameBtnPrimary]}
                onPress={handleSaveNickname}
                accessibilityRole="button"
                accessibilityLabel="保存新昵称"
              >
                <Text style={styles.nicknameBtnPrimaryText}>保存</Text>
              </Pressable>
            </View>
          </View>
        )}

        {choosingAvatar && (
          <View style={styles.avatarForm}>
            <View style={styles.avatarPreviewRow}>
              <View style={styles.avatarPreviewCircle}>
                <Text style={styles.avatarPreviewEmoji}>{avatarDraft}</Text>
              </View>
              <View style={styles.avatarPreviewInfo}>
                <Text style={styles.avatarPreviewTitle}>选择新头像</Text>
                <Text style={styles.nicknameHint}>
                  只改头像，不改昵称、成员 ID 和已有账目的归属；不弹键盘，点选后按「保存头像」生效。
                </Text>
              </View>
            </View>

            <View style={styles.avatarGrid}>
              {MEMBER_AVATAR_OPTIONS.map((option) => {
                const active = avatarDraft === option;
                return (
                  <Pressable
                    key={option}
                    style={[styles.avatarOption, active && styles.avatarOptionActive]}
                    onPress={() => {
                      setAvatarDraft(option);
                      setAvatarError(null);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={`选择头像 ${option}`}
                  >
                    <Text style={styles.avatarOptionEmoji}>{option}</Text>
                  </Pressable>
                );
              })}
            </View>

            {avatarError !== null && (
              <Text style={[styles.nicknameHint, styles.nicknameError]}>{avatarError}</Text>
            )}

            <View style={styles.avatarActions}>
              <Pressable
                style={[styles.nicknameBtn, styles.nicknameBtnGhost]}
                onPress={handleRandomAvatar}
                accessibilityRole="button"
                accessibilityLabel="随机换一个头像"
              >
                <Text style={styles.nicknameBtnGhostText}>随机一个</Text>
              </Pressable>
              <Pressable
                style={[styles.nicknameBtn, styles.nicknameBtnGhost]}
                onPress={cancelChooseAvatar}
                accessibilityRole="button"
                accessibilityLabel="取消修改头像"
              >
                <Text style={styles.nicknameBtnGhostText}>取消</Text>
              </Pressable>
              <Pressable
                style={[styles.nicknameBtn, styles.nicknameBtnPrimary]}
                onPress={handleSaveAvatar}
                accessibilityRole="button"
                accessibilityLabel="保存新头像"
              >
                <Text style={styles.nicknameBtnPrimaryText}>保存头像</Text>
              </Pressable>
            </View>
          </View>
        )}

      </View>

      {/* 账本 */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>当前账本</Text>
        <View style={styles.card}>
          <Pressable
            onPress={() => setPickingLedger((v) => !v)}
            disabled={ledgers.length <= 1}
            accessibilityRole="button"
            accessibilityLabel="切换账本"
          >
            <Text style={styles.ledgerName}>{ledger?.name ?? '-'}</Text>
            <Text style={styles.ledgerSub}>
              {ledger?.type === 'family' ? '家庭账本' : '个人账本'} · 单币种 CNY
              {ledgers.length > 1 ? (pickingLedger ? ' · 收起' : ' · 点这里切换账本') : ''}
            </Text>
          </Pressable>

          {ledger?.type === 'family' && (
            <View style={styles.familyMembers}>
              <View style={styles.familyMembersHeader}>
                <Text style={styles.familyMembersTitle}>家庭成员</Text>
                <Text style={styles.familyMembersBadge}>👥 两人共用</Text>
              </View>
              <View style={styles.familyMemberList}>
                {familyMembers.map((display) => (
                  <View
                    key={display.memberId}
                    style={[
                      styles.familyMemberRow,
                      !display.known && styles.familyMemberRowPending,
                    ]}
                  >
                    <Text style={styles.familyMemberAvatar}>{display.avatar}</Text>
                    <View style={styles.familyMemberBody}>
                      <Text style={styles.familyMemberName} numberOfLines={1}>
                        {display.nickname}
                        {display.isSelf ? '（你）' : ''}
                      </Text>
                      <Text style={styles.familyMemberSub}>
                        {display.isSelf
                          ? '本机成员'
                          : display.known
                            ? '已同步成员'
                            : '待对方手机升级并同步后显示昵称'}
                      </Text>
                    </View>
                  </View>
                ))}
                {familyMembers.length < 2 && (
                  <View style={[styles.familyMemberRow, styles.familyMemberRowPending]}>
                    <Text style={styles.familyMemberAvatar}>👤</Text>
                    <View style={styles.familyMemberBody}>
                      <Text style={styles.familyMemberName}>另一位成员</Text>
                      <Text style={styles.familyMemberSub}>对方同步或记账后会自动出现</Text>
                    </View>
                  </View>
                )}
              </View>
            </View>
          )}

          {pickingLedger &&
            ledgers.map((l) => (
              <Pressable
                key={l.uuid}
                style={[styles.ledgerOption, l.uuid === ledgerUuid && styles.ledgerOptionActive]}
                onPress={() => {
                  setLedgerUuid(l.uuid);
                  setPickingLedger(false);
                }}
                accessibilityRole="button"
              >
                <Text style={styles.ledgerOptionName}>{l.name}</Text>
                <Text style={styles.ledgerOptionOwner}>
                  {l.type === 'family'
                    ? '两人共用'
                    : l.ownerMemberId === member?.id
                      ? '本机'
                      : '对方（同步而来）'}
                  {l.uuid === ledgerUuid ? ' · 当前' : ''}
                </Text>
              </Pressable>
            ))}

          {/* 没有家庭账本时才提供创建入口——已有就只该切换，再建一个会让两人各记各的 */}
          {familyLedger === null && !creatingFamily && (
            <Pressable
              style={[styles.entry, styles.entrySpacing]}
              onPress={() => {
                setFamilyName(DEFAULT_FAMILY_LEDGER_NAME);
                setCreatingFamily(true);
              }}
              accessibilityRole="button"
            >
              <View style={styles.entryBody}>
                <Text style={styles.entryText}>创建家庭账本</Text>
                <Text style={styles.entrySub}>两人共用同一个账本，不必再手动切换</Text>
              </View>
              <Text style={styles.entryArrow}>＋</Text>
            </Pressable>
          )}

          {creatingFamily && (
            <View style={styles.familyForm}>
              <TextInput
                style={styles.familyInput}
                value={familyName}
                onChangeText={setFamilyName}
                placeholder="账本名"
                placeholderTextColor={COLORS.textTertiary}
                maxLength={LEDGER_NAME_MAX}
                autoFocus
                returnKeyType="done"
                onSubmitEditing={handleCreateFamily}
              />
              <Text style={styles.familyHint}>
                {familyNameError ?? `最多 ${LEDGER_NAME_MAX} 个字，创建后对方同步即可看到`}
              </Text>
              <View style={styles.familyActions}>
                <Pressable
                  style={[styles.familyBtn, styles.familyBtnGhost]}
                  onPress={() => {
                    setCreatingFamily(false);
                    setFamilyNameError(null);
                  }}
                  accessibilityRole="button"
                >
                  <Text style={styles.familyBtnGhostText}>取消</Text>
                </Pressable>
                <Pressable
                  style={[styles.familyBtn, styles.familyBtnPrimary]}
                  onPress={handleCreateFamily}
                  accessibilityRole="button"
                >
                  <Text style={styles.familyBtnPrimaryText}>创建并切换</Text>
                </Pressable>
              </View>
            </View>
          )}
        </View>
      </View>

      {/* 资产与目标：入口放在「我的」，独立页面展示明细，避免两边重复维护 */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>资产与目标</Text>
        <Pressable
          style={styles.entry}
          onPress={() => setManagingAssets(true)}
          accessibilityRole="button"
        >
          <View style={styles.entryBody}>
            <Text style={styles.entryText}>资产总览</Text>
            <Text style={styles.entrySub}>
              净资产 {formatCents(worth.net)} · 资产 {formatCents(worth.assets)} · 负债{' '}
              {formatCents(worth.liabilities)}
            </Text>
          </View>
          <Text style={styles.entryArrow}>›</Text>
        </Pressable>
        <Pressable
          style={[styles.entry, styles.entrySpacing]}
          onPress={() => setManagingGoals(true)}
          accessibilityRole="button"
        >
          <View style={styles.entryBody}>
            <Text style={styles.entryText}>账本目标</Text>
            <Text style={styles.entrySub}>{goalsSummary}</Text>
          </View>
          <Text style={styles.entryArrow}>›</Text>
        </Pressable>
      </View>

      {/* 设置入口 */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>设置</Text>
        <Pressable
          style={styles.entry}
          onPress={() => setManagingSync(true)}
          accessibilityRole="button"
        >
          <View style={styles.entryBody}>
            <Text style={styles.entryText}>云同步</Text>
            <Text style={styles.entrySub}>{syncSummary}</Text>
          </View>
          <Text style={styles.entryArrow}>›</Text>
        </Pressable>
        <Pressable
          style={[styles.entry, styles.entrySpacing]}
          onPress={() => setManagingBudget(true)}
          accessibilityRole="button"
        >
          <View style={styles.entryBody}>
            <Text style={styles.entryText}>预算设置</Text>
            <Text style={styles.entrySub}>{budgetSummary}</Text>
          </View>
          <Text style={styles.entryArrow}>›</Text>
        </Pressable>
        <Pressable
          style={[styles.entry, styles.entrySpacing]}
          onPress={() => setManagingAccounts(true)}
          accessibilityRole="button"
        >
          <Text style={styles.entryText}>账户管理</Text>
          <Text style={styles.entryArrow}>›</Text>
        </Pressable>
        <Pressable
          style={[styles.entry, styles.entrySpacing]}
          onPress={() => setManagingSubs(true)}
          accessibilityRole="button"
        >
          <Text style={styles.entryText}>子分类管理</Text>
          <Text style={styles.entryArrow}>›</Text>
        </Pressable>
        <Pressable
          style={[styles.entry, styles.entrySpacing]}
          onPress={() => setManagingBackup(true)}
          accessibilityRole="button"
        >
          <View style={styles.entryBody}>
            <Text style={styles.entryText}>导出与备份</Text>
            <Text style={styles.entrySub}>导出 CSV、完整备份，或从备份恢复</Text>
          </View>
          <Text style={styles.entryArrow}>›</Text>
        </Pressable>
        <Pressable
          style={[styles.entry, styles.entrySpacing]}
          onPress={() => setChoosingTheme((value) => !value)}
          accessibilityRole="button"
          accessibilityLabel="深浅色主题设置"
          accessibilityState={{ expanded: choosingTheme }}
        >
          <View style={styles.entryBody}>
            <Text style={styles.entryText}>深浅色主题</Text>
            <Text style={styles.entrySub}>{themeSummary}</Text>
          </View>
          <Text style={styles.memberSwitchArrow}>{choosingTheme ? '收起' : '›'}</Text>
        </Pressable>

        {choosingTheme && (
          <View style={styles.themePanel}>
            <Text style={styles.themeHint}>
              选择后立即生效，并记住在这台手机上；不会同步到对方设备。跟随系统时，手机切换深色模式会自动跟随。
            </Text>
            <View style={styles.themeOptions}>
              {THEME_OPTIONS.map((option) => {
                const active = themePreference === option.key;
                return (
                  <Pressable
                    key={option.key}
                    style={[styles.themeOption, active && styles.themeOptionActive]}
                    onPress={() => setThemePreference(option.key)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={`主题：${option.label}`}
                  >
                    <Text
                      style={[styles.themeOptionText, active && styles.themeOptionTextActive]}
                    >
                      {active ? '✓ ' : ''}
                      {option.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}

        <Pressable
          style={[styles.entry, styles.entrySpacing]}
          onPress={toggleChoosingMember}
          accessibilityRole="button"
          accessibilityLabel={choosingMember ? '收起成员身份切换' : '找回旧成员或切换成员身份'}
        >
          <View style={styles.entryBody}>
            <Text style={styles.entryText}>切换成员身份</Text>
            <Text style={styles.entrySub}>
              找回同步过的旧成员 · 清理误建的临时成员
              {memberCandidates.length > 0 ? ` · 可切换 ${memberCandidates.length} 位` : ''}
            </Text>
          </View>
          <Text style={styles.memberSwitchArrow}>{choosingMember ? '收起' : '›'}</Text>
        </Pressable>

        {choosingMember && (
          <View style={styles.memberSwitchPanel}>
            <Text style={styles.memberSwitchHint}>
              {memberCandidates.length === 0
                ? '本机还没有可找回的旧成员。请先到「云同步」用原来的坚果云账号同步一次；如果以前导出过完整备份，也可以到「导出与备份」恢复。不用输入密码登录，也不要为了找回旧身份清除数据。'
                : '这里只列出已经同步或恢复到本机的成员。切换只改这台手机的当前身份，不会新建账号或合并账目。'}
            </Text>

            {memberCandidates.map((candidate) => {
              const disabled = status === 'syncing' || member === null;
              return (
                <View
                  key={candidate.memberId}
                  style={[styles.memberCandidate, disabled && styles.memberCandidateDisabled]}
                >
                  <Pressable
                    style={styles.memberCandidateMain}
                    onPress={() => confirmSwitchMember(candidate)}
                    disabled={disabled}
                    accessibilityRole="button"
                    accessibilityLabel={`切换为 ${candidate.nickname}`}
                  >
                    <Text style={styles.memberCandidateAvatar}>{candidate.avatar}</Text>
                    <View style={styles.memberCandidateBody}>
                      <Text style={styles.memberCandidateName} numberOfLines={1}>
                        {candidate.nickname}
                      </Text>
                      <Text style={styles.memberCandidateSub} numberOfLines={1}>
                        ID {candidate.memberId.slice(0, 8)}
                        {candidate.personalLedgerName !== null
                          ? ` · 个人账本「${candidate.personalLedgerName}」`
                          : ' · 暂无个人账本'}
                        {!candidate.known ? ' · 昵称待同步' : ''}
                      </Text>
                    </View>
                    <Text style={styles.memberCandidateArrow}>切换 ›</Text>
                  </Pressable>
                  <Pressable
                    style={styles.memberCleanupButton}
                    onPress={() => confirmRemoveMember(candidate)}
                    disabled={disabled}
                    accessibilityRole="button"
                    accessibilityLabel={`清理临时成员 ${candidate.nickname} 的资料和个人账本`}
                  >
                    <Text style={styles.memberCleanupText}>清理临时成员</Text>
                  </Pressable>
                </View>
              );
            })}

            {status === 'syncing' && memberCandidates.length > 0 && (
              <Text style={styles.memberSwitchNote}>正在同步，完成后再切换。</Text>
            )}
            <Text style={styles.memberSwitchNote}>
              误建了临时成员？当前使用的成员不能清理：先在下面切换到要保留的成员，再回来点临时成员行的「清理临时成员」。只会清理它的成员资料和个人账本，不动家庭账本；操作会通过同步告知其他设备。
            </Text>
            {memberCandidates.length > 0 && (
              <Text style={styles.memberSwitchNote}>
                切回旧成员后，建议到「云同步」点一次「立即同步」；之后新记的账会归到该成员名下。
              </Text>
            )}
          </View>
        )}
      </View>

      <Text style={styles.footer}>
        本地优先 · 数据存在这台手机上{'\n'}配置云同步后会在打开 App 时自动同步一次
      </Text>
    </ScrollView>
  );
}

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background },
  content: { padding: SPACING.md, paddingBottom: SPACING.xl },

  section: { marginBottom: SPACING.md },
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
  },

  memberRow: { flexDirection: 'row', alignItems: 'center' },
  avatarButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: COLORS.bgAlt,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: SPACING.md,
    borderWidth: 2,
    borderColor: COLORS.border,
  },
  avatarButtonActive: { borderColor: COLORS.accent },
  avatarEmoji: { fontSize: 28 },
  memberInfo: { flex: 1 },
  memberActionBtns: { flexDirection: 'row', alignItems: 'center' },
  compactEditBtn: { paddingHorizontal: 6, marginLeft: 2 },
  avatarNotice: { fontSize: FONT_SIZE.xs, color: COLORS.accentDark, marginTop: SPACING.xs, lineHeight: 18 },
  avatarForm: {
    marginTop: SPACING.sm,
    paddingTop: SPACING.sm,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  avatarPreviewRow: { flexDirection: 'row', alignItems: 'center', marginBottom: SPACING.sm },
  avatarPreviewCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: COLORS.bgAlt,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: SPACING.md,
  },
  avatarPreviewEmoji: { fontSize: 28 },
  avatarPreviewInfo: { flex: 1 },
  avatarPreviewTitle: { fontSize: FONT_SIZE.md, color: COLORS.text, fontWeight: '500' },
  avatarGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: SPACING.sm,
    marginTop: SPACING.xs,
  },
  avatarOption: {
    width: '15.5%',
    minHeight: MIN_TOUCH_SIZE,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.bgAlt,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: COLORS.bgAlt,
  },
  avatarOptionActive: {
    borderColor: COLORS.accent,
    backgroundColor: COLORS.surfaceAlt,
  },
  avatarOptionEmoji: { fontSize: 22 },
  avatarActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: SPACING.sm,
    marginTop: SPACING.md,
  },
  nickname: { fontSize: FONT_SIZE.xl, fontWeight: '500', color: COLORS.text },
  memberSub: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 2 },
  nicknameEditBtn: {
    minHeight: MIN_TOUCH_SIZE,
    justifyContent: 'center',
    paddingHorizontal: SPACING.sm,
    marginLeft: SPACING.sm,
  },
  nicknameEditBtnText: { fontSize: FONT_SIZE.sm, color: COLORS.accentDark, fontWeight: '500' },
  nicknameForm: { marginTop: SPACING.sm, paddingTop: SPACING.sm, borderTopWidth: 1, borderTopColor: COLORS.border },
  nicknameInput: {
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.sm,
    height: MIN_TOUCH_SIZE,
    fontSize: FONT_SIZE.md,
    color: COLORS.text,
    backgroundColor: COLORS.background,
  },
  nicknameHint: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: SPACING.xs, lineHeight: 18 },
  nicknameError: { color: COLORS.expense },
  nicknameActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: SPACING.sm,
    marginTop: SPACING.sm,
  },
  nicknameBtn: {
    height: MIN_TOUCH_SIZE,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nicknameBtnGhost: { backgroundColor: COLORS.bgAlt },
  nicknameBtnGhostText: { fontSize: FONT_SIZE.sm, color: COLORS.textSecondary },
  nicknameBtnPrimary: { backgroundColor: COLORS.accent },
  nicknameBtnPrimaryText: { fontSize: FONT_SIZE.sm, color: COLORS.white, fontWeight: '500' },

  memberSwitchArrow: { fontSize: FONT_SIZE.sm, color: COLORS.textTertiary, marginLeft: SPACING.sm },
  memberSwitchPanel: {
    marginTop: SPACING.xs,
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.surface,
  },
  memberSwitchHint: { fontSize: FONT_SIZE.xs, color: COLORS.textSecondary, lineHeight: 18 },
  memberSwitchNote: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, lineHeight: 18, marginTop: SPACING.xs },
  memberCandidate: {
    marginTop: SPACING.xs,
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.xs,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
  },
  memberCandidateDisabled: { opacity: 0.5 },
  memberCandidateMain: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: MIN_TOUCH_SIZE,
  },
  memberCandidateAvatar: { fontSize: 22, marginRight: SPACING.sm },
  memberCandidateBody: { flex: 1 },
  memberCandidateName: { fontSize: FONT_SIZE.sm, fontWeight: '500', color: COLORS.text },
  memberCandidateSub: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 1 },
  memberCandidateArrow: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.accentDark,
    fontWeight: '500',
    marginLeft: SPACING.xs,
  },
  memberCleanupButton: {
    alignSelf: 'flex-end',
    justifyContent: 'center',
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: SPACING.xs,
  },
  memberCleanupText: { fontSize: FONT_SIZE.xs, color: COLORS.expense, fontWeight: '500' },

  ledgerName: { fontSize: FONT_SIZE.lg, color: COLORS.text },
  ledgerSub: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 2 },
  ledgerOption: {
    marginTop: SPACING.sm,
    paddingVertical: SPACING.sm,
    paddingHorizontal: SPACING.sm,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.bgAlt,
  },
  ledgerOptionActive: { backgroundColor: COLORS.surfaceAlt, borderWidth: 1, borderColor: COLORS.accent },
  ledgerOptionName: { fontSize: FONT_SIZE.md, color: COLORS.text },
  ledgerOptionOwner: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 2 },

  familyMembers: {
    marginTop: SPACING.sm,
    paddingTop: SPACING.sm,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  familyMembersHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.xs,
  },
  familyMembersTitle: { fontSize: FONT_SIZE.xs, color: COLORS.textSecondary, fontWeight: '500' },
  familyMembersBadge: { fontSize: FONT_SIZE.xs, color: COLORS.accentDark, fontWeight: '500' },
  familyMemberList: { gap: SPACING.xs },
  familyMemberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: SPACING.sm,
    paddingVertical: SPACING.xs,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.bgAlt,
  },
  familyMemberRowPending: {
    backgroundColor: COLORS.surfaceAlt,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: COLORS.borderSubtle,
  },
  familyMemberAvatar: { fontSize: 22, marginRight: SPACING.sm },
  familyMemberBody: { flex: 1 },
  familyMemberName: { fontSize: FONT_SIZE.sm, fontWeight: '500', color: COLORS.text },
  familyMemberSub: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 1 },

  entry: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    paddingHorizontal: SPACING.md,
    minHeight: MIN_TOUCH_SIZE + 4,
  },
  entrySpacing: { marginTop: SPACING.xs },
  entryBody: { flex: 1 },
  entryText: { fontSize: FONT_SIZE.md, color: COLORS.text },
  entrySub: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 2 },
  entryArrow: { fontSize: FONT_SIZE.xl, color: COLORS.textTertiary },

  familyForm: { marginTop: SPACING.sm },
  familyInput: {
    borderWidth: 1,
    borderColor: COLORS.borderSubtle,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.sm,
    height: MIN_TOUCH_SIZE,
    fontSize: FONT_SIZE.md,
    color: COLORS.text,
    backgroundColor: COLORS.background,
  },
  familyHint: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: SPACING.xs },
  familyActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: SPACING.sm,
    marginTop: SPACING.sm,
  },
  familyBtn: {
    height: MIN_TOUCH_SIZE,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  familyBtnGhost: { backgroundColor: COLORS.bgAlt },
  familyBtnGhostText: { fontSize: FONT_SIZE.sm, color: COLORS.textSecondary },
  familyBtnPrimary: { backgroundColor: COLORS.accent },
  familyBtnPrimaryText: { fontSize: FONT_SIZE.sm, color: COLORS.white, fontWeight: '500' },

  themePanel: {
    marginTop: SPACING.xs,
    padding: SPACING.md,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.surface,
  },
  themeHint: { fontSize: FONT_SIZE.xs, color: COLORS.textSecondary, lineHeight: 18 },
  themeOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: SPACING.sm, marginTop: SPACING.sm },
  themeOption: {
    minHeight: MIN_TOUCH_SIZE,
    paddingHorizontal: SPACING.md,
    borderRadius: RADIUS.pill,
    borderWidth: 1.5,
    borderColor: COLORS.borderSubtle,
    backgroundColor: COLORS.bgAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
  themeOptionActive: { borderColor: COLORS.accent, backgroundColor: COLORS.surfaceAlt },
  themeOptionText: { fontSize: FONT_SIZE.sm, color: COLORS.textSecondary },
  themeOptionTextActive: { color: COLORS.accentDark, fontWeight: '600' },

  footer: {
    fontSize: FONT_SIZE.xs,
    color: COLORS.textTertiary,
    textAlign: 'center',
    lineHeight: 18,
    marginTop: SPACING.lg,
  },
});

const styles = themedStyles(createThemedStyles);
