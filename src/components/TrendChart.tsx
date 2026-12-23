import React, { useState } from 'react';
import { StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';

import { COLORS, FONT_SIZE, RADIUS, SPACING, themedStyles, type ThemeColors } from '../constants/theme';
import { formatCents } from '../domain/money';
import type { LinePoint } from '../domain/stats';

export interface TrendDetailItem {
  key: string;
  icon: string;
  name: string;
  note: string;
  amount: number;
}

export interface TrendDetail {
  /** 弹窗标题，如「2026年12月9日」或「2026年12月」 */
  title: string;
  /** 该点的总额（分） */
  total: number;
  /** 金额最大的几笔 */
  items: readonly TrendDetailItem[];
}

export interface TrendChartProps {
  points: readonly LinePoint[];
  /** 折线与圆点的颜色：支出橙 / 收入绿 */
  color: string;
  /** 弹窗里的类型名，如「支出」 */
  kindLabel: string;
  /** 平均值虚线（与顶部「平均值」同口径）；不传则不画 */
  average?: number;
  /** 选中点的弹窗内容；不传则只高亮、不弹窗 */
  resolveDetail?: (point: LinePoint) => TrendDetail;
  height?: number;
}

/** 左右各留 14px：x 轴标签是居中绘制的，「12月」半宽约 12px，留少了会被边缘裁掉 */
const PAD_LEFT = 14;
const PAD_RIGHT = 14;
/** 顶部留出最大值标签的位置，底部留给 x 轴标签 */
const PAD_TOP = 24;
const PAD_BOTTOM = 22;
/** x 轴标签之间的最小间距：够放「12月」而不重叠 */
const MIN_LABEL_GAP = 26;

const TOOLTIP_WIDTH = 220;
/** 弹窗还没量到高度时的预估值，避免第一帧先闪到下面 */
const TOOLTIP_ESTIMATED_HEIGHT = 150;
const TOOLTIP_GAP = 14;

/**
 * 收支趋势折线图（自绘，用已装的 react-native-svg，不新增依赖）。
 *
 * 只做三件事：把周期内每个时间点的金额连成线、画一条平均值虚线、
 * 点选后弹出该点的金额与最大几笔。分类占比与金额明细仍由饼图和排行榜负责。
 *
 * 点选用一整块触摸区按 x 坐标找最近的点，而不是给每个圆点挂点击：
 * 月视图 31 个点挤在 300px 里时，每个点的命中范围会互相重叠。
 * 弹窗本身不拦截触摸（pointerEvents="none"），所以可以继续滑动换点；
 * 再点一次同一个点就收起。
 */
export function TrendChart({
  points,
  color,
  kindLabel,
  average,
  resolveDetail,
  height = 180,
}: TrendChartProps): React.JSX.Element {
  const [width, setWidth] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [tooltipHeight, setTooltipHeight] = useState(TOOLTIP_ESTIMATED_HEIGHT);

  const onLayout = (event: LayoutChangeEvent) => {
    setWidth(event.nativeEvent.layout.width);
  };

  if (points.length === 0) {
    return (
      <View style={[styles.empty, { height }]}>
        <Text style={styles.emptyText}>暂无数据</Text>
      </View>
    );
  }

  const n = points.length;
  const plotW = Math.max(width - PAD_LEFT - PAD_RIGHT, 1);
  const plotTop = PAD_TOP;
  const plotBottom = height - PAD_BOTTOM;
  const plotH = Math.max(plotBottom - plotTop, 1);
  /** 全为 0 时也要能画：除数至少为 1，折线落在基线上 */
  const yMax = Math.max(...points.map((p) => p.amount), 1);
  const spacing = n === 1 ? plotW : plotW / (n - 1);

  const xOf = (index: number) => (n === 1 ? PAD_LEFT + plotW / 2 : PAD_LEFT + index * spacing);
  const yOf = (amount: number) => plotBottom - (amount / yMax) * plotH;

  const linePath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(p.amount).toFixed(1)}`)
    .join(' ');

  // 周期或类型切换后，旧选中点可能已不存在：按「没选中」处理，不要弹一个空窗
  const selectedIndex = selectedKey === null ? -1 : points.findIndex((p) => p.key === selectedKey);
  const selected = selectedIndex === -1 ? null : points[selectedIndex]!;

  const keyAt = (locationX: number) => {
    const index = Math.min(n - 1, Math.max(0, Math.round((locationX - PAD_LEFT) / spacing)));
    return points[index]!.key;
  };

  // x 轴标签：按像素间距抽稀，点多时只标一部分（参考图是 01 / 05 / 10 …）
  const step = Math.max(1, Math.ceil(MIN_LABEL_GAP / spacing));
  const labelIndexes: number[] = [];
  for (let i = 0; i < n; i += step) labelIndexes.push(i);
  const lastLabeled = labelIndexes[labelIndexes.length - 1]!;
  if (lastLabeled !== n - 1 && (n - 1 - lastLabeled) * spacing >= MIN_LABEL_GAP) {
    labelIndexes.push(n - 1);
  }

  const averageY = average === undefined ? null : yOf(Math.min(average, yMax));
  const detail = selected !== null && resolveDetail !== undefined ? resolveDetail(selected) : null;

  const tooltipWidth = Math.min(TOOLTIP_WIDTH, Math.max(width, 1));
  const tooltipLeft =
    selected === null
      ? 0
      : Math.min(Math.max(xOf(selectedIndex) - tooltipWidth / 2, 0), Math.max(width - tooltipWidth, 0));
  const above = selected === null ? 0 : yOf(selected.amount) - tooltipHeight - TOOLTIP_GAP;
  const tooltipTop = above >= 0 ? above : (selected === null ? 0 : yOf(selected.amount) + TOOLTIP_GAP);

  return (
    <View style={styles.wrapper} onLayout={onLayout}>
      {width > 0 && (
        <View
          style={styles.touchArea}
          onStartShouldSetResponder={() => true}
          onMoveShouldSetResponder={() => true}
          onResponderGrant={(event) => {
            const key = keyAt(event.nativeEvent.locationX);
            // 再点一次同一个点：收起弹窗
            setSelectedKey((prev) => (prev === key ? null : key));
          }}
          onResponderMove={(event) => setSelectedKey(keyAt(event.nativeEvent.locationX))}
        >
          <Svg width={width} height={height}>
            {/* 顶部网格线 + 最大值 */}
            <Line
              x1={PAD_LEFT}
              y1={plotTop}
              x2={width - PAD_RIGHT}
              y2={plotTop}
              stroke={COLORS.border}
              strokeWidth={1}
            />
            <SvgText
              x={width - PAD_RIGHT}
              y={plotTop - 6}
              textAnchor="end"
              fontSize={FONT_SIZE.xs}
              fill={COLORS.textSecondary}
            >
              {formatCents(yMax)}
            </SvgText>

            {/* 0 基线（不标字） */}
            <Line
              x1={PAD_LEFT}
              y1={plotBottom}
              x2={width - PAD_RIGHT}
              y2={plotBottom}
              stroke={COLORS.borderSubtle}
              strokeWidth={1}
              strokeDasharray="4 4"
            />

            {/* 平均值虚线，不标字：数值和顶部「平均值」是同一个，重复写只会挤 */}
            {averageY !== null && average !== undefined && average > 0 && (
              <Line
                x1={PAD_LEFT}
                y1={averageY}
                x2={width - PAD_RIGHT}
                y2={averageY}
                stroke={COLORS.textTertiary}
                strokeWidth={1}
                strokeDasharray="4 4"
              />
            )}

            {/* 选中点的竖线 */}
            {selected !== null && (
              <Line
                x1={xOf(selectedIndex)}
                y1={plotTop}
                x2={xOf(selectedIndex)}
                y2={plotBottom}
                stroke={COLORS.textTertiary}
                strokeWidth={1}
                strokeDasharray="3 3"
              />
            )}

            <Path
              d={linePath}
              stroke={color}
              strokeWidth={2}
              fill="none"
              strokeLinejoin="round"
              strokeLinecap="round"
            />

            {/* 有金额的点是实心，没记账的日子是空心 */}
            {points.map((p, i) => (
              <Circle
                key={p.key}
                cx={xOf(i)}
                cy={yOf(p.amount)}
                r={i === selectedIndex ? 5 : 3}
                fill={p.amount > 0 ? color : COLORS.surface}
                stroke={color}
                strokeWidth={1.5}
              />
            ))}

            {labelIndexes.map((i) => (
              <SvgText
                key={points[i]!.key}
                x={xOf(i)}
                y={height - 6}
                textAnchor="middle"
                fontSize={FONT_SIZE.xs}
                fill={COLORS.textTertiary}
              >
                {points[i]!.label}
              </SvgText>
            ))}
          </Svg>
        </View>
      )}

      {/* 弹窗：贴着选中的点，不拦截触摸，可以继续滑动换点 */}
      {detail !== null && selected !== null && (
        <View
          pointerEvents="none"
          style={[styles.tooltip, { width: tooltipWidth, left: tooltipLeft, top: tooltipTop }]}
          onLayout={(event) => setTooltipHeight(event.nativeEvent.layout.height)}
        >
          <Text style={styles.tooltipTitle}>{detail.title}</Text>
          {detail.items.length > 0 && (
            <Text style={styles.tooltipSub}>
              最大 {detail.items.length} 笔{kindLabel}
            </Text>
          )}

          {detail.items.length === 0 ? (
            <Text style={styles.tooltipEmpty}>没有{kindLabel}记录</Text>
          ) : (
            detail.items.map((item) => (
              <View key={item.key} style={styles.tooltipRow}>
                <Text style={styles.tooltipIcon}>{item.icon}</Text>
                <View style={styles.tooltipBody}>
                  <Text style={styles.tooltipName} numberOfLines={1}>
                    {item.name}
                  </Text>
                  {item.note !== '' && (
                    <Text style={styles.tooltipNote} numberOfLines={1}>
                      {item.note}
                    </Text>
                  )}
                </View>
                <Text style={styles.tooltipAmount}>{formatCents(item.amount)}</Text>
              </View>
            ))
          )}

          <View style={styles.tooltipDivider} />
          <Text style={styles.tooltipTotal}>
            {selected.key.length === 7 ? '当月' : '当日'}
            {kindLabel} {formatCents(detail.total)}
          </Text>
        </View>
      )}
    </View>
  );
}

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
  wrapper: { width: '100%', alignItems: 'center' },
  touchArea: { width: '100%' },
  empty: { width: '100%', alignItems: 'center', justifyContent: 'center' },
  emptyText: { fontSize: FONT_SIZE.sm, color: COLORS.textTertiary },

  tooltip: {
    position: 'absolute',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.sm,
    shadowColor: '#000',
    shadowOpacity: 0.14,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  tooltipTitle: { fontSize: FONT_SIZE.md, fontWeight: '500', color: COLORS.text },
  tooltipSub: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 2, marginBottom: SPACING.xs },
  tooltipEmpty: { fontSize: FONT_SIZE.sm, color: COLORS.textTertiary, paddingVertical: SPACING.xs },
  tooltipRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: SPACING.xs },
  tooltipIcon: { fontSize: 18, marginRight: SPACING.sm },
  tooltipBody: { flex: 1 },
  tooltipName: { fontSize: FONT_SIZE.sm, color: COLORS.text },
  tooltipNote: { fontSize: FONT_SIZE.xs, color: COLORS.textTertiary, marginTop: 1 },
  tooltipAmount: { fontSize: FONT_SIZE.sm, fontWeight: '500', color: COLORS.text, marginLeft: SPACING.sm },
  tooltipDivider: { height: 1, backgroundColor: COLORS.border, marginVertical: SPACING.xs },
  tooltipTotal: { fontSize: FONT_SIZE.sm, color: COLORS.text },
});

const styles = themedStyles(createThemedStyles);
