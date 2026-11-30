import { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, fmtDate, fmtDT, fmtShort, post } from '../api';
import { PAGES, useEscape, useLoad, type Ctx, type PageKey } from '../App';

// Fokus-Strasse («Nie wieder leer», Kapitel 05): links die Warteschlange nach Ampel, Mitte genau eine Entscheidung,
// rechts nur Kontext, der die Entscheidung ändert. Routine-Fälle als Stapel-Tabelle mit Einzelfreigabe pro Zeile.
// Keine Sammelfreigabe: jede Verschreibung bleibt eine einzelne ärztliche Entscheidung.

type Lane = 'NOTFALL' | 'AUFFAELLIG' | 'ROUTINE';
type Warning = { id: string; version: number; level: 'STOPP' | 'ACHTUNG' | 'INFO'; title: string; action: string; detail?: string };
type Order = {
  id: string; no: string; createdAt: string; months: 1 | 3; medication: string; dose: string; lane: Lane; why: string[]; autopilot: boolean; warnings: Warning[]; rulesetVersion: string;
  previousCheckin: Record<string, string> | null;
  patient: { id: string; ref: string; name: string; birthYear: number; site: string; pharmacy: string; doctor: string };
  supplyDays: number; supplyUntil: string; supplyUncertainDays: number; lastControlAt: string | null; controlDue: boolean; daysSinceControl: number | null;
  lastRxAt: string | null; nextAppointment: string | null; checkin: Record<string, string>; checkinFlags: string[]; flags: string[]; canDecide: boolean;
};

const LANES: { key: Lane; label: string; cls: string }[] = [
  { key: 'NOTFALL', label: 'Notfall', cls: 'crit' },
  { key: 'AUFFAELLIG', label: 'Auffälligkeit', cls: 'warn' },
  { key: 'ROUTINE', label: 'Routine', cls: 'ok' },
];
const laneOf = (l: Lane) => LANES.find((x) => x.key === l)!;
const urg = (d: number) => (d <= 4 ? 'crit' : d <= 7 ? 'warn' : 'ok');
const until = (o: Order) => `${o.supplyUncertainDays > 0 ? 'etwa ' : ''}${fmtShort(o.supplyUntil)}`;
/** Grobe Zeitschätzung für die Kopfzeile: Routine 15 s, sonst 45 s. */
const estimate = (list: Order[]) => Math.max(1, Math.round(list.reduce((s, o) => s + (o.lane === 'ROUTINE' ? 15 : 45), 0) / 60));

const UNDO_MS = 5000;
type Pending = { id: string; name: string; kind: 'approve' | 'control'; body: object; timer: number };
type Mode = 'fokus' | 'stapel';

function loadPos(key: string): { id?: string; mode?: Mode } {
  try { return JSON.parse(localStorage.getItem(key) ?? '{}'); } catch { return {}; }
}
function savePos(key: string, v: { id?: string | null; mode: Mode }) {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* privates Fenster */ }
}

