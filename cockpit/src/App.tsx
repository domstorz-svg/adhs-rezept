import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, inBackground, post, type Me } from './api';
import { Login } from './Login';
import { Freigaben } from './pages/Freigaben';
import { Versand, PrintSheet } from './pages/Versand';
import { Kontrollen } from './pages/Kontrollen';
import { Nachrichten } from './pages/Nachrichten';
import { Protokoll } from './pages/Protokoll';
import { Auswertung, Btm } from './pages/Auswertung';
import { Verwaltung } from './pages/Verwaltung';
import { Warnbericht } from './pages/Warnbericht';
import { Luecke } from './pages/Luecke';

export type Ctx = { me: Me; toast: (t: string) => void; refreshCounts: () => void; go: (page: PageKey) => void; pages: PageKey[] };

export type PageKey = 'freigabe' | 'versand' | 'recall' | 'nachrichten' | 'btm' | 'protokoll' | 'auswertung' | 'verwaltung' | 'warnungen' | 'luecke';
export const PAGES: Record<PageKey, { label: string; count?: 'freigabe' | 'versand' | 'recall' | 'nachrichten' | 'luecke' }> = {
  freigabe: { label: 'Freigaben', count: 'freigabe' },
  versand: { label: 'Versand', count: 'versand' },
  recall: { label: 'Kontrollen', count: 'recall' },
  nachrichten: { label: 'Nachrichten', count: 'nachrichten' },
  btm: { label: 'BtM-Übersicht' },
  auswertung: { label: 'Auswertung' },
  protokoll: { label: 'Protokoll' },
  verwaltung: { label: 'Verwaltung' },
  warnungen: { label: 'Warnbericht' },
  luecke: { label: 'Droht Lücke', count: 'luecke' },
};
const BY_ROLE: Record<Me['role'], PageKey[]> = {
  ARZT: ['freigabe', 'versand', 'recall', 'nachrichten', 'btm', 'warnungen', 'protokoll'],
  MPA: ['versand', 'luecke', 'freigabe', 'recall', 'nachrichten', 'verwaltung'],
  LEITUNG: ['auswertung', 'btm', 'warnungen', 'protokoll'],
  ADMIN: ['verwaltung', 'protokoll'],
};

export function DemoBar() {
  return <div className="demo-bar">Demo · erfundene Beispieldaten · keine echten Patientendaten eingeben</div>;
}

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [page, setPage] = useState<PageKey>('freigabe');
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [lostMsg, setLostMsg] = useState<string | null>(null);
  const toastTimer = useRef<number>(undefined);

  const toast = useCallback((t: string) => {
    setToastMsg(t);
    window.clearTimeout(toastTimer.current);
    // Lesezeit nach Länge: mind. 4 s, ca. 60 ms pro Zeichen, höchstens 10 s.
    toastTimer.current = window.setTimeout(() => setToastMsg(null), Math.min(10_000, Math.max(4000, t.length * 60)));
  }, []);

  const loadMe = useCallback(async () => {
    try {
      const m = await api<Me>('/auth/me');
      setMe(m);
      setPage(BY_ROLE[m.role][0]);
    } catch { setMe(null); }
  }, []);
  useEffect(() => { loadMe(); }, [loadMe]);

  const refreshCounts = useCallback(() => {
    api('/overview', { background: true }).then(setCounts).catch(() => {});
  }, []);
  useEffect(() => {
    if (!me) return;
    refreshCounts();
    const t = window.setInterval(refreshCounts, 10_000);
    return () => window.clearInterval(t);
  }, [me, refreshCounts]);

  useEffect(() => {
    const h = (e: Event) => { setLostMsg((m) => m ?? (e as CustomEvent).detail); setMe(null); };
    window.addEventListener('session-lost', h);
    return () => window.removeEventListener('session-lost', h);
  }, []);

  // Druckansicht in eigenem Fenster: /#print/<id>
  const printId = location.hash.startsWith('#print/') ? location.hash.slice(7) : null;

  if (me === undefined) return <DemoBar />;
  if (!me) return <><DemoBar /><Login notice={lostMsg} onDone={() => { setLostMsg(null); loadMe(); }} /></>;
  if (printId) return <><DemoBar /><PrintSheet id={printId} /></>;

  const ctx: Ctx = { me, toast, refreshCounts, go: setPage, pages: BY_ROLE[me.role] };
  const logout = async () => { await post('/auth/logout').catch(() => {}); setMe(null); };

  return (
    <>
      <a className="skip" href="#inhalt">Zum Inhalt springen</a>
      <DemoBar />
      <div className="shell">
        <section className="cockpit" aria-label="Praxis-Cockpit">
          <div className="ctop">
            <div className="ctitle">Praxis-Cockpit<small>Nachbestellungen ohne Mail</small></div>
            <div className="who">
              <span><b>{me.display_name}</b> · {me.roleLabel}</span>
              <button className="sbtn quiet" onClick={logout}>Abmelden</button>
            </div>
          </div>
          <nav className="ctabs" aria-label="Cockpit-Bereiche">
            {BY_ROLE[me.role].map((k) => (
              <button key={k} className="ctab" aria-current={page === k ? 'page' : undefined} onClick={() => setPage(k)}>
                {PAGES[k].label}
                {PAGES[k].count && <span className="count">{counts[PAGES[k].count!] ?? 0}</span>}
              </button>
            ))}
          </nav>
          <main className="main" id="inhalt" tabIndex={-1}>
            {page === 'freigabe' && <Freigaben ctx={ctx} />}
            {page === 'versand' && <Versand ctx={ctx} />}
            {page === 'recall' && <Kontrollen ctx={ctx} />}
            {page === 'nachrichten' && <Nachrichten ctx={ctx} />}
            {page === 'btm' && <Btm ctx={ctx} />}
            {page === 'auswertung' && <Auswertung ctx={ctx} />}
            {page === 'protokoll' && <Protokoll ctx={ctx} />}
            {page === 'verwaltung' && <Verwaltung ctx={ctx} />}
            {page === 'warnungen' && <Warnbericht ctx={ctx} />}
            {page === 'luecke' && <Luecke ctx={ctx} />}
          </main>
        </section>
        <p className="note" style={{ color: 'rgba(255,255,255,.85)', textAlign: 'center' }}>
          Sitzung endet nach {me.idleMinutes} Minuten ohne Aktivität. Jede Aktion steht im Protokoll.
        </p>
      </div>
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
      <IdleWarning minutes={me.idleMinutes} />
    </>
  );
}

