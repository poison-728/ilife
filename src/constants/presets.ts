/**
 * 默认分类与账户预设。
 *
 * 分类集合参考 TapLedger（Apache-2.0）的内置分类，并按国内家庭记账习惯做了微调。
 * 这些只是「首次启动的默认值」，用户可增删改；预设分类与自定义分类在库里同等对待。
 */

export type CategoryKind = 'expense' | 'income';

export interface CategoryPreset {
  key: string;
  label: string;
  emoji: string;
  color: string;
}

export const EXPENSE_CATEGORY_PRESETS: CategoryPreset[] = [
  { key: 'food', label: '餐饮', emoji: '🍜', color: '#FFB74D' },
  { key: 'grocery', label: '买菜', emoji: '🛒', color: '#A1887F' },
  { key: 'transport', label: '交通', emoji: '🚌', color: '#7986CB' },
  { key: 'shopping', label: '购物', emoji: '🛍️', color: '#F48FB1' },
  { key: 'housing', label: '居住', emoji: '🏠', color: '#9575CD' },
  { key: 'utility', label: '水电煤气', emoji: '💡', color: '#FFD54F' },
  { key: 'telecom', label: '通讯', emoji: '📱', color: '#4DB6AC' },
  { key: 'medical', label: '医疗', emoji: '💊', color: '#E57373' },
  { key: 'education', label: '教育', emoji: '📚', color: '#64B5F6' },
  { key: 'fun', label: '娱乐', emoji: '🎮', color: '#4DB6AC' },
  { key: 'dining_out', label: '聚餐', emoji: '🍔', color: '#FFB74D' },
  { key: 'gift', label: '人情', emoji: '🎁', color: '#F48FB1' },
  { key: 'pet', label: '宠物', emoji: '🐱', color: '#A1887F' },
  { key: 'other', label: '其他', emoji: '📦', color: '#90A4AE' },
];

export const INCOME_CATEGORY_PRESETS: CategoryPreset[] = [
  { key: 'salary', label: '工资', emoji: '💼', color: '#81C784' },
  { key: 'bonus', label: '奖金', emoji: '🧧', color: '#FFD54F' },
  { key: 'invest', label: '理财', emoji: '📈', color: '#4DB6AC' },
  { key: 'refund', label: '退款', emoji: '↩️', color: '#64B5F6' },
  { key: 'other_income', label: '其他', emoji: '💰', color: '#90A4AE' },
];

/**
 * 子分类预设，按父分类的 key 索引。
 *
 * 子分类是「更详细的标签」，统计以父分类为主。
 * 预设只是首次启动的默认值，用户可在「我的 → 子分类管理」里增删。
 * 没有列出的父分类默认没有子分类——记账时不会出现子分类选择行。
 */
export const SUB_CATEGORY_PRESETS: Record<string, string[]> = {
  food: ['早餐', '午餐', '晚餐', '夜宵', '下午茶'],
  grocery: ['蔬菜', '肉蛋', '水果', '零食', '调味品'],
  transport: ['打车', '公交地铁', '加油', '停车', '过路费'],
  shopping: ['日用品', '服饰', '数码', '化妆品'],
  housing: ['房租', '房贷', '物业', '维修'],
  utility: ['电费', '水费', '燃气费', '宽带'],
  telecom: ['话费', '流量', '会员订阅'],
  medical: ['药品', '门诊', '住院', '体检'],
  education: ['学费', '书籍', '培训', '文具'],
  fun: ['游戏', '电影', '演出', '运动'],
  dining_out: ['朋友', '家人', '同事'],
  gift: ['红包', '礼物', '请客'],
  pet: ['粮食', '医疗', '用品', '美容'],
  salary: ['基本工资', '加班费', '补贴'],
  bonus: ['年终奖', '绩效', '项目奖'],
  invest: ['利息', '基金', '股票'],
  refund: ['退货', '报销'],
  // 记账流程要求子标签必选，因此「其他」这类兜底分类也必须有预设，
  // 否则用户会卡在这一步。记账页同时提供内联「＋ 添加子标签」，可随时补。
  other: ['日常杂项', '意外支出', '手续费'],
  other_income: ['兼职', '礼金', '退款'],
};

/**
 * 账户类型。
 * `isLiability` 决定它计入净资产时是加还是减。
 * `customName` 表示这个类型的名称需要用户自己填（如「招商银行」），而不是直接用类型名。
 * `legacy` 表示存量数据里可能存在的旧类型，新建账户时不再提供。
 */
export const ACCOUNT_TYPES = [
  { key: 'cash', label: '现金', emoji: '💵', isLiability: false, customName: false, legacy: false },
  { key: 'wechat', label: '微信', emoji: '💬', isLiability: false, customName: false, legacy: false },
  { key: 'alipay', label: '支付宝', emoji: '🅰️', isLiability: false, customName: false, legacy: false },
  { key: 'bank', label: '银行卡', emoji: '🏦', isLiability: false, customName: true, legacy: false },
  { key: 'credit', label: '信用卡', emoji: '💳', isLiability: true, customName: true, legacy: false },
  { key: 'debt', label: '负债', emoji: '📉', isLiability: true, customName: true, legacy: false },
  { key: 'invest', label: '投资', emoji: '📊', isLiability: false, customName: true, legacy: false },
  // 旧版本默认播种过「电子钱包」，保留类型以免存量账户读不出来；新建时不再提供
  { key: 'ewallet', label: '电子钱包', emoji: '📱', isLiability: false, customName: false, legacy: true },
] as const;

export type AccountTypeKey = (typeof ACCOUNT_TYPES)[number]['key'];

export interface AccountTypeInfo {
  key: AccountTypeKey;
  label: string;
  emoji: string;
  isLiability: boolean;
  /** 名称需要用户自己填（银行名、卡名等） */
  customName: boolean;
  legacy: boolean;
}

const ACCOUNT_TYPE_MAP = new Map<string, AccountTypeInfo>(
  ACCOUNT_TYPES.map((t) => [t.key, t]),
);

/** 查类型信息；库里出现未知类型时返回 null，由调用方决定怎么显示 */
export function accountTypeInfo(type: string): AccountTypeInfo | null {
  return ACCOUNT_TYPE_MAP.get(type) ?? null;
}

export function isLiabilityAccount(type: string): boolean {
  return ACCOUNT_TYPE_MAP.get(type)?.isLiability ?? false;
}

export function accountTypeLabel(type: string): string {
  return ACCOUNT_TYPE_MAP.get(type)?.label ?? type;
}

export function accountTypeEmoji(type: string): string {
  return ACCOUNT_TYPE_MAP.get(type)?.emoji ?? '💼';
}

/** 新建账户时可选的类型（排除仅供兼容的旧类型） */
export const CREATABLE_ACCOUNT_TYPES: AccountTypeInfo[] = ACCOUNT_TYPES.filter((t) => !t.legacy);

/**
 * 常见银行名，新建银行卡/信用卡时作为输入建议。
 * 只是快捷填入——用户可以填任何名字，不受这个列表限制。
 */
export const BANK_NAME_SUGGESTIONS: readonly string[] = [
  '招商银行',
  '工商银行',
  '建设银行',
  '农业银行',
  '中国银行',
  '交通银行',
  '邮储银行',
  '中信银行',
  '兴业银行',
  '浦发银行',
  '民生银行',
  '光大银行',
  '平安银行',
  '广发银行',
];

/** 首次启动时自动创建的个人账本名 */
export const DEFAULT_PERSONAL_LEDGER_NAME = '我的账本';