export function Freigaben({ ctx }: { ctx: Ctx }) {
  const { data, error, reload } = useLoad<Order[]>((bg) => api('/orders/open', { background: bg }), [], 15_000);
  const posKey = `fokus:${ctx.me.id}`;
  const saved = useRef(loadPos(posKey));
  const [mode, setMode] = useState<Mode>(saved.current.mode ?? 'fokus');
  const [selected, setSelected] = useState<string | null>(saved.current.id ?? null);
  const [done, setDone] = useState(0);
  const [modal, setModal] = useState<null | 'approve3' | 'reject' | 'message' | 'palette' | 'override'>(null);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);

  const open = (data ?? []).filter((o) => o.id !== pending?.id);
  const routine = open.filter((o) => o.lane === 'ROUTINE');
  const pool = mode === 'stapel' ? routine : open;
  const cur = pool.find((o) => o.id === selected) ?? pool[0];

  // G13: Position merken (welche Bestellung, welche Ansicht).
  useEffect(() => { savePos(posKey, { id: cur?.id ?? null, mode }); }, [posKey, cur?.id, mode]);
  // Zeitmessung pro Entscheidung: ab Anzeige der Bestellung.
  const shownAt = useRef<{ id: string; t: number } | null>(null);
  useEffect(() => { if (cur && shownAt.current?.id !== cur.id) shownAt.current = { id: cur.id, t: performance.now() }; }, [cur]);
  const elapsed = () => (shownAt.current ? Math.min(3_600_000, Math.round(performance.now() - shownAt.current.t)) : undefined);

  const commit = async (p: Pending) => {
    window.clearTimeout(p.timer);
    if (pendingRef.current === p) { pendingRef.current = null; setPending(null); }
    try {
      await post(`/orders/${p.id}/${p.kind}`, p.body);
      ctx.toast(p.kind === 'approve' ? `${p.name}: freigegeben. Die App zeigt den neuen Status.` : `${p.name} bekommt Terminvorschläge.`);
      setDone((d) => d + 1);
    } catch (e) { ctx.toast((e as ApiError).message); } finally { reload(); ctx.refreshCounts(); }
  };
  const flush = () => { if (pendingRef.current) void commit(pendingRef.current); };
  const undo = () => {
    const p = pendingRef.current;
    if (!p) return;
    window.clearTimeout(p.timer); pendingRef.current = null; setPending(null); setSelected(p.id);
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => {
    const h = () => flushRef.current();
    window.addEventListener('pagehide', h);
    return () => { window.removeEventListener('pagehide', h); h(); };
  }, []);

  const next = (o: Order) => { const i = pool.indexOf(o); return pool[i + 1]?.id ?? pool[i - 1]?.id ?? null; };
  const act = async (kind: 'approve' | 'control' | 'reject', body: object = {}, immediate = false) => {
    if (!cur || !cur.canDecide || busy) return;
    flush();
    const timed = kind === 'reject' ? body : { ...body, durationMs: elapsed() };
    if (kind !== 'reject' && !immediate) {
      const p: Pending = { id: cur.id, name: cur.patient.name, kind, body: timed, timer: 0 };
      p.timer = window.setTimeout(() => void commit(p), UNDO_MS);
      pendingRef.current = p; setPending(p); setSelected(next(cur));
      return;
    }
    setBusy(true);
    try {
      await post(`/orders/${cur.id}/${kind}`, timed);
      ctx.toast(kind === 'approve' ? `${cur.patient.name}: freigegeben. Die App zeigt den neuen Status.` : kind === 'control' ? `${cur.patient.name} bekommt Terminvorschläge.` : `${cur.patient.name}: abgelehnt, Nachricht gesendet.`);
      setDone((d) => d + 1); setModal(null); setSelected(next(cur));
      reload(); ctx.refreshCounts();
    } catch (e) { ctx.toast((e as ApiError).message); } finally { setBusy(false); }
  };
  // Stopp: nie mit einem Tastendruck, sondern mit Begründung. Achtung blockiert nicht.
  const approve = () => (cur?.warnings.some((w) => w.level === 'STOPP') ? setModal('override') : cur?.months === 3 ? setModal('approve3') : act('approve', { months: 1 }));
  const move = (d: 1 | -1) => {
    if (!cur || pool.length < 2) return;
    const i = pool.indexOf(cur); setSelected(pool[(i + d + pool.length) % pool.length].id);
  };

  const keys = useRef({ approve, move, act, undo, modal, cur });
  keys.current = { approve, move, act, undo, modal, cur };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const k = keys.current;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setModal((m) => (m === 'palette' ? null : 'palette')); return; }
      if (k.modal || (e.target as HTMLElement).closest('input,textarea,select') || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (e.key === 'z' || e.key === 'Z' || e.key === 'Escape') { k.undo(); return; }
      if (e.key === 'f' || e.key === 'F') k.approve();
      else if (e.key === 'k' || e.key === 'K') k.act('control');
      else if ((e.key === 'n' || e.key === 'N') && k.cur) setModal('message');
      else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); k.move(1); }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); k.move(-1); }
    };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, []);

  const undoBar = pending && (
    <div className="undo" role="status" key={pending.id}>
      <span><b>{pending.name}</b>: {pending.kind === 'approve' ? 'wird freigegeben' : 'Kontrolle wird verlangt'} …</span>
      <button className="sbtn ghost" onClick={undo}>Rückgängig <kbd>Z</kbd></button>
      <span className="undo-bar" style={{ animationDuration: `${UNDO_MS}ms` }} aria-hidden="true" />
    </div>
  );

  const head = (
    <div className="mhead">
      <div>
        <h2>Freigaben</h2>
        <p className="sub">{data ? `Heute · ${open.length} offen · ~${estimate(open)} Min.` : 'Dringendste zuerst.'} Notfall, dann Auffälligkeit, dann Routine.</p>
      </div>
      <div className="inline">
        <div className="seg" role="group" aria-label="Ansicht">
          <button aria-pressed={mode === 'fokus'} onClick={() => setMode('fokus')}>Fokus</button>
          <button aria-pressed={mode === 'stapel'} onClick={() => setMode('stapel')}>Routine-Stapel ({routine.length})</button>
        </div>
        <button className="sbtn quiet" onClick={() => setModal('palette')} aria-label="Suchen und springen (Befehlstaste K)">Suchen <kbd>⌘K</kbd></button>
      </div>
    </div>
  );

  const modals = (
    <>
      {modal === 'approve3' && cur && <Approve3 name={cur.patient.name} busy={busy} onClose={() => setModal(null)} onApprove={(months, justified) => act('approve', { months, justified }, true)} />}
      {modal === 'override' && cur && <Override order={cur} busy={busy} onClose={() => setModal(null)} onApprove={(body) => act('approve', body, true)} />}
      {modal === 'reject' && cur && <Reject name={cur.patient.name} busy={busy} onClose={() => setModal(null)} onReject={(reason) => act('reject', { reason })} />}
      {modal === 'message' && cur && <Message order={cur} ctx={ctx} onClose={() => setModal(null)} />}
      {modal === 'palette' && <Palette orders={open} ctx={ctx} onClose={() => setModal(null)} onPick={(id, m) => { setMode(m); setSelected(id); setModal(null); }} onMode={(m) => { setMode(m); setModal(null); }} />}
    </>
  );

  if (error) return <>{head}<p className="err">{error}</p></>;
  if (!data) return head;
  if (!open.length) return <>{head}{undoBar}<div className="zero"><h3>Alles <b>erledigt.</b></h3><p>{done ? `${done} Bestellung${done > 1 ? 'en' : ''} in dieser Sitzung bearbeitet. ` : 'Keine offenen Bestellungen. '}Neue erscheinen hier von selbst.</p></div>{modals}</>;

  if (mode === 'stapel') return (
    <>{head}{undoBar}
      {!routine.length ? <div className="zero"><h3>Kein <b>Routine-Fall.</b></h3><p>Alle offenen Bestellungen brauchen einen genaueren Blick. Zur <button className="linkbtn" onClick={() => setMode('fokus')}>Fokus-Ansicht</button>.</p></div> : (
        <>
          <p className="note" style={{ margin: 0 }}>Nur Fälle ohne jede Auffälligkeit: gleiches Medikament und gleiche Dosis, Check-in unauffällig, Kontrolle nicht fällig, Intervall normal. Jede Zeile einzeln mit <kbd>F</kbd> freigeben, <kbd>↑</kbd> <kbd>↓</kbd> wählen.</p>
          <div className="tablebox"><table className="stack" aria-label="Routine-Stapel">
            <thead><tr><th>Patient</th><th>Medikament</th><th>Vorrat bis</th><th>Check-in</th><th>Apotheke</th><th></th></tr></thead>
            <tbody>{routine.map((o) => (
              <tr key={o.id} aria-selected={o.id === cur?.id} className={o.id === cur?.id ? 'sel' : ''} onClick={() => setSelected(o.id)}>
                <td><b>{o.patient.name}</b><br /><span className="rmeta">{o.patient.ref} · Jg. {o.patient.birthYear} · {o.no}</span></td>
                <td>{o.medication}<br /><span className="rmeta">{o.dose} · {o.months} Monat</span></td>
                <td>{until(o)}<br /><span className="rmeta">{o.supplyDays} Tage</span></td>
                <td>{Object.values(o.checkin).join(' · ')}<br /><span className="rmeta">{o.previousCheckin ? 'wie beim letzten Mal' : ''}</span></td>
                <td>{o.patient.pharmacy}</td>
                <td><button className={o.id === cur?.id ? 'sbtn' : 'sbtn quiet'} disabled={!o.canDecide || busy} onClick={(e) => { e.stopPropagation(); setSelected(o.id); if (o.id === cur?.id) void approve(); }}
                  aria-label={`${o.patient.name} freigeben`}>{o.id === cur?.id ? <>Freigeben <kbd>F</kbd></> : 'Wählen'}</button></td>
              </tr>))}
            </tbody>
          </table></div>
        </>
      )}
      {modals}
    </>
  );

  const o = cur!;
  const lane = laneOf(o.lane);
  return (
    <>{head}{undoBar}
      <div className="strasse">
        <nav className="queue-list" aria-label="Warteschlange">
          {LANES.map((l) => {
            const items = open.filter((x) => x.lane === l.key);
            if (!items.length) return null;
            return (
              <div key={l.key} className="qlane">
                <span className={`qlabel q-${l.cls}`}>{l.label} · {items.length}</span>
                {items.map((x) => (
                  <button key={x.id} className="qitem" aria-current={x.id === o.id ? 'true' : undefined} onClick={() => setSelected(x.id)}>
                    <span className={`stripe s-${l.cls}`} />
                    <span><b>{x.patient.name}</b><br /><span className="rmeta">{x.supplyDays} Tage · {x.why[0]}</span></span>
                  </button>
                ))}
              </div>
            );
          })}
        </nav>
        <article className="focus" key={o.id} aria-label={`Bestellung ${o.no}`}>
          <div className="fleft">
            <div className="ftop"><span className={`pill p-${lane.cls === 'ok' ? 'ok' : lane.cls}`}>{lane.label}</span><span className="of">{o.no} · {open.indexOf(o) + 1} von {open.length} · eingegangen {fmtDT(o.createdAt).split(', ')[1]}</span></div>
            <div><div className="fname">{o.patient.name}</div><div className="fmed">{o.medication}, {o.dose} · {o.months === 3 ? '3 Monate gewünscht' : '1 Monat'} · {o.patient.pharmacy}</div></div>
            <div className="urg"><span className={`days ${urg(o.supplyDays)}`}>{o.supplyDays}</span><small>Tage Vorrat<br />reicht bis {until(o)}</small></div>
            {o.warnings.filter((w) => w.level !== 'INFO').map((w) => (
              <div key={w.id} className={`warn-box ${w.level === 'STOPP' ? 'stopp' : 'achtung'}`} role={w.level === 'STOPP' ? 'alert' : undefined}>
                <b>{w.level === 'STOPP' ? 'Stopp' : 'Achtung'}: {w.title}{w.detail ? ` (${w.detail})` : ''}</b>
                <span>{w.action}</span>
              </div>
            ))}
            <details className="why" open={o.lane !== 'ROUTINE'}>
              <summary>Warum steht das {o.lane === 'ROUTINE' ? 'hier' : 'oben'}?</summary>
              <ul>{o.why.map((w) => <li key={w}>{w}</li>)}</ul>
              {o.warnings.some((w) => w.level === 'INFO') && <p className="rmeta" style={{ margin: '4px 0 0' }}>Info: {o.warnings.filter((w) => w.level === 'INFO').map((w) => w.title).join(' · ')}</p>}
              <p className="rmeta" style={{ margin: '4px 0 0' }}>Regelwerk {o.rulesetVersion}</p>
            </details>
            {o.flags.includes('TERMIN_GEBUCHT') && o.nextAppointment && <div className="alert">Termin: {fmtDT(o.nextAppointment)}.</div>}
            {o.months === 3 && <div className="hint">3-Monats-Menge braucht eine Begründung in der Krankengeschichte.</div>}
            <div className="acts">
              <button className="btn go" onClick={approve} disabled={!o.canDecide || busy}>Freigeben <kbd>F</kbd></button>
              <button className="btn" onClick={() => act('control')} disabled={!o.canDecide || busy}>Kontrolle <kbd>K</kbd></button>
              <button className="btn" onClick={() => setModal('message')}>Nachricht <kbd>N</kbd></button>
              <button className="btn" onClick={() => move(1)} disabled={open.length < 2}>Später <kbd>→</kbd></button>
            </div>
            <button className="linkbtn" onClick={() => setModal('reject')} disabled={!o.canDecide}>Ablehnen und Patient per Nachricht informieren</button>
            {o.canDecide ? <div className="hint">Tastatur: F freigeben, K Kontrolle, N Nachricht, → später, Z rückgängig (5 Sek.), ⌘K suchen.</div>
              : <div className="hint">Nur die verschreibende Ärztin ({o.patient.doctor}) kann freigeben.</div>}
          </div>
          <div className="fright">
            <span className="lbl">Check-in{o.autopilot ? ' (Autopilot)' : ''}</span>
            {Object.entries(o.checkin).map(([k, v]) => (
              <div className="ci" key={k}><span>{k}</span><b className={o.checkinFlags.includes(k) ? 'flag' : ''}>{v}{o.previousCheckin?.[k] && o.previousCheckin[k] !== v ? <span className="rmeta"> (zuletzt {o.previousCheckin[k]})</span> : null}</b></div>
            ))}
            <span className="lbl" style={{ marginTop: 8 }}>Kontext</span>
            <dl className="facts">
              <dt>Patient</dt><dd>{o.patient.ref} · Jg. {o.patient.birthYear}</dd>
              <dt>Letzte Kontrolle</dt><dd>{fmtDate(o.lastControlAt)}{o.controlDue ? ' (fällig)' : ''}</dd>
              <dt>Letztes Rezept</dt><dd>{fmtDate(o.lastRxAt)}</dd>
              <dt>Standort</dt><dd>{o.patient.site}</dd>
            </dl>
          </div>
        </article>
      </div>
      {modals}
    </>
  );
}

