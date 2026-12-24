// Erinnerungs-Leiter («Nie wieder leer», Kern 3 / Baustein 3).
// Stufen nach Tagen bis zum leeren Vorrat, an Alltags-Ankern statt fester Uhrzeit, in Schweizer Zeit.
// Höchstens eine Erinnerung pro Tag, nie zwischen 21 und 7 Uhr, Ende sobald bestellt ist. Push immer ohne Inhalt.
import { audit } from './audit.js';
import { one, q, tx, type Q } from './db.js';
import { NEUTRAL, pushProvider, type PushProvider } from './push.js';
import { supply, zurichDate, zurichTime } from './supply.js';

export type Anchor = 'wake' | 'home' | 'now';
export type Channel = 'PUSH' | 'BADGE' | 'PRAXIS';
/** Stufe 4 (Vertrauensperson) folgt mit Horizont 2. */
export const LADDER: { stage: number; days: number; anchor: Anchor; channel: Channel; what: string }[] = [
  { stage: 1, days: 10, anchor: 'wake', channel: 'PUSH', what: 'Push am Morgen-Anker' },
  { stage: 2, days: 7, anchor: 'wake', channel: 'BADGE', what: 'Zahl auf dem App-Symbol, ohne Text' },
  { stage: 3, days: 5, anchor: 'home', channel: 'PUSH', what: 'zweiter Push zu einer anderen Tageszeit' },
  { stage: 5, days: 2, anchor: 'now', channel: 'PRAXIS', what: 'MPA sieht «Droht Lücke» und ruft an' },
];
export const QUIET_FROM = 21;
export const QUIET_UNTIL = 7;

const hourFmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Zurich', hour: '2-digit', hourCycle: 'h23' });
export const zurichHour = (t: Date | number) => Number(hourFmt.format(new Date(t)));
export const isQuiet = (t: Date | number) => { const h = zurichHour(t); return h >= QUIET_FROM || h < QUIET_UNTIL; };
const isoDate = (t: Date | number) => zurichDate(t).map((n) => String(n).padStart(2, '0')).join('-');

/** Nächster Zeitpunkt für eine Ortszeit «HH:MM» (heute, falls noch nicht vorbei, sonst morgen). */
export function nextAt(hhmm: string, now: Date | number, minDaysAhead = 0): Date {
  const [h, m] = hhmm.split(':').map(Number);
  const [y, mo, d] = zurichDate(now);
  for (let add = minDaysAhead; add < minDaysAhead + 3; add++) {
    const day = new Date(Date.UTC(y, mo - 1, d + add));
    const t = zurichTime(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), h, m);
    if (t.getTime() > new Date(now).getTime()) return t;
  }
  throw new Error('unerreichbar');
}
/** Ausserhalb der Ruhezeit: sonst nächster Morgen 07:00. */
export function outsideQuiet(t: Date): Date {
  return isQuiet(t) ? nextAt(`${String(QUIET_UNTIL).padStart(2, '0')}:00`, t) : t;
}

const hm = (v: string) => String(v).slice(0, 5);

