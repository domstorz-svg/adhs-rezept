import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useFonts, Lexend_400Regular, Lexend_500Medium, Lexend_600SemiBold } from '@expo-google-fonts/lexend';
import { Outfit_600SemiBold, Outfit_700Bold } from '@expo-google-fonts/outfit';
import { api, setOnLocked, setToken } from './src/api';
import { Activate, forgetDevice, loadDevice, Unlock, type Device } from './src/Onboarding';
import { Main } from './src/Main';
import { C, F } from './src/theme';

type State = { kind: 'loading' } | { kind: 'activate' } | { kind: 'locked'; device: Device } | { kind: 'ready' };
const LOCK_AFTER_MS = 60_000; // App sperrt sich nach 1 Minute im Hintergrund

export default function App() {
  const [fonts] = useFonts({ Lexend_400Regular, Lexend_500Medium, Lexend_600SemiBold, Outfit_600SemiBold, Outfit_700Bold });
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const bgSince = useRef<number | null>(null);

  const lock = useCallback(async () => {
    setToken(null);
    const d = await loadDevice();
    setState(d ? { kind: 'locked', device: d } : { kind: 'activate' });
  }, []);

  useEffect(() => { setOnLocked(lock); lock(); }, [lock]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background' || s === 'inactive') bgSince.current = Date.now();
      if (s === 'active' && bgSince.current && Date.now() - bgSince.current > LOCK_AFTER_MS) lock();
      if (s === 'active') bgSince.current = null;
    });
    return () => sub.remove();
  }, [lock]);

  const showToast = useCallback((t: string) => {
    setToast(t); clearTimeout(timer.current); // Lesezeit nach Länge: mind. 4 s, ca. 60 ms pro Zeichen, höchstens 10 s.
    timer.current = setTimeout(() => setToast(null), Math.min(10_000, Math.max(4000, t.length * 60)));
  }, []);

  const unlocked = (token: string) => { setToken(token); setState({ kind: 'ready' }); };
  const logout = async () => { await api('/logout', {}).catch(() => {}); lock(); };

  if (!fonts || state.kind === 'loading') return <View style={st.root} />;
  return (
    <View style={st.root}>
      <StatusBar style="light" />
      <View style={st.phone}>
        {state.kind === 'activate' && <Activate onDone={unlocked} />}
        {state.kind === 'locked' && <Unlock device={state.device} onDone={unlocked} onReset={async () => { await forgetDevice(); setState({ kind: 'activate' }); }} />}
        {state.kind === 'ready' && <Main onLogout={logout} toast={showToast} />}
      </View>
      {toast && <View style={st.toast} accessibilityLiveRegion="polite"><Text style={st.toastText}>{toast}</Text></View>}
    </View>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.forest2, paddingTop: Platform.OS === 'web' ? 0 : 50 },
  phone: { flex: 1, width: '100%', maxWidth: 480, alignSelf: 'center' },
  toast: { position: 'absolute', left: 16, right: 16, bottom: 90, alignItems: 'center' },
  toastText: { backgroundColor: C.sun, color: C.sunInk, fontFamily: F.textSemi, fontSize: 15, paddingVertical: 12, paddingHorizontal: 16, borderRadius: 14, overflow: 'hidden', maxWidth: 440, textAlign: 'center' },
});