function Approve3({ name, busy, onClose, onApprove }: { name: string; busy: boolean; onClose: () => void; onApprove: (m: 1 | 3, j: boolean) => void }) {
  const [j, setJ] = useState(false);
  useEscape(onClose);
  return (
    <div className="modal-bg" role="dialog" aria-modal="true" aria-label="3-Monats-Menge freigeben" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>3 Monate für {name}?</h3>
        <p className="hint" style={{ margin: 0 }}>Über einen Monatsbedarf braucht es eine Begründung in der Krankengeschichte. Das Rezept gilt dann bis 3 Monate, mit Teilbezug in der Apotheke.</p>
        <label className="check"><input type="checkbox" checked={j} onChange={(e) => setJ(e.target.checked)} autoFocus /> Begründung ist in der Krankengeschichte dokumentiert</label>
        <button className="btn go center" disabled={!j || busy} onClick={() => onApprove(3, true)}>3 Monate freigeben</button>
        <button className="btn center" disabled={busy} onClick={() => onApprove(1, false)}>Nur 1 Monat freigeben</button>
        <button className="linkbtn" onClick={onClose}>Abbrechen</button>
      </div>
    </div>
  );
}

/** Stopp-Warnung übergehen: nur mit Begründung (verschlüsselt gespeichert, zählt im Bericht «übergangene Warnungen»). */
function Override({ order, busy, onClose, onApprove }: { order: Order; busy: boolean; onClose: () => void; onApprove: (b: object) => void }) {
  const [reason, setReason] = useState('');
  const [three, setThree] = useState(false);
  useEscape(onClose);
  const stops = order.warnings.filter((w) => w.level === 'STOPP');
  return (
    <div className="modal-bg" role="dialog" aria-modal="true" aria-label="Trotz Stopp freigeben" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Stopp bei {order.patient.name}</h3>
        {stops.map((w) => <div key={w.id} className="warn-box stopp"><b>{w.title}{w.detail ? ` (${w.detail})` : ''}</b><span>{w.action}</span></div>)}
        <label>Begründung fürs Freigeben trotz Stopp<textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} autoFocus /></label>
        {order.months === 3 && <label className="check"><input type="checkbox" checked={three} onChange={(e) => setThree(e.target.checked)} /> 3 Monate: Begründung ist in der Krankengeschichte dokumentiert</label>}
        <button className="btn go center" disabled={busy || reason.trim().length < 5} onClick={() => onApprove({ months: three ? 3 : 1, justified: three || undefined, override: { reason: reason.trim() } })}>Trotzdem freigeben ({three ? '3 Monate' : '1 Monat'})</button>
        <button className="linkbtn" onClick={onClose}>Abbrechen, lieber Kontrolle verlangen (K)</button>
      </div>
    </div>
  );
}

