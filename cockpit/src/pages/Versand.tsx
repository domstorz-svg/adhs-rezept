import { useRef, useState } from 'react';
import { api, ApiError, fmtDate, fmtDT, post } from '../api';
import { useLoad, type Ctx } from '../App';

type Row = { id: string; no: string; status: 'FREIGEGEBEN' | 'GEDRUCKT' | 'UNTERSCHRIEBEN' | 'VERSENDET' | 'EINGETROFFEN'; patient: { ref: string; name: string }; medication: string; dose: string; months: number; pharmacy: string; pharmacyHin: string; doctor: string; decidedAt: string; formNo: string | null; shippedAt: string | null };

export const statusPill = (s: string) => ({
  VORBEREITET: <span className="pill p-neutral">Entwurf</span>, GESENDET: <span className="pill p-new">Neu</span>, KONTROLLE: <span className="pill p-warn">Kontrolle verlangt</span>,
  FREIGEGEBEN: <span className="pill p-ok">Freigegeben</span>, GEDRUCKT: <span className="pill p-neutral">Gedruckt</span>, UNTERSCHRIEBEN: <span className="pill p-ok">Unterschrieben</span>,
  VERSENDET: <span className="pill p-neutral">Unterwegs</span>, EINGETROFFEN: <span className="pill p-ok">Liegt bereit</span>, ABGEGEBEN: <span className="pill p-neutral">Abgeholt</span>,
  ABGELEHNT: <span className="pill p-crit">Abgelehnt</span>, ZURUECKGEZOGEN: <span className="pill p-neutral">Zurückgezogen</span>, VERFALLEN: <span className="pill p-neutral">Verfallen</span>,
}[s] ?? <span className="pill p-neutral">{s}</span>);

