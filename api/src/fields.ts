// Alle verschlüsselten Felder an einem Ort: Kontext (bindet den Wert an Feld und Person) und Liste für die Rotation.
// Neue verschlüsselte Spalte? Hier eintragen; test/encryption.test.ts prüft, dass keine *_enc-Spalte fehlt.
import type { Q } from './db.js';
import { decrypt, encrypt, needsRekey } from './crypto.js';

export const ctx = {
  patientName: (patientId: string) => `patient.name/${patientId}`,
  birthYear: (patientId: string) => `patient.birth_year/${patientId}`,
  /** Medikament der Person: gleicher Kontext in medication und rx_order, damit Bestellungen den Wert übernehmen können. */
  medication: (patientId: string) => `medication/${patientId}`,
  checkin: (patientId: string) => `checkin/${patientId}`,
  rejectReason: (patientId: string) => `rx_order.reject_reason/${patientId}`,
  message: (patientId: string) => `message/${patientId}`,
  totp: (userId: string) => `staff_user.totp/${userId}`,
  pendingTotp: (sessionId: string) => `staff_session.totp/${sessionId}`,
  warningReason: (orderId: string) => `warning_event.reason/${orderId}`,
};

type Field = { table: string; column: string; key: string; owner: string; context: (owner: string) => string };

export const FIELDS: Field[] = [
  { table: 'patient', column: 'name_enc', key: 'id', owner: 'id', context: ctx.patientName },
  { table: 'patient', column: 'birth_year_enc', key: 'id', owner: 'id', context: ctx.birthYear },
  { table: 'medication', column: 'name_enc', key: 'id', owner: 'patient_id', context: ctx.medication },
  { table: 'rx_order', column: 'medication_name_enc', key: 'id', owner: 'patient_id', context: ctx.medication },
  { table: 'rx_order', column: 'checkin_enc', key: 'id', owner: 'patient_id', context: ctx.checkin },
  { table: 'rx_order', column: 'reject_reason_enc', key: 'id', owner: 'patient_id', context: ctx.rejectReason },
  { table: 'message', column: 'body_enc', key: 'id', owner: 'patient_id', context: ctx.message },
  { table: 'staff_user', column: 'totp_secret_enc', key: 'id', owner: 'id', context: ctx.totp },
  { table: 'staff_session', column: 'pending_totp_secret_enc', key: 'id', owner: 'id', context: ctx.pendingTotp },
  { table: 'warning_event', column: 'reason_enc', key: 'id', owner: 'order_id', context: ctx.warningReason },
];

/**
 * Verschlüsselt alle Werte neu, die nicht mit dem aktiven Schlüssel (oder noch im alten Format v1) gespeichert sind.
 * Danach kann ein alter Schlüssel aus DATA_KEYS entfernt werden. Läuft in der übergebenen Transaktion.
 */
export async function rekeyAll(c: Q, batch = 500) {
  // Nur-Anhängen-Tabellen (warning_event) erlauben in dieser Transaktion genau diese Änderung.
  await c.query(`select set_config('app.rekey', 'on', true)`);
  const counts: Record<string, number> = {};
  for (const f of FIELDS) {
    let n = 0, after: string | number | null = null;
    for (;;) {
      const rows: any[] = (await c.query(
        `select ${f.key} k, ${f.owner} o, ${f.column} v from ${f.table} where ${f.column} is not null ${after === null ? '' : `and ${f.key} > $2`} order by ${f.key} limit $1`,
        after === null ? [batch] : [batch, after])).rows;
      if (!rows.length) break;
      for (const r of rows) {
        if (!needsRekey(r.v)) continue;
        const context = f.context(String(r.o));
        await c.query(`update ${f.table} set ${f.column} = $1 where ${f.key} = $2`, [encrypt(decrypt(r.v, context), context), r.k]);
        n++;
      }
      after = rows[rows.length - 1].k;
    }
    counts[`${f.table}.${f.column}`] = n;
  }
  return counts;
}
