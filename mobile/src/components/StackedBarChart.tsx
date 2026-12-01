import React, { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import Animated, { FadeIn, useAnimatedStyle, useSharedValue, withDelay, withSpring } from 'react-native-reanimated';
import Svg, { Line } from 'react-native-svg';
import { colors, spacing, type } from '../theme';

export type BarDatum = {
  label: string;
  /** Stacked from the bottom up. null = no data for this column. */
  values: (number | null)[];
  /** Text for the black pill shown on the top segment when the column is selected. */
  tooltip?: string;
};

const MAX_COL = 64;
const MIN_COL = 38;
const GAP = 10;

/**
 * Diagonal hatch fill for the empty "headroom" part of each column.
 * Drawn with plain lines inside a rounded clipping View (no SVG <Pattern>,
 * whose ids are global in react-native-svg and collide across charts).
 */
function Hatch({ width, height }: { width: number; height: number }) {
  const step = 9;
  const lines = Math.ceil((width + height) / step);
  return (
    <View style={{ position: 'absolute', width, height, borderRadius: 14, overflow: 'hidden', backgroundColor: '#F4F4F1' }}>
      <Svg width={width} height={height}>
        {Array.from({ length: lines }, (_, i) => (
          <Line key={i} x1={i * step - height} y1={height} x2={i * step} y2={0} stroke="#E3E3DE" strokeWidth={3} />
        ))}
      </Svg>
    </View>
  );
}

function Segment({ heightPx, color, delay, tooltip, showTip }: { heightPx: number; color: string; delay: number; tooltip?: string; showTip: boolean }) {
  const h = useSharedValue(0);
  useEffect(() => {
    h.value = withDelay(delay, withSpring(heightPx, { damping: 15, stiffness: 120 }));
  }, [heightPx, delay, h]);
  const a = useAnimatedStyle(() => ({ height: h.value }));
  return (
    <Animated.View style={[{ width: '100%', borderRadius: 14, backgroundColor: color, alignItems: 'center', justifyContent: 'center', marginTop: 4, overflow: 'visible' }, a]}>
      {showTip && tooltip ? (
        <Animated.View entering={FadeIn.duration(200)} style={{ backgroundColor: colors.ink, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 4 }}>
          <Text style={{ color: colors.white, fontSize: 10, fontWeight: '700' }}>{tooltip}</Text>
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

export default function StackedBarChart({
  data, seriesColors, legend, height = 220, max: maxProp, min: minProp = 0, yTicks = 5, initialSelected,
}: {
  data: BarDatum[];
  seriesColors: string[];
  legend?: string[];
  height?: number;
  max?: number;
  min?: number;
  yTicks?: number;
  initialSelected?: number;
}) {
  const lastWithData = data.reduce((acc, d, i) => (d.values.some((v) => v) ? i : acc), data.length - 1);
  const [selected, setSelected] = useState<number | undefined>(initialSelected ?? (data.length ? lastWithData : undefined));
  const [plotW, setPlotW] = useState(0);
  // When the columns don't all fit, start scrolled to the newest (rightmost) one.
  const scroller = useRef<React.ComponentRef<typeof ScrollView>>(null);
  // Fill the card width when columns fit; otherwise scroll at a comfortable minimum width.
  const COL_W = plotW ? Math.max(MIN_COL, Math.min(MAX_COL, (plotW - GAP * (data.length - 1)) / Math.max(data.length, 1))) : 52;
  const totals = data.map((d) => d.values.reduce<number>((s, v) => s + (v ?? 0), 0));
  const max = maxProp ?? Math.max(1, ...totals) * 1.15;
  const span = Math.max(1e-6, max - minProp);
  const plotH = height;
  const scale = (v: number) => Math.max(0, (v / span) * plotH);
  const ticks = Array.from({ length: yTicks + 1 }, (_, i) => minProp + (span * (yTicks - i)) / yTicks);

  return (
    <View>
      <View style={{ flexDirection: 'row' }}>
        {/* Y axis */}
        <View style={{ height: plotH, justifyContent: 'space-between', marginRight: 8 }}>
          {ticks.map((t, i) => (
            <Text key={i} style={[type.tiny, { textAlign: 'right', width: 34 }]}>
              {span < 2 ? t.toFixed(1) : Math.round(t)}
            </Text>
          ))}
        </View>
        <ScrollView
          ref={scroller}
          onContentSizeChange={() => scroller.current?.scrollToEnd({ animated: false })}
          horizontal
          showsHorizontalScrollIndicator={false}
          onLayout={(e) => setPlotW(e.nativeEvent.layout.width)}
          contentContainerStyle={{ gap: GAP }}
        >
          {data.map((d, col) => {
            const isSel = selected === col;
            const lastSeries = d.values.reduce((acc, v, i) => (v ? i : acc), -1);
            return (
              <Pressable key={`${d.label}-${col}`} onPress={() => setSelected(col)} style={{ width: COL_W, alignItems: 'center' }}>
                <View style={{ width: COL_W, height: plotH, justifyContent: 'flex-end', opacity: selected == null || isSel ? 1 : 0.72 }}>
                  <Hatch width={COL_W} height={plotH} />
                  {/* Stack top-down so the first series sits at the bottom */}
                  {[...d.values]
                    .map((v, i) => ({ v, i }))
                    .reverse()
                    .map(({ v, i }) =>
                      v ? (
                        <Segment
                          key={i}
                          heightPx={scale(i === 0 ? v - (d.values.length === 1 ? minProp : 0) : v)}
                          color={seriesColors[i % seriesColors.length]}
                          delay={col * 70 + i * 90}
                          tooltip={d.tooltip}
                          showTip={isSel && i === lastSeries}
                        />
                      ) : null,
                    )}
                </View>
                <Text style={[type.tiny, { marginTop: 8, fontWeight: isSel ? '700' : '400', color: isSel ? colors.ink : colors.muted }]}>{d.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
      {legend ? (
        <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.lg }}>
          {legend.map((l, i) => (
            <View key={l} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg, borderRadius: 999, paddingVertical: 10 }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: seriesColors[i], marginRight: 8 }} />
              <Text style={type.small}>{l}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}
