import { ReactNode, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Linking, Platform, Pressable, StyleSheet, Text, TextInput, TextInputProps, TextStyle, View, ViewStyle } from 'react-native';
import { AREAS, C, F, S, tint, WEICH, type Area } from './theme';
import { Icon, type IconName } from './Icon';
import { fmtStamp, fmtWhen, type Timeline } from './api';

const weich = Easing.bezier(...WEICH);
// Web: kein Browser-Rahmen um Felder, der Fokus zeigt sich an der Unterlinie.
const noOutline = Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : null;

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

/** Die Hauptsache einer Seite: gross, zentriert, in Tinte. */
export function Big({ children, left }: { children: ReactNode; left?: boolean }) {
  return <Text accessibilityRole="header" style={[s.big, left && { textAlign: 'left' }]}>{children}</Text>;
}

/** Bereichszeichen oben: Zeichen im weichen Kreis. */
export function Sign({ icon, a = 'wald' }: { icon: IconName; a?: Area }) {
  const { bf } = AREAS[a];
  return (
    <View aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[s.sign, { backgroundColor: tint(bf, 15) }]}>
      <Icon name={icon} color={bf} size={26} />
    </View>
  );
}

/** Knopf = ein Wort in der Bereichsfarbe. Die eine Hauptaktion hat davor einen Kreis mit Pfeil; Nebenaktionen (quiet) einen Winkel. */
export function Cta({ label, hint, onPress, quiet, disabled, icon = 'pfeil', a = 'wald' }: { label: string; hint?: string; onPress: () => void; quiet?: boolean; disabled?: boolean; icon?: IconName; a?: Area }) {
  const { bf, bft } = AREAS[a];
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={hint ? `${label}, ${hint}` : label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [s.cta, pressed && { backgroundColor: tint(bf, 7) }]}>
      {!quiet && <View style={[s.ctaDot, { backgroundColor: disabled ? C.off : bf }]}><Icon name={icon} color="#fff" size={22} width={2.2} /></View>}
      <View style={{ flexShrink: 1 }}>
        <Text style={[s.ctaLabel, { color: disabled ? C.sec : bft }, quiet && F.textMed]}>{label}</Text>
        {hint ? <Text style={s.ctaHint}>{hint}</Text> : null}
      </View>
      {quiet && <Icon name="winkel" color={bft} size={18} width={2.2} />}
    </Pressable>
  );
}

/** Antwort als ruhiges Feld in der Bereichsfarbe; gewählt mit Häkchen, nicht nur mit Farbe. */
export function Tile({ label, sub, selected, onPress, a = 'see' }: { label: string; sub?: string; selected?: boolean; onPress: () => void; a?: Area }) {
  const { bf, bft } = AREAS[a];
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} aria-pressed={!!selected} onPress={onPress}
      style={({ pressed }) => [s.panel, { backgroundColor: tint(bf, selected ? 26 : 13) }, pressed && { backgroundColor: tint(bf, 20) }]}>
      <View style={{ flex: 1 }}>
        <Text style={s.panelLabel}>{label}</Text>
        {sub ? <Text style={s.panelSub}>{sub}</Text> : null}
      </View>
      <Icon name={selected ? 'check' : 'winkel'} color={bft} size={20} width={2.2} />
    </Pressable>
  );
}

/** Breite Zeile zum Antippen (Termine, Nachrichten, Notfall). */
export function Wide({ label, sub, onPress, a = 'wald', hint, icon }: { label: string; sub?: string; onPress: () => void; a?: Area; hint?: string; icon?: IconName }) {
  const { bf, bft } = AREAS[a];
  return (
    <Pressable accessibilityRole="button" accessibilityHint={hint} onPress={onPress} style={({ pressed }) => [s.panel, { backgroundColor: tint(bf, pressed ? 20 : 13) }]}>
      {icon && <Icon name={icon} color={bf} />}
      <View style={{ flex: 1 }}>
        <Text style={s.panelLabel}>{label}</Text>
        {sub ? <Text style={s.panelSub}>{sub}</Text> : null}
      </View>
      <Icon name="winkel" color={bft} size={20} width={2.2} />
    </Pressable>
  );
}

