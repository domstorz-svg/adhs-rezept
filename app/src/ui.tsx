import { ReactNode, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Pressable, StyleSheet, Text, TextStyle, View, ViewStyle } from 'react-native';
import { C, F } from './theme';
import { fmtStamp, fmtWhen, type Timeline } from './api';

/** «Bewegung reduzieren» des Systems respektieren (iOS, Android, Web). */
export function useReducedMotion() {
  const [r, setR] = useState(false);
  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled().then(setR).catch(() => {});
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', setR);
    return () => sub?.remove?.();
  }, []);
  return r;
}

export function T({ children, style, ...p }: { children: ReactNode; style?: TextStyle | TextStyle[]; numberOfLines?: number; accessibilityRole?: 'header' }) {
  return <Text {...p} style={[s.text, style as TextStyle]}>{children}</Text>;
}

export function Big({ children, light }: { children: ReactNode; light?: boolean }) {
  return <Text accessibilityRole="header" style={[s.big, { color: light ? '#fff' : C.ink }]}>{children}</Text>;
}

export function Cta({ label, hint, onPress, sun, disabled }: { label: string; hint?: string; onPress: () => void; sun?: boolean; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={hint ? `${label}, ${hint}` : label} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [s.cta, sun && { backgroundColor: C.sun }, (pressed || disabled) && { opacity: 0.75 }]}>
      <Text style={[s.ctaLabel, sun && { color: C.sunInk }]}>{label}</Text>
      {hint ? <Text style={[s.ctaHint, sun && { color: C.sunInk }]}>{hint}</Text> : null}
    </Pressable>
  );
}

export function Tile({ label, sub, selected, onPress }: { label: string; sub?: string; selected?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} aria-pressed={!!selected} onPress={onPress}
      style={({ pressed }) => [s.tile, selected && { backgroundColor: C.sun, borderColor: C.sun }, pressed && { transform: [{ scale: 0.98 }] }]}>
      <View style={{ flex: 1 }}>
        <Text style={[s.tileLabel, selected && { color: C.sunInk }]}>{label}</Text>
        {sub ? <Text style={[s.tileSub, selected && { color: C.sunInk }]}>{sub}</Text> : null}
      </View>
      <Text aria-hidden accessibilityElementsHidden importantForAccessibility="no" style={[s.tileLabel, selected && { color: C.sunInk }]}>›</Text>
    </Pressable>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const reduced = useReducedMotion();
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => { if (reduced) a.setValue(1); else Animated.timing(a, { toValue: 1, duration: 320, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start(); }, [a, reduced]);
  return <Animated.View style={[s.card, { opacity: a.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }), transform: [{ translateY: a.interpolate({ inputRange: [0, 1], outputRange: [8, 0] }) }] }, style]}>{children}</Animated.View>;
}

export function Whose({ you, label }: { you: boolean; label?: string }) {
  return (
    <View style={[s.whose, { backgroundColor: you ? C.sun : C.okSoft }]}>
      <Text style={[s.whoseText, { color: you ? C.sunInk : C.ok }]}>{label ?? (you ? 'Du bist dran' : 'Praxis ist dran')}</Text>
    </View>
  );
}

export function Chip({ label, selected, onPress }: { label: string; selected?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} aria-pressed={selected === undefined ? undefined : !!selected} onPress={onPress} style={[s.chip, selected && { backgroundColor: C.forest, borderColor: C.forest }]}>
      <Text style={[s.chipText, selected && { color: '#fff' }]}>{label}</Text>
    </Pressable>
  );
}

/** Vorrat als Tablettenreihe: macht Zeit sichtbar. */
export function Pills({ days, low }: { days: number; low: boolean }) {
  const n = Math.min(days, 30);
  return (
    <View style={s.pills} accessibilityRole="image" accessibilityLabel={`${days} Tage Vorrat`}>
      {Array.from({ length: 30 }, (_, i) => (
        <View key={i} style={[s.pill, i < n && { backgroundColor: low ? C.sun : C.forest3, borderColor: low ? '#d9a72c' : C.forest3 }]} />
      ))}
    </View>
  );
}

// Gesendet ist mit dem Absenden erledigt, danach ist die Ärztin dran.
const POS: Record<string, number> = { VORBEREITET: 0, GESENDET: 1, FREIGEGEBEN: 2, GEDRUCKT: 2, UNTERSCHRIEBEN: 2, VERSENDET: 2, EINGETROFFEN: 3 };
const NAMES = ['Gesendet', 'Ärztin', 'Unterwegs', 'Bereit'];
/** Statusleiste. Mit Zeitleiste: echte Zeitstempel unter erledigten Stufen, Prognose («~morgen») unter den nächsten (G4). */
export function Track({ status, timeline }: { status: string; timeline?: Timeline | null }) {
  const i = timeline ? Math.min(3, timeline.current + 1) : (POS[status] ?? 1);
  const stamp = (k: number) => {
    const st = timeline?.stages[k];
    if (!st) return null;
    if (st.at) return fmtStamp(st.at);
    if (st.expected) return `~${fmtWhen(st.expected).split(' ')[0]}`;
    return null;
  };
  return (
    <View style={s.track} accessibilityRole="image" accessibilityLabel={`Status: ${NAMES[i]}${timeline?.readyBy ? `, bereit etwa ${fmtWhen(timeline.readyBy)}` : ''}`}>
      <View style={s.trackLine} />
      <View style={[s.trackFill, { width: `${(i / 3) * 75}%` }]} />
      {NAMES.map((n, k) => {
        const done = k < i || (k === i && k === 3);
        const now = k === i && !done;
        return (
          <View key={n} style={s.stop}>
            <View style={[s.dot, done && { backgroundColor: C.forest3, borderColor: C.forest3 }, now && { borderColor: C.forest3, backgroundColor: '#fff' }]} />
            <Text style={[s.stopText, now && { color: C.ink, fontFamily: F.textSemi }]}>{n}</Text>
            {stamp(k) ? <Text style={s.stamp}>{stamp(k)}</Text> : null}
          </View>
        );
      })}
    </View>
  );
}

