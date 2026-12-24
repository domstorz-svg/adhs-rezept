// Autopilot-Nachbestellung («Nie wieder leer», Kern 2).
// Ist der Vorrat bei der gewählten Schwelle (7–14 Tage, Standard 10), liegt eine fertige Bestellung bereit (VORBEREITET):
// gleiches Medikament, Stammapotheke, 1 Monat, letzter Check-in. Ein Tipp «Passt, senden» schickt sie.
// Der Autopilot bestellt, er verschreibt nie: Die Freigabe bleibt eine einzelne Entscheidung der Ärztin.
import { audit, type Actor } from './audit.js';
import { decJson, encJson } from './crypto.js';
import { ctx } from './fields.js';
import { one, q, tx, type Q } from './db.js';
import { EARLY_ORDER_DAYS, orderNo } from './domain.js';
import { HttpError } from './http.js';
import { OPEN_STATES, logEvent, transition } from './orderState.js';
import { supply } from './supply.js';
import { openRefill } from './refill.js';

const SYSTEM: Actor = { type: 'SYSTEM', label: 'Autopilot' };
/** Nach Zurückziehen, Ablehnung oder Verfall wartet der Autopilot so lange, bevor er erneut vorbereitet. */
export const COOLDOWN_HOURS = 72;
/** Steigt der Vorrat (Korrektur) so weit über die Schwelle, verfällt der Entwurf. */
const SLACK_DAYS = 3;

/** Hinweise für die Ärztin, berechnet beim Senden (gleiche Regeln wie bei der manuellen Bestellung). */
export async function orderFlags(c: Q, patientId: string, days: number, excludeOrderId?: string) {
  const flags: string[] = [];
  if (days > EARLY_ORDER_DAYS) flags.push('FRUEH');
  const [{ n }] = await q(`select count(*)::int n from rx_order where patient_id = $1 and created_at > now() - interval '20 days'
    and status not in ('VORBEREITET','ZURUECKGEZOGEN','VERFALLEN') and ($2::uuid is null or id <> $2)`, [patientId, excludeOrderId ?? null], c);
  if (n > 0) flags.push('KURZ_NACH_LETZTER');
  return flags;
}

/** Bereitet für eine Person vor (oder lässt einen überholten Entwurf verfallen). Liefert, was passiert ist. */
export async function prepareFor(c: Q, patientId: string): Promise<'prepared' | 'expired' | null> {
  const p = await one(
    `select p.id, p.ref, p.autopilot, p.autopilot_days, p.activated_at, m.id med_id, m.name_enc, m.dose_schema, m.tablets_on_hand, m.tablets_per_day, m.counted_at, m.pause_weekdays,
            exists (select 1 from patient_device d where d.patient_id = p.id and d.revoked_at is null) has_device
       from patient p join medication m on m.patient_id = p.id where p.id = $1 for update of p`, [patientId], c);
  if (!p) return null;
  const s = supply(p);
  const open = await one<{ id: string; status: string; autopilot: boolean }>(`select id, status, autopilot from rx_order where patient_id = $1 and status = any($2::order_status[])`, [patientId, OPEN_STATES], c);
  if (open) {
    if (open.status === 'VORBEREITET' && open.autopilot && (!p.autopilot || s.days > p.autopilot_days + SLACK_DAYS)) {
      await transition(c, open.id, 'VERFALLEN', SYSTEM, { reason: p.autopilot ? 'Vorrat reicht wieder' : 'Autopilot ausgeschaltet' });
      return 'expired';
    }
    return null;
  }
  if (!p.autopilot || !p.activated_at || !p.has_device || s.days > p.autopilot_days) return null;
  if (await openRefill(c, patientId)) return null; // vom 3-Monats-Rezept ist noch ein Bezug offen: abholen statt bestellen
  const recent = await one(`select 1 from order_event e join rx_order o on o.id = e.order_id where o.patient_id = $1
    and e.to_state in ('ZURUECKGEZOGEN','ABGELEHNT','VERFALLEN') and e.at > now() - ($2 || ' hours')::interval limit 1`, [patientId, String(COOLDOWN_HOURS)], c);
  if (recent) return null;
  const last = await one(`select checkin_enc from rx_order where patient_id = $1 and not needs_checkin and status <> 'VORBEREITET' order by created_at desc limit 1`, [patientId], c);
  const checkin = last ? decJson(last.checkin_enc, ctx.checkin(patientId)) : null;
  const valid = checkin && checkin.Wirkung && checkin.Nebenwirkungen && checkin.Schlaf;
  const o = await one(
    `insert into rx_order (patient_id, medication_id, medication_name_enc, dose_schema, months, status, checkin_enc, flags, supply_days_at_order, autopilot, needs_checkin)
     values ($1,$2,$3,$4,1,'VORBEREITET',$5,'[]',$6,true,$7) returning id, no`,
    [patientId, p.med_id, p.name_enc, p.dose_schema, encJson(valid ? { Wirkung: checkin.Wirkung, Nebenwirkungen: checkin.Nebenwirkungen, Schlaf: checkin.Schlaf } : {}, ctx.checkin(patientId)), s.days, !valid], c);
  await logEvent(c, o.id, null, 'VORBEREITET', SYSTEM, `Vorrat bei Schwelle ${p.autopilot_days} Tage`);
  await audit(c, SYSTEM, 'order.prepared', 'rx_order', orderNo(o.no), { threshold: p.autopilot_days }, undefined);
  return 'prepared';
}