/**
 * Sanfte Vorwarnung vor der automatischen Abmeldung: Eine Minute vorher erscheint ein Hinweis mit grossem Knopf.
 * Aktivität = Tastatur, Klick, Scrollen. Aktivität meldet sich höchstens einmal pro Minute beim Server (verlängert die Sitzung);
 * Abfragen im Hintergrund zählen nicht.
 */
function IdleWarning({ minutes }: { minutes: number }) {
  const lastInput = useRef(Date.now());
  const lastPing = useRef(Date.now());
  const [left, setLeft] = useState<number | null>(null);
  const ended = useRef(false);
  useEffect(() => {
    const onInput = () => {
      lastInput.current = Date.now();
      if (Date.now() - lastPing.current > 60_000) { lastPing.current = Date.now(); api('/auth/me').catch(() => {}); }
    };
    const evts = ['keydown', 'pointerdown', 'wheel', 'touchstart'] as const;
    evts.forEach((e) => window.addEventListener(e, onInput, { passive: true }));
    const t = window.setInterval(() => {
      const remaining = Math.round((lastPing.current + minutes * 60_000 - Date.now()) / 1000);
      const idle = Date.now() - lastInput.current;
      setLeft(idle > 60_000 && remaining <= 60 ? Math.max(0, remaining) : null);
      if (remaining <= 0 && !ended.current) {
        ended.current = true;
        const detail = `Du wurdest nach ${minutes} Minuten ohne Aktivität abgemeldet. Bitte neu anmelden.`;
        // Zuerst die Erklärung zeigen, dann abmelden (die erste Meldung gewinnt, spätere 401 der Abfragen überschreiben sie nicht).
        window.dispatchEvent(new CustomEvent('session-lost', { detail }));
        void post('/auth/logout').catch(() => {});
      }
    }, 1000);
    return () => { evts.forEach((e) => window.removeEventListener(e, onInput)); window.clearInterval(t); };
  }, [minutes]);
  if (left === null) return null;
  return (
    <div className="idle" role="alertdialog" aria-live="assertive" aria-label="Abmeldung in Kürze">
      <span>Noch <b>{left} Sekunden</b>, dann wirst du aus Sicherheitsgründen abgemeldet.</span>
      <button className="btn go" onClick={() => { lastInput.current = Date.now(); lastPing.current = Date.now(); api('/auth/me').catch(() => {}); setLeft(null); }}>Weiterarbeiten</button>
    </div>
  );
}

/** Dialoge mit Esc schliessen. */
export function useEscape(onClose: () => void) {
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); ref.current(); } };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, []);
}

/** Lädt Daten; bei pollMs wiederholt im Hintergrund (fn bekommt dann background = true und verlängert die Sitzung nicht). */
export function useLoad<T>(fn: (background: boolean) => Promise<T>, deps: unknown[] = [], pollMs?: number) {
  const [data, setData] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback((background: boolean) => {
    (background ? inBackground(() => fn(true)) : fn(false)).then((d) => { setData(d); setError(null); }).catch((e: ApiError) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  const reload = useCallback(() => load(false), [load]);
  useEffect(() => {
    reload();
    if (!pollMs) return;
    const t = window.setInterval(() => load(true), pollMs);
    return () => window.clearInterval(t);
  }, [reload, load, pollMs]);
  return { data, error, reload, setData };
}
