import { api, fmtDT } from '../api';
import { useLoad, type Ctx } from '../App';
import { statusPill } from './Versand';

type S = { byStatus: { status: string; n: number }[]; avgHoursToDecision: number | null; decided: number; lastWeek: number; sites: { name: string; orders: number; patients: number }[]; gaps: number; atRisk: number; mails: number };

export function Auswertung({ ctx }: { ctx: Ctx }) {
  void ctx;
  const { data, error } = useLoad<S>(() => api('/stats'), [], 30_000);
  if (error) return <p className="err">{error}</p>;
  if (!data) return null;
  const n = (s: string) => data.byStatus.find((x) => x.status === s)?.n ?? 0;
  return (
    <>
      <div className="mhead"><div><h2>Auswertung</h2><p className="sub">Nur Kennzahlen, keine Namen. Die Praxisleitung sieht keine Gesundheitsdaten.</p></div></div>
      <div className="kpis">
        <div className="kpi"><b>{data.lastWeek}</b><span>Bestellungen letzte 7 Tage</span></div>
        <div className="kpi"><b>{data.avgHoursToDecision ?? '–'} h</b><span>Ø bis zur Entscheidung</span></div>
        <div className="kpi"><b>{n('EINGEGANGEN')}</b><span>warten auf Freigabe</span></div>
        <div className="kpi"><b>{data.atRisk}</b><span>≤ 5 Tage Vorrat, ohne Bestellung</span></div>
        <div className="kpi"><b>{data.gaps}</b><span>Versorgungslücken (0 Tage)</span></div>
        <div className="kpi"><b>{data.mails}</b><span>Bestell-Mails im Postfach</span></div>
      </div>
      <div className="grid2">
        <div className="card"><span className="lbl">Status aller Bestellungen</span>
          {data.byStatus.map((s) => <div className="ci" key={s.status}><span>{statusPill(s.status)}</span><b>{s.n}</b></div>)}
        </div>
        <div className="card"><span className="lbl">Pro Standort</span>
          {data.sites.map((s) => <div className="ci" key={s.name}><span>{s.name}</span><span>{s.patients} Patienten · {s.orders} Bestellungen</span></div>)}
        </div>
      </div>
    </>
  );
}

type B = { no: string; formNo: string; patient: string; medication: string; months: number; pharmacy: string; shippedAt: string; status: string; flags: string[] };

export function Btm({ ctx }: { ctx: Ctx }) {
  const { data, error } = useLoad<B[]>(() => api('/btm'), []);
  return (
    <>
      <div className="mhead"><div><h2>BtM-Übersicht</h2><p className="sub">Welches Formular mit welcher Nummer an welche Apotheke ging.{ctx.me.role === 'LEITUNG' ? ' Für die Praxisleitung pseudonymisiert.' : ''}</p></div></div>
      {error && <p className="err">{error}</p>}
      {data && (
        <div className="tablebox"><table>
          <thead><tr><th>Formular-Nr.</th><th>Bestellung</th><th>Patient</th><th>Medikament</th><th>Menge</th><th>Apotheke</th><th>Versendet</th><th>Status</th></tr></thead>
          <tbody>{data.map((b) => (
            <tr key={b.no}><td className="mono">{b.formNo}</td><td className="mono">{b.no}</td><td>{b.patient}</td><td>{b.medication}</td><td>{b.months} Mt.</td><td>{b.pharmacy}</td><td className="mono">{fmtDT(b.shippedAt)}</td>
              <td><span className="pills">{statusPill(b.status)}{b.flags.includes('FRUEH') && <span className="pill p-crit">Früh</span>}{b.flags.includes('KURZ_NACH_LETZTER') && <span className="pill p-crit">Kurz nach letzter</span>}</span></td></tr>))}
          </tbody>
        </table></div>
      )}
    </>
  );
}
