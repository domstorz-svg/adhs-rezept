import { api, fmtDT } from '../api';
import { useLoad, type Ctx } from '../App';
import { statusPill } from './Versand';

type K = {
  northStar: { pdc30: number | null; pdc90: number | null; gapDays30: number; patients: number; target: number };
  throughputHours: { median: number | null; samples: number };
  autopilotShare: { share: number | null; auto: number; total: number };
  emergenciesPerMonth: { month: string; n: number }[];
  routineDecisionSeconds: { median: number | null; samples: number; target: number };
  supplyDaysAtOrder: { median: number | null; samples: number; target: [number, number] };
};
type S = { kpis: K; byStatus: { status: string; n: number }[]; avgHoursToDecision: number | null; decided: number; lastWeek: number; sites: { name: string; orders: number; patients: number }[]; gaps: number; atRisk: number; mails: number };

export function Auswertung({ ctx }: { ctx: Ctx }) {
  void ctx;
  const { data, error } = useLoad<S>(() => api('/stats'), [], 30_000);
  if (error) return <p className="err">{error}</p>;
  if (!data) return null;
  const n = (s: string) => data.byStatus.find((x) => x.status === s)?.n ?? 0;
  return (
    <>
      <div className="mhead"><div><h2>Auswertung</h2><p className="sub">Nur Kennzahlen, keine Namen. Die Praxisleitung sieht keine Gesundheitsdaten.</p></div></div>
      <NorthStar k={data.kpis} />
      <div className="kpis">
        <div className="kpi"><b>{data.lastWeek}</b><span>Bestellungen letzte 7 Tage</span></div>
        <div className="kpi"><b>{data.avgHoursToDecision ?? '–'} h</b><span>Ø bis zur Entscheidung</span></div>
        <div className="kpi"><b>{n('GESENDET')}</b><span>warten auf Freigabe</span></div>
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

const pct = (x: number | null) => (x === null ? '–' : `${Math.round(x * 1000) / 10} %`);
const monthLabel = (m: string) => new Intl.DateTimeFormat('de-CH', { month: 'short', timeZone: 'UTC' }).format(new Date(`${m}-01T00:00:00Z`));
/** Ziel erreicht? Als Text, nicht nur als Farbe. */
const Goal = ({ ok, text }: { ok: boolean | null; text: string }) => (ok === null ? <span className="rmeta">{text} · noch keine Daten</span> : <span className={`pill ${ok ? 'p-ok' : 'p-warn'}`}>{ok ? 'Ziel erreicht' : 'Ziel verfehlt'} · {text}</span>);

/** Steuern mit einer Zahl: Nordstern PDC, daneben die Messgrössen aus dem Konzept (Kapitel 08). */
function NorthStar({ k }: { k: K }) {
  const r = k.routineDecisionSeconds, sd = k.supplyDaysAtOrder;
  const maxN = Math.max(1, ...k.emergenciesPerMonth.map((e) => e.n));
  return (
    <>
      <section className="card north" aria-label="Nordstern">
        <span className="lbl">Nordstern · Anteil Patiententage mit Medikament (PDC)</span>
        <div className="north-row">
          <div><b className="north-num">{pct(k.northStar.pdc30)}</b><span className="rmeta">letzte 30 Tage · {k.northStar.patients} Patienten · {k.northStar.gapDays30} Tage ohne Medikament</span></div>
          <div><b className="north-sub">{pct(k.northStar.pdc90)}</b><span className="rmeta">letzte 90 Tage</span></div>
          <Goal ok={k.northStar.pdc30 === null ? null : k.northStar.pdc30 > k.northStar.target} text={`über ${k.northStar.target * 100} %`} />
        </div>
        <p className="note" style={{ margin: 0 }}>Berechnet aus den Bezügen (Monatsmenge plus Restvorrat beim Abholen, überlappende Bezüge nach hinten geschoben), ab dem ersten Bezug pro Person.</p>
      </section>
      <div className="kpis">
        <div className="kpi"><b>{k.throughputHours.median ?? '–'} h</b><span>Durchlaufzeit gesendet bis bereit (Median, {k.throughputHours.samples} Bestellungen)</span></div>
        <div className="kpi"><b>{pct(k.autopilotShare.share)}</b><span>Anteil Autopilot ({k.autopilotShare.auto} von {k.autopilotShare.total}, 90 Tage)</span></div>
        <div className="kpi"><b>{r.median ?? '–'} s</b><span>Zeit pro Routine-Freigabe (Median)</span><Goal ok={r.median === null ? null : r.median < r.target} text={`unter ${r.target} s`} /></div>
        <div className="kpi"><b>{sd.median ?? '–'} Tage</b><span>Vorrat bei Bestellung (Median)</span><Goal ok={sd.median === null ? null : sd.median >= sd.target[0] && sd.median <= sd.target[1]} text={`${sd.target[0]}–${sd.target[1]} Tage`} /></div>
      </div>
      <div className="card">
        <span className="lbl">Notfälle pro Monat («Ich habe fast nichts mehr»)</span>
        <div className="bars" role="table" aria-label="Notfälle pro Monat">
          {k.emergenciesPerMonth.map((e) => (
            <div className="bar" role="row" key={e.month}>
              <span role="cell" className="bar-col" style={{ height: `${(e.n / maxN) * 60 + 4}px` }} aria-hidden="true" />
              <b role="cell" className="mono">{e.n}</b><span role="cell" className="rmeta">{monthLabel(e.month)}</span>
            </div>
          ))}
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