/** Alle Personen mit Autopilot prüfen (Job). Jede Person in eigener Transaktion. */
export async function prepareAll() {
  const ids = await q<{ id: string }>(`select id from patient where autopilot and activated_at is not null and left_at is null`);
  let prepared = 0, expired = 0;
  for (const { id } of ids) {
    const r = await tx((c) => prepareFor(c, id));
    if (r === 'prepared') prepared++;
    if (r === 'expired') expired++;
  }
  return { prepared, expired };
}

/** Vorbereitete Bestellung senden («Passt, senden» oder nach «Etwas ändern»). */
export async function sendPrepared(c: Q, patientId: string, actor: Actor, ip: string | undefined, change?: { checkin: Record<string, string>; months: 1 | 3 }) {
  const o = await one(`select o.*, m.tablets_on_hand, m.tablets_per_day, m.counted_at, m.pause_weekdays from rx_order o join medication m on m.id = o.medication_id
    where o.patient_id = $1 and o.status = 'VORBEREITET' for update of o`, [patientId], c);
  if (!o) throw new HttpError(409, 'Keine vorbereitete Bestellung', 'INVALID_TRANSITION');
  if (change) {
    await c.query('update rx_order set checkin_enc = $2, months = $3, needs_checkin = false where id = $1', [o.id, encJson(change.checkin, ctx.checkin(patientId)), change.months]);
  } else if (o.needs_checkin) {
    throw new HttpError(409, 'Bitte zuerst die drei kurzen Fragen beantworten.', 'CHECKIN_NEEDED');
  }
  const days = supply({ ...o, dose_schema: o.dose_schema }).days;
  const flags = await orderFlags(c, patientId, days, o.id);
  await c.query('update rx_order set supply_days_at_order = $2 where id = $1', [o.id, days]);
  await transition(c, o.id, 'GESENDET', actor, {
    reason: change ? 'Autopilot: vom Patienten angepasst und gesendet' : 'Autopilot: vom Patienten bestätigt',
    action: 'order.submitted', ip, details: { months: change?.months ?? o.months, flags, autopilot: true }, set: { flags },
  });
  await c.query(`update reminder set done = true where patient_id = $1 and kind = 'ORDER'`, [patientId]);
  return { id: o.id as string, no: orderNo(o.no) };
}
