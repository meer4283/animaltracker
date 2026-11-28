import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import Svg, { Circle, G, Line, Polyline, Rect, Text as SvgText } from 'react-native-svg';
import type { GrowthMonth } from '../api/types';
import { colors } from '../theme';
import { monthLabel } from '../utils/format';

const H = 200;
const PAD_TOP = 24;
const PAD_BOTTOM = 36;
const COL = 52;

/**
 * Month-wise weight chart: bars show the month-end weight, the line traces the
 * trend, and the label above each bar shows the gain/loss versus the previous month.
 */
export default function GrowthChart({ months }: { months: GrowthMonth[] }) {
  const data = months;
  const weights = data.map((m) => m.weightKg).filter((w): w is number => w != null);
  if (!weights.length) return <Text style={{ color: colors.muted }}>No weigh-ins yet.</Text>;
  const max = Math.max(...weights);
  const min = Math.min(...weights);
  const floor = Math.max(0, min - (max - min) * 0.6 - 1);
  const plotH = H - PAD_TOP - PAD_BOTTOM;
  const y = (w: number) => PAD_TOP + plotH - ((w - floor) / (max - floor || 1)) * plotH;
  const width = Math.max(data.length * COL + 16, 300);

  const points = data
    .map((m, i) => (m.weightKg != null ? `${i * COL + COL / 2 + 8},${y(m.weightKg)}` : null))
    .filter(Boolean)
    .join(' ');

  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <View>
        <Svg width={width} height={H}>
          <Line x1={0} x2={width} y1={H - PAD_BOTTOM} y2={H - PAD_BOTTOM} stroke={colors.border} />
          {data.map((m, i) => {
            const x = i * COL + 8;
            const cx = x + COL / 2;
            return (
              <G key={m.month}>
                {m.weightKg != null ? (
                  <>
                    <Rect
                      x={x + 10}
                      y={y(m.weightKg)}
                      width={COL - 20}
                      height={H - PAD_BOTTOM - y(m.weightKg)}
                      rx={4}
                      fill={colors.primarySoft}
                    />
                    <SvgText x={cx} y={y(m.weightKg) - 6} fontSize={10} fill={colors.text} textAnchor="middle">
                      {Math.round(m.weightKg)}
                    </SvgText>
                  </>
                ) : (
                  <SvgText x={cx} y={H - PAD_BOTTOM - 6} fontSize={10} fill={colors.muted} textAnchor="middle">
                    –
                  </SvgText>
                )}
                <SvgText x={cx} y={H - PAD_BOTTOM + 14} fontSize={11} fill={colors.muted} textAnchor="middle">
                  {monthLabel(m.month)}
                </SvgText>
                {m.changeKg != null ? (
                  <SvgText
                    x={cx}
                    y={H - PAD_BOTTOM + 28}
                    fontSize={10}
                    fontWeight="600"
                    fill={m.changeKg >= 0 ? colors.primary : colors.danger}
                    textAnchor="middle"
                  >
                    {`${m.changeKg >= 0 ? '+' : ''}${m.changeKg.toFixed(1)}`}
                  </SvgText>
                ) : null}
              </G>
            );
          })}
          <Polyline points={points} fill="none" stroke={colors.primary} strokeWidth={2} />
          {data.map((m, i) =>
            m.weightKg != null ? <Circle key={`c${m.month}`} cx={i * COL + COL / 2 + 8} cy={y(m.weightKg)} r={3.5} fill={colors.primary} /> : null,
          )}
        </Svg>
      </View>
    </ScrollView>
  );
}
