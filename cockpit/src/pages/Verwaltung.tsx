import { useState } from 'react';
import { api, ApiError, fmtDate, fmtDT, post } from '../api';
import { useEscape, useLoad, type Ctx } from '../App';

type P = { id: string; ref: string; name: string; birthYear: number; site: string; pharmacy: string; doctor: string; medication: string; devices: number; activatedAt: string | null; codePending: boolean };
type Meta = { sites: { id: string; name: string }[]; pharmacies: { id: string; name: string; city: string }[]; doctors: { id: string; display_name: string }[] };
type U = { id: string; email: string; display_name: string; role: string; totp_enabled: boolean; locked_until: string | null; site: string | null; last_seen: string | null };

export function Verwaltung({ ctx }: { ctx: Ctx }) {
  const pts = useLoad<P[]>(() => api('/patients'), []);
  const meta = useLoad<Meta>(() => api('/meta'), []);
  const users = useLoad<U[]>(() => (ctx.me.role === 'ADMIN' ? api('/users') : Promise.resolve([])), []);
  const showMed = ctx.me.role !== 'ADMIN'; // Admin sieht keine Gesundheitsdaten
  const canOnboard = ctx.me.role === 'MPA'; // Codes nur durch die MPA (sonst wäre eine Konto-Übernahme durch den Admin möglich)
  const [code, setCode] = useState<{ name: string; code: string } | null>(null);
  const [form, setForm] = useState(false);

  const issue = async (p: P) => { try { const r = await post('/patients/' + p.id + '/activation-code'); setCode({ name: p.name, code: r.activationCode }); pts.reload(); } catch (e) { ctx.toast((e as ApiError).message); } };
  const revoke = async (p: P) => { try { await post('/patients/' + p.id + '/revoke-devices'); ctx.toast(`Alle Geräte von ${p.name} abgemeldet.`); pts.reload(); } catch (e) { ctx.toast((e as ApiError).message); } };
  const resetMfa = async (u: U) => { try { await post('/users/' + u.id + '/reset-mfa'); ctx.toast(`2FA von ${u.display_name} zurückgesetzt. Neue Einrichtung beim nächsten Login.`); users.reload(); } catch (e) { ctx.toast((e as ApiError).message); } };

  return (
    <>
      <div className="mhead">
        <div><h2>Verwaltung</h2><p className="sub">{canOnboard ? 'Patienten anlegen und App-Zugang per Aktivierungscode geben.' : 'Praxis-Konten und App-Geräte. Patienten anlegen und Codes ausgeben macht die MPA.'}</p></div>
        {canOnboard && <button className="sbtn" onClick={() => setForm(true)}>Patient anlegen</button>}
      </div>
      {code && (
        <div className="card">
          <span className="lbl">Aktivierungscode für {code.name}</span>
          <div className="codebox">{code.code}</div>
          <p className="hint" style={{ margin: 0 }}>Nur jetzt sichtbar. Gilt 14 Tage und nur einmal. Dem Patienten in der Sprechstunde geben, zusammen mit dem Jahrgang als zweitem Merkmal.</p>
          <button className="linkbtn" onClick={() => setCode(null)}>Ausblenden</button>
        </div>
      )}
      {form && meta.data && <NewPatient meta={meta.data} onClose={() => setForm(false)} onCreated={(name, c) => { setForm(false); setCode({ name, code: c }); pts.reload(); }} ctx={ctx} />}
      {pts.data && (
        <div className="tablebox"><table>
          <thead><tr><th>Patient</th>{showMed && <th>Medikament</th>}<th>Ärztin · Standort</th><th>Apotheke</th><th>App</th><th></th></tr></thead>
          <tbody>{pts.data.map((p) => (
            <tr key={p.id}>
              <td><b>{p.name}</b><br /><span className="rmeta">{p.ref} · Jg. {p.birthYear}</span></td>
              {showMed && <td>{p.medication}</td>}<td>{p.doctor}<br /><span className="rmeta">{p.site}</span></td><td>{p.pharmacy}</td>
              <td>{p.devices > 0 ? <span className="pill p-ok">{p.devices} Gerät{p.devices > 1 ? 'e' : ''}</span> : p.codePending ? <span className="pill p-warn">Code offen</span> : <span className="pill p-neutral">nicht aktiviert</span>}{p.activatedAt && <><br /><span className="rmeta">seit {fmtDate(p.activatedAt)}</span></>}</td>
              <td><div className="inline">{canOnboard && <button className="sbtn ghost" onClick={() => issue(p)}>Neuer Code</button>}{p.devices > 0 && <button className="sbtn quiet" onClick={() => revoke(p)}>Geräte abmelden</button>}</div></td>
            </tr>))}
          </tbody>
        </table></div>
      )}
      {ctx.me.role === 'ADMIN' && users.data && (
        <>
          <h3>Praxis-Konten</h3>
          <p className="note" style={{ margin: 0 }}>Admins sehen keine Gesundheitsdaten (Check-ins, Nachrichten, Freigaben).</p>
          <div className="tablebox"><table>
            <thead><tr><th>Name</th><th>Rolle</th><th>2FA</th><th>Zuletzt aktiv</th><th></th></tr></thead>
            <tbody>{users.data.map((u) => (
              <tr key={u.id}><td><b>{u.display_name}</b><br /><span className="rmeta">{u.email}</span></td><td>{u.role}{u.site ? ` · ${u.site}` : ''}</td>
                <td>{u.totp_enabled ? <span className="pill p-ok">aktiv</span> : <span className="pill p-warn">beim nächsten Login</span>}{u.locked_until && new Date(u.locked_until) > new Date() && <> <span className="pill p-crit">gesperrt</span></>}</td>
                <td className="mono">{fmtDT(u.last_seen)}</td>
                <td>{u.totp_enabled && u.id !== ctx.me.id && <button className="sbtn quiet" onClick={() => resetMfa(u)}>2FA zurücksetzen</button>}</td></tr>))}
            </tbody>
          </table></div>
        </>
      )}
    </>
  );
}

