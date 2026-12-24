// Löschkonzept (docs/recht/LOESCHKONZEPT.md): Fristen und nächtlicher Lösch-Job.
// Betriebsdaten verschwinden nach 90 Tagen, alles zu einer Person 2 Jahre nach ihrem Austritt. Das Protokoll bleibt (nur Patientennummer).
// Endgültiges Löschen läuft nur, wenn die Praxis die Fristen bestätigt und RETENTION_PURGE=true setzt.
import { audit, type Actor } from './audit.js';
import { q, tx, type Q } from './db.js';
import { config } from './config.js';
import { zurichHour } from './reminders.js';

export const OPERATIONAL_DAYS = 90;
export const AFTER_LEAVE_MONTHS = 24;
/** Nächtliches Fenster in Schweizer Zeit. */
const NIGHT = [2, 3, 4];
const SYSTEM: Actor = { type: 'SYSTEM', label: 'Löschkonzept' };

/** Alles zu einer Person löschen. Muss in einer Transaktion laufen. */
export async function purgePatient(c: Q, id: string) {
  await c.query(`select set_config('app.purge', 'on', true)`);
  const orders = 'select id from rx_order where patient_id = $1';
  await c.query(`delete from warning_event where order_id in (${orders})`, [id]);
  await c.query(`delete from order_event where order_id in (${orders})`, [id]);
  await c.query('delete from dispense where patient_id = $1', [id]);
  await c.query('delete from rx_order where patient_id = $1', [id]);
  await c.query('update appointment_slot set patient_id = null, booked_at = null where patient_id = $1', [id]);
  // Medikament, Geräte, Sitzungen, Nachrichten, Erinnerungen, Einnahmen, Anrufe: on delete cascade.
  await c.query('delete from patient where id = $1', [id]);
  await c.query(`select set_config('app.purge', 'off', true)`);
}

export async function purgeOperational(c: Q, now = new Date()) {
  const del = async (sql: string) => (await c.query(sql, [now, String(OPERATIONAL_DAYS)])).rowCount ?? 0;
  const old = `< $1::timestamptz - ($2 || ' days')::interval`;
  return {
    intake: await del(`delete from intake_log where day ${old}`),
    notifications: await del(`delete from notification where coalesce(sent_at, cancelled_at) ${old}`),
    reminders: await del(`delete from reminder where done and remind_at ${old}`),
    sessions: await del(`delete from patient_session where expires_at ${old}`),
  };
}

export async function purgeLeft(now = new Date()) {
  const rows = await q<{ id: string; ref: string }>(
    `select id, ref from patient where left_at < $1::timestamptz - ($2 || ' months')::interval order by left_at limit 200`, [now, String(AFTER_LEAVE_MONTHS)]);
  for (const p of rows) {
    await tx(async (c) => {
      await purgePatient(c, p.id);
      await audit(c, SYSTEM, 'patient.purged', 'patient', p.ref, { afterMonths: AFTER_LEAVE_MONTHS });
    });
  }
  return rows.length;
}

/** Im Takt aufgerufen; arbeitet nur nachts und nur mit ausdrücklicher Einstellung. Mehrfache Läufe schaden nicht. */
export async function runRetention(now = new Date(), enabled = config.retentionPurge) {
  if (!enabled || !NIGHT.includes(zurichHour(now))) return null;
  const operational = await tx((c) => purgeOperational(c, now));
  return { ...operational, patients: await purgeLeft(now) };
}
