import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import * as LocalAuthentication from 'expo-local-authentication';
import { api, ApiError } from './api';
import { delItem, getBioPin, getItem, setBioPin, setItem } from './storage';
import { C, F } from './theme';
import { Big, Cta, Dots, PinPad, T } from './ui';

// Web-Vorschau: deviceSecret ist leer, das Geheimnis liegt als HttpOnly-Cookie beim Browser (für JavaScript unerreichbar).
export type Device = { deviceId: string; deviceSecret: string };

const WEAK = new Set(['000000', '111111', '123456', '654321', '121212', '112233']);

export async function loadDevice(): Promise<Device | null> {
  const raw = await getItem('device');
  return raw ? JSON.parse(raw) : null;
}
export async function forgetDevice() {
  await delItem('device');
  if (Platform.OS === 'web') await api('/forget-device', {}, false).catch(() => {});
  if (Platform.OS !== 'web') await delItem('bio_pin').catch(() => {});
  await delItem('bio_on');
}

/** Aktivierung: eine Frage pro Screen. Code → Jahrgang → PIN → PIN wiederholen. */
export function Activate({ onDone }: { onDone: (token: string) => void }) {
  const [step, setStep] = useState(0);
  const [code, setCode] = useState('');
  const [year, setYear] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (step === 3 && pin.length === 6) {
      if (WEAK.has(pin)) { setErr('Diese PIN ist zu einfach. Bitte eine andere wählen.'); setPin(''); return; }
      setErr(null); setStep(4);
    }
  }, [pin, step]);
  useEffect(() => {
    if (step !== 4 || pin2.length !== 6) return;
    if (pin2 !== pin) { setErr('Die PINs stimmen nicht überein. Nochmals von vorn.'); setPin(''); setPin2(''); setStep(3); return; }
    (async () => {
      setBusy(true); setErr(null);
      try {
        const web = Platform.OS === 'web';
        const r = await api<{ deviceId: string; deviceSecret?: string; token: string }>('/activate', { code, birthYear: Number(year), deviceName: web ? 'Web-Vorschau' : Platform.OS === 'ios' ? 'iPhone' : 'Android', pin, webCookie: web }, false);
        await setItem('device', JSON.stringify({ deviceId: r.deviceId, deviceSecret: r.deviceSecret ?? '' }));
        if (Platform.OS !== 'web') await offerBiometrics(pin);
        onDone(r.token);
      } catch (e) {
        const ae = e as ApiError;
        setErr(ae.message); setPin(''); setPin2('');
        setStep(ae.code === 'WEAK_PIN' ? 3 : 1);
      } finally { setBusy(false); }
    })();
  }, [pin2, pin, step, code, year, onDone]);

  return (
    <View style={o.wrap}>
      {step > 0 && (
        <View style={o.head}>
          <Pressable accessibilityRole="button" accessibilityLabel="Zurück" style={{ minHeight: 48, justifyContent: 'center' }} onPress={() => { setErr(null); setStep(step - 1); setPin(''); setPin2(''); }}><Text style={o.back}>‹ Zurück</Text></Pressable>
          <Dots total={4} at={step - 1} />
        </View>
      )}
      {step === 0 && (
        <View style={{ flex: 1, justifyContent: 'center', gap: 18 }}>
          <Text style={o.demo}>DEMO · erfundene Beispieldaten</Text>
          <Big light>Nachbestellen in <Text style={{ color: C.sun }}>20 Sekunden.</Text></Big>
          <T style={o.lead}>Du brauchst den Aktivierungscode aus der Praxis. Demo-Code: DEMO-LUCA, Jahrgang 1991.</T>
          <Cta sun label="Los geht's" onPress={() => setStep(1)} />
        </View>
      )}
      {step === 1 && (
        <View style={o.body}>
          <Big light>Dein <Text style={{ color: C.sun }}>Code</Text> aus der Praxis</Big>
          <TextInput style={o.input} value={code} onChangeText={(t) => setCode(t.toUpperCase())} autoCapitalize="characters" autoCorrect={false} placeholder="XXXX-XXXX" placeholderTextColor="rgba(255,255,255,0.4)" autoFocus accessibilityLabel="Aktivierungscode" onSubmitEditing={() => code.length >= 8 && setStep(2)} />
          {err && <Text style={o.err}>{err}</Text>}
          <Cta sun label="Weiter" disabled={code.replace(/[^A-Z0-9]/g, '').length < 8} onPress={() => { setErr(null); setStep(2); }} />
        </View>
      )}
      {step === 2 && (
        <View style={o.body}>
          <Big light>Dein <Text style={{ color: C.sun }}>Jahrgang?</Text></Big>
          <T style={o.lead}>Zur Sicherheit, falls jemand anderes deinen Code hat.</T>
          <TextInput style={o.input} value={year} onChangeText={(t) => setYear(t.replace(/\D/g, '').slice(0, 4))} keyboardType="number-pad" placeholder="1990" placeholderTextColor="rgba(255,255,255,0.4)" autoFocus accessibilityLabel="Jahrgang" onSubmitEditing={() => year.length === 4 && setStep(3)} />
          <Cta sun label="Weiter" disabled={year.length !== 4} onPress={() => setStep(3)} />
        </View>
      )}
      {step === 3 && (
        <View style={o.body}>
          <Big light>Wähle eine <Text style={{ color: C.sun }}>PIN</Text></Big>
          <T style={o.lead}>6 Ziffern. Damit schützt du die App auf diesem Telefon.</T>
          {err && <Text style={o.err}>{err}</Text>}
          <PinPad value={pin} onChange={setPin} />
        </View>
      )}
      {step === 4 && (
        <View style={o.body}>
          <Big light>PIN <Text style={{ color: C.sun }}>wiederholen</Text></Big>
          {busy ? <T style={o.lead}>Einen Moment …</T> : <PinPad value={pin2} onChange={setPin2} disabled={busy} />}
        </View>
      )}
    </View>
  );
}

