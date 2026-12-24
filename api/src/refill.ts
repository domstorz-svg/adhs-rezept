// Teilbezug («Nie wieder leer», offener Punkt aus Baustein 3): 3-Monats-Rezepte holt man meist Monat für Monat ab.
// Solange Bezüge offen sind, erinnert die App ans Abholen, statt eine neue Bestellung vorzubereiten.
import { audit, type Actor } from './audit.js';
import { one, type Q } from './db.js';
import { DAY, REMIND_AT_DAYS, orderNo } from './domain.js';
import { HttpError } from './http.js';
import { OPEN_STATES } from './orderState.js';
import { cancelPending } from './reminders.js';
import { supply } from './supply.js';

/** So lange nach der Freigabe gelten offene Bezüge (3 Monate). Danach gibt es ein neues Rezept. */
export const REFILL_VALID_DAYS = 92;

export type OpenRefill = { orderId: string; no: number; left: number; validUntil: string };

/** Offene Bezüge der letzten Abgabe, sofern keine andere Bestellung läuft (vorbereitete Entwürfe zählen nicht). */
export async function openRefill(c: Q, patientId: string, now: Date = new Date()): Promise<OpenRefill | null> {
  const o = await one(
    `select o.id, o.no, o.refills_left, o.decided_at from rx_order o
      where o.patient_id = $1 and o.status = 'ABGEGEBEN' and o.refills_left > 0 and o.decided_at > $2::timestamptz - ($3 || ' days')::interval
        and not exists (select 1 from rx_order x where x.patient_id = o.patient_id and x.status = any($4::order_status[]) and x.status <> 'VORBEREITET')
      order by o.decided_at desc limit 1`, [patientId, now, String(REFILL_VALID_DAYS), OPEN_STATES], c);
  return o ? { orderId: o.id, no: o.no, left: o.refills_left, validUntil: new Date(new Date(o.decided_at).getTime() + REFILL_VALID_DAYS * DAY).toISOString() } : null;
}

/** SQL: noch offene Monate einer Person (für Listen im Cockpit), auch wenn daneben schon neu bestellt ist. */
export const openRefillsSql = (patientId: string) => `coalesce((select max(rf.refills_left) from rx_order rf where rf.patient_id = ${patientId}
  and rf.status = 'ABGEGEBEN' and rf.decided_at > now() - interval '${REFILL_VALID_DAYS} days'), 0)`;

/** Bucht einen Bezug: Vorrat plus erhaltene Menge. War der Vorrat leer, beginnt ein neuer Abschnitt «gut versorgt». */
export async function dispense(c: Q, patientId: string, orderId: string, months: number) {
  const m = (await one('select * from medication where patient_id = $1 for update', [patientId], c))!;
  const s = supply(m);
  if (s.tabletsLeft === 0) {
    // Lücke: bisherigen Abschnitt (bis zum ersten leeren Tag) zur Gesamtsumme, neuer Abschnitt ab jetzt.
    const pt = (await one('select supply_ok_since from patient where id = $1', [patientId], c))!;
    const section = Math.max(0, Math.floor((new Date(s.emptyOn).getTime() - new Date(pt.supply_ok_since).getTime()) / DAY));
    await c.query('update patient set covered_days_before = covered_days_before + $2, supply_ok_since = now() where id = $1', [patientId, section]);
  }
  await c.query('update medication set tablets_on_hand = $2, counted_at = now() where id = $1', [m.id, s.tabletsLeft + Math.ceil(months * 30 * m.tablets_per_day)]);
  await c.query('insert into dispense (patient_id, order_id, months) values ($1,$2,$3)', [patientId, orderId, months]);
}

/** Nächsten Monat desselben Rezepts abgeholt. */
export async function takeRefill(c: Q, patientId: string, actor: Actor, ip?: string) {
  await c.query('select id from patient where id = $1 for update', [patientId]); // Doppeltipp: nacheinander
  const r = await openRefill(c, patientId);
  if (!r) throw new HttpError(409, 'Kein offener Bezug', 'NO_REFILL');
  const last = await one(`select 1 from dispense where order_id = $1 and at > now() - interval '12 hours'`, [r.orderId], c);
  if (last) throw new HttpError(409, 'Heute schon eingetragen.', 'ALREADY');
  await dispense(c, patientId, r.orderId, 1);
  await c.query('update rx_order set refills_left = refills_left - 1 where id = $1', [r.orderId]);
  await audit(c, actor, 'rx.refill_picked_up', 'rx_order', orderNo(r.no), { left: r.left - 1 }, ip);
  await cancelPending(c, patientId, 'Abgeholt'); // ein geplantes «Später» ist erledigt
  return { left: r.left - 1 };
}

export const refillDue = (supplyDays: number) => supplyDays <= REMIND_AT_DAYS;
