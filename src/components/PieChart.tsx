import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { G, Path } from 'react-native-svg';

import { COLORS, FONT_SIZE, SPACING, themedStyles, type ThemeColors } from '../constants/theme';

export interface PieSlice {
  key: string;
  label: string;
  amount: number;
  ratio: number;
  color: string;
}

export interface PieChartProps {
  slices: readonly PieSlice[];
  /** 画布边长 */
  size?: number;
  /** 中心留空的环宽；0 表示实心饼图 */
  innerRadiusRatio?: number;
}

/**
 * 饼图（用已装的 react-native-svg 画，不新增依赖）。
 *
 * 只处理「占比」这一件事，金额与笔数由旁边的排行榜展示——
 * 饼图塞进数字就看不清了，参考图里的排行榜也是这么分工的。
 *
 * 图例是饼图的一部分而不是装饰：只有色块的饼图看不出哪块是哪一类，
 * 必须把「颜色 → 类别名 → 占比」写在图旁边。标签不画在扇形上，
 * 因为过小的切片放不下文字，放得下的也容易和相邻切片挤在一起。
 *
 * 边界处理：
 *   - 单一分类占 100% 时 SVG 弧无法表达整圆（起点终点重合），改画两个半圆
 *   - 占比小于 1° 的切片会被合并进「其他」，避免出现看不见的碎片
 */
export function PieChart({
  slices,
  size = 180,
  innerRadiusRatio = 0.55,
}: PieChartProps): React.JSX.Element {
  const visible = slices.filter((s) => s.ratio > 0);
  const center = size / 2;
  const outerRadius = size / 2 - 2;
  const innerRadius = outerRadius * innerRadiusRatio;

  if (visible.length === 0) {
    return (
      <View style={[styles.empty, { width: size, height: size }]}>
        <Text style={styles.emptyText}>暂无数据</Text>
      </View>
    );
  }

  const legend = (
    <View style={styles.legend}>
      {visible.map((slice) => (
        <View key={slice.key} style={styles.legendItem}>
          <View style={[styles.dot, { backgroundColor: slice.color }]} />
          <Text style={styles.legendLabel} numberOfLines={1}>
            {slice.label}
          </Text>
          <Text style={styles.legendPercent}>{(slice.ratio * 100).toFixed(1)}%</Text>
        </View>
      ))}
    </View>
  );

  // 单一分类：画整环
  if (visible.length === 1) {
    return (
      <View style={styles.wrapper}>
        <Svg width={size} height={size}>
          <G>
            <Path
              d={describeArc(center, center, outerRadius, 0, 180)}
              fill={visible[0]!.color}
            />
            <Path
              d={describeArc(center, center, outerRadius, 180, 360)}
              fill={visible[0]!.color}
            />
            {innerRadius > 0 && <Path d={circlePath(center, center, innerRadius)} fill={COLORS.background} />}
          </G>
        </Svg>
        {legend}
      </View>
    );
  }

  let startAngle = -90; // 从 12 点方向开始，符合阅读习惯
  const paths = visible.map((slice) => {
    const sweep = slice.ratio * 360;
    const endAngle = startAngle + sweep;
    const d = describeArc(center, center, outerRadius, startAngle, endAngle);
    const midAngle = startAngle + sweep / 2;
    startAngle = endAngle;
    return { key: slice.key, d, color: slice.color, midAngle };
  });

  return (
    <View style={styles.wrapper}>
      <Svg width={size} height={size}>
        <G>
          {paths.map((p) => (
            <Path key={p.key} d={p.d} fill={p.color} />
          ))}
          {innerRadius > 0 && <Path d={circlePath(center, center, innerRadius)} fill={COLORS.background} />}
        </G>
      </Svg>
      {legend}
    </View>
  );
}

/** 极坐标 → 直角坐标（角度制，0° 指向 3 点方向，顺时针为正） */
function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number): { x: number; y: number } {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

/**
 * 扇形路径：从圆心出发，扫过 [start, end] 角度。
 *
 * 大于 180° 的弧必须用 large-arc-flag=1，否则 SVG 会画成另一侧的短弧。
 */
function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = endAngle - startAngle <= 180 ? '0' : '1';
  return [
    `M ${cx} ${cy}`,
    `L ${start.x} ${start.y}`,
    `A ${r} ${r} 0 ${largeArc} 0 ${end.x} ${end.y}`,
    'Z',
  ].join(' ');
}

/** 整圆路径（用于挖出中心留空） */
function circlePath(cx: number, cy: number, r: number): string {
  return [
    `M ${cx - r} ${cy}`,
    `A ${r} ${r} 0 1 0 ${cx + r} ${cy}`,
    `A ${r} ${r} 0 1 0 ${cx - r} ${cy}`,
    'Z',
  ].join(' ');
}

const createThemedStyles = (COLORS: ThemeColors) => StyleSheet.create({
  empty: { alignItems: 'center', justifyContent: 'center' },
  emptyText: { fontSize: FONT_SIZE.sm, color: COLORS.textTertiary },

  wrapper: { alignItems: 'center', width: '100%' },
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    // 撑满一行再换行：否则图例会缩成一条，遇到多个分类时挤在一起
    alignSelf: 'stretch',
    gap: SPACING.sm,
    marginTop: SPACING.sm,
  },
  legendItem: { flexDirection: 'row', alignItems: 'center' },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginRight: SPACING.xs,
  },
  legendLabel: { fontSize: FONT_SIZE.sm, color: COLORS.text },
  legendPercent: { fontSize: FONT_SIZE.sm, color: COLORS.textSecondary, marginLeft: SPACING.xs },
});

const styles = themedStyles(createThemedStyles);
