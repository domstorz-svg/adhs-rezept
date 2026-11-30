import { api, ApiError, fmtDT, fmtShort, post } from '../api';
import { useLoad, type Ctx } from '../App';

type Gap = { patientId: string; ref: string; name: string; site: string; doctor: string; supplyDays: number; until: string; app: boolean; lastCall: string | null; lastOutcome: string | null };
const OUTCOME: Record<string, string> = { ERREICHT: 'erreicht', NICHT_ERREICHT: 'nicht erreicht', NACHRICHT: 'Nachricht hinterlassen' };

/** «Droht Lücke» (Stufe 5 der Erinnerungs-Leiter): Mensch vor Maschine. Die MPA ruft an, mit Skript. */
export function Luecke({ ctx }: { ctx: Ctx }) {
  const { data, error, reload } = useLoad<Gap[]>((bg) => api('/gaps', { background: bg }), [], 30_000);
  const call = async (g: Gap, outcome: keyof typeof OUTCOME) => {
    try { await post(`/patients/${g.patientId}/gap-call`, { outcome }); ctx.toast(`${g.name}: ${OUTCOME[outcome]}.`); reload(); ctx.refreshCounts(); }
    catch (e) { ctx.toast((e as ApiError).message); }
  };
  return (
    <>
      <div className="mhead"><div><h2>Droht Lücke</h2><p className="sub">Vorrat höchstens 2 Tage und keine laufende Bestellung. Heute anrufen.</p></div></div>
      {error && <p className="err">{error}</p>}
      {data && !data.length && <div className="zero"><h3>Niemand <b>in Gefahr.</b></h3><p>Alle haben genug Vorrat oder eine laufende Bestellung.</p></div>}
      {data?.map((g) => (
        <article className="card gap" key={g.patientId} aria-label={g.name}>
          <div className="gap-head">
            <div><h3>{g.name}</h3><span className="rmeta">{g.ref} · {g.site} · {g.doctor} · {g.app ? 'nutzt die App' : 'ohne App'}</span></div>
            <div className="urg"><span className={`days ${g.supplyDays <= 1 ? 'crit' : 'warn'}`}>{g.supplyDays}</span><small>Tage Vorrat<br />bis {fmtShort(g.until)}</small></div>
          </div>
          <details>
            <summary>Anruf-Skript</summary>
            <p className="hint">«Grüezi, hier ist die Praxis. Laut unserer Übersicht reicht Ihr Medikament nur noch bis {fmtShort(g.until)}. Sollen wir die Nachbestellung jetzt für Sie aufnehmen? Ich gebe es gleich an {g.doctor} weiter.» Bei Bedarf: Abholung in der Praxis besprechen.</p>
          </details>
          {g.lastCall && <p className="rmeta" style={{ margin: 0 }}>Letzter Anruf: {fmtDT(g.lastCall)}, {OUTCOME[g.lastOutcome ?? ''] ?? ''}</p>}
          <div className="inline">
            <button className="sbtn" onClick={() => call(g, 'ERREICHT')}>Erreicht</button>
            <button className="sbtn ghost" onClick={() => call(g, 'NICHT_ERREICHT')}>Nicht erreicht</button>
            <button className="sbtn quiet" onClick={() => call(g, 'NACHRICHT')}>Nachricht hinterlassen</button>
          </div>
        </article>
      ))}
    </>
  );
}