function Reject({ name, busy, onClose, onReject }: { name: string; busy: boolean; onClose: () => void; onReject: (r: string) => void }) {
  const [r, setR] = useState('Die Praxis möchte kurz mit dir sprechen und ruft dich heute an.');
  useEscape(onClose);
  return (
    <div className="modal-bg" role="dialog" aria-modal="true" aria-label="Bestellung ablehnen" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Bestellung von {name} ablehnen</h3>
        <label>Nachricht an den Patienten<textarea rows={4} value={r} onChange={(e) => setR(e.target.value)} maxLength={1000} autoFocus /></label>
        <button className="btn go center" disabled={busy || r.trim().length < 3} onClick={() => onReject(r)}>Ablehnen und senden</button>
        <button className="linkbtn" onClick={onClose}>Abbrechen</button>
      </div>
    </div>
  );
}

/** N: Nachricht an den Patienten, ohne die Fokus-Strasse zu verlassen. */
function Message({ order, ctx, onClose }: { order: Order; ctx: Ctx; onClose: () => void }) {
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  useEscape(onClose);
  const send = async () => {
    setBusy(true);
    try { await post(`/messages/${order.patient.id}`, { body }); ctx.toast(`Nachricht an ${order.patient.name} gesendet.`); onClose(); }
    catch (e) { ctx.toast((e as ApiError).message); } finally { setBusy(false); }
  };
  return (
    <div className="modal-bg" role="dialog" aria-modal="true" aria-label={`Nachricht an ${order.patient.name}`} onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Nachricht an {order.patient.name}</h3>
        <label>Text<textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} maxLength={2000} autoFocus /></label>
        <button className="btn go center" disabled={busy || !body.trim()} onClick={send}>Senden</button>
        <button className="linkbtn" onClick={onClose}>Abbrechen</button>
      </div>
    </div>
  );
}