function NewPatient({ meta, onClose, onCreated, ctx }: { meta: Meta; onClose: () => void; onCreated: (name: string, code: string) => void; ctx: Ctx }) {
  const [f, setF] = useState({ name: '', birthYear: '', siteId: meta.sites[0]?.id, pharmacyId: meta.pharmacies[0]?.id, doctorId: meta.doctors[0]?.id, medication: 'Methylphenidat ret. 36 mg', doseSchema: '1-0-0', tabletsOnHand: '30', weekendPause: false });
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    try {
      const { weekendPause, ...rest } = f;
      const r = await post('/patients', { ...rest, birthYear: Number(f.birthYear), tabletsOnHand: Number(f.tabletsOnHand), pauseWeekdays: weekendPause ? [0, 6] : [] });
      ctx.toast(`${r.ref} angelegt.`); onCreated(f.name, r.activationCode);
    } catch (e) { setErr((e as ApiError).message); }
  };
  useEscape(onClose);
  return (
    <div className="modal-bg" role="dialog" aria-modal="true" aria-label="Patient anlegen" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h3>Patient anlegen</h3>
        <p className="alert" style={{ margin: 0 }}>Demo: bitte nur erfundene Namen eintragen.</p>
        <div className="grid2">
          <label>Name (z. B. «Mia S.»)<input value={f.name} onChange={set('name')} required maxLength={80} /></label>
          <label>Jahrgang<input value={f.birthYear} onChange={set('birthYear')} inputMode="numeric" required pattern="\d{4}" /></label>
          <label>Standort<select value={f.siteId} onChange={set('siteId')}>{meta.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label>Ärztin<select value={f.doctorId} onChange={set('doctorId')}>{meta.doctors.map((s) => <option key={s.id} value={s.id}>{s.display_name}</option>)}</select></label>
          <label>Stammapotheke<select value={f.pharmacyId} onChange={set('pharmacyId')}>{meta.pharmacies.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label>Medikament<input value={f.medication} onChange={set('medication')} required /></label>
          <label>Dosierung<input value={f.doseSchema} onChange={set('doseSchema')} required pattern="\d(-\d){2,3}" /></label>
          <label>Tabletten vorrätig<input value={f.tabletsOnHand} onChange={set('tabletsOnHand')} inputMode="numeric" required /></label>
        </div>
        <label className="check"><input type="checkbox" checked={f.weekendPause} onChange={(e) => setF({ ...f, weekendPause: e.target.checked })} /> Gemäss Plan am Wochenende ohne Medikament (Vorrat rechnet Sa/So nicht)</label>
        {err && <p className="err">{err}</p>}
        <button className="btn go center">Anlegen und Code erzeugen</button>
        <button type="button" className="linkbtn" onClick={onClose}>Abbrechen</button>
      </form>
    </div>
  );
}
