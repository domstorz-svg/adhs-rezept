// Tägliche Einnahme-Erinnerung (Zusatz PR 11).
// Uhrzeit wählbar (Standard 07:30), optional eine zweite Dosis. Push ohne Gesundheitsdaten («Guten Morgen ☀️ Kurz an dich denken»),
// kein Medikamentenname. In der App ein Tipp «Genommen», der Vorrat zählt mit. Nichts notiert heisst nichts: keine Schuld-Texte,
// am nächsten Tag ist der offene Punkt einfach weg. Ruhezeit 21–7 Uhr und Europe/Zurich gelten.
import { one, q, tx, type Q } from './db.js';
import { HttpError } from './http.js';
import { pushProvider, type PushProvider } from './push.js';
import { isQuiet, nextAt, outsideQuiet, zurichHour } from './reminders.js';
import { SLOT_HOURS, parseSchema, supply, zurichDate, zurichTime } from './supply.js';

export const INTAKE_TIMES = ['07:00', '07:30', '08:00', '08:30', '09:00', '10:00', '12:00', '13:00', '14:00', '17:00', '18:00', '19:00', '20:00'] as const;

/** Text immer neutral: kein Medikament, keine Menge, kein «vergessen». */
export function intakeMessage(at: Date | number) {
  const h = zurichHour(at);
  return { title: h < 11 ? 'Guten Morgen ☀️' : 'Kurz an dich denken', body: h < 11 ? 'Kurz an dich denken.' : 'Ein kurzer Blick in die App genügt.' };
}

const isoDay = (t: Date | number) => zurichDate(t).map((n) => String(n).padStart(2, '0')).join('-');
const hm = (v: string | null) => (v ? String(v).slice(0, 5) : null);

/** Einzeldosen laut Plan: [Stelle im Schema, Anzahl]. Dosis 1 = erste, Dosis 2 = zweite Einnahme des Tages. */
export function doses(schema: string | null, perDay: number): { slot: number; count: number }[] {
  return parseSchema(schema, perDay).map((count, slot) => ({ slot, count })).filter((d) => d.count > 0);
}

/** Heutiger Stand pro Dosis für die App. */
export async function today(c: Q, patientId: string, now = new Date()) {
  const p = await one(`select p.intake_enabled, p.intake_time1, p.intake_time2, m.dose_schema, m.tablets_per_day, m.pause_weekdays
    from patient p join medication m on m.patient_id = p.id where p.id = $1`, [patientId], c);
  const day = isoDay(now);
  const logs = await q(`select dose, taken from intake_log where patient_id = $1 and day = $2`, [patientId, day], c);
  const pause = (p.pause_weekdays as number[]).includes(new Date(`${day}T12:00:00Z`).getUTCDay());
  const ds = doses(p.dose_schema, p.tablets_per_day);
  const times = [hm(p.intake_time1), hm(p.intake_time2)];
  const list = ds.slice(0, 2).map((d, i) => {
    const log = logs.find((l) => l.dose === i + 1);
    return { dose: i + 1, time: times[i], state: log ? (log.taken ? 'taken' : 'skipped') : 'open' };
  }).filter((d) => d.dose === 1 || d.time);
  return { enabled: p.intake_enabled as boolean, time1: times[0], time2: times[1], secondPossible: ds.length >= 2, pauseToday: pause, doses: pause ? [] : list };
}

/** Plant die nächsten Erinnerungen (je Dosis die nächste Uhrzeit), idempotent. */
export async function planIntake(c: Q, patientId: string, now = new Date()) {
  const p = await one(`select p.intake_enabled, p.intake_time1, p.intake_time2, p.activated_at, m.pause_weekdays
    from patient p join medication m on m.patient_id = p.id where p.id = $1`, [patientId], c);
  if (!p?.activated_at) return 0;
  if (!p.intake_enabled) {
    await c.query(`update notification set cancelled_at = now(), cancel_reason = 'Erinnerung aus' where patient_id = $1 and kind = 'INTAKE' and sent_at is null and cancelled_at is null`, [patientId]);
    return 0;
  }
  let n = 0;
  for (const [dose, t] of [[1, hm(p.intake_time1)], [2, hm(p.intake_time2)]] as const) {
    if (!t) continue;
    let due = outsideQuiet(nextAt(t, now));
    // Pausentage (Plan ohne Einnahme) überspringen
    for (let i = 0; i < 7 && (p.pause_weekdays as number[]).includes(new Date(`${isoDay(due)}T12:00:00Z`).getUTCDay()); i++) due = nextAt(t, due);
    const r = await c.query(`insert into notification (patient_id, kind, stage, channel, cycle, due_at) values ($1, 'INTAKE', $2, 'PUSH', $3, $4)
      on conflict (patient_id, stage, cycle) where kind = 'INTAKE' and cancelled_at is null do nothing`, [patientId, dose, isoDay(due), due]);
    n += r.rowCount ?? 0;
  }
  return n;
}