/** Ein Abschnitt: ruhige Fläche, sanft eingeblendet. */
export function Card({ children, style, a = 'wald', plain }: { children: ReactNode; style?: ViewStyle; a?: Area; plain?: boolean }) {
  const reduced = useReducedMotion();
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) Animated.timing(v, { toValue: 1, duration: 150, useNativeDriver: true }).start();
    else Animated.timing(v, { toValue: 1, duration: 550, easing: weich, useNativeDriver: true }).start();
  }, [v, reduced]);
  const move = reduced ? [] : [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }];
  return <Animated.View style={[s.card, !plain && { backgroundColor: tint(AREAS[a].bf, 9) }, { opacity: v, transform: move }, style]}>{children}</Animated.View>;
}

/** Wer ist dran: Zeichen und Wort in der Bereichsfarbe. */
export function Whose({ you, label, a, icon }: { you: boolean; label?: string; a?: Area; icon?: IconName }) {
  const { bf, bft } = AREAS[a ?? (you ? 'see' : 'pflaume')];
  return (
    <View style={s.whose}>
      {icon ? <Icon name={icon} color={bf} size={22} /> : <View style={[s.whoseDot, { backgroundColor: bf }]} />}
      <Text style={[s.whoseText, { color: bft }]}>{label ?? (you ? 'Du bist dran' : 'Praxis ist dran')}</Text>
    </View>
  );
}

/** Ruhiger Textknopf für Nebenwege. */
export function Link({ label, onPress, a = 'wald', disabled }: { label: string; onPress: () => void; a?: Area; disabled?: boolean }) {
  return (
    <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress} style={({ pressed }) => [s.link, pressed && { backgroundColor: tint(AREAS[a].bf, 9) }]}>
      <Text style={[s.linkText, { color: AREAS[a].bft }]}>{label}</Text>
    </Pressable>
  );
}

/** Link nach draussen. Im Web ein echter Link (neuer Tab, auch eingebettet), auf dem Telefon der Browser. */
export function OutLink({ label, url, a = 'wald' }: { label: string; url: string; a?: Area }) {
  const web = Platform.OS === 'web' ? ({ href: url, hrefAttrs: { target: 'blank', rel: 'noopener noreferrer' } } as object) : { onPress: () => { void Linking.openURL(url); } };
  return (
    <Pressable accessibilityRole="link" {...web} style={[s.link, { flexDirection: 'row', alignItems: 'center', gap: 6 }]}>
      <Text style={[s.linkText, { color: AREAS[a].bft }]}>{label}</Text>
      <Icon name="winkel" color={AREAS[a].bft} size={18} width={2.2} />
    </Pressable>
  );
}

/** Auswahl ohne Kapsel: Fläche, gewählt mit Häkchen. */
export function Chip({ label, selected, onPress, a = 'wald', grow }: { label: string; selected?: boolean; onPress: () => void; a?: Area; grow?: boolean }) {
  const { bf, bft } = AREAS[a];
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ selected }} aria-pressed={selected === undefined ? undefined : !!selected} onPress={onPress}
      style={({ pressed }) => [s.chip, grow && { flex: 1, paddingHorizontal: 4 }, { backgroundColor: tint(bf, selected ? 26 : pressed ? 18 : 11) }]}>
      <View style={{ flexDirection: grow ? 'column' : 'row', gap: grow ? 0 : 6, alignItems: 'center' }}>
        {selected && <Icon name="check" color={bft} size={16} width={2.6} />}
        <Text style={[s.chipText, { color: selected ? bft : C.ink }, selected && F.textSemi]}>{label}</Text>
      </View>
    </Pressable>
  );
}

