import { useEffect, useRef, useState } from 'react';
import { api, ApiError, fmtDate, fmtDT, fmtShort, post } from '../api';
import { useEscape, useLoad, type Ctx } from '../App';

type Order = {
  id: string; no: string; createdAt: string; months: 1 | 3; medication: string; dose: string;
  patient: { ref: string; name: string; birthYear: number; site: string; pharmacy: string; doctor: string };
  supplyDays: number; supplyUntil: string; supplyUncertainDays: number; lastControlAt: string | null; controlDue: boolean; daysSinceControl: number | null;
  lastRxAt: string | null; nextAppointment: string | null; checkin: Record<string, string>; checkinFlags: string[]; flags: string[]; canDecide: boolean;
};

const urg = (d: number) => (d <= 4 ? 'crit' : d <= 7 ? 'warn' : 'ok');
const FLAG_TEXT: Record<string, string> = {
  FRUEH: 'Frühe Bestellung: mehr als 14 Tage Vorrat beim Bestellen.',
  KURZ_NACH_LETZTER: 'Weniger als 20 Tage seit der letzten Bestellung.',
  TERMIN_GEBUCHT: 'Kontrolle verlangt, Patient hat einen Termin gebucht.',
};

const UNDO_MS = 5000;
type Pending = { id: string; name: string; kind: 'approve' | 'control'; body: object; timer: number };

