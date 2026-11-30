import { useState } from 'react';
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
  const ready = async (r: Row) => {
    try { await post(`/orders/${r.id}/ready`); ctx.toast('Patient sieht jetzt: liegt bereit.'); reload(); ctx.refreshCounts(); }
    catch (e) { ctx.toast((e as ApiError).message); }
  };

  return (
    <>
      <div className="mhead"><div><h2>Rezept-Versand</h2><p className="sub">Daten ausdrucken, auf dem amtlichen BtM-Formular unterschreiben lassen, Original an die Apotheke.</p></div></div>
      {error && <p className="err">{error}</p>}
      {data && !data.length && <div className="zero"><h3>Nichts zu <b>versenden.</b></h3><p>Freigegebene Rezepte erscheinen hier.</p></div>}
      {data && data.length > 0 && (
        <div className="tablebox"><table>
          <thead><tr><th>Bestellung</th><th>Patient</th><th>Apotheke</th><th>Freigabe</th><th>Status</th><th>Nächster Schritt</th></tr></thead>
          <tbody>{data.map((r) => (
            <tr key={r.id}>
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
