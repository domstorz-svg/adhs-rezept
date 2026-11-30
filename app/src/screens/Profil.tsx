// «Ich»: Einnahme, Anker, Autopilot, Geräte, Abmelden.
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { api, ApiError, fmtDate, type Home } from '../api';
import { C, F } from '../theme';
import { Big, Card, Chip, Cta, T } from '../ui';
import { DayStepper, Stepper } from './Home';
import { Row } from './Flow';

export function IntakeSettings({ home, reload, toast }: { home: Home; reload: () => void; toast: (t: string) => void }) {
  const it = home.intake;
  const save = async (enabled: boolean, time1: string, time2: string | null) => {
    try { await api('/intake-settings', { enabled, time1, time2 }); reload(); } catch (e) { toast((e as ApiError).message); }
  };
  return (
    <Card>
      <T style={m.lbl}>Tägliche Einnahme</T>
      <T style={m.hint}>{it.enabled ? 'Eine kurze Erinnerung, ohne Medikamentenname. In der App ein Tipp «Genommen».' : 'Aus. Auf Wunsch eine kurze Erinnerung pro Einnahme.'}</T>
      {it.enabled && (
        <>
          <T style={{ fontFamily: F.textSemi }}>Erinnern um</T>
          <View style={m.later}>{['07:00', '07:30', '08:00', '09:00'].map((t) => <Chip key={t} label={t} selected={it.time1 === t} onPress={() => save(true, t, it.time2)} />)}</View>
          {it.secondPossible && (
            <>
              <T style={{ fontFamily: F.textSemi }}>Zweite Einnahme</T>
              <View style={m.later}>{[null, '12:00', '13:00', '14:00'].map((t) => <Chip key={t ?? 'aus'} label={t ?? 'Aus'} selected={it.time2 === t} onPress={() => save(true, it.time1, t)} />)}</View>
            </>
          )}
        </>
      )}
      <Cta label={it.enabled ? 'Ausschalten' : 'Einschalten'} onPress={() => save(!it.enabled, it.time1, it.enabled ? it.time2 : null)} />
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
      <T style={{ fontFamily: F.textSemi }}>Nach dem Aufstehen</T>
      <View style={m.later}>{['07:00', '07:30', '08:00', '09:00'].map((t) => <Chip key={t} label={t} selected={home.anchors.wake === t} onPress={() => save(t, home.anchors.home)} />)}</View>
      <T style={{ fontFamily: F.textSemi }}>Wenn ich zu Hause bin</T>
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
    <Card>
      <T style={m.lbl}>Autopilot</T>
      <T style={m.hint}>{home.autopilot.on ? `An: Wenn noch ${home.autopilot.days} Tage übrig sind, liegt die Bestellung bereit.` : 'Aus: Du bestellst selbst.'}</T>
      {home.autopilot.on && <DayStepper value={home.autopilot.days} onChange={(d) => save(true, d)} />}
      <Cta label={home.autopilot.on ? 'Ausschalten' : 'Einschalten'} onPress={() => save(!home.autopilot.on, home.autopilot.days)} />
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
      <Text accessibilityRole="header" style={m.title}>Ich</Text>
      <Card>
        <T style={m.lbl}>Mein Medikament</T>
        <Big>{home.medication.name}</Big>
        <T style={m.hint}>{home.medication.dose}{home.medication.pauseWeekdays.length ? ` · Pause: ${home.medication.pauseWeekdays.map((d) => ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'][d]).join(', ')}` : ''} · Ärztin: {home.doctor} · Apotheke: {home.pharmacy}</T>
      </Card>
      <AutopilotSettings home={home} reload={reload} toast={toast} />
      <AnchorSettings home={home} reload={reload} toast={toast} />
      <IntakeSettings home={home} reload={reload} toast={toast} />
      <Card>
        <T style={m.lbl}>Vorrat stimmt nicht?</T>
        <T style={m.hint}>Zähl kurz nach. Die App rechnet mit {home.medication.tabletsLeft} Tabletten.</T>
        <Stepper value={count ?? home.medication.tabletsLeft} onChange={setCount} />
        {count !== null && <Cta label="Speichern" onPress={saveCount} />}
      </Card>
      <Card>
        <T style={m.lbl}>Angemeldete Geräte</T>
        {devices.map((d) => <Row key={d.id} k={d.name + (d.current ? ' (dieses)' : '')} v={`seit ${fmtDate(d.created_at)}`} />)}
        <Cta label="Alle Geräte abmelden" onPress={logoutAll} />
        <T style={m.hint}>Wenn dein Telefon weg ist: Hier oder in der Praxis abmelden. Für ein neues Telefon gibt dir die Praxis einen neuen Code.</T>
      </Card>
      <Pressable onPress={onLogout} accessibilityRole="button" style={m.linkBtn}><T style={{ color: C.mutedD, textAlign: 'center', textDecorationLine: 'underline' }}>App sperren</T></Pressable>
    </View>
  );
}