async function offerBiometrics(pin: string) {
  try {
    if (!(await LocalAuthentication.hasHardwareAsync()) || !(await LocalAuthentication.isEnrolledAsync())) return;
    const r = await LocalAuthentication.authenticateAsync({ promptMessage: 'Face ID bzw. Fingerabdruck für diese App verwenden?', cancelLabel: 'Lieber PIN' });
    if (r.success) { await setBioPin(pin); await setItem('bio_on', '1'); }
  } catch { /* PIN bleibt der Weg */ }
}

/** Entsperren mit PIN oder Face ID. */
export function Unlock({ device, onDone, onReset }: { device: Device; onDone: (token: string) => void; onReset: () => void }) {
  const [pin, setPin] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [revoked, setRevoked] = useState(false);

  const tryPin = async (p: string) => {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ token: string }>('/unlock', { deviceId: device.deviceId, ...(device.deviceSecret ? { deviceSecret: device.deviceSecret } : {}), pin: p }, false);
      onDone(r.token);
    } catch (e) {
      const ae = e as ApiError;
      setErr(ae.message); setPin('');
      if (ae.code === 'DEVICE_REVOKED') { setRevoked(true); await forgetDevice(); }
    } finally { setBusy(false); }
  };
  useEffect(() => { if (pin.length === 6) tryPin(pin); }, [pin]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (Platform.OS === 'web') return;
    (async () => {
      if ((await getItem('bio_on')) !== '1') return;
      try { const p = await getBioPin(); if (p) tryPin(p); } catch { /* abgebrochen: PIN-Eingabe */ }
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (revoked) return (
    <View style={[o.wrap, { justifyContent: 'center', gap: 18 }]}>
      <Big light>Dieses Telefon ist <Text style={{ color: C.sun }}>abgemeldet.</Text></Big>
      <T style={o.lead}>{err ?? ''} Mit einem neuen Code aus der Praxis kannst du die App wieder aktivieren.</T>
      <Cta sun label="Neu aktivieren" onPress={onReset} />
    </View>
  );
  return (
    <View style={[o.wrap, { justifyContent: 'center', alignItems: 'center', gap: 22 }]}>
      <Big light>App entsperren</Big>
      {err ? <Text style={o.err}>{err}</Text> : <T style={o.lead}>Gib deine 6-stellige PIN ein.</T>}
      <PinPad value={pin} onChange={setPin} disabled={busy} />
    </View>
  );
}

const o = StyleSheet.create({
  wrap: { flex: 1, padding: 20, paddingTop: 12, gap: 16 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  back: { color: '#fff', fontFamily: F.textSemi, fontSize: 16, paddingVertical: 6 },
  body: { gap: 18, flex: 1 },
  demo: { color: C.sun, fontFamily: F.textSemi, fontSize: 14, letterSpacing: 0.4 },
  lead: { color: C.mutedD, fontSize: 17 },
  input: { borderWidth: 1, borderColor: C.lineD, borderRadius: 18, padding: 18, fontSize: 26, color: '#fff', fontFamily: F.textMed, letterSpacing: 3, backgroundColor: 'rgba(255,255,255,0.05)' },
  err: { color: C.sun, fontFamily: F.textMed, fontSize: 16, textAlign: 'center' },
});
