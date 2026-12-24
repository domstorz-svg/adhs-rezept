// Gemeinsame Hilfen der Cockpit-Routen: Rollen, Sichtbarkeit nach Standort, Anmelde-Sperre, Entschlüsselung.
import type { FastifyRequest } from 'fastify';
import { openRefillsSql } from '../../refill.js';
import { hash as argonHash } from '@node-rs/argon2';
import { randomInt } from 'node:crypto';
import { config } from '../../config.js';
import { one, q } from '../../db.js';
import { decrypt, encrypt, newToken, sha256 } from '../../crypto.js';
import { ctx } from '../../fields.js';
import { type Actor } from '../../audit.js';
import { HttpError } from '../../http.js';
import { type Role, type StaffUser } from '../../staffAuth.js';
import { supply } from '../../supply.js';


export const actorOf = (req: FastifyRequest): Actor => ({ type: 'STAFF', id: req.staff!.id, label: `${req.staff!.display_name} (${roleLabel[req.staff!.role]})` });
export const roleLabel: Record<Role, string> = { ARZT: 'Ärztin/Arzt', MPA: 'MPA', LEITUNG: 'Praxisleitung', ADMIN: 'Admin' };

// Gleiche Rechenzeit auch bei unbekannter E-Mail (kein Ausspähen gültiger Konten).
export let dummyHash: Promise<string> | undefined;
export const getDummyHash = () => (dummyHash ??= hashPassword(newToken()));

// Aktivierungscode ohne verwechselbare Zeichen (kein 0/O, 1/I/L).
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function newActivationCode() {
  const s = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}
export const normCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, '');

export const name = (enc: string, patientId: string) => decrypt(enc, ctx.patientName(patientId));
export const med = (enc: string, patientId: string) => decrypt(enc, ctx.medication(patientId));
export const born = (enc: string, patientId: string) => Number(decrypt(enc, ctx.birthYear(patientId)));

export async function orderForDecision(c: any, id: string, u: StaffUser) {
  // Ausserhalb des eigenen Bereichs: 404 (verrät nicht, dass es die Bestellung gibt).
  const o = await one(`select o.*, p.doctor_id, p.name_enc from rx_order o join patient p on p.id = o.patient_id where o.id = $1 and ${inScope(2)} for update of o`, [id, ...scopeParams(u)], c);
  if (!o) throw new HttpError(404, 'Bestellung nicht gefunden');
  if (o.doctor_id !== u.id) throw new HttpError(403, 'Nur die verschreibende Ärztin kann entscheiden', 'NOT_PRESCRIBER');
  // Ob der Status die Entscheidung zulässt, prüft die Zustandsmaschine (transition).
  return o;
}

export async function sendPracticeMessage(c: any, patientId: string, staffId: string | null, body: string) {
  await c.query('insert into message (patient_id, from_patient, staff_id, body_enc) values ($1, false, $2, $3)', [patientId, staffId, encrypt(body, ctx.message(patientId))]);
}

// ---------------- Sichtbarkeit nach Standort ----------------
// Ärztin: eigene Patienten (auch an anderen Standorten) + ihre Standorte. MPA: ihre Standorte. Admin, Leitung: alle (im Rahmen der Rolle).
export const scopeParams = (u: StaffUser) => [u.site_ids, u.role === 'ARZT' ? u.id : null];
/** SQL-Bedingung; belegt die Parameter $a (Standorte) und $a+1 (Ärztin). */
export const inScope = (a: number, p = 'p') => `($${a}::uuid[] is null or ${p}.site_id = any($${a}::uuid[]) or ${p}.doctor_id = $${a + 1}::uuid)`;
/** Patient im eigenen Bereich, sonst 404 (verrät nicht, dass es ihn gibt). */
export async function patientInScope(c: any, id: string, u: StaffUser) {
  const p = await one(`select p.* from patient p where p.id = $1 and ${inScope(2)}`, [id, ...scopeParams(u)], c);
  if (!p) throw new HttpError(404, 'Nicht gefunden');
  return p;
}

// Protokoll-Einträge, deren Details der Admin sehen darf (Technik, Konten, Geräte). Alles andere ist fachlich.
export const ADMIN_AUDIT_DETAILS = /^(auth\.|user\.|demo\.|patient\.(device|devices|activation))/;