export const m = StyleSheet.create({
  scroll: { padding: 18, paddingBottom: 30, gap: 14 },
  tabbar: { flexDirection: 'row', backgroundColor: C.forest, borderTopWidth: 1, borderTopColor: C.lineD, paddingTop: 8, paddingBottom: 14 },
  tabBtn: { flex: 1, alignItems: 'center', gap: 2, paddingVertical: 4 },
  tabIcon: { fontSize: 20, color: C.mutedD },
  tabText: { fontFamily: F.text, fontSize: 13, color: C.mutedD },
  greet: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  streak: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: C.lineD, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  streakDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.mint },
  cap: { flexDirection: 'row', justifyContent: 'space-between' },
  capText: { color: C.muted, fontSize: 14.5 },
  later: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  hint: { color: C.muted, fontSize: 15 },
  alert: { backgroundColor: C.goldSoft, borderRadius: 12, padding: 12 },
  mini: { borderWidth: 1, borderColor: C.lineD, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  miniSub: { color: C.mutedD, fontSize: 14.5 },
  arrow: { color: '#fff', fontSize: 22 },
  demo: { color: C.sun, fontFamily: F.textSemi, fontSize: 13, textAlign: 'center', marginTop: 6 },
  fhead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  back: { color: '#fff', fontFamily: F.textSemi, fontSize: 16, paddingVertical: 12, paddingRight: 12 },
  stepTxt: { color: C.mutedD, fontFamily: F.text, fontSize: 13 },
  q: { fontFamily: F.display, fontSize: 30, lineHeight: 34, color: '#fff' },
  sum: { backgroundColor: C.paper, borderRadius: 20, padding: 16 },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: C.line },
  slot: { minHeight: 48, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderWidth: 1, borderColor: C.line, borderRadius: 14, paddingVertical: 12, paddingHorizontal: 14, backgroundColor: '#fff' },
  title: { fontFamily: F.display, fontSize: 28, color: '#fff' },
  lbl: { fontFamily: F.textSemi, fontSize: 14, color: C.muted, letterSpacing: 0.3 },
  compose: { gap: 10 },
  composeInput: { borderWidth: 1, borderColor: C.lineD, borderRadius: 18, padding: 14, color: '#fff', fontFamily: F.text, fontSize: 16, minHeight: 80, textAlignVertical: 'top' },
  linkBtn: { alignSelf: 'center', minHeight: 48, justifyContent: 'center', paddingHorizontal: 12 },
  link: { fontFamily: F.textSemi, color: C.forest3, textDecorationLine: 'underline', fontSize: 16 },
  intakeDone: { alignSelf: 'flex-start', borderWidth: 1, borderColor: C.lineD, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, minHeight: 40, justifyContent: 'center' },
  emergency: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: C.sun, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 14, minHeight: 56 },
  resume: { backgroundColor: C.sun, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, minHeight: 48, justifyContent: 'center' },
  stepBtn: { width: 56, height: 56, borderRadius: 28, borderWidth: 1, borderColor: C.line, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  stepBtnTxt: { fontFamily: F.textSemi, fontSize: 28, color: C.ink, marginTop: -2 },
  msg: { borderWidth: 1, borderColor: C.lineD, borderRadius: 18, padding: 14, gap: 6 },
});
