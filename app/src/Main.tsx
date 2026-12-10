import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AppState, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { clearBadge, onPush, registerPush } from './push';
import { flush } from './outbox';
import { api, fmtShort, type Home } from './api';
import { C, F } from './theme';
import { Tab, View_ } from './screens/shared';
import { AutopilotSetup, HomeTab } from './screens/Home';
import { Done, Flow } from './screens/Flow';
import { Termine } from './screens/Termine';
import { Nachrichten } from './screens/Nachrichten';
import { Profil, m } from './screens/Profil';
// Web: die Seite selbst scrollt (statt eines inneren Scrollbereichs), sonst klemmt das Scrollen am Handy,
// v. a. eingebettet in einem iframe. Die Tableiste bleibt unten kleben.
const WEB = Platform.OS === 'web';
const webSticky = { position: 'sticky', bottom: 0 } as unknown as object;
function Scroller({ children }: { children: ReactNode }) {
  if (WEB) return <View style={m.scroll}>{children}</View>;
  return <ScrollView contentContainerStyle={m.scroll} keyboardShouldPersistTaps="handled">{children}</ScrollView>;
}

export function Main({ onLogout, toast }: { onLogout: () => void; toast: (t: string) => void }) {
  const [tab, setTab] = useState<Tab>('home');
  const [view, setView] = useState<View_>({ kind: 'tab' });
  const [home, setHome] = useState<Home | null>(null);

  const load = useCallback((background = false) => { api<Home>('/home', undefined, true, background).then(setHome).catch(() => {}); }, []);
  useEffect(() => {
    load();
    // Telefon: Push ohne Inhalt löst das Neuladen aus, dazu beim Zurückkehren in die App. Web-Vorschau: alle 30 s.
    void registerPush();
    void clearBadge();
    // Gespeicherte Bestellung (ohne Verbindung) automatisch senden.
    const retry = () => { void flush().then((sent) => { if (sent) { toast('Gespeicherte Bestellung gesendet.'); load(); } }); };
    retry();
    const ob = setInterval(retry, 30_000);
    const off = onPush(() => load());
    const st = AppState.addEventListener('change', (s) => { if (s === 'active') { load(); void clearBadge(); } });
    const t = Platform.OS === 'web' ? setInterval(() => load(true), 30_000) : undefined;
    return () => { off(); st.remove(); if (t) clearInterval(t); clearInterval(ob); };
  }, [load]);

  const go = (t: Tab) => { setTab(t); setView({ kind: 'tab' }); };

  return (
    <View style={{ flex: 1 }}>
      <Scroller>
        {view.kind === 'tab' && home && !home.autopilot.chosen && <AutopilotSetup home={home} reload={load} toast={toast} />}
        {view.kind === 'flow' && home && <Flow home={home} initial={view.initial} startStep={view.step} onCancel={() => setView({ kind: 'tab' })} onSent={() => { setView({ kind: 'sent' }); load(); }} toast={toast} />}
        {view.kind === 'sent' && (
          <Done title="Gesendet. Fertig." text="Du musst jetzt nichts mehr tun. Wir melden uns, sobald es weitergeht." onHome={() => go('home')} />
        )}
        {view.kind === 'picked' && (
          <Done title={`Vorrat bis ${fmtShort(view.until)}`} text={`${view.streak} Tage gut versorgt. Wir erinnern dich rechtzeitig an die nächste Bestellung.`} onHome={() => go('home')} />
        )}
        {view.kind === 'tab' && home?.autopilot.chosen && tab === 'home' && <HomeTab home={home} reload={load} go={go} toast={toast}
          onStart={(initial, step) => setView({ kind: 'flow', initial, step })}
          onSent={() => { setView({ kind: 'sent' }); load(); }}
          onPicked={async () => { const h = await api<Home>('/home'); setHome(h); setView({ kind: 'picked', until: h.supplyUntil, streak: h.care.totalDays }); }} />}
        {view.kind === 'tab' && tab === 'termine' && <Termine home={home} reload={load} toast={toast} />}
        {view.kind === 'tab' && tab === 'nachrichten' && <Nachrichten reload={load} toast={toast} />}
        {view.kind === 'tab' && tab === 'profil' && home && <Profil home={home} reload={load} onLogout={onLogout} toast={toast} />}
      </Scroller>
      {view.kind === 'tab' && home?.autopilot.chosen && (
        <View style={[m.tabbar, WEB && webSticky]} accessibilityRole="tablist">
          {([['home', 'Heute', '◷'], ['termine', 'Termine', '▦'], ['nachrichten', 'Nachrichten', '✉'], ['profil', 'Ich', '◉']] as const).map(([k, label, icon]) => (
            <Pressable key={k} accessibilityRole="tab" accessibilityState={{ selected: tab === k }} onPress={() => go(k)} style={m.tabBtn}>
              <View style={[m.tabCircle, tab === k && { backgroundColor: C.wald }]}>
                <Text aria-hidden accessibilityElementsHidden importantForAccessibility="no" style={[m.tabIcon, tab === k && { color: '#fff' }]}>{icon}</Text>
              </View>
              <Text style={[m.tabText, tab === k && { color: C.wald, ...F.textSemi }]}>
                {label}{k === 'nachrichten' && home?.unreadMessages ? ` (${home.unreadMessages})` : ''}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}