// ---------------- Anmelde-Sperre ----------------
export const LOCKED_MSG = `Zu viele Fehlversuche. Bitte in ${config.lockMinutes} Minuten erneut versuchen.`;
export const throttleKeys = (email: string, ip: string) => ({ local: `ei:${sha256(email)}:${ip}`, global: `e:${sha256(email)}` });

/** Zählt einen Fehlversuch im aktuellen Fenster; true, wenn damit gesperrt. */
export async function bump(c: any, key: string, limit: number): Promise<boolean> {
  const r = await one(
    `insert into login_throttle (key, failures, window_start) values ($1, 1, now())
     on conflict (key) do update set
       failures = case when login_throttle.window_start < now() - ($2 || ' minutes')::interval then 1 else login_throttle.failures + 1 end,
       window_start = case when login_throttle.window_start < now() - ($2 || ' minutes')::interval then now() else login_throttle.window_start end
     returning failures`, [key, String(config.lockMinutes)], c);
  if (r.failures < limit) return false;
  await c.query(`update login_throttle set locked_until = now() + ($2 || ' minutes')::interval where key = $1`, [key, String(config.lockMinutes)]);
  return true;
}

/** Gesperrt, wenn diese IP für diese E-Mail gesperrt ist, oder global gesperrt und die IP nie erfolgreich angemeldet war. */
export async function isLocked(keys: { local: string; global: string }, userId: string | null, ip: string): Promise<boolean> {
  const rows = await q('select key from login_throttle where key = any($1) and locked_until > now()', [[keys.local, keys.global]]);
  if (rows.some((r) => r.key === keys.local)) return true;
  if (!rows.length) return false;
  if (!userId) return true;
  const known = await one(`select 1 from staff_session where user_id = $1 and stage = 'FULL' and ip = $2 and created_at > now() - interval '30 days' limit 1`, [userId, ip]);
  return !known;
}

// «Droht Lücke»: Vorrat ≤ 2 Tage, keine laufende Bestellung (Stufe 5 der Erinnerungs-Leiter). Mensch vor Maschine.
export async function gaps(u: StaffUser) {
  const rows = await q(
    `select p.id, p.ref, p.name_enc, s.name site, d.display_name doctor, p.activated_at, m.tablets_on_hand, m.tablets_per_day, m.counted_at, m.dose_schema, m.pause_weekdays,
            ${openRefillsSql('p.id')} open_refills,
            (select max(g.at) from gap_call g where g.patient_id = p.id) last_call,
            (select g.outcome from gap_call g where g.patient_id = p.id order by g.at desc limit 1) last_outcome,
            exists (select 1 from rx_order o where o.patient_id = p.id and o.status in ('GESENDET','KONTROLLE') and o.flags ? 'NOTFALL') emergency
       from patient p join medication m on m.patient_id = p.id join site s on s.id = p.site_id join staff_user d on d.id = p.doctor_id
      where p.left_at is null and ${inScope(1)} and (not exists (select 1 from rx_order o where o.patient_id = p.id
            and o.status in ('GESENDET','KONTROLLE','FREIGEGEBEN','GEDRUCKT','UNTERSCHRIEBEN','VERSENDET','EINGETROFFEN'))
         or exists (select 1 from rx_order o where o.patient_id = p.id and o.status in ('GESENDET','KONTROLLE') and o.flags ? 'NOTFALL'))`, scopeParams(u));
  // Notfall-Knopf zuerst (Rückruf am gleichen Tag), dann nach Vorrat.
  return rows.map((p) => ({ p, s: supply(p) })).filter(({ p, s }) => p.emergency || s.days <= 2).sort((a, b) => Number(b.p.emergency) - Number(a.p.emergency) || a.s.days - b.s.days)
    .map(({ p, s }) => ({ patientId: p.id, ref: p.ref, name: name(p.name_enc, p.id), site: p.site, doctor: p.doctor, supplyDays: s.days, until: s.until, app: !!p.activated_at, emergency: p.emergency, openRefills: p.open_refills, lastCall: p.last_call, lastOutcome: p.last_outcome }));
}

export const hashPassword = (pw: string) => argonHash(pw, { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 });
