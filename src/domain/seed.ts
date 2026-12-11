/**
 * 首次启动的种子数据构造。
 *
 * 抽成纯函数而非写在 context 里，是为了让「父子分类关系是否正确」能被单元测试覆盖——
 * 这层关系错了，统计口径会全盘皆错，而它只会在真机播种后暴露。
 */

import { EXPENSE_CATEGORY_PRESETS, INCOME_CATEGORY_PRESETS, SUB_CATEGORY_PRESETS } from '../constants/presets';
import type { AccountTypeKey } from '../constants/presets';
import { genUuid } from '../constants/uuid';
import type { CategoryKind } from './types';

export interface CategorySeed {
  uuid: string;
  parentUuid: string | null;
  name: string;
  kind: CategoryKind;
  icon: string;
  color: string;
  sortOrder: number;
}

/** 子分类的图标统一用标签符号，颜色跟随父分类——子分类是标签，不是独立大类 */
const SUB_CATEGORY_ICON = '🏷️';

function buildForKind(
  presets: readonly { key: string; label: string; emoji: string; color: string }[],
  kind: CategoryKind,
): CategorySeed[] {
  const seeds: CategorySeed[] = [];

  presets.forEach((preset, index) => {
    const parentUuid = genUuid();
    seeds.push({
      uuid: parentUuid,
      parentUuid: null,
      name: preset.label,
      kind,
      icon: preset.emoji,
      color: preset.color,
      sortOrder: index,
    });

    const subs = SUB_CATEGORY_PRESETS[preset.key] ?? [];
    subs.forEach((subName, subIndex) => {
      seeds.push({
        uuid: genUuid(),
        parentUuid,
        name: subName,
        kind,
        icon: SUB_CATEGORY_ICON,
        color: preset.color,
        sortOrder: subIndex,
      });
    });
  });

  return seeds;
}

/** 构造全部默认分类（含子分类） */
export function buildCategorySeeds(): CategorySeed[] {
  return [
    ...buildForKind(EXPENSE_CATEGORY_PRESETS, 'expense'),
    ...buildForKind(INCOME_CATEGORY_PRESETS, 'income'),
  ];
}

export interface AccountSeed {
  uuid: string;
  name: string;
  type: AccountTypeKey;
  initialBalance: number;
  sortOrder: number;
}

/**
 * 默认账户：现金 / 微信 / 支付宝。
 *
 * 银行卡**不预置**——银行卡需要用户自己填银行名（招商、工商银行……），
 * 而且一个人往往有多张。预置一个叫「银行卡」的账户只会让人困惑，
 * 不如让用户从账户管理里按真实情况添加。
 */
export function buildAccountSeeds(): AccountSeed[] {
  return [
    { uuid: genUuid(), name: '现金', type: 'cash', initialBalance: 0, sortOrder: 0 },
    { uuid: genUuid(), name: '微信', type: 'wechat', initialBalance: 0, sortOrder: 1 },
    { uuid: genUuid(), name: '支付宝', type: 'alipay', initialBalance: 0, sortOrder: 2 },
  ];
}