/** Plant die Stufen für eine Person (idempotent). Beendet die Leiter, sobald bestellt ist. */
export async function planFor(c: Q, patientId: string, now: Date = new Date()) {
  const p = await one(
    `select p.id, p.anchor_wake, p.anchor_home, p.activated_at, m.tablets_on_hand, m.tablets_per_day, m.counted_at, m.dose_schema, m.pause_weekdays
       from patient p join medication m on m.patient_id = p.id where p.id = $1`, [patientId], c);
  if (!p || !p.activated_at) return 0;
  const ordered = await one(`select 1 from rx_order where patient_id = $1 and status in ('GESENDET','KONTROLLE','FREIGEGEBEN','GEDRUCKT','UNTERSCHRIEBEN','VERSENDET','EINGETROFFEN')`, [patientId], c);
  if (ordered) { await cancelPending(c, patientId, 'Bestellt'); return 0; }
  const s = supply(p, now);
  const cycle = isoDate(new Date(s.emptyOn));
  await c.query(`update notification set cancelled_at = now(), cancel_reason = 'Vorrat geändert'
    where patient_id = $1 and kind = 'LADDER' and sent_at is null and cancelled_at is null and cycle <> $2`, [patientId, cycle]);
  let created = 0;
  // Schon gesendet oder von einer höheren Stufe überholt: nicht nochmals.
  const done = await q<{ stage: number }>(`select stage from notification where patient_id = $1 and kind = 'LADDER' and cycle = $2
    and (cancelled_at is null or cancel_reason = 'überholt')`, [patientId, cycle], c);
  const maxSent = Math.max(0, ...(await q<{ stage: number }>(`select stage from notification where patient_id = $1 and kind = 'LADDER' and cycle = $2 and sent_at is not null`, [patientId, cycle], c)).map((r) => r.stage));
  for (const st of LADDER) {
    if (s.days > st.days || done.some((d) => d.stage === st.stage) || st.stage < maxSent) continue;
    const due = st.anchor === 'now' ? now : outsideQuiet(nextAt(hm(st.anchor === 'wake' ? p.anchor_wake : p.anchor_home), now));
    const r = await c.query(
      `insert into notification (patient_id, kind, stage, channel, cycle, due_at) values ($1, 'LADDER', $2, $3, $4, $5)
       on conflict (patient_id, stage, cycle) where kind = 'LADDER' and cancelled_at is null do nothing`, [patientId, st.stage, st.channel, cycle, due]);
    created += r.rowCount ?? 0;
  }
  return created;
}

export async function cancelPending(c: Q, patientId: string, reason: string) {
  await c.query(`update notification set cancelled_at = now(), cancel_reason = $2
    where patient_id = $1 and kind in ('LADDER','SNOOZE') and sent_at is null and cancelled_at is null`, [patientId, reason]);
  await c.query(`update reminder set done = true where patient_id = $1 and kind = 'ORDER' and not done`, [patientId]);
}

/** «Später» mit konkretem Anker (G6). */
export const SNOOZE = ['today18', 'tomorrow_wake', 'at_home'] as const;
export type Snooze = (typeof SNOOZE)[number];
export async function snooze(c: Q, patientId: string, preset: Snooze, now: Date = new Date()) {
  const p = await one('select anchor_wake, anchor_home from patient where id = $1', [patientId], c);
  const at = preset === 'today18' ? nextAt('18:00', now) : preset === 'tomorrow_wake' ? nextAt(hm(p.anchor_wake), now, 1) : nextAt(hm(p.anchor_home), now);
  const due = outsideQuiet(at);
  await c.query(`update notification set cancelled_at = now(), cancel_reason = 'Neues «Später»' where patient_id = $1 and kind = 'SNOOZE' and sent_at is null and cancelled_at is null`, [patientId]);
  await c.query(`update reminder set done = true where patient_id = $1 and kind = 'ORDER' and not done`, [patientId]);
  await c.query(`insert into reminder (patient_id, remind_at, kind, anchor) values ($1, $2, 'ORDER', $3)`, [patientId, due, preset]);
  await c.query(`insert into notification (patient_id, kind, channel, due_at) values ($1, 'SNOOZE', 'PUSH', $2)`, [patientId, due]);
  return due;
}

/** Statuswechsel, der eine Handlung verlangt oder Sorgen nimmt: neutraler Push (Ruhezeit gilt, zählt nicht zum Tageslimit). */
export async function notifyStatus(c: Q, patientId: string, now: Date = new Date()) {
  await c.query(`insert into notification (patient_id, kind, channel, due_at) values ($1, 'STATUS', 'PUSH', $2)`, [patientId, outsideQuiet(now)]);
}

