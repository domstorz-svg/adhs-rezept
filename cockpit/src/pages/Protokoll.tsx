import { useState } from 'react';
import { api, fmtDT } from '../api';
import { useLoad, type Ctx } from '../App';

type L = { id: number; at: string; actor_type: string; actor_label: string; action: string; entity: string | null; entity_id: string | null; details: Record<string, unknown>; ip: string | null; hash: string };

const ACTION: Record<string, string> = {
  'auth.login': 'Angemeldet (mit 2FA)', 'auth.logout': 'Abgemeldet', 'auth.login_failed': 'Anmeldung fehlgeschlagen', 'auth.account_locked': 'Konto gesperrt (zu viele Fehlversuche)',
  'auth.password_ok': 'Passwort korrekt, wartet auf 2FA', 'auth.mfa_failed': '2FA-Code falsch', 'auth.mfa_enrolled': '2FA eingerichtet',
  'order.submitted': 'Nachbestellung eingereicht', 'order.approved': 'Freigegeben', 'order.control_requested': 'Kontrolle verlangt', 'order.rejected': 'Abgelehnt',
  'rx.print_viewed': 'Rezeptvorlage geöffnet', 'rx.shipped': 'Original versendet', 'rx.ready_for_pickup': 'Liegt zur Abholung bereit', 'rx.picked_up': 'Abgeholt',
  'recall.invited': 'Terminvorschläge gesendet', 'control.done': 'Kontrolle eingetragen', 'appointment.booked': 'Termin gebucht',
  'message.sent': 'Nachricht gesendet', 'messages.viewed': 'Nachrichten gelesen', 'orders.viewed': 'Freigabe-Liste angesehen', 'btm.viewed': 'BtM-Übersicht angesehen',
  'patient.created': 'Patient angelegt', 'patient.activation_code_issued': 'Aktivierungscode ausgestellt', 'patient.device_activated': 'App auf Gerät aktiviert',
  'patient.activation_failed': 'App-Aktivierung fehlgeschlagen', 'patient.pin_failed': 'App-PIN falsch', 'patient.device_locked': 'Gerät gesperrt (PIN)', 'patient.devices_revoked': 'Alle Geräte abgemeldet',
  'supply.corrected': 'Vorrat korrigiert', 'user.mfa_reset': '2FA zurückgesetzt', 'demo.seeded': 'Demo-Daten geladen',
  'auth.mfa_replay': '2FA-Code schon verwendet', 'order.emergency': 'Notfall-Knopf gedrückt', 'order.prepared': 'Bestellung vorbereitet (Autopilot)', 'order.returned': 'Zurück zur Freigabe',
  'order.withdrawn': 'Bestellung zurückgezogen', 'order.appointment_cancelled': 'Wartet wieder auf Kontrolle (Termin abgesagt)', 'appointment.cancelled': 'Termin abgesagt',
  'rx.printed': 'Rezept gedruckt', 'rx.batch_printed': 'Rezepte im Stapel gedruckt', 'rx.signed': 'Rezept unterschrieben', 'rx.refill_picked_up': 'Nächsten Monat abgeholt',
  'gap.called': 'Wegen drohender Lücke angerufen', 'gaps.viewed': 'Liste «Droht Lücke» angesehen', 'push.sent': 'Mitteilung gesendet', 'reminder.snoozed': 'Erinnerung verschoben',
  'intake.taken': 'Einnahme notiert', 'intake.skipped': 'Einnahme ausgelassen', 'supply.confirmed': 'Vorrat bestätigt', 'settings.autopilot': 'Autopilot geändert', 'settings.intake': 'Einnahme-Erinnerung geändert',
  'patient.exported': 'Auskunft exportiert', 'patient.left': 'Austritt eingetragen', 'patient.rejoined': 'Austritt zurückgenommen', 'patient.purged': 'Daten nach Frist gelöscht',
  'patient.pharmacy_changed': 'Apotheke gewechselt', 'user.sites_changed': 'Standorte geändert',
};

export function Protokoll({ ctx }: { ctx: Ctx }) {
  void ctx;
  const [reads, setReads] = useState(false);
  const { data, error } = useLoad<L[]>((bg) => api(`/audit${reads ? '?reads=1' : ''}`, { background: bg }), [reads], 15_000);
  const chain = useLoad<{ ok: boolean; count: number; brokenAt?: number }>(() => api('/audit/verify'), [], 60_000);
  return (
    <>
      <div className="mhead">
        <div><h2>Protokoll</h2><p className="sub">Unveränderlich: Die Datenbank verweigert Änderungen, jeder Eintrag ist mit dem vorherigen verkettet.</p></div>
        <div className="seg" role="group" aria-label="Filter">
          <button aria-pressed={!reads} onClick={() => setReads(false)}>Aktionen</button>
          <button aria-pressed={reads} onClick={() => setReads(true)}>inkl. Lesezugriffe</button>
        </div>
      </div>
      {chain.data && <p className={chain.data.ok ? 'chain-ok' : 'chain-bad'} style={{ margin: 0 }}>{chain.data.ok ? `✓ Hash-Kette geprüft: ${chain.data.count} Einträge, keiner verändert.` : `✗ Kette unterbrochen bei Eintrag ${chain.data.brokenAt}.`}</p>}
      {error && <p className="err">{error}</p>}
      {data && (
        <div className="tablebox"><table>
          <thead><tr><th>Zeit</th><th>Wer</th><th>Was</th><th>Objekt</th><th>Prüfsumme</th></tr></thead>
          <tbody>{data.map((l) => (
            <tr key={l.id}>
              <td className="mono">{fmtDT(l.at)}</td>
              <td>{l.actor_label}</td>
              <td>{ACTION[l.action] ?? l.action}{l.details && Object.keys(l.details).length > 0 && <><br /><span className="rmeta">{Object.entries(l.details).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`).join(' · ')}</span></>}</td>
              <td className="mono">{l.entity_id && l.entity_id.length < 20 ? l.entity_id : ''}</td>
              <td className="mono rmeta" title={l.hash}>{l.hash.slice(0, 10)}…</td>
            </tr>))}
          </tbody>
        </table></div>
      )}
    </>
  );
}
