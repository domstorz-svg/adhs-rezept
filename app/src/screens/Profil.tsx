// «Ich»: Einnahme, Anker, Autopilot, Geräte, Abmelden.
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { api, ApiError, fmtDate, type Home } from '../api';
import { AREAS, C, F, S, tint } from '../theme';
import { Big, Card, Chip, Cta, Sign, T } from '../ui';
import { DayStepper, Stepper } from './Home';
import { Row } from './Flow';

export function IntakeSettings({ home, reload, toast }: { home: Home; reload: () => void; toast: (t: string) => void }) {
  const it = home.intake;
  const save = async (enabled: boolean, time1: string, time2: string | null) => {
    try { await api('/intake-settings', { enabled, time1, time2 }); reload(); } catch (e) { toast((e as ApiError).message); }
  };
  return (
    <Card a="salbei">
      <T style={m.lbl}>Tägliche Einnahme</T>
      <T style={m.hint}>{it.enabled ? 'Eine kurze Erinnerung, ohne Medikamentenname. In der App ein Tipp «Genommen».' : 'Aus. Auf Wunsch eine kurze Erinnerung pro Einnahme.'}</T>
      {it.enabled && (
        <>
          <T style={m.sub}>Erinnern um</T>
          <View style={m.later}>{['07:00', '07:30', '08:00', '09:00'].map((t) => <Chip key={t} label={t} selected={it.time1 === t} onPress={() => save(true, t, it.time2)} />)}</View>
          {it.secondPossible && (
            <>
              <T style={m.sub}>Zweite Einnahme</T>
              <View style={m.later}>{[null, '12:00', '13:00', '14:00'].map((t) => <Chip key={t ?? 'aus'} label={t ?? 'Aus'} selected={it.time2 === t} onPress={() => save(true, it.time1, t)} />)}</View>
            </>
          )}
        </>
      )}
      <Cta quiet={it.enabled} a="salbei" label={it.enabled ? 'Ausschalten' : 'Einschalten'} onPress={() => save(!it.enabled, it.time1, it.enabled ? it.time2 : null)} />
    </Card>
  );
}

/** Erinnerungen an Alltags-Ankern statt Uhrzeit (G6). Je höchstens 4 Möglichkeiten (G1). */
export function AnchorSettings({ home, reload, toast }: { home: Home; reload: () => void; toast: (t: string) => void }) {
  const save = async (wake: string, at: string) => {
    try { await api('/anchors', { wake, home: at }); reload(); } catch (e) { toast((e as ApiError).message); }
  };
  return (
    <Card>
      <T style={m.lbl}>Erinnerungen</T>
      <T style={m.hint}>Höchstens eine pro Tag, nie zwischen 21 und 7 Uhr. Sie enden, sobald du bestellt hast.</T>
      <T style={m.sub}>Nach dem Aufstehen</T>
      <View style={m.later}>{['07:00', '07:30', '08:00', '09:00'].map((t) => <Chip key={t} label={t} selected={home.anchors.wake === t} onPress={() => save(t, home.anchors.home)} />)}</View>
      <T style={m.sub}>Wenn ich zu Hause bin</T>
      <View style={m.later}>{['17:00', '18:00', '18:30', '19:30'].map((t) => <Chip key={t} label={t} selected={home.anchors.home === t} onPress={() => save(home.anchors.wake, t)} />)}</View>
    </Card>
  );
}

export function AutopilotSettings({ home, reload, toast }: { home: Home; reload: () => void; toast: (t: string) => void }) {
  const save = async (on: boolean, days: number) => {
    try { await api('/settings', { autopilot: on, autopilotDays: days }); toast(on ? `Autopilot an: bei ${days} Tagen liegt alles bereit.` : 'Autopilot aus. Du bestellst selbst.'); reload(); }
    catch (e) { toast((e as ApiError).message); }
  };
  return (
    <Card a="see">
      <T style={m.lbl}>Autopilot</T>
      <T style={m.hint}>{home.autopilot.on ? `An: Wenn noch ${home.autopilot.days} Tage übrig sind, liegt die Bestellung bereit.` : 'Aus: Du bestellst selbst.'}</T>
      {home.autopilot.on && <DayStepper value={home.autopilot.days} onChange={(d) => save(true, d)} />}
      <Cta quiet={home.autopilot.on} a="see" label={home.autopilot.on ? 'Ausschalten' : 'Einschalten'} onPress={() => save(!home.autopilot.on, home.autopilot.days)} />
    </Card>
  );
}

