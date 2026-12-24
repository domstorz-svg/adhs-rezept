// Einstellungen: je eine Sache pro Seite, je höchstens vier Möglichkeiten (G1).
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { api, ApiError, fmtDate, type Home, type PharmacyChoice } from '../api';
import { Card, Chip, Cta, T, Tile } from '../ui';
import { Row } from './Flow';
import { DayStepper, Stepper } from './Home';
import { m } from './styles';

export function IntakeSettings({ home, reload, toast }: { home: Home; reload: () => void; toast: (t: string) => void }) {
  const it = home.intake;
  const save = async (enabled: boolean, time1: string, time2: string | null) => {
    try { await api('/intake-settings', { enabled, time1, time2 }); reload(); } catch (e) { toast((e as ApiError).message); }
  };
  return (
    <Card a="salbei">
      <T style={m.hint}>{it.enabled ? 'Eine kurze Erinnerung, ohne Medikamentenname. In der App ein Tipp «Genommen».' : 'Aus. Auf Wunsch eine kurze Erinnerung pro Einnahme.'}</T>
      {it.enabled && (
        <>
          <T style={m.sub}>Erinnern um</T>
          <View style={m.chips4}>{['07:00', '07:30', '08:00', '09:00'].map((t) => <Chip grow key={t} label={t} selected={it.time1 === t} onPress={() => save(true, t, it.time2)} />)}</View>
          {it.secondPossible && (
            <>
              <T style={m.sub}>Zweite Einnahme</T>
              <View style={m.chips4}>{[null, '12:00', '13:00', '14:00'].map((t) => <Chip grow key={t ?? 'aus'} label={t ?? 'Aus'} selected={it.time2 === t} onPress={() => save(true, it.time1, t)} />)}</View>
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
      <T style={m.hint}>Höchstens eine pro Tag, nie zwischen 21 und 7 Uhr. Sie enden, sobald du bestellt hast.</T>
      <T style={m.sub}>Nach dem Aufstehen</T>
      <View style={m.chips4}>{['07:00', '07:30', '08:00', '09:00'].map((t) => <Chip grow key={t} label={t} selected={home.anchors.wake === t} onPress={() => save(t, home.anchors.home)} />)}</View>
      <T style={m.sub}>Wenn ich zu Hause bin</T>
      <View style={m.chips4}>{['17:00', '18:00', '18:30', '19:30'].map((t) => <Chip grow key={t} label={t} selected={home.anchors.home === t} onPress={() => save(home.anchors.wake, t)} />)}</View>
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
      <T style={m.hint}>{home.autopilot.on ? `An: Wenn noch ${home.autopilot.days} Tage übrig sind, liegt die Bestellung bereit.` : 'Aus: Du bestellst selbst.'}</T>
      {home.autopilot.on && <DayStepper value={home.autopilot.days} onChange={(d) => save(true, d)} />}
      <Cta quiet={home.autopilot.on} a="see" label={home.autopilot.on ? 'Ausschalten' : 'Einschalten'} onPress={() => save(!home.autopilot.on, home.autopilot.days)} />
    </Card>
  );
}

export function VorratSettings({ home, reload, onDone, toast }: { home: Home; reload: () => void; onDone: () => void; toast: (t: string) => void }) {
  const [count, setCount] = useState(home.medication.tabletsLeft);
  const save = async () => {
    try { await api('/supply', { tabletsLeft: count }); toast('Danke, Vorrat aktualisiert.'); reload(); onDone(); } catch (e) { toast((e as ApiError).message); }
  };
  return (
    <Card a="gold">
      <T style={m.hint}>Zähl kurz nach. Die App rechnet mit {home.medication.tabletsLeft} Tabletten.</T>
      <Stepper value={count} onChange={setCount} />
      <Cta a="gold" icon="check" label="Speichern" hint={`${count} Tabletten`} onPress={save} />
    </Card>
  );
}

/** Stammapotheke selbst wechseln. Liegt schon ein Rezept dort, sagt es der Server verständlich. */
export function ApothekeSettings({ reload, onDone, toast }: { reload: () => void; onDone: () => void; toast: (t: string) => void }) {
  const [list, setList] = useState<PharmacyChoice[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api<PharmacyChoice[]>('/pharmacies').then(setList).catch((e) => { setList([]); toast((e as ApiError).message); }); }, []);
  const choose = async (p: PharmacyChoice) => {
    if (p.current) return onDone();
    if (busy) return;
    setBusy(true);
    try { await api('/pharmacy', { pharmacyId: p.id }); toast(`Gemerkt. Das nächste Rezept geht an: ${p.name}.`); reload(); onDone(); }
    catch (e) { toast((e as ApiError).message); } finally { setBusy(false); }
  };
  return (
    <>
      <T style={m.hint}>Wohin soll dein nächstes Rezept?</T>
      {!list && <T style={m.hint}>Einen Moment …</T>}
      {list?.map((p) => <Tile key={p.id} a="salbei" label={p.name} sub={p.city} selected={p.current} onPress={() => choose(p)} />)}
      <T style={m.hint}>Deine Apotheke fehlt? Schreib der Praxis.</T>
    </>
  );
}

type Dev = { id: string; name: string; created_at: string; last_seen_at: string | null; current: boolean };
export function Geraete({ onLogout }: { onLogout: () => void }) {
  const [devices, setDevices] = useState<Dev[]>([]);
  useEffect(() => { api<Dev[]>('/devices').then(setDevices).catch(() => {}); }, []);
  const logoutAll = async () => { try { await api('/devices/logout-all', {}); } catch { /* sowieso abgemeldet */ } onLogout(); };
  return (
    <Card a="schiefer">
      {devices.map((d) => <Row key={d.id} k={d.name + (d.current ? ' (dieses)' : '')} v={`seit ${fmtDate(d.created_at)}`} />)}
      <Cta quiet a="schiefer" label="Alle Geräte abmelden" onPress={logoutAll} />
      <T style={m.hint}>Telefon weg? Hier oder in der Praxis abmelden. Für ein neues Telefon gibt dir die Praxis einen neuen Code.</T>
    </Card>
  );
}