/** Vorrat als Tablettenreihe: macht Zeit sichtbar. */
export function Pills({ days, low }: { days: number; low: boolean }) {
  const n = Math.min(days, 30);
  const on = AREAS[low ? 'rost' : 'gold'].bf;
  return (
    <View style={s.pills} accessibilityRole="image" accessibilityLabel={`${days} Tage Vorrat`}>
      {Array.from({ length: 30 }, (_, i) => <View key={i} style={[s.pill, { backgroundColor: i < n ? on : tint(on, 14) }]} />)}
    </View>
  );
}

// Gesendet ist mit dem Absenden erledigt, danach ist die Ärztin dran.
const POS: Record<string, number> = { VORBEREITET: 0, GESENDET: 1, FREIGEGEBEN: 2, GEDRUCKT: 2, UNTERSCHRIEBEN: 2, VERSENDET: 2, EINGETROFFEN: 3 };
const NAMES = ['Gesendet', 'Ärztin', 'Unterwegs', 'Bereit'];
/** Statusband: Punkte und Worte. Unter erledigten Stufen der Zeitstempel, unter den nächsten die Prognose («~morgen») (G4). */
export function Track({ status, timeline, a = 'pflaume' }: { status: string; timeline?: Timeline | null; a?: Area }) {
  const { bf, bft } = AREAS[a];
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
      {NAMES.map((n, k) => {
        const done = k < i || (k === i && k === 3);
        const now = k === i && !done;
        return (
          <View key={n} style={s.stop}>
            {done
              ? <Icon name="check" color={bf} size={16} width={2.6} />
              : <View style={[s.dot, { backgroundColor: bf, opacity: now ? 1 : 0.18 }, now && { transform: [{ scale: 1.4 }] }]} />}
            <Text style={[s.stopText, now && { color: bft, ...F.textSemi }]}>{n}</Text>
            {stamp(k) ? <Text style={s.stamp}>{stamp(k)}</Text> : null}
          </View>
        );
      })}
    </View>
  );
}

/** Fortschritt als Punkte (8 px): erledigt gedämpft, jetzt voll und etwas grösser. */
export function Dots({ total, at, a = 'wald' }: { total: number; at: number; a?: Area }) {
  const { bf } = AREAS[a];
  return (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }} accessibilityRole="image" accessibilityLabel={`Schritt ${at + 1} von ${total}`}>
      {Array.from({ length: total }, (_, i) => <View key={i} style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: bf, opacity: i < at ? 0.55 : i === at ? 1 : 0.18, transform: [{ scale: i === at ? 1.25 : 1 }] }} />)}
    </View>
  );
}

/** Häkchen im weichen Kreis als sofortiges Feedback. */
export function Check({ a = 'salbei' }: { a?: Area }) {
  const { bf } = AREAS[a];
  const reduced = useReducedMotion();
  const v = useRef(new Animated.Value(reduced ? 1 : 0.6)).current;
  useEffect(() => { if (reduced) v.setValue(1); else Animated.timing(v, { toValue: 1, duration: 550, easing: weich, useNativeDriver: true }).start(); }, [v, reduced]);
  return (
    <Animated.View style={[s.check, { backgroundColor: tint(bf, 15), transform: [{ scale: v }] }]}>
      <Icon name="check" color={bf} size={56} width={1.9} />
    </Animated.View>
  );
}

/** Eingabefeld: nur eine Unterlinie, beim Fokus in der Bereichsfarbe. */
export function Field({ a = 'wald', style, ...p }: TextInputProps & { a?: Area }) {
  const [focus, setFocus] = useState(false);
  return (
    <TextInput placeholderTextColor={C.off} {...p}
      onFocus={(e) => { setFocus(true); p.onFocus?.(e); }} onBlur={(e) => { setFocus(false); p.onBlur?.(e); }}
      style={[s.field, { borderBottomColor: focus ? AREAS[a].bf : C.line }, noOutline, style]} />
  );
}