/** Verschickt fällige Mitteilungen. Liefert die Anzahl gesendeter Pushs. */
export async function sendDue(now: Date = new Date(), provider: PushProvider = pushProvider()) {
  if (isQuiet(now)) return 0;
  const patients = await q<{ patient_id: string }>(
    `select distinct patient_id from notification where kind <> 'INTAKE' and sent_at is null and cancelled_at is null and due_at <= $1`, [now]);
  let pushes = 0;
  for (const { patient_id } of patients) {
    pushes += await tx(async (c) => {
      await c.query('select id from patient where id = $1 for update', [patient_id]);
      // Einnahme-Erinnerungen haben einen eigenen Sender (intake.ts) und zählen nicht zum Tageslimit der Leiter.
      const due = await q(`select * from notification where patient_id = $1 and kind <> 'INTAKE' and sent_at is null and cancelled_at is null and due_at <= $2 order by due_at, id`, [patient_id, now], c);
      const ordered = await one(`select 1 from rx_order where patient_id = $1 and status in ('GESENDET','KONTROLLE','FREIGEGEBEN','GEDRUCKT','UNTERSCHRIEBEN','VERSENDET','EINGETROFFEN')`, [patient_id], c);
      const tokens = (await q(`select push_token from patient_device where patient_id = $1 and revoked_at is null and push_token is not null`, [patient_id], c)).map((r) => r.push_token as string);
      const mark = (id: number) => c.query('update notification set sent_at = $2 where id = $1', [id, now]);
      let sent = 0;
      const push = async (badge?: number, silent = false) => {
        if (tokens.length) await provider.send(tokens.map((to) => (silent ? { to, badge } : { to, ...NEUTRAL, badge, sound: 'default' as const })));
        sent++;
      };
      for (const n of due.filter((n) => n.kind === 'STATUS')) { await push(1); await mark(n.id); }
      if (ordered) {
        await cancelPending(c, patient_id, 'Bestellt');
      } else {
        for (const n of due.filter((n) => n.channel === 'PRAXIS')) await mark(n.id); // Stufe 5: Cockpit, kein Push
        const reminders = due.filter((n) => n.kind !== 'STATUS' && n.channel !== 'PRAXIS');
        const today = isoDate(now);
        const sentToday = (await q(`select sent_at from notification where patient_id = $1 and kind in ('LADDER','SNOOZE') and channel <> 'PRAXIS' and sent_at is not null and sent_at > $2::timestamptz - interval '26 hours'`, [patient_id, now], c))
          .some((r) => isoDate(r.sent_at) === today);
        const futureSnooze = await one(`select 1 from notification where patient_id = $1 and kind = 'SNOOZE' and sent_at is null and cancelled_at is null and due_at > $2`, [patient_id, now], c);
        const snoozeDue = reminders.find((n) => n.kind === 'SNOOZE');
        const ladder = reminders.filter((n) => n.kind === 'LADDER').sort((a, b) => b.stage - a.stage);
        if (!sentToday && (snoozeDue || (ladder.length && !futureSnooze))) {
          const pick = snoozeDue ?? ladder[0];
          await push(pick.channel === 'BADGE' ? 1 : undefined, pick.channel === 'BADGE');
          await mark(pick.id);
          // Ältere, überholte Stufen dieses Zyklus nicht mehr nachholen.
          for (const n of ladder.filter((n) => n.id !== pick.id && (pick.kind === 'SNOOZE' || n.stage < pick.stage))) {
            await c.query(`update notification set cancelled_at = $2, cancel_reason = 'überholt' where id = $1`, [n.id, now]);
          }
          await audit(c, { type: 'SYSTEM', label: 'Erinnerung' }, 'push.sent', 'patient', null, { kind: pick.kind, stage: pick.stage, devices: tokens.length });
        }
      }
      return sent;
    });
  }
  return pushes;
}

/** Plant für alle aktivierten Personen (Job). */
export async function planAll(now: Date = new Date()) {
  const ids = await q<{ id: string }>(`select id from patient where activated_at is not null and left_at is null`);
  let n = 0;
  for (const { id } of ids) n += await tx((c) => planFor(c, id, now));
  return n;
}