export function Freigaben({ ctx }: { ctx: Ctx }) {
  const { data, error, reload } = useLoad<Order[]>((bg) => api('/orders/open', { background: bg }), [], 15_000);
  const [mode, setMode] = useState<'fokus' | 'liste'>('fokus');
  const [selected, setSelected] = useState<string | null>(null);
  const [done, setDone] = useState(0);
  const [modal, setModal] = useState<null | 'approve3' | 'reject'>(null);
  const [busy, setBusy] = useState(false);
  // Rückgängig-Fenster: Freigabe/Kontrolle wird erst nach UNDO_MS gesendet. Schützt vor versehentlichem Tastendruck.
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const open = (data ?? []).filter((o) => o.id !== pending?.id);
  const cur = open.find((o) => o.id === selected) ?? open[0];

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

  const act = async (kind: 'approve' | 'control' | 'reject', body: object = {}, immediate = false) => {
    if (!cur || !cur.canDecide || busy) return;
    flush();
    if (kind !== 'reject' && !immediate) {
      const p: Pending = { id: cur.id, name: cur.patient.name, kind, body, timer: 0 };
      p.timer = window.setTimeout(() => void commit(p), UNDO_MS);
      pendingRef.current = p; setPending(p); setSelected(null);
      return;
    }
    setBusy(true);
    try {
      await post(`/orders/${cur.id}/${kind}`, body);
      ctx.toast(kind === 'approve' ? `${cur.patient.name}: freigegeben. Die App zeigt den neuen Status.` : kind === 'control' ? `${cur.patient.name} bekommt Terminvorschläge.` : `${cur.patient.name}: abgelehnt, Nachricht gesendet.`);
      setDone((d) => d + 1); setModal(null); setSelected(null);
      reload(); ctx.refreshCounts();
    } catch (e) { ctx.toast((e as ApiError).message); } finally { setBusy(false); }
  };
  const approve = () => (cur?.months === 3 ? setModal('approve3') : act('approve', { months: 1 }));
  const skip = () => {
    if (!cur || open.length < 2) return;
    const i = open.indexOf(cur); setSelected(open[(i + 1) % open.length].id);
  };

  const keys = useRef({ approve, skip, act, undo, mode, modal });
  keys.current = { approve, skip, act, undo, mode, modal };
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const k = keys.current;
      if (k.modal || (e.target as HTMLElement).closest('input,textarea,select') || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (e.key === 'z' || e.key === 'Z' || e.key === 'Escape') { k.undo(); return; }
      if (k.mode !== 'fokus') return;
      if (e.key === 'f' || e.key === 'F') k.approve();
      else if (e.key === 'k' || e.key === 'K') k.act('control');
      else if (e.key === 'ArrowRight') k.skip();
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
      <div><h2>Freigaben</h2><p className="sub">Dringendste zuerst, nach Restvorrat sortiert.</p></div>
      <div className="seg" role="group" aria-label="Darstellung">
        <button aria-pressed={mode === 'fokus'} onClick={() => setMode('fokus')}>Fokus</button>
        <button aria-pressed={mode === 'liste'} onClick={() => setMode('liste')}>Liste</button>
      </div>
    </div>
  );
  if (error) return <>{head}<p className="err">{error}</p></>;
  if (!data) return head;
  if (!open.length) return <>{head}{undoBar}<div className="zero"><h3>Alles <b>erledigt.</b></h3><p>{done ? `${done} Bestellung${done > 1 ? 'en' : ''} in dieser Sitzung bearbeitet. ` : 'Keine offenen Bestellungen. '}Neue erscheinen hier von selbst.</p></div></>;

  if (mode === 'liste') return (
    <>{head}{undoBar}
      <div className="list">{open.map((o) => (
        <button key={o.id} className="row" onClick={() => { setSelected(o.id); setMode('fokus'); }}>
          <span className={`stripe s-${urg(o.supplyDays)}`} />
          <span><b>{o.patient.name}</b> <span className="rmeta">· {o.medication}</span><br /><span className="rmeta">noch {o.supplyDays} Tage · {o.patient.site} · {o.no}</span></span>
          <span className="pills">{o.controlDue && <span className="pill p-warn">Kontrolle fällig</span>}{o.flags.includes('FRUEH') && <span className="pill p-crit">Früh</span>}{o.months === 3 && <span className="pill p-neutral">3 Monate</span>}<span className="pill p-new">Neu</span></span>
        </button>))}
      </div>
    </>
  );

  const o = cur!;
  const idx = open.indexOf(o);
  return (
    <>{head}{undoBar}
      <div className="queue" aria-label="Warteschlange">{open.map((x, i) => <span key={x.id} className={`qdot ${i === idx ? 'cur' : ''}`} />)}</div>
      <article className="focus" key={o.id} aria-label={`Bestellung ${o.no}`}>
        <div className="fleft">
          <div className="ftop"><span className="lbl">Nachbestellung</span><span className="of">{o.no} · {idx + 1} von {open.length}</span></div>
          <div><div className="fname">{o.patient.name}</div><div className="fmed">{o.medication}, {o.dose} · {o.months === 3 ? '3 Monate gewünscht' : '1 Monat'}</div></div>
          <div className="urg"><span className={`days ${urg(o.supplyDays)}`}>{o.supplyDays}</span><small>Tage Vorrat<br />reicht bis {o.supplyUncertainDays > 0 ? 'etwa ' : ''}{fmtShort(o.supplyUntil)}</small></div>
          {o.controlDue && <div className="alert">Letzte Kontrolle vor {o.daysSinceControl ?? '?'} Tagen. Vorschlag: Kontrolle verlangen, der Patient bucht direkt in der App.</div>}
          {o.flags.filter((f) => FLAG_TEXT[f]).map((f) => <div key={f} className={`alert ${f === 'TERMIN_GEBUCHT' ? '' : 'crit'}`}>{FLAG_TEXT[f]}{f === 'TERMIN_GEBUCHT' && o.nextAppointment ? ` Termin: ${fmtDT(o.nextAppointment)}.` : ''}</div>)}
          {o.months === 3 && <div className="hint">3-Monats-Menge braucht eine Begründung in der Krankengeschichte.</div>}
          <div className="acts">
            <button className="btn go" onClick={approve} disabled={!o.canDecide || busy}>Freigeben <kbd>F</kbd></button>
            <button className="btn" onClick={() => act('control')} disabled={!o.canDecide || busy}>Kontrolle <kbd>K</kbd></button>
            <button className="btn" onClick={skip} disabled={open.length < 2}>Später <kbd>→</kbd></button>
          </div>
          <button className="linkbtn" onClick={() => setModal('reject')} disabled={!o.canDecide}>Ablehnen und Patient per Nachricht informieren</button>
          {o.canDecide ? <div className="hint">Tastatur: F freigeben, K Kontrolle verlangen, Pfeil rechts überspringen, Z rückgängig (5 Sek.).</div>
            : <div className="hint">Nur die verschreibende Ärztin ({o.patient.doctor}) kann freigeben.</div>}
        </div>
        <div className="fright">
          <span className="lbl">Check-in des Patienten</span>
          {Object.entries(o.checkin).map(([k, v]) => <div className="ci" key={k}><span>{k}</span><b className={o.checkinFlags.includes(k) ? 'flag' : ''}>{v}</b></div>)}
          <span className="lbl" style={{ marginTop: 8 }}>Kontext</span>
          <dl className="facts">
            <dt>Patient</dt><dd>{o.patient.ref} · Jg. {o.patient.birthYear}</dd>
            <dt>Letzte Kontrolle</dt><dd>{fmtDate(o.lastControlAt)}</dd>
            <dt>Letztes Rezept</dt><dd>{fmtDate(o.lastRxAt)}</dd>
            <dt>Apotheke</dt><dd>{o.patient.pharmacy}</dd>
            <dt>Standort</dt><dd>{o.patient.site}</dd>
            <dt>Eingegangen</dt><dd>{fmtDT(o.createdAt)}</dd>
          </dl>
        </div>
      </article>
      {modal === 'approve3' && <Approve3 name={o.patient.name} busy={busy} onClose={() => setModal(null)} onApprove={(months, justified) => act('approve', { months, justified }, true)} />}
      {modal === 'reject' && <Reject name={o.patient.name} busy={busy} onClose={() => setModal(null)} onReject={(reason) => act('reject', { reason })} />}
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

function Reject({ name, busy, onClose, onReject }: { name: string; busy: boolean; onClose: () => void; onReject: (r: string) => void }) {
  const [r, setR] = useState('Wir können deine Bestellung so nicht freigeben und melden uns heute telefonisch bei dir.');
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