/** ⌘K: Bestellung oder Bereich per Tastatur finden. */
function Palette({ orders, ctx, onClose, onPick, onMode }: { orders: Order[]; ctx: Ctx; onClose: () => void; onPick: (id: string, mode: Mode) => void; onMode: (m: Mode) => void }) {
  const [qy, setQ] = useState('');
  const [i, setI] = useState(0);
  useEscape(onClose);
  const items = useMemo(() => {
    const n = qy.trim().toLowerCase();
    const hit = (s: string) => !n || s.toLowerCase().includes(n);
    const list: { label: string; meta: string; run: () => void }[] = [];
    for (const o of orders) if (hit(`${o.patient.name} ${o.no} ${o.patient.ref}`)) list.push({ label: o.patient.name, meta: `${o.no} · ${laneOf(o.lane).label} · ${o.supplyDays} Tage`, run: () => onPick(o.id, o.lane === 'ROUTINE' ? 'stapel' : 'fokus') });
    if (hit('Fokus')) list.push({ label: 'Fokus-Ansicht', meta: 'Ansicht', run: () => onMode('fokus') });
    if (hit('Routine-Stapel')) list.push({ label: 'Routine-Stapel', meta: 'Ansicht', run: () => onMode('stapel') });
    for (const p of ctx.pages.filter((k: PageKey) => k !== 'freigabe')) if (hit(PAGES[p].label)) list.push({ label: PAGES[p].label, meta: 'Bereich', run: () => { onClose(); ctx.go(p); } });
    return list.slice(0, 8);
  }, [qy, orders, ctx, onPick, onMode, onClose]);
  useEffect(() => setI(0), [qy]);
  return (
    <div className="modal-bg" role="dialog" aria-modal="true" aria-label="Suchen und springen" onClick={onClose}>
      <div className="modal palette" onClick={(e) => e.stopPropagation()}>
        <input aria-label="Suchen" role="combobox" aria-expanded="true" aria-controls="palette-list" aria-activedescendant={items[i] ? `pal-${i}` : undefined}
          placeholder="Name, Bestellnummer oder Bereich" value={qy} autoFocus onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setI((x) => Math.min(items.length - 1, x + 1)); }
            if (e.key === 'ArrowUp') { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
            if (e.key === 'Enter' && items[i]) items[i].run();
          }} />
        <ul role="listbox" id="palette-list" aria-label="Treffer">
          {items.map((it, k) => (
            <li key={it.label + it.meta} id={`pal-${k}`} role="option" aria-selected={k === i} onClick={it.run} onMouseEnter={() => setI(k)}><b>{it.label}</b><span className="rmeta">{it.meta}</span></li>
          ))}
          {!items.length && <li className="rmeta">Nichts gefunden.</li>}
        </ul>
      </div>
    </div>
  );
}