export function Versand({ ctx }: { ctx: Ctx }) {
  const { data, error, reload } = useLoad<Row[]>((bg) => api('/shipping', { background: bg }), [], 15_000);
  const [formNo, setFormNo] = useState<Record<string, string>>({});
  const isMpa = ctx.me.role === 'MPA';
  // Fehler verhindern statt melden: «Versendet» erst mit gültiger Formular-Nummer.
  const formOk = (id: string) => /^[A-Za-z0-9 \-]{4,30}$/.test((formNo[id] ?? '').trim());

  const ship = async (r: Row) => {
    try {
      await post(`/orders/${r.id}/ship`, { formNo: formNo[r.id] ?? '' });
      ctx.toast(`Versendet. HIN-Vorankündigung an ${r.pharmacy} (simuliert), Patient sieht «Unterwegs».`);
      reload(); ctx.refreshCounts();
    } catch (e) { ctx.toast((e as ApiError).status === 400 ? 'Bitte die Formular-Nummer des BtM-Rezepts eintragen.' : (e as ApiError).message); }
  };
  const step = async (r: Row, path: 'printed' | 'signed') => {
    try { await post(`/orders/${r.id}/${path}`); reload(); ctx.refreshCounts(); }
    catch (e) { ctx.toast((e as ApiError).message); }
  };
  const print = async (r: Row) => {
    // Erst den Zustand setzen, dann die Vorlage öffnen; das Fenster vorher öffnen, damit der Popup-Blocker nicht greift.
    const w = window.open(`/#print/${r.id}`, '_blank', 'noopener');
    if (r.status === 'FREIGEGEBEN') await step(r, 'printed');
    void w;
  };
  // ---- Sammeldruck (PDF) mit einstellbaren Druckrändern (pro Arbeitsplatz gespeichert) ----
  const [offset, setOffset] = useState<{ x: number; y: number }>(() => { try { return JSON.parse(localStorage.getItem('druckrand') ?? '') ?? { x: 0, y: 0 }; } catch { return { x: 0, y: 0 }; } });
  const setOff = (o: { x: number; y: number }) => { setOffset(o); try { localStorage.setItem('druckrand', JSON.stringify(o)); } catch { /* egal */ } };
  const printable = (data ?? []).filter((r) => r.status === 'FREIGEGEBEN' || r.status === 'GEDRUCKT');
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const chosen = printable.filter((r) => picked[r.id] ?? r.status === 'FREIGEGEBEN');
  const batch = async () => {
    try {
      const res = await fetch('/api/staff/print-batch', { method: 'POST', credentials: 'same-origin', headers: { 'x-requested-with': 'cockpit', 'content-type': 'application/json' }, body: JSON.stringify({ ids: chosen.map((r) => r.id), offsetX: offset.x, offsetY: offset.y }) });
      if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => ({}))).error ?? 'Druck fehlgeschlagen');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener'; a.download = 'btm-sammeldruck.pdf'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      ctx.toast(`${chosen.length} Rezept${chosen.length > 1 ? 'e' : ''} als PDF. Nach der Unterschrift jedes Formular scannen.`);
      setPicked({}); reload(); ctx.refreshCounts();
    } catch (e) { ctx.toast((e as ApiError).message); }
  };

  // ---- Scan: Strichcode (Bestellnummer) wählt das Rezept, danach die Formularnummer → «versendet» ----
  const [scan, setScan] = useState('');
  const [scanned, setScanned] = useState<Row | null>(null);
  const scanRef = useRef<HTMLInputElement>(null);
  const onScan = async () => {
    const v = scan.trim();
    setScan('');
    if (!v) return;
    const byNo = (data ?? []).find((r) => r.no.toUpperCase() === v.toUpperCase());
    if (byNo) {
      if (byNo.status !== 'GEDRUCKT' && byNo.status !== 'UNTERSCHRIEBEN') { ctx.toast(`${byNo.no} ist «${byNo.status.toLowerCase()}», nicht zum Versand bereit.`); return; }
      setScanned(byNo);
      return;
    }
    if (!scanned) { ctx.toast('Zuerst den Strichcode auf dem Formular scannen (Bestellnummer, z. B. B-2041).'); return; }
    if (!/^[A-Za-z0-9 \-]{4,30}$/.test(v)) { ctx.toast('Das sieht nicht nach einer Formularnummer aus.'); return; }
    try {
      await post(`/orders/${scanned.id}/ship`, { formNo: v, confirmSigned: true });
      ctx.toast(`${scanned.patient.name}: versendet mit Formular ${v}.`);
      setScanned(null); reload(); ctx.refreshCounts();
    } catch (e) { ctx.toast((e as ApiError).message); }
    scanRef.current?.focus();
  };

  const ready = async (r: Row) => {
    try { await post(`/orders/${r.id}/ready`); ctx.toast('Patient sieht jetzt: liegt bereit.'); reload(); ctx.refreshCounts(); }
    catch (e) { ctx.toast((e as ApiError).message); }
  };

  return (
    <>
      <div className="mhead"><div><h2>Rezept-Versand</h2><p className="sub">Daten ausdrucken, auf dem amtlichen BtM-Formular unterschreiben lassen, Original an die Apotheke.</p></div></div>
      {error && <p className="err">{error}</p>}
      {isMpa && data && data.length > 0 && (
        <div className="card street">
          <div className="street-col">
            <span className="lbl">1 · Sammeldruck</span>
            <p className="hint" style={{ margin: 0 }}>Alle freigegebenen Rezepte in einem PDF, Felder fürs amtliche Formular, dazu eine Begleitliste pro Apotheke.</p>
            <div className="inline">
              <span className="rmeta">Druckrand</span>
              <Nudge label="links/rechts" value={offset.x} onChange={(x) => setOff({ ...offset, x })} />
              <Nudge label="oben/unten" value={offset.y} onChange={(y) => setOff({ ...offset, y })} />
            </div>
            <button className="sbtn" disabled={!chosen.length} onClick={batch}>Sammeldruck ({chosen.length}) als PDF</button>
          </div>
          <div className="street-col">
            <span className="lbl">2 · Scannen und versenden</span>
            <p className="hint" style={{ margin: 0 }}>{scanned ? <>Gewählt: <b>{scanned.no} · {scanned.patient.name}</b>. Jetzt die Formularnummer scannen oder eintippen.</> : 'Strichcode auf dem unterschriebenen Formular scannen (Bestellnummer), dann die Formularnummer.'}</p>
            <input ref={scanRef} aria-label="Scan: Strichcode oder Formularnummer" placeholder={scanned ? 'Formularnummer' : 'B-2041'} value={scan} onChange={(e) => setScan(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void onScan(); }} />
            {scanned && <button className="linkbtn" onClick={() => setScanned(null)}>Andere Bestellung</button>}
          </div>
        </div>
      )}
      {data && !data.length && <div className="zero"><h3>Nichts zu <b>versenden.</b></h3><p>Freigegebene Rezepte erscheinen hier.</p></div>}
      {data && data.length > 0 && (
        <div className="tablebox"><table>
          <thead><tr>{isMpa && <th><span className="sr-only">Für Sammeldruck wählen</span></th>}<th>Bestellung</th><th>Patient</th><th>Apotheke</th><th>Freigabe</th><th>Status</th><th>Nächster Schritt</th></tr></thead>
          <tbody>{data.map((r) => (
            <tr key={r.id} className={scanned?.id === r.id ? 'sel' : ''}>
              {isMpa && <td>{(r.status === 'FREIGEGEBEN' || r.status === 'GEDRUCKT') && <input type="checkbox" aria-label={`${r.no} für Sammeldruck`} checked={picked[r.id] ?? r.status === 'FREIGEGEBEN'} onChange={(e) => setPicked({ ...picked, [r.id]: e.target.checked })} />}</td>}
              <td className="mono">{r.no}</td>
              <td><b>{r.patient.name}</b><br /><span className="rmeta">{r.medication}, {r.dose} · {r.months} Mt.</span></td>
              <td>{r.pharmacy}</td>
              <td><span className="rmeta">{r.doctor}<br />{fmtDT(r.decidedAt)}</span></td>
              <td>{statusPill(r.status)}{r.formNo && <><br /><span className="mono rmeta">{r.formNo}</span></>}</td>
              <td>
                {/* Ein Schritt pro Zeile, immer nur der nächste (G1): drucken → unterschreiben → versenden. */}
                {r.status === 'FREIGEGEBEN' && <button className="sbtn" onClick={() => print(r)}>Drucken</button>}
                {r.status === 'GEDRUCKT' && (
                  <div className="inline">
                    <button className="sbtn" onClick={() => step(r, 'signed')}>Unterschrieben</button>
                    <button className="sbtn quiet" onClick={() => print(r)}>Nochmals drucken</button>
                  </div>
                )}
                {r.status === 'UNTERSCHRIEBEN' && (isMpa ? (
                  <div className="inline">
                    <input aria-label="Formular-Nummer" placeholder="z. B. ZH 0481 2201" value={formNo[r.id] ?? ''} onChange={(e) => setFormNo({ ...formNo, [r.id]: e.target.value })} />
                    <button className="sbtn" onClick={() => ship(r)} disabled={!formOk(r.id)} title={formOk(r.id) ? undefined : 'Zuerst die Nummer des BtM-Formulars eintragen'}>Versendet</button>
                  </div>) : <span className="rmeta">MPA versendet</span>)}
                {r.status === 'VERSENDET' && (isMpa ? <button className="sbtn ghost" onClick={() => ready(r)}>Apotheke meldet: eingetroffen</button> : <span className="rmeta">seit {fmtDate(r.shippedAt)}</span>)}
                {r.status === 'EINGETROFFEN' && <span className="rmeta">wartet auf Abholung</span>}
              </td>
            </tr>))}
          </tbody>
        </table></div>
      )}
      <p className="note">«Versendet» schickt der Apotheke eine HIN-Vorankündigung mit der Rezeptnummer und dem Patienten einen Push. In dieser Demo wird beides nur protokolliert. «Apotheke meldet: eingetroffen» macht im echten Betrieb die Apotheke selbst. Jeder Schritt steht mit Person und Zeit im Protokoll.</p>
      {!isMpa && <p className="note">Versenden kann nur die MPA.</p>}
    </>
  );
}