export type Dev = { id: string; name: string; created_at: string; last_seen_at: string | null; current: boolean };
export function Profil({ home, reload, onLogout, toast }: { home: Home; reload: () => void; onLogout: () => void; toast: (t: string) => void }) {
  const [devices, setDevices] = useState<Dev[]>([]);
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => { api<Dev[]>('/devices').then(setDevices).catch(() => {}); }, []);
  const saveCount = async () => {
    if (count === null) return;
    try { await api('/supply', { tabletsLeft: count }); toast('Danke, Vorrat aktualisiert.'); setCount(null); reload(); } catch (e) { toast((e as ApiError).message); }
  };
  const logoutAll = async () => { try { await api('/devices/logout-all', {}); } catch { /* sowieso abgemeldet */ } onLogout(); };
  return (
    <View style={{ gap: 14 }}>
      <Sign glyph="◉" a="schiefer" />
      <Text accessibilityRole="header" style={m.title}>Ich</Text>
      <Card a="schiefer">
        <T style={m.lbl}>Mein Medikament</T>
        <Big>{home.medication.name}</Big>
        <T style={m.hint}>{home.medication.dose}{home.medication.pauseWeekdays.length ? ` · Pause: ${home.medication.pauseWeekdays.map((d) => ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][d]).join(', ')}` : ''} · Ärztin: {home.doctor} · Apotheke: {home.pharmacy}</T>
      </Card>
      <AutopilotSettings home={home} reload={reload} toast={toast} />
      <AnchorSettings home={home} reload={reload} toast={toast} />
      <IntakeSettings home={home} reload={reload} toast={toast} />
      <Card a="gold">
        <T style={m.lbl}>Vorrat stimmt nicht?</T>
        <T style={m.hint}>Zähl kurz nach. Die App rechnet mit {home.medication.tabletsLeft} Tabletten.</T>
        <Stepper value={count ?? home.medication.tabletsLeft} onChange={setCount} />
        {count !== null && <Cta a="gold" label="Speichern" onPress={saveCount} />}
      </Card>
      <Card a="schiefer">
        <T style={m.lbl}>Angemeldete Geräte</T>
        {devices.map((d) => <Row key={d.id} k={d.name + (d.current ? ' (dieses)' : '')} v={`seit ${fmtDate(d.created_at)}`} />)}
        <Cta quiet a="schiefer" label="Alle Geräte abmelden" onPress={logoutAll} />
        <T style={m.hint}>Wenn dein Telefon weg ist: Hier oder in der Praxis abmelden. Für ein neues Telefon gibt dir die Praxis einen neuen Code.</T>
      </Card>
      <Pressable onPress={onLogout} accessibilityRole="button" style={m.linkBtn}><T style={m.link}>App sperren</T></Pressable>
    </View>
  );
}

export const m = StyleSheet.create({
  scroll: { paddingHorizontal: 28, paddingTop: 22, paddingBottom: 30, gap: 14 },
  tabbar: { flexDirection: 'row', justifyContent: 'center', gap: 18, paddingTop: 8, paddingBottom: 18, backgroundColor: C.paper },
  tabBtn: { alignItems: 'center', gap: 4, minWidth: 64 },
  tabCircle: { width: 52, height: 52, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
  tabIcon: { fontSize: 22, color: C.wald },
  tabText: { ...F.textMed, fontSize: 14, color: C.sec },
  tabMark: { width: 5, height: 5, borderRadius: 3, backgroundColor: C.wald },
  greet: { alignItems: 'center', gap: 6 },
  greetText: { color: C.sec, textAlign: 'center' },
  streak: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  streakDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: AREAS.salbei.bf },
  cap: { flexDirection: 'row', justifyContent: 'space-between' },
  capText: { color: C.sec, fontSize: 16 },
  later: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 8 },
  hint: { color: C.sec, fontSize: 17, lineHeight: 24, textAlign: 'center' },
  alert: { backgroundColor: tint(AREAS.gold.bf, 13), borderRadius: 20, padding: 16 },
  alertText: { color: AREAS.gold.bft },
  demo: { color: C.sec, ...F.textMed, fontSize: 15, textAlign: 'center', marginTop: 8 },
  fhead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  back: { color: C.wald, ...F.textMed, fontSize: S.s, paddingVertical: 12, paddingRight: 12 },
  stepTxt: { color: C.sec, ...F.text, fontSize: 15 },
  q: { ...F.display, fontSize: S.l, lineHeight: 38, color: C.ink, textAlign: 'center' },
  qAccent: { color: AREAS.see.bft },
  sum: { backgroundColor: tint(AREAS.see.bf, 9), borderRadius: 20, paddingVertical: 6, paddingHorizontal: 18 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: C.line },
  slot: { minHeight: 56, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderRadius: 20, paddingVertical: 12, paddingHorizontal: 18, backgroundColor: tint(AREAS.pflaume.bf, 13) },
  title: { ...F.display, fontSize: S.l, color: C.ink, textAlign: 'center' },
  lbl: { ...F.textMed, fontSize: 17, color: C.sec, textAlign: 'center' },
  sub: { ...F.textSemi, textAlign: 'center' },
  compose: { gap: 10 },
  composeInput: { fontSize: S.s, letterSpacing: 0, textAlign: 'left', minHeight: 80, textAlignVertical: 'top', ...F.text },
  linkBtn: { alignSelf: 'center', minHeight: 48, justifyContent: 'center', paddingHorizontal: 12 },
  link: { ...F.textMed, color: C.wald, fontSize: 17 },
  intakeDone: { alignSelf: 'center', minHeight: 40, justifyContent: 'center' },
  resume: { backgroundColor: tint(AREAS.see.bf, 13), borderRadius: 20, paddingHorizontal: 18, paddingVertical: 14, minHeight: 56, justifyContent: 'center' },
  stepBtn: { width: 56, height: 56, borderRadius: 28, backgroundColor: tint(C.wald, 9), alignItems: 'center', justifyContent: 'center' },
  stepBtnTxt: { ...F.textMed, fontSize: 28, color: C.wald, marginTop: -2 },
  msg: { paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: C.line, gap: 4 },
});