/** Verschickt fällige Einnahme-Erinnerungen; schon notierte Dosen bekommen keine. Zählt nicht zum Tageslimit der Leiter. */
export async function sendIntake(now = new Date(), provider: PushProvider = pushProvider()) {
  if (isQuiet(now)) return 0;
  const due = await q(`select n.id, n.patient_id, n.stage, n.cycle from notification n where n.kind = 'INTAKE' and n.sent_at is null and n.cancelled_at is null and n.due_at <= $1`, [now]);
  let sent = 0;
  for (const n of due) {
    await tx(async (c) => {
      const done = await one(`select 1 from intake_log where patient_id = $1 and day = $2 and dose = $3`, [n.patient_id, n.cycle, n.stage], c);
      if (done) { await c.query(`update notification set cancelled_at = $2, cancel_reason = 'Schon notiert' where id = $1`, [n.id, now]); return; }
      const tokens = (await q(`select push_token from patient_device where patient_id = $1 and revoked_at is null and push_token is not null`, [n.patient_id], c)).map((r) => r.push_token as string);
      if (tokens.length) await provider.send(tokens.map((to) => ({ to, ...intakeMessage(now), sound: 'default' as const })));
      await c.query(`update notification set sent_at = $2 where id = $1`, [n.id, now]);
      sent++;
    });
  }
  return sent;
}

/**
 * «Genommen» oder «Heute ausgelassen». Der Vorrat zählt mit: Der Bestand wird auf jetzt neu gesetzt, so dass die Engine
 * diese Dosis nicht nochmals abzieht (früher genommen) bzw. eine ausgelassene Dosis wieder dazukommt.
 */
export async function recordIntake(c: Q, patientId: string, dose: 1 | 2, taken: boolean, now = new Date()) {
  const m = await one('select * from medication where patient_id = $1 for update', [patientId], c);
  const ds = doses(m.dose_schema, m.tablets_per_day);
  const d = ds[dose - 1];
  if (!d) throw new HttpError(400, 'Diese Dosis gibt es im Plan nicht', 'VALIDATION');
  const day = isoDay(now);
  const r = await c.query(`insert into intake_log (patient_id, day, dose, taken) values ($1,$2,$3,$4) on conflict do nothing`, [patientId, day, dose, taken]);
  if (!r.rowCount) return { already: true, tabletsLeft: supply(m, now).tabletsLeft };
  const [y, mo, dd] = zurichDate(now);
  const slotAt = (slot: number) => zurichTime(y, mo, dd, SLOT_HOURS[slot]).getTime();
  const nowT = now.getTime();
  const target = slotAt(d.slot);
  let left = supply(m, now).tabletsLeft;
  // Bis und mit dieser Dosis: alles, was die Engine erst später abziehen würde, jetzt verbuchen.
  for (const x of ds) {
    const t = slotAt(x.slot);
    if (t > nowT && t <= target && !(x.slot === d.slot && !taken)) left -= x.count;
  }
  if (!taken && target <= nowT) left += d.count; // schon als genommen gerechnet → zurück
  const countedAt = new Date(Math.max(nowT, target + 60_000));
  await c.query('update medication set tablets_on_hand = $2, counted_at = $3 where id = $1', [m.id, Math.max(0, left), countedAt]);
  await c.query(`update notification set cancelled_at = now(), cancel_reason = 'Schon notiert' where patient_id = $1 and kind = 'INTAKE' and stage = $2 and cycle = $3 and sent_at is null and cancelled_at is null`, [patientId, dose, day]);
  return { already: false, tabletsLeft: Math.max(0, left) };
}

/** Für den Job: alle aktivierten Personen mit Erinnerung. */
export async function planIntakeAll(now = new Date()) {
  const ids = await q<{ id: string }>(`select id from patient where intake_enabled and activated_at is not null and left_at is null`);
  let n = 0;
  for (const { id } of ids) n += await tx((c) => planIntake(c, id, now));
  return n;
}
