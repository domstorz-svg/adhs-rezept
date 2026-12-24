import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { AppState, BackHandler, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { clearBadge, onPush, registerPush } from './push';
import { flush } from './outbox';
import { api, fmtShort, type Home } from './api';
import { Icon } from './Icon';
import { C, F } from './theme';
import { Cta, T } from './ui';
import { scrollTop, setScroller, type SubPage, type Tab, type View_ } from './screens/shared';
import { SubScreen } from './screens/SubScreen';
import { AutopilotSetup, HomeTab } from './screens/Home';
import { Done, Flow } from './screens/Flow';
import { Termine } from './screens/Termine';
import { Nachrichten } from './screens/Nachrichten';
import { Profil } from './screens/Profil';
import { m } from './screens/styles';

// Web: die Seite selbst scrollt (statt eines inneren Scrollbereichs), sonst klemmt das Scrollen am Handy,
// v. a. eingebettet in einem iframe. Die Tableiste bleibt unten kleben.
const WEB = Platform.OS === 'web';
const webSticky = { position: 'sticky', bottom: 0 } as unknown as object;
function Scroller({ children }: { children: ReactNode }) {
  if (WEB) return <View style={m.scroll}>{children}</View>;
  return <ScrollView ref={setScroller} contentContainerStyle={m.scroll} keyboardShouldPersistTaps="handled">{children}</ScrollView>;
}

export function Main({ onLogout, toast }: { onLogout: () => void; toast: (t: string) => void }) {
  const [tab, setTab] = useState<Tab>('home');
  const [view, setView] = useState<View_>({ kind: 'tab' });
  const [home, setHome] = useState<Home | null>(null);

  const [offline, setOffline] = useState(false);

  const load = useCallback((background = false) => {
    api<Home>('/home', undefined, true, background).then((h) => { setHome(h); setOffline(false); }).catch(() => setOffline(true));
  }, []);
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
  const sub = (page: SubPage) => setView({ kind: 'sub', page });
  const page = view.kind === 'sub' ? view.page : view.kind;
  // Jede neue Seite beginnt oben.
  useEffect(scrollTop, [tab, page]);
  // Android-Zurück: erst zur vorigen Seite, dann zu «Heute», dann aus der App.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const h = BackHandler.addEventListener('hardwareBackPress', () => {
      if (view.kind === 'tab' && tab === 'home') return false;
      if (view.kind === 'tab') setTab('home');
      setView({ kind: 'tab' });
      return true;
    });
    return () => h.remove();
  }, [view.kind, tab]);

  // Ohne geladene Daten nie eine leere Seite: warten oder sagen, was los ist.
  if (!home) return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16, padding: 28 }} accessibilityLiveRegion="polite">
      {offline ? (
        <>
          <Text accessibilityRole="header" style={m.title}>Keine Verbindung</Text>
          <T style={m.hint}>Deine Angaben sind sicher gespeichert. Prüf kurz das Internet.</T>
          <Cta label="Nochmals versuchen" onPress={() => load()} />
        </>
      ) : <T style={m.hint}>Einen Moment …</T>}
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      <Scroller>
        {view.kind === 'tab' && !home.autopilot.chosen && <AutopilotSetup home={home} reload={load} toast={toast} />}
        {view.kind === 'flow' && <Flow home={home} initial={view.initial} startStep={view.step} onCancel={() => setView({ kind: 'tab' })} onSent={() => { setView({ kind: 'sent' }); load(); }} toast={toast} />}
        {view.kind === 'sent' && (
          <Done title="Gesendet. Fertig." text="Du musst jetzt nichts mehr tun. Wir melden uns, sobald es weitergeht." onHome={() => go('home')} />
        )}
        {view.kind === 'picked' && (
          <Done title={`Vorrat bis ${fmtShort(view.until)}`} text={`${view.streak} ${view.streak === 1 ? 'Tag' : 'Tage'} gut versorgt. Wir erinnern dich rechtzeitig.`} onHome={() => go('home')} />
        )}
        {view.kind === 'tab' && home.autopilot.chosen && tab === 'home' && <HomeTab home={home} reload={load} go={go} sub={sub} toast={toast}
          onStart={(initial, step) => setView({ kind: 'flow', initial, step })}
          onSent={() => { setView({ kind: 'sent' }); load(); }}
          onPicked={async () => { const h = await api<Home>('/home'); setHome(h); setView({ kind: 'picked', until: h.supplyUntil, streak: h.care.totalDays }); }} />}
        {view.kind === 'sub' && <SubScreen page={view.page} home={home} reload={load} onBack={() => setView({ kind: 'tab' })} onLogout={onLogout} toast={toast} />}
        {view.kind === 'tab' && tab === 'termine' && <Termine home={home} reload={load} toast={toast} />}
        {view.kind === 'tab' && tab === 'nachrichten' && <Nachrichten reload={load} sub={sub} toast={toast} />}
        {view.kind === 'tab' && tab === 'profil' && <Profil home={home} sub={sub} onLogout={onLogout} />}
      </Scroller>
      {view.kind === 'tab' && home.autopilot.chosen && (
        <View style={[m.tabbar, WEB && webSticky]} accessibilityRole="tablist">
          {([['home', 'Heute', 'heute'], ['termine', 'Termine', 'termine'], ['nachrichten', 'Nachrichten', 'nachrichten'], ['profil', 'Ich', 'ich']] as const).map(([k, label, icon]) => (
            <Pressable key={k} accessibilityRole="tab" accessibilityState={{ selected: tab === k }} accessibilityLabel={k === 'nachrichten' && home.unreadMessages > 0 ? `${label}, ${home.unreadMessages} neu` : label} onPress={() => go(k)} style={m.tabBtn}>
              <View style={[m.tabCircle, tab === k && { backgroundColor: C.wald }]}>
                <Icon name={icon} color={tab === k ? '#fff' : C.wald} />
                {k === 'nachrichten' && home.unreadMessages > 0 && <View style={m.tabBadge} />}
              </View>
              <Text numberOfLines={1} style={[m.tabText, tab === k && { color: C.wald, ...F.textSemi }]}>
                {label}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}