/** Druckrand in 0,5-mm-Schritten (−15 bis +15). */
function Nudge({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const set = (v: number) => onChange(Math.max(-15, Math.min(15, Math.round(v * 2) / 2)));
  return (
    <span className="nudge" role="group" aria-label={`Druckrand ${label}`}>
      <button className="sbtn quiet" onClick={() => set(value - 0.5)} aria-label={`${label} minus 0,5 mm`}>−</button>
      <span className="mono">{value.toFixed(1)} mm</span>
      <button className="sbtn quiet" onClick={() => set(value + 0.5)} aria-label={`${label} plus 0,5 mm`}>+</button>
    </span>
  );
}

type Print = { no: string; patient: string; ref: string; birthYear: number; medication: string; dose: string; months: number; quantity: number; doctor: string; pharmacy: string; decidedAt: string };

export function PrintSheet({ id }: { id: string }) {
  const { data, error } = useLoad<Print>(() => api(`/orders/${id}/print`), [id]);
  if (error) return <p className="err" style={{ color: '#fff', padding: 24 }}>{error}</p>;
  if (!data) return null;
  return (
    <div style={{ padding: 16 }}>
      <div className="print-actions no-print"><button className="btn go" onClick={() => window.print()}>Drucken</button><button className="btn" onClick={() => window.close()}>Schliessen</button></div>
      <div className="print-sheet">
        <h1>Vorlage für das BtM-Rezept</h1>
        <p style={{ marginTop: 0 }}>Übertragen auf das amtliche, nummerierte Formular. Dieses Blatt ist kein Rezept. DEMO.</p>
        <dl>
          <dt>Bestellung</dt><dd>{data.no}</dd>
          <dt>Patient</dt><dd>{data.patient} ({data.ref}), Jg. {data.birthYear}</dd>
          <dt>Medikament</dt><dd>{data.medication}</dd>
          <dt>Dosierung</dt><dd>{data.dose}</dd>
          <dt>Menge</dt><dd>{data.quantity} Tabletten ({data.months === 3 ? '3 Monate, Begründung in KG' : '1 Monat'})</dd>
          <dt>Gültigkeit</dt><dd>{data.months === 3 ? '3 Monate, Teilbezüge möglich' : '1 Monat'}</dd>
          <dt>Freigegeben von</dt><dd>{data.doctor}, {fmtDT(data.decidedAt)}</dd>
          <dt>Original an</dt><dd>{data.pharmacy}</dd>
        </dl>
        <div className="sig">Unterschrift und Stempel auf dem Originalformular</div>
      </div>
    </div>
  );
}
