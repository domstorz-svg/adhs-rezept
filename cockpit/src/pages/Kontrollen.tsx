import { api, ApiError, fmtDate, fmtDT, post } from '../api';
import { useLoad, type Ctx } from '../App';

type P = { id: string; ref: string; name: string; site: string; doctor: string; lastControlAt: string | null; due: boolean; nextAppointment: string | null; canMarkDone: boolean };

export function Kontrollen({ ctx }: { ctx: Ctx }) {
  const { data, error, reload } = useLoad<P[]>(() => api('/recall'), [], 30_000);
  const invite = async (p: P) => { try { await post(`/patients/${p.id}/invite`); ctx.toast(`Terminvorschläge an ${p.name} gesendet.`); } catch (e) { ctx.toast((e as ApiError).message); } };
  const done = async (p: P) => { try { await post(`/patients/${p.id}/control-done`); ctx.toast(`Kontrolle für ${p.name} eingetragen.`); reload(); ctx.refreshCounts(); } catch (e) { ctx.toast((e as ApiError).message); } };
  return (
    <>
      <div className="mhead"><div><h2>Kontrollen</h2><p className="sub">Wer länger als 6 Monate nicht da war, ist überfällig. Ein Klick schickt Terminvorschläge in die App.</p></div></div>
      {error && <p className="err">{error}</p>}
      {data && (
        <div className="tablebox"><table>
          <thead><tr><th>Patient</th><th>Standort</th><th>Ärztin</th><th>Letzte Kontrolle</th><th>Status</th><th></th></tr></thead>
          <tbody>{data.map((p) => (
            <tr key={p.id}>
              <td><b>{p.name}</b><br /><span className="rmeta">{p.ref}</span></td>
              <td>{p.site}</td><td>{p.doctor}</td><td>{fmtDate(p.lastControlAt)}</td>
              <td>{p.nextAppointment ? <span className="pill p-ok">Termin {fmtDT(p.nextAppointment)}</span> : p.due ? <span className="pill p-warn">Überfällig</span> : <span className="pill p-neutral">In Ordnung</span>}</td>
              <td><div className="inline">
                {p.due && !p.nextAppointment && <button className="sbtn ghost" onClick={() => invite(p)}>Termine anbieten</button>}
                {p.canMarkDone && <button className="sbtn quiet" onClick={() => done(p)}>Kontrolle erledigt</button>}
              </div></td>
            </tr>))}
          </tbody>
        </table></div>
      )}
    </>
  );
}