export function Dots({ total, at }: { total: number; at: number }) {
  return <View style={{ flexDirection: 'row', gap: 6 }} accessibilityRole="image" accessibilityLabel={`Schritt ${at + 1} von ${total}`}>{Array.from({ length: total }, (_, i) => <View key={i} style={{ width: 22, height: 6, borderRadius: 3, backgroundColor: i <= at ? C.sun : C.lineD }} />)}</View>;
}

/** Häkchen mit kurzer Animation als sofortiges Feedback. */
export function Check() {
  const reduced = useReducedMotion();
  const a = useRef(new Animated.Value(0)).current;
  useEffect(() => { if (reduced) a.setValue(1); else Animated.spring(a, { toValue: 1, useNativeDriver: true, friction: 5 }).start(); }, [a, reduced]);
  return (
    <Animated.View style={[s.check, { transform: [{ scale: a }] }]}>
      <Text style={s.checkMark}>✓</Text>
    </Animated.View>
  );
}

export function PinPad({ length = 6, value, onChange, disabled }: { length?: number; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];
  return (
    <View style={{ gap: 22, alignItems: 'center' }}>
      <View style={{ flexDirection: 'row', gap: 14 }} accessibilityRole="image" accessibilityLabel={`${value.length} von ${length} Ziffern`}>
        {Array.from({ length }, (_, i) => <View key={i} style={[s.pinDot, i < value.length && { backgroundColor: C.sun, borderColor: C.sun }]} />)}
      </View>
      <View style={s.pad}>
        {keys.map((k, i) => k === '' ? <View key={i} style={s.key} /> : (
          <Pressable key={i} disabled={disabled} accessibilityRole="button" accessibilityLabel={k === '⌫' ? 'Löschen' : k}
            onPress={() => onChange(k === '⌫' ? value.slice(0, -1) : value.length < length ? value + k : value)}
            style={({ pressed }) => [s.key, s.keyBtn, pressed && { backgroundColor: 'rgba(255,255,255,0.18)' }]}>
            <Text style={s.keyText}>{k}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export const s = StyleSheet.create({
  text: { fontFamily: F.text, fontSize: 16, color: C.ink },
  big: { fontFamily: F.display, fontSize: 30, lineHeight: 33, letterSpacing: -0.4 },
  cta: { backgroundColor: C.forest, borderRadius: 18, paddingVertical: 18, paddingHorizontal: 18, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 4 },
  ctaLabel: { fontFamily: F.textSemi, fontSize: 19, color: '#fff' },
  ctaHint: { fontFamily: F.text, fontSize: 15, color: '#fff' },
  tile: { borderWidth: 1, borderColor: C.lineD, backgroundColor: 'rgba(255,255,255,0.04)', borderRadius: 18, padding: 18, flexDirection: 'row', alignItems: 'center', gap: 10 },
  tileLabel: { fontFamily: F.textMed, fontSize: 19, color: '#fff' },
  tileSub: { fontFamily: F.text, fontSize: 15, color: C.mutedD, marginTop: 2 },
  card: { backgroundColor: C.paper, borderRadius: 26, padding: 20, gap: 14 },
  whose: { alignSelf: 'flex-start', borderRadius: 999, paddingVertical: 5, paddingHorizontal: 10 },
  whoseText: { fontFamily: F.textSemi, fontSize: 14, letterSpacing: 0.3 },
  chip: { borderWidth: 1, borderColor: C.line, backgroundColor: '#fff', borderRadius: 999, paddingVertical: 10, paddingHorizontal: 14, minHeight: 48, minWidth: 48, justifyContent: 'center', alignItems: 'center' },
  chipText: { fontFamily: F.text, fontSize: 15, color: C.ink },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  pill: { width: '5.4%', height: 14, borderRadius: 7, backgroundColor: C.paper2, borderWidth: 1, borderColor: C.line },
  track: { flexDirection: 'row', position: 'relative', marginVertical: 4 },
  trackLine: { position: 'absolute', left: '12.5%', right: '12.5%', top: 9, height: 3, backgroundColor: C.line, borderRadius: 3 },
  trackFill: { position: 'absolute', left: '12.5%', top: 9, height: 3, backgroundColor: C.forest3, borderRadius: 3 },
  stop: { flex: 1, alignItems: 'center', gap: 6 },
  dot: { width: 21, height: 21, borderRadius: 11, backgroundColor: C.paper, borderWidth: 3, borderColor: C.line },
  stamp: { fontFamily: F.text, fontSize: 12.5, color: C.muted, textAlign: 'center', fontVariant: ['tabular-nums'] },
  stopText: { fontFamily: F.text, fontSize: 13.5, color: C.muted, textAlign: 'center' },
  check: { width: 108, height: 108, borderRadius: 54, borderWidth: 5, borderColor: C.sun, alignItems: 'center', justifyContent: 'center' },
  checkMark: { fontSize: 56, color: C.sun, fontFamily: F.displayBold, marginTop: -4 },
  pinDot: { width: 16, height: 16, borderRadius: 8, borderWidth: 2, borderColor: C.lineD },
  pad: { flexDirection: 'row', flexWrap: 'wrap', width: 282, justifyContent: 'space-between', rowGap: 12 },
  key: { width: 82, height: 64, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  keyBtn: { backgroundColor: 'rgba(255,255,255,0.08)' },
  keyText: { fontFamily: F.textMed, fontSize: 26, color: '#fff' },
});
