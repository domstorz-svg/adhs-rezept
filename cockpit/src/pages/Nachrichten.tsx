import { useState } from 'react';
import { api, ApiError, fmtDT, post } from '../api';
import { useLoad, type Ctx } from '../App';
import type { MessageThread as T, ThreadMessages } from '../../../contract';
type M = ThreadMessages['messages'][number];


export function Nachrichten({ ctx }: { ctx: Ctx }) {
  const threads = useLoad<T[]>((bg) => api('/messages', { background: bg }), [], 15_000);
  const [sel, setSel] = useState<string | null>(null);
  const active = sel ?? threads.data?.[0]?.patientId ?? null;
  return (
    <>
      <div className="mhead"><div><h2>Nachrichten</h2><p className="sub">Strukturierte Anfragen aus der App statt Freitext-Mails. Inhalte liegen verschlüsselt in der Datenbank.</p></div></div>
      {threads.error && <p className="err">{threads.error}</p>}
      {threads.data && !threads.data.length && <div className="zero"><h3>Keine <b>Nachrichten.</b></h3></div>}
      {threads.data && threads.data.length > 0 && (
        <div className="split">
          <div className="list">{threads.data.map((t) => (
            <button key={t.patientId} className="row" onClick={() => setSel(t.patientId)} aria-current={active === t.patientId}>
              <span className={`stripe ${t.unread ? 's-warn' : 's-ok'}`} />
              <span><b>{t.name}</b><br /><span className="rmeta">{fmtDT(t.lastAt)}</span></span>
              <span>{t.unread > 0 && <span className="pill p-warn">{t.unread} neu</span>}</span>
            </button>))}
          </div>
          {active && <Thread key={active} id={active} ctx={ctx} onRead={() => { threads.reload(); ctx.refreshCounts(); }} />}
        </div>
      )}
    </>
  );
}

function Thread({ id, ctx, onRead }: { id: string; ctx: Ctx; onRead: () => void }) {
  const { data, reload } = useLoad<{ name: string; messages: M[] }>(() => api(`/messages/${id}`).then((d) => { onRead(); return d; }), [id]);
  const [body, setBody] = useState('');
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await post(`/messages/${id}`, { body }); setBody(''); reload(); ctx.toast('Gesendet. Der Patient bekommt einen Push ohne Inhalt.'); }
    catch (err) { ctx.toast((err as ApiError).message); }
  };
  // Auskunft nach revDSG: alle Daten der Person als JSON-Datei (wird protokolliert).
  const exportData = async () => {
    try {
      const d = await api(`/patients/${id}/export`);
      const url = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: `auskunft-${d.person.ref}.json` });
      a.click(); URL.revokeObjectURL(url);
      ctx.toast('Auskunft heruntergeladen. Der Export ist im Protokoll vermerkt.');
    } catch (err) { ctx.toast((err as ApiError).message); }
  };
  if (!data) return <div className="card" />;
  return (
    <div className="card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
        <h3>{data.name}</h3>
        <button type="button" className="btn" style={{ padding: "8px 12px", fontSize: "0.875rem" }} onClick={exportData} title="Alle gespeicherten Daten dieser Person als Datei (Auskunft nach Datenschutzgesetz)">Auskunft exportieren</button>
      </div>
      <div className="thread">{data.messages.map((m) => (
        <div key={m.id} className={`bubble ${m.fromPatient ? '' : 'me'}`}><small>{m.fromPatient ? data.name : `Praxis${m.staff ? ` · ${m.staff}` : ''}`} · {fmtDT(m.at)}</small>{m.body}</div>))}
      </div>
      <form onSubmit={send} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Antwort schreiben" maxLength={2000} aria-label="Antwort" />
        <button className="btn go center" disabled={!body.trim()}>Antworten</button>
      </form>
    </div>
  );
}
