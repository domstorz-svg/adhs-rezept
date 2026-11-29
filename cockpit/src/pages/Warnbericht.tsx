import { useState } from 'react';
import { api } from '../api';
import { useLoad, type Ctx } from '../App';

type Rep = { month: string; rulesetVersion: string; rules: { id: string; version: number; level: 'STOPP' | 'ACHTUNG'; title: string; shown: number; overridden: number; rate: number; review: boolean }[] };

const shift = (m: string, d: number) => { const [y, mo] = m.split('-').map(Number); const t = new Date(Date.UTC(y, mo - 1 + d, 1)); return t.toISOString().slice(0, 7); };
const label = (m: string) => new Intl.DateTimeFormat('de-CH', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${m}-01T00:00:00Z`));

/** Monatlicher Bericht: Welche Warnungen wurden wie oft übergangen? Häufig übergangene Regeln werden überprüft (Warnflut vermeiden). */
export function Warnbericht({ ctx }: { ctx: Ctx }) {
  void ctx;
  const [month, setMonth] = useState(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit' }).format(new Date()));
  const { data, error } = useLoad<Rep>(() => api(`/reports/warnings?month=${month}`), [month]);
  return (
    <>
      <div className="mhead">
        <div><h2>Warnbericht</h2><p className="sub">Wie oft wurde eine Warnung angezeigt und trotzdem freigegeben? Ohne Patientendaten.</p></div>
        <div className="seg" role="group" aria-label="Monat">
          <button onClick={() => setMonth(shift(month, -1))} aria-label="Vormonat">‹</button>
          <button aria-pressed="true">{label(month)}</button>
          <button onClick={() => setMonth(shift(month, 1))} aria-label="Nächster Monat">›</button>
        </div>
      </div>
      {error && <p className="err">{error}</p>}
      {data && (
        <>
          <div className="tablebox"><table>
            <thead><tr><th>Regel</th><th>Stufe</th><th>Angezeigt</th><th>Übergangen</th><th>Quote</th><th></th></tr></thead>
            <tbody>{data.rules.map((r) => (
              <tr key={r.id}>
                <td>{r.title}<br /><span className="rmeta mono">{r.id} v{r.version}</span></td>
                <td><span className={`pill ${r.level === 'STOPP' ? 'p-crit' : 'p-warn'}`}>{r.level === 'STOPP' ? 'Stopp' : 'Achtung'}</span></td>
                <td className="mono">{r.shown}</td><td className="mono">{r.overridden}</td>
                <td className="mono">{r.shown ? `${Math.round(r.rate * 100)} %` : '–'}</td>
                <td>{r.review && <span className="pill p-warn">Regel überprüfen</span>}</td>
              </tr>))}
            </tbody>
          </table></div>
          <p className="note">Regelwerk {data.rulesetVersion}. «Übergangen» heisst: trotz Warnung freigegeben. Kontrolle verlangen oder ablehnen gilt als beachtet. Info-Hinweise erscheinen nur im Verlauf und zählen hier nicht.</p>
        </>
      )}
    </>
  );
}