export function PinPad({ length = 6, value, onChange, disabled }: { length?: number; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];
  return (
    <View style={{ gap: 22, alignItems: 'center' }}>
      <View style={{ flexDirection: 'row', gap: 14 }} accessibilityRole="image" accessibilityLabel={`${value.length} von ${length} Ziffern`}>
        {Array.from({ length }, (_, i) => <View key={i} style={[s.pinDot, i < value.length && { backgroundColor: C.wald, borderColor: C.wald }]} />)}
      </View>
      <View style={s.pad}>
        {keys.map((k, i) => k === '' ? <View key={i} style={s.key} /> : (
          <Pressable key={i} disabled={disabled} accessibilityRole="button" accessibilityLabel={k === '⌫' ? 'Löschen' : k}
            onPress={() => onChange(k === '⌫' ? value.slice(0, -1) : value.length < length ? value + k : value)}
            style={({ pressed }) => [s.key, pressed && { backgroundColor: tint(C.wald, 9) }]}>
            {k === '⌫' ? <Icon name="loeschen" color={C.ink} size={28} /> : <Text style={s.keyText}>{k}</Text>}
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export const s = StyleSheet.create({
  text: { ...F.text, fontSize: S.s, lineHeight: 26, color: C.ink },
  big: { ...F.display, fontSize: S.l, lineHeight: 38, color: C.ink, textAlign: 'center' },
  sign: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center', alignSelf: 'center' },
  cta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, minHeight: 56, paddingHorizontal: 6, borderRadius: 20, alignSelf: 'center' },
  ctaDot: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  ctaLabel: { ...F.textSemi, fontSize: S.s },
  ctaHint: { ...F.text, fontSize: 16, color: C.sec, marginTop: 2 },
  panel: { borderRadius: 20, paddingVertical: 12, paddingLeft: 18, paddingRight: 18, minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 10 },
  panelLabel: { ...F.textMed, fontSize: S.s, color: C.ink },
  panelSub: { ...F.text, fontSize: 16, color: C.sec, marginTop: 3 },
  card: { borderRadius: 20, paddingVertical: 20, paddingHorizontal: 20, gap: 14 },
  whose: { flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'center' },
  whoseDot: { width: 8, height: 8, borderRadius: 4 },
  whoseText: { ...F.textSemi, fontSize: 16 },
  link: { alignSelf: 'center', minHeight: 48, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 14 },
  linkText: { ...F.textMed, fontSize: 17, textAlign: 'center' },
  chip: { borderRadius: 14, paddingVertical: 10, paddingHorizontal: 14, minHeight: 48, minWidth: 48, justifyContent: 'center', alignItems: 'center' },
  chipText: { ...F.text, fontSize: 17 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, justifyContent: 'center' },
  pill: { width: '5.4%', height: 12, borderRadius: 6 },
  track: { flexDirection: 'row', marginVertical: 6 },
  stop: { flex: 1, alignItems: 'center', gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 4, marginBottom: 2 },
  stamp: { ...F.text, fontSize: 14, color: C.sec, textAlign: 'center', fontVariant: ['tabular-nums'] },
  stopText: { ...F.text, fontSize: 15, color: C.sec, textAlign: 'center' },
  check: { width: 104, height: 104, borderRadius: 52, alignItems: 'center', justifyContent: 'center' },
  field: { borderBottomWidth: 1.5, paddingVertical: 12, paddingHorizontal: 2, fontSize: 26, color: C.ink, ...F.textMed, textAlign: 'center', letterSpacing: 3 },
  pinDot: { width: 14, height: 14, borderRadius: 7, borderWidth: 1.5, borderColor: C.line },
  pad: { flexDirection: 'row', flexWrap: 'wrap', width: 282, justifyContent: 'space-between', rowGap: 10 },
  key: { width: 82, height: 64, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  keyText: { ...F.textMed, fontSize: 28, color: C.ink },
});
