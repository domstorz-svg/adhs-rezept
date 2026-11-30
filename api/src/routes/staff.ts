import type { FastifyInstance, FastifyRequest } from 'fastify';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import QRCode from 'qrcode';
import { randomInt, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { config } from '../config.js';
import { one, pool, q, tx } from '../db.js';
import { decJson, decrypt, encJson, encrypt, matchTotp, newToken, newTotpSecret, sha256, totpAt, totpUri } from '../crypto.js';
import { ctx } from '../fields.js';
import { audit, verifyChain, type Actor } from '../audit.js';
import { HttpError, parse } from '../http.js';
import { allow, COOKIE, loadSession, requireStaff, setSessionCookie, type Role, type StaffUser } from '../staffAuth.js';
import { CHECKIN_OK, controlDue, daysSince, orderNo, supplyDays } from '../domain.js';
import { OPEN_STATES, SHIPPING_STATES, transition } from '../orderState.js';
import { supply } from '../supply.js';
import { LANE_ORDER, triage } from '../triage.js';
import { RULES, RULESET_VERSION, evaluate, type Warning } from '../rules/index.js';
import { renderBatch } from '../printBatch.js';
import { kpis } from '../kpi.js';

const actorOf = (req: FastifyRequest): Actor => ({ type: 'STAFF', id: req.staff!.id, label: `${req.staff!.display_name} (${roleLabel[req.staff!.role]})` });
export const roleLabel: Record<Role, string> = { ARZT: 'Ärztin/Arzt', MPA: 'MPA', LEITUNG: 'Praxisleitung', ADMIN: 'Admin' };

// Gleiche Rechenzeit auch bei unbekannter E-Mail (kein Ausspähen gültiger Konten).
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hashPassword(newToken()));

// Aktivierungscode ohne verwechselbare Zeichen (kein 0/O, 1/I/L).
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function newActivationCode() {
  const s = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}
export const normCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, '');

const name = (enc: string, patientId: string) => decrypt(enc, ctx.patientName(patientId));
const med = (enc: string, patientId: string) => decrypt(enc, ctx.medication(patientId));
const born = (enc: string, patientId: string) => Number(decrypt(enc, ctx.birthYear(patientId)));

async function orderForDecision(c: any, id: string, u: StaffUser) {
  // Ausserhalb des eigenen Bereichs: 404 (verrät nicht, dass es die Bestellung gibt).
  const o = await one(`select o.*, p.doctor_id, p.name_enc from rx_order o join patient p on p.id = o.patient_id where o.id = $1 and ${inScope(2)} for update of o`, [id, ...scopeParams(u)], c);
  if (!o) throw new HttpError(404, 'Bestellung nicht gefunden');
  if (o.doctor_id !== u.id) throw new HttpError(403, 'Nur die verschreibende Ärztin kann entscheiden', 'NOT_PRESCRIBER');
  // Ob der Status die Entscheidung zulässt, prüft die Zustandsmaschine (transition).
  return o;
}

async function sendPracticeMessage(c: any, patientId: string, staffId: string | null, body: string) {
  await c.query('insert into message (patient_id, from_patient, staff_id, body_enc) values ($1, false, $2, $3)', [patientId, staffId, encrypt(body, ctx.message(patientId))]);
}

// ---------------- Sichtbarkeit nach Standort ----------------
// Ärztin: eigene Patienten (auch an anderen Standorten) + ihre Standorte. MPA: ihre Standorte. Admin, Leitung: alle (im Rahmen der Rolle).
const scopeParams = (u: StaffUser) => [u.site_ids, u.role === 'ARZT' ? u.id : null];
/** SQL-Bedingung; belegt die Parameter $a (Standorte) und $a+1 (Ärztin). */
const inScope = (a: number, p = 'p') => `($${a}::uuid[] is null or ${p}.site_id = any($${a}::uuid[]) or ${p}.doctor_id = $${a + 1}::uuid)`;
/** Patient im eigenen Bereich, sonst 404 (verrät nicht, dass es ihn gibt). */
async function patientInScope(c: any, id: string, u: StaffUser) {
  const p = await one(`select p.* from patient p where p.id = $1 and ${inScope(2)}`, [id, ...scopeParams(u)], c);
  if (!p) throw new HttpError(404, 'Nicht gefunden');
  return p;
}

// Protokoll-Einträge, deren Details der Admin sehen darf (Technik, Konten, Geräte). Alles andere ist fachlich.
const ADMIN_AUDIT_DETAILS = /^(auth\.|user\.|demo\.|patient\.(device|devices|activation))/;

// ---------------- Anmelde-Sperre ----------------
const LOCKED_MSG = `Zu viele Fehlversuche. Bitte in ${config.lockMinutes} Minuten erneut versuchen.`;
const throttleKeys = (email: string, ip: string) => ({ local: `ei:${sha256(email)}:${ip}`, global: `e:${sha256(email)}` });

/** Zählt einen Fehlversuch im aktuellen Fenster; true, wenn damit gesperrt. */
async function bump(c: any, key: string, limit: number): Promise<boolean> {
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
async function isLocked(keys: { local: string; global: string }, userId: string | null, ip: string): Promise<boolean> {
  const rows = await q('select key from login_throttle where key = any($1) and locked_until > now()', [[keys.local, keys.global]]);
  if (rows.some((r) => r.key === keys.local)) return true;
  if (!rows.length) return false;
  if (!userId) return true;
  const known = await one(`select 1 from staff_session where user_id = $1 and stage = 'FULL' and ip = $2 and created_at > now() - interval '30 days' limit 1`, [userId, ip]);
  return !known;
}

export async function staffRoutes(app: FastifyInstance) {
  // ---------------- Anmeldung ----------------
  app.post('/api/staff/auth/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = parse(z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200) }), req.body);
    const email = body.email.toLowerCase().trim();
    const u = await one('select * from staff_user where email = $1 and active', [email]);
    const keys = throttleKeys(email, req.ip);
    // Gleiche Antwort für existierende und unbekannte Konten.
    if (await isLocked(keys, u?.id ?? null, req.ip)) throw new HttpError(423, LOCKED_MSG, 'LOCKED');
    const ok = await argonVerify(u?.password_hash ?? (await getDummyHash()), body.password).catch(() => false);
    if (!u || !ok) {
      await tx(async (c) => {
        const local = await bump(c, keys.local, config.maxLoginFailures);
        const global = await bump(c, keys.global, config.maxLoginFailuresGlobal);
        await audit(c, { type: 'SYSTEM', label: 'Anmeldung' }, local || global ? 'auth.account_locked' : 'auth.login_failed', u ? 'staff_user' : null, u?.id ?? null, { email, scope: global ? 'global' : local ? 'ip' : undefined }, req.ip);
      });
      throw new HttpError(401, 'E-Mail oder Passwort falsch', 'BAD_CREDENTIALS');
    }
    const token = newToken();
    await tx(async (c) => {
      await c.query('delete from login_throttle where key = $1', [keys.local]);
      await c.query(`insert into staff_session (user_id, token_hash, stage, expires_at, ip, user_agent) values ($1,$2,'MFA', now() + interval '10 minutes', $3, $4)`, [u.id, sha256(token), req.ip, String(req.headers['user-agent'] ?? '').slice(0, 300)]);
      await audit(c, { type: 'STAFF', id: u.id, label: u.display_name }, 'auth.password_ok', 'staff_user', u.id, {}, req.ip);
    });
    setSessionCookie(reply, token);
    return { next: u.totp_enabled ? 'MFA' : 'MFA_SETUP', name: u.display_name };
  });

  app.post('/api/staff/auth/mfa/setup', async (req) => {
    const s = await loadSession(req, 'MFA');
    const u = await one('select * from staff_user where id = $1', [s.user_id]);
    if (u.totp_enabled) throw new HttpError(400, 'Zwei-Faktor ist bereits eingerichtet');
    const secret = newTotpSecret();
    await pool.query('update staff_session set pending_totp_secret_enc = $1 where id = $2', [encrypt(secret, ctx.pendingTotp(s.id)), s.id]);
    const uri = totpUri(secret, u.email);
    return { secret, uri, qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) };
  });

  app.post('/api/staff/auth/mfa/verify', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { code } = parse(z.object({ code: z.string().regex(/^\d{6}$/) }), req.body);
    const s = await loadSession(req, 'MFA');
    const u = await one('select * from staff_user where id = $1', [s.user_id]);
    const secret = u.totp_enabled ? decrypt(u.totp_secret_enc, ctx.totp(u.id)) : s.pending_totp_secret_enc ? decrypt(s.pending_totp_secret_enc, ctx.pendingTotp(s.id)) : null;
    if (!secret) throw new HttpError(400, 'Zuerst Zwei-Faktor einrichten');
    const counter = matchTotp(secret, code);
    // Ein Code gilt nur einmal: das Fenster muss neuer sein als das zuletzt akzeptierte (atomar, auch bei parallelen Anfragen).
    const fresh = counter !== null && !!(await one('update staff_user set totp_last_counter = $2 where id = $1 and (totp_last_counter is null or totp_last_counter < $2) returning id', [u.id, counter]));
    if (!fresh) {
      const r = await one('update staff_session set mfa_attempts = mfa_attempts + 1, revoked_at = case when mfa_attempts + 1 >= 5 then now() end where id = $1 returning revoked_at', [s.id]);
      await tx((c) => audit(c, { type: 'STAFF', id: u.id, label: u.display_name }, counter === null ? 'auth.mfa_failed' : 'auth.mfa_replay', 'staff_user', u.id, {}, req.ip));
      throw new HttpError(401, r.revoked_at ? 'Zu viele Versuche. Bitte neu anmelden.' : counter === null ? 'Code stimmt nicht' : 'Dieser Code wurde schon verwendet. Bitte den nächsten abwarten.', 'BAD_CODE');
    }
    // Neue Sitzungs-ID nach erfolgreicher 2FA (Schutz vor Session Fixation).
    const token = newToken();
    await tx(async (c) => {
      await c.query('update staff_session set revoked_at = now() where id = $1', [s.id]);
      if (!u.totp_enabled) {
        await c.query('update staff_user set totp_secret_enc = $1, totp_enabled = true where id = $2', [encrypt(secret, ctx.totp(u.id)), u.id]);
        await audit(c, { type: 'STAFF', id: u.id, label: u.display_name }, 'auth.mfa_enrolled', 'staff_user', u.id, {}, req.ip);
      }
      await c.query(`insert into staff_session (user_id, token_hash, stage, expires_at, ip, user_agent) values ($1,$2,'FULL', now() + ($3 || ' hours')::interval, $4, $5)`, [u.id, sha256(token), String(config.staffMaxHours), req.ip, String(req.headers['user-agent'] ?? '').slice(0, 300)]);
      await audit(c, { type: 'STAFF', id: u.id, label: u.display_name }, 'auth.login', 'staff_user', u.id, {}, req.ip);
    });
    setSessionCookie(reply, token);
    return { ok: true };
  });

  // Nur im Demo-Modus: zeigt den aktuellen 2FA-Code, damit Testpersonen ohne Authenticator-App durchkommen.
  app.get('/api/staff/auth/demo-code', async (req) => {
    if (!config.demoMode) throw new HttpError(404, 'Nicht verfügbar');
    const s = await loadSession(req, 'MFA');
    const u = await one('select * from staff_user where id = $1', [s.user_id]);
    const secret = u.totp_enabled ? decrypt(u.totp_secret_enc, ctx.totp(u.id)) : s.pending_totp_secret_enc ? decrypt(s.pending_totp_secret_enc, ctx.pendingTotp(s.id)) : null;
    if (!secret) throw new HttpError(400, 'Zuerst Zwei-Faktor einrichten');
    // Nächster noch nicht verwendeter Code innerhalb des gültigen Fensters.
    const now = Math.floor(Date.now() / 30000);
    const next = Math.max(now, (u.totp_last_counter ?? -Infinity) + 1);
    if (next > now + 1) throw new HttpError(409, 'Bitte 30 Sekunden warten und nochmals versuchen.', 'WAIT');
    return { code: totpAt(secret, next) };
  });

  app.get('/api/staff/auth/me', async (req) => {
    await requireStaff(req);
    return { ...req.staff, roleLabel: roleLabel[req.staff!.role], demoMode: config.demoMode, idleMinutes: config.staffIdleMinutes };
  });

  app.post('/api/staff/auth/logout', async (req, reply) => {
    const token = req.cookies[COOKIE];
    if (token) {
      const s = await one('update staff_session set revoked_at = now() where token_hash = $1 and revoked_at is null returning user_id', [sha256(token)]);
      if (s) await tx((c) => audit(c, { type: 'STAFF', id: s.user_id, label: 'Abmeldung' }, 'auth.logout', 'staff_user', s.user_id, {}, req.ip));
    }
    reply.clearCookie(COOKIE, { path: '/api/staff' });
    return { ok: true };
  });

  app.get('/api/staff/demo-accounts', async () => {
    if (!config.demoMode) throw new HttpError(404, 'Nicht verfügbar');
    return q(`select email, display_name, role from staff_user where active order by case role when 'ARZT' then 1 when 'MPA' then 2 when 'LEITUNG' then 3 else 4 end, email`);
  });

  // ---------------- ab hier: angemeldet mit 2FA ----------------
  app.register(async (r) => {
    r.addHook('preHandler', requireStaff);

    r.get('/api/staff/overview', async (req) => {
      const u = req.staff!;
      const sc = scopeParams(u);
      const [f] = await q(`select count(*)::int n from rx_order o join patient p on p.id = o.patient_id where o.status = 'GESENDET' and ($1::uuid is null or p.doctor_id = $1) and ${inScope(2)}`, [u.role === 'ARZT' ? u.id : null, ...sc]);
      const [v] = await q(`select count(*)::int n from rx_order o join patient p on p.id = o.patient_id where o.status = any($3::order_status[]) and ${inScope(1)}`, [...sc, SHIPPING_STATES]);
      const pts = await q(`select p.last_control_at from patient p where ($1::uuid is null or p.doctor_id = $1) and ${inScope(2)}`, [u.role === 'ARZT' ? u.id : null, ...sc]);
      const [m] = await q(`select count(*)::int n from message m join patient p on p.id = m.patient_id where m.from_patient and m.read_at is null and ${inScope(1)}`, sc);
      const luecke = u.role === 'ARZT' || u.role === 'MPA' ? (await gaps(u)).length : 0;
      return { freigabe: f.n, versand: v.n, recall: pts.filter((p) => controlDue(p.last_control_at)).length, nachrichten: m.n, luecke };
    });

    // ---- Freigaben ----
    /** Offene Bestellungen mit Spur und Gründen. Mit onlyId: nur diese (für die Spur zum Zeitpunkt der Entscheidung). */
    const openOrders = async (u: StaffUser, onlyId: string | null = null, c: any = pool) => {
      const rows = await q(
        `select o.*, p.ref, p.name_enc, p.birth_year_enc, p.last_control_at, p.doctor_id, s.name site, ph.name pharmacy, d.display_name doctor,
                m.tablets_on_hand, m.tablets_per_day, m.counted_at, m.pause_weekdays,
                (select max(o2.shipped_at) from rx_order o2 where o2.patient_id = o.patient_id and o2.shipped_at is not null) last_rx_at,
                (select min(a.starts_at) from appointment_slot a where a.patient_id = o.patient_id and a.starts_at > now()) next_appointment,
                prev.checkin_enc prev_checkin, prev.medication_name_enc prev_med, prev.dose_schema prev_dose,
                (select count(*)::int from rx_order o4 where o4.patient_id = o.patient_id and o4.id <> o.id
                   and o4.status in ('GESENDET','KONTROLLE','FREIGEGEBEN','GEDRUCKT','UNTERSCHRIEBEN','VERSENDET','EINGETROFFEN')) other_open
           from rx_order o join patient p on p.id = o.patient_id join site s on s.id = p.site_id
           join pharmacy ph on ph.id = p.pharmacy_id join medication m on m.id = o.medication_id join staff_user d on d.id = p.doctor_id
           left join lateral (select o3.checkin_enc, o3.medication_name_enc, o3.dose_schema from rx_order o3 where o3.patient_id = o.patient_id and o3.id <> o.id
               and o3.decided_at is not null and o3.status not in ('ABGELEHNT','KONTROLLE') order by o3.decided_at desc limit 1) prev on true
          where o.status = 'GESENDET' and ($1::uuid is null or p.doctor_id = $1) and ${inScope(2)} and ($4::uuid is null or o.id = $4)`,
        [u.role === 'ARZT' ? u.id : null, ...scopeParams(u), onlyId], c);
      return rows.map((o) => {
        const checkin = decJson(o.checkin_enc, ctx.checkin(o.patient_id));
        const s = supply(o);
        const prevCheckin = o.prev_checkin ? decJson(o.prev_checkin, ctx.checkin(o.patient_id)) : null;
        const medication = med(o.medication_name_enc, o.patient_id);
        const t = triage({
          supplyDays: s.days, flags: o.flags, months: o.months, controlDue: controlDue(o.last_control_at), checkin,
          previous: o.prev_med ? { checkin: prevCheckin, medication: med(o.prev_med, o.patient_id), dose: o.prev_dose } : null, medication, dose: o.dose_schema,
        });
        const checkinFlags = Object.entries(checkin).filter(([, v]) => !CHECKIN_OK.has(String(v))).map(([k]) => k);
        const warnings = evaluate({ months: o.months, flags: o.flags, supplyDays: s.days, daysSinceControl: daysSince(o.last_control_at), otherOpenOrders: o.other_open, autopilot: o.autopilot, checkinFlags });
        return {
          id: o.id, no: orderNo(o.no), createdAt: o.created_at, months: o.months, medication, dose: o.dose_schema,
          lane: t.lane, why: t.why, warnings, rulesetVersion: RULESET_VERSION, autopilot: o.autopilot, previousCheckin: prevCheckin,
          patient: { id: o.patient_id, ref: o.ref, name: name(o.name_enc, o.patient_id), birthYear: born(o.birth_year_enc, o.patient_id), site: o.site, pharmacy: o.pharmacy, doctor: o.doctor },
          ...((s) => ({ supplyDays: s.days, supplyUntil: s.until, supplyUncertainDays: s.uncertaintyDays }))(supply(o)), supplyAtOrder: o.supply_days_at_order,
          lastControlAt: o.last_control_at, controlDue: controlDue(o.last_control_at), daysSinceControl: daysSince(o.last_control_at),
          lastRxAt: o.last_rx_at, nextAppointment: o.next_appointment,
          checkin, checkinFlags: Object.entries(checkin).filter(([, v]) => !CHECKIN_OK.has(String(v))).map(([k]) => k),
          flags: o.flags, canDecide: u.role === 'ARZT' && o.doctor_id === u.id,
        };
      }).sort((a, b) => LANE_ORDER[a.lane] - LANE_ORDER[b.lane] || a.supplyDays - b.supplyDays);
    };

    r.get('/api/staff/orders/open', { preHandler: allow('ARZT', 'MPA') }, async (req) => {
      const list = await openOrders(req.staff!);
      await tx((c) => audit(c, actorOf(req), 'orders.viewed', 'rx_order', null, { orders: list.map((o) => o.no) }, req.ip));
      return list;
    });

    // Zeit pro Entscheidung: vom Anzeigen der Bestellung bis zum Tastendruck (gemessen im Cockpit, ohne Rückgängig-Fenster).
    const timing = z.number().int().min(0).max(3_600_000).optional();
    const decisionMeta = async (c: any, u: StaffUser, id: string, ms?: number) => {
      const [o] = await openOrders(u, id, c);
      return { meta: { decision_ms: ms ?? null, decision_lane: o?.lane ?? null }, warnings: (o?.warnings ?? []) as Warning[] };
    };
    /** Warnungen zur Entscheidung festhalten. Übergangen = trotz Stopp/Achtung freigegeben (die 3-Monats-Regel ist mit der Bestätigung erfüllt). */
    const recordWarnings = async (c: any, orderId: string, warnings: Warning[], decision: 'approve' | 'control' | 'reject', staffId: string, reason?: string) => {
      const overridden: string[] = [];
      for (const w of warnings.filter((x) => x.level !== 'INFO')) {
        const ov = decision === 'approve' && w.id !== 'drei-monate-ohne-begruendung';
        if (ov) overridden.push(w.id);
        await c.query(`insert into warning_event (order_id, rule_id, rule_version, ruleset_version, level, decision, overridden, reason_enc, staff_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [orderId, w.id, w.version, RULESET_VERSION, w.level, decision, ov, ov && w.level === 'STOPP' && reason ? encrypt(reason, ctx.warningReason(orderId)) : null, staffId]);
      }
      return overridden;
    };

    r.post('/api/staff/orders/:id/approve', { preHandler: allow('ARZT') }, async (req) => {
      const { id } = req.params as { id: string };
      const b = parse(z.object({ months: z.union([z.literal(1), z.literal(3)]), justified: z.boolean().optional(), durationMs: timing,
        // Stopp-Warnung übergehen nur mit Begründung (verschlüsselt gespeichert, nicht im Protokoll).
        override: z.object({ reason: z.string().trim().min(5).max(500) }).optional() }), req.body);
      if (b.months === 3 && !b.justified) throw new HttpError(400, 'Für 3 Monate muss die Begründung in der Krankengeschichte bestätigt sein', 'JUSTIFICATION');
      return tx(async (c) => {
        const o = await orderForDecision(c, id, req.staff!);
        const { meta, warnings } = await decisionMeta(c, req.staff!, id, b.durationMs);
        const stop = warnings.filter((w) => w.level === 'STOPP');
        if (stop.length && !b.override) throw new HttpError(409, `Stopp: ${stop.map((w) => `${w.title}. ${w.action}`).join(' ')}`, 'WARNING_STOP');
        const overridden = await recordWarnings(c, id, warnings, 'approve', req.staff!.id, b.override?.reason);
        await transition(c, id, 'FREIGEGEBEN', actorOf(req), {
          reason: overridden.length ? 'Ärztliche Freigabe trotz Warnung' : 'Ärztliche Freigabe', action: 'order.approved', ip: req.ip,
          details: { months: b.months, requested: o.months, justified: !!b.justified, lane: meta.decision_lane, ms: meta.decision_ms, rulesetVersion: RULESET_VERSION, overridden },
          set: { approved_months: b.months, decided_by: req.staff!.id, decided_at: new Date(), ...meta },
        });
        return { ok: true };
      });
    });

    r.post('/api/staff/orders/:id/control', { preHandler: allow('ARZT') }, async (req) => {
      const { id } = req.params as { id: string };
      const b = parse(z.object({ durationMs: timing }), req.body ?? {});
      return tx(async (c) => {
        const o = await orderForDecision(c, id, req.staff!);
        const { meta, warnings } = await decisionMeta(c, req.staff!, id, b.durationMs);
        await recordWarnings(c, id, warnings, 'control', req.staff!.id);
        await transition(c, id, 'KONTROLLE', actorOf(req), {
          reason: 'Kontrolle vor dem nächsten Rezept', action: 'order.control_requested', ip: req.ip,
          set: { decided_by: req.staff!.id, decided_at: new Date(), ...meta },
        });
        await sendPracticeMessage(c, o.patient_id, req.staff!.id, 'Kurz sehen, dann gibt es das Rezept. Wähle in der App einen Termin für eine Video-Kontrolle.');
        return { ok: true };
      });
    });

    r.post('/api/staff/orders/:id/reject', { preHandler: allow('ARZT') }, async (req) => {
      const { id } = req.params as { id: string };
      const b = parse(z.object({ reason: z.string().trim().min(3).max(1000) }), req.body);
      return tx(async (c) => {
        const o = await orderForDecision(c, id, req.staff!);
        await recordWarnings(c, id, (await decisionMeta(c, req.staff!, id)).warnings, 'reject', req.staff!.id);
        // Der Freitext ist Gesundheitsdatum: nur verschlüsselt in der Bestellung, nie im Ereignis oder Protokoll.
        await transition(c, id, 'ABGELEHNT', actorOf(req), {
          reason: 'Ärztliche Ablehnung (Begründung als Nachricht)', action: 'order.rejected', ip: req.ip,
          set: { reject_reason_enc: encrypt(b.reason, ctx.rejectReason(o.patient_id)), decided_by: req.staff!.id, decided_at: new Date() },
        });
        await sendPracticeMessage(c, o.patient_id, req.staff!.id, b.reason);
        return { ok: true };
      });
    });

    // ---- Versand ----
    r.get('/api/staff/shipping', { preHandler: allow('ARZT', 'MPA') }, async (req) => {
      const rows = await q(
        `select o.*, p.ref, p.name_enc, ph.name pharmacy, ph.hin_address, d.display_name doctor
           from rx_order o join patient p on p.id = o.patient_id join pharmacy ph on ph.id = p.pharmacy_id join staff_user d on d.id = o.decided_by
          where (o.status = any($3::order_status[]) or (o.status = 'EINGETROFFEN' and o.ready_at > now() - interval '3 days')) and ${inScope(1)}
          order by o.status, o.decided_at`, [...scopeParams(req.staff!), SHIPPING_STATES]);
      return rows.map((o) => ({ id: o.id, no: orderNo(o.no), status: o.status, patient: { ref: o.ref, name: name(o.name_enc, o.patient_id) }, medication: med(o.medication_name_enc, o.patient_id), dose: o.dose_schema, months: o.approved_months, pharmacy: o.pharmacy, pharmacyHin: o.hin_address, doctor: o.doctor, decidedAt: o.decided_at, formNo: o.rx_form_no, shippedAt: o.shipped_at }));
    });

    r.get('/api/staff/orders/:id/print', { preHandler: allow('ARZT', 'MPA') }, async (req) => {
      const { id } = req.params as { id: string };
      const o = await one(
        `select o.*, p.ref, p.name_enc, p.birth_year_enc, ph.name pharmacy, ph.city pharmacy_city, d.display_name doctor, m.tablets_per_day
           from rx_order o join patient p on p.id = o.patient_id join pharmacy ph on ph.id = p.pharmacy_id
           join staff_user d on d.id = o.decided_by join medication m on m.id = o.medication_id
          where o.id = $1 and o.status in ('FREIGEGEBEN','GEDRUCKT','UNTERSCHRIEBEN','VERSENDET','EINGETROFFEN') and ${inScope(2)}`, [id, ...scopeParams(req.staff!)]);
      if (!o) throw new HttpError(404, 'Nicht gefunden');
      await tx((c) => audit(c, actorOf(req), 'rx.print_viewed', 'rx_order', orderNo(o.no), {}, req.ip));
      const days = o.approved_months * 30;
      return { no: orderNo(o.no), patient: name(o.name_enc, o.patient_id), ref: o.ref, birthYear: born(o.birth_year_enc, o.patient_id), medication: med(o.medication_name_enc, o.patient_id), dose: o.dose_schema, months: o.approved_months, quantity: Math.ceil(days * o.tablets_per_day), doctor: o.doctor, pharmacy: `${o.pharmacy}, ${o.pharmacy_city}`, decidedAt: o.decided_at };
    });

    r.post('/api/staff/orders/:id/ship', { preHandler: allow('MPA') }, async (req) => {
      const { id } = req.params as { id: string };
      // confirmSigned: Scan eines gedruckten Formulars aus dem unterschriebenen Stapel belegt auch die Unterschrift.
      const b = parse(z.object({ formNo: z.string().trim().regex(/^[A-Za-z0-9 \-]{4,30}$/), confirmSigned: z.boolean().optional() }), req.body);
      return tx(async (c) => {
        const o = await one(`select o.*, ph.name pharmacy, ph.hin_address from rx_order o join patient p on p.id = o.patient_id join pharmacy ph on ph.id = p.pharmacy_id where o.id = $1 and ${inScope(2)} for update of o`, [id, ...scopeParams(req.staff!)], c);
        if (!o) throw new HttpError(404, 'Nicht gefunden');
        if (o.status === 'GEDRUCKT' && b.confirmSigned) {
          await transition(c, id, 'UNTERSCHRIEBEN', actorOf(req), { reason: 'Unterschrift beim Scannen bestätigt', action: 'rx.signed', ip: req.ip, set: { signed_by: req.staff!.id, signed_at: new Date() } });
        }
        await transition(c, id, 'VERSENDET', actorOf(req), {
          reason: 'Original an die Apotheke', action: 'rx.shipped', ip: req.ip,
          details: { formNo: b.formNo, pharmacy: o.pharmacy, hinNotice: `simuliert an ${o.hin_address}` },
          set: { rx_form_no: b.formNo, shipped_by: req.staff!.id, shipped_at: new Date() },
        });
        return { ok: true };
      });
    });

    // Im echten Betrieb meldet das die Apotheke selbst (z. B. Link in der HIN-Vorankündigung). Hier simuliert.
    r.post('/api/staff/orders/:id/ready', { preHandler: allow('MPA') }, async (req) => {
      const { id } = req.params as { id: string };
      return tx(async (c) => {
        const o = await one(`select o.*, ph.name pharmacy from rx_order o join patient p on p.id = o.patient_id join pharmacy ph on ph.id = p.pharmacy_id where o.id = $1 and ${inScope(2)} for update of o`, [id, ...scopeParams(req.staff!)], c);
        if (!o) throw new HttpError(404, 'Nicht gefunden');
        await transition(c, id, 'EINGETROFFEN', { type: 'PHARMACY', label: `${o.pharmacy} (simuliert durch ${req.staff!.display_name})` }, {
          reason: 'Apotheke meldet: eingetroffen', action: 'rx.ready_for_pickup', ip: req.ip, set: { ready_at: new Date() },
        });
        return { ok: true };
      });
    });

    // Gedruckt und unterschrieben: Schritte der Rezept-Strasse zwischen Freigabe und Versand.
    const shippingStep = (to: 'GEDRUCKT' | 'UNTERSCHRIEBEN') => async (req: FastifyRequest) => {
      const { id } = req.params as { id: string };
      return tx(async (c) => {
        const o = await one(`select o.id from rx_order o join patient p on p.id = o.patient_id where o.id = $1 and ${inScope(2)} for update of o`, [id, ...scopeParams(req.staff!)], c);
        if (!o) throw new HttpError(404, 'Nicht gefunden');
        await transition(c, id, to, actorOf(req), to === 'GEDRUCKT'
          ? { reason: 'Formular gedruckt', action: 'rx.printed', ip: req.ip, set: { printed_by: req.staff!.id, printed_at: new Date() } }
          : { reason: 'Original von der Ärztin unterschrieben', action: 'rx.signed', ip: req.ip, set: { signed_by: req.staff!.id, signed_at: new Date() } });
        return { ok: true };
      });
    };
    r.post('/api/staff/orders/:id/printed', { preHandler: allow('ARZT', 'MPA') }, shippingStep('GEDRUCKT'));

    // Sammeldruck: alle gewählten Rezepte als ein PDF fürs amtliche Formular (Versatz für den Drucker in mm).
    r.post('/api/staff/print-batch', { preHandler: allow('ARZT', 'MPA') }, async (req, reply) => {
      const b = parse(z.object({ ids: z.array(z.string().uuid()).min(1).max(50), offsetX: z.number().min(-15).max(15).default(0), offsetY: z.number().min(-15).max(15).default(0) }), req.body);
      const items = await tx(async (c) => {
        const rows = await q(
          `select o.*, p.ref, p.name_enc, p.birth_year_enc, ph.name pharmacy, ph.city pharmacy_city, d.display_name doctor, m.tablets_per_day
             from rx_order o join patient p on p.id = o.patient_id join pharmacy ph on ph.id = p.pharmacy_id
             join staff_user d on d.id = o.decided_by join medication m on m.id = o.medication_id
            where o.id = any($1::uuid[]) and o.status in ('FREIGEGEBEN','GEDRUCKT','UNTERSCHRIEBEN') and ${inScope(2)} order by ph.name, o.no for update of o`,
          [b.ids, ...scopeParams(req.staff!)], c);
        if (rows.length !== new Set(b.ids).size) throw new HttpError(404, 'Nicht alle Rezepte gefunden oder druckbar');
        for (const o of rows.filter((x) => x.status === 'FREIGEGEBEN')) {
          await transition(c, o.id, 'GEDRUCKT', actorOf(req), { reason: 'Sammeldruck', action: 'rx.printed', ip: req.ip, set: { printed_by: req.staff!.id, printed_at: new Date() } });
        }
        await audit(c, actorOf(req), 'rx.batch_printed', 'rx_order', null, { orders: rows.map((o) => orderNo(o.no)), offset: [b.offsetX, b.offsetY] }, req.ip);
        return rows.map((o) => ({
          no: orderNo(o.no), patient: name(o.name_enc, o.patient_id), ref: o.ref, birthYear: born(o.birth_year_enc, o.patient_id), medication: med(o.medication_name_enc, o.patient_id), dose: o.dose_schema,
          quantity: Math.ceil(o.approved_months * 30 * o.tablets_per_day), months: o.approved_months, doctor: o.doctor, pharmacy: `${o.pharmacy}, ${o.pharmacy_city}`, decidedAt: o.decided_at,
        }));
      });
      const pdf = await renderBatch(items, { x: b.offsetX, y: b.offsetY }, config.demoMode);
      return reply.type('application/pdf').header('content-disposition', 'inline; filename="btm-sammeldruck.pdf"').send(Buffer.from(pdf));
    });

    // «Droht Lücke»: Vorrat ≤ 2 Tage, keine laufende Bestellung (Stufe 5 der Erinnerungs-Leiter). Mensch vor Maschine.
    const gaps = async (u: StaffUser) => {
      const rows = await q(
        `select p.id, p.ref, p.name_enc, s.name site, d.display_name doctor, p.activated_at, m.tablets_on_hand, m.tablets_per_day, m.counted_at, m.dose_schema, m.pause_weekdays,
                (select max(g.at) from gap_call g where g.patient_id = p.id) last_call,
                (select g.outcome from gap_call g where g.patient_id = p.id order by g.at desc limit 1) last_outcome,
                exists (select 1 from rx_order o where o.patient_id = p.id and o.status in ('GESENDET','KONTROLLE') and o.flags ? 'NOTFALL') emergency
           from patient p join medication m on m.patient_id = p.id join site s on s.id = p.site_id join staff_user d on d.id = p.doctor_id
          where ${inScope(1)} and (not exists (select 1 from rx_order o where o.patient_id = p.id
                and o.status in ('GESENDET','KONTROLLE','FREIGEGEBEN','GEDRUCKT','UNTERSCHRIEBEN','VERSENDET','EINGETROFFEN'))
             or exists (select 1 from rx_order o where o.patient_id = p.id and o.status in ('GESENDET','KONTROLLE') and o.flags ? 'NOTFALL'))`, scopeParams(u));
      // Notfall-Knopf zuerst (Rückruf am gleichen Tag), dann nach Vorrat.
      return rows.map((p) => ({ p, s: supply(p) })).filter(({ p, s }) => p.emergency || s.days <= 2).sort((a, b) => Number(b.p.emergency) - Number(a.p.emergency) || a.s.days - b.s.days)
        .map(({ p, s }) => ({ patientId: p.id, ref: p.ref, name: name(p.name_enc, p.id), site: p.site, doctor: p.doctor, supplyDays: s.days, until: s.until, app: !!p.activated_at, emergency: p.emergency, lastCall: p.last_call, lastOutcome: p.last_outcome }));
    };
    r.get('/api/staff/gaps', { preHandler: allow('ARZT', 'MPA') }, async (req) => {
      const list = await gaps(req.staff!);
      await tx((c) => audit(c, actorOf(req), 'gaps.viewed', 'patient', null, { count: list.length }, req.ip));
      return list;
    });
    r.post('/api/staff/patients/:id/gap-call', { preHandler: allow('ARZT', 'MPA') }, async (req) => {
      const { id } = req.params as { id: string };
      const b = parse(z.object({ outcome: z.enum(['ERREICHT', 'NICHT_ERREICHT', 'NACHRICHT']) }), req.body);
      return tx(async (c) => {
        const p = await patientInScope(c, id, req.staff!);
        await c.query('insert into gap_call (patient_id, staff_id, outcome) values ($1,$2,$3)', [id, req.staff!.id, b.outcome]);
        await audit(c, actorOf(req), 'gap.called', 'patient', p.ref, { outcome: b.outcome }, req.ip);
        return { ok: true };
      });
    });
    r.post('/api/staff/orders/:id/signed', { preHandler: allow('ARZT', 'MPA') }, shippingStep('UNTERSCHRIEBEN'));

    // ---- Kontrollen ----
    r.get('/api/staff/recall', { preHandler: allow('ARZT', 'MPA') }, async (req) => {
      const u = req.staff!;
      const rows = await q(
        `select p.id, p.ref, p.name_enc, p.last_control_at, p.doctor_id, s.name site, d.display_name doctor,
                (select min(a.starts_at) from appointment_slot a where a.patient_id = p.id and a.starts_at > now()) next_appointment
           from patient p join site s on s.id = p.site_id join staff_user d on d.id = p.doctor_id
          where ($1::uuid is null or p.doctor_id = $1) and ${inScope(2)} order by p.last_control_at nulls first`, [u.role === 'ARZT' ? u.id : null, ...scopeParams(u)]);
      return rows.map((p) => ({ id: p.id, ref: p.ref, name: name(p.name_enc, p.id), site: p.site, doctor: p.doctor, lastControlAt: p.last_control_at, due: controlDue(p.last_control_at), nextAppointment: p.next_appointment, canMarkDone: u.role === 'ARZT' && p.doctor_id === u.id }));
    });

    r.post('/api/staff/patients/:id/invite', { preHandler: allow('ARZT', 'MPA') }, async (req) => {
      const { id } = req.params as { id: string };
      return tx(async (c) => {
        const p = await patientInScope(c, id, req.staff!);
        await sendPracticeMessage(c, id, req.staff!.id, 'Deine Kontrolle ist fällig. Unter «Termine» findest du freie Video-Kontrollen, ein Tipp genügt.');
        await audit(c, actorOf(req), 'recall.invited', 'patient', p.ref, {}, req.ip);
        return { ok: true };
      });
    });

    r.post('/api/staff/patients/:id/control-done', { preHandler: allow('ARZT') }, async (req) => {
      const { id } = req.params as { id: string };
      return tx(async (c) => {
        const p = await patientInScope(c, id, req.staff!);
        if (p.doctor_id !== req.staff!.id) throw new HttpError(403, 'Nur die behandelnde Ärztin');
        await c.query('update patient set last_control_at = now() where id = $1', [id]);
        await audit(c, actorOf(req), 'control.done', 'patient', p.ref, {}, req.ip);
        return { ok: true };
      });
    });

    // ---- Nachrichten ----
    r.get('/api/staff/messages', { preHandler: allow('ARZT', 'MPA') }, async (req) => {
      const rows = await q(
        `select p.id, p.ref, p.name_enc, max(m.created_at) last_at,
                count(*) filter (where m.from_patient and m.read_at is null)::int unread
           from message m join patient p on p.id = m.patient_id where ${inScope(1)} group by p.id order by unread desc, last_at desc`, scopeParams(req.staff!));
      return rows.map((p) => ({ patientId: p.id, ref: p.ref, name: name(p.name_enc, p.id), lastAt: p.last_at, unread: p.unread }));
    });

    r.get('/api/staff/messages/:patientId', { preHandler: allow('ARZT', 'MPA') }, async (req) => {
      const { patientId } = req.params as { patientId: string };
      const p = await patientInScope(pool, patientId, req.staff!);
      const rows = await q('select m.*, s.display_name staff from message m left join staff_user s on s.id = m.staff_id where patient_id = $1 order by created_at', [patientId]);
      await tx(async (c) => {
        await c.query('update message set read_at = now() where patient_id = $1 and from_patient and read_at is null', [patientId]);
        await audit(c, actorOf(req), 'messages.viewed', 'patient', p.ref, {}, req.ip);
      });
      return { name: name(p.name_enc, patientId), ref: p.ref, messages: rows.map((m) => ({ id: m.id, fromPatient: m.from_patient, staff: m.staff, body: decrypt(m.body_enc, ctx.message(patientId)), at: m.created_at })) };
    });

    r.post('/api/staff/messages/:patientId', { preHandler: allow('ARZT', 'MPA') }, async (req) => {
      const { patientId } = req.params as { patientId: string };
      const b = parse(z.object({ body: z.string().trim().min(1).max(2000) }), req.body);
      return tx(async (c) => {
        const p = await patientInScope(c, patientId, req.staff!);
        await sendPracticeMessage(c, patientId, req.staff!.id, b.body);
        await audit(c, actorOf(req), 'message.sent', 'patient', p.ref, {}, req.ip);
        return { ok: true };
      });
    });

    // ---- Bericht: übergangene Warnungen (monatlich; ohne Patientendaten) ----
    r.get('/api/staff/reports/warnings', { preHandler: allow('ARZT', 'LEITUNG') }, async (req) => {
      const { month } = parse(z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional() }), req.query);
      const m = month ?? new Date().toISOString().slice(0, 7);
      const rows = await q(`select rule_id, count(*)::int shown, count(*) filter (where overridden)::int overridden
          from warning_event where to_char(at at time zone 'Europe/Zurich', 'YYYY-MM') = $1 group by rule_id`, [m]);
      const by = new Map(rows.map((r) => [r.rule_id, r]));
      return {
        month: m, rulesetVersion: RULESET_VERSION,
        rules: RULES.filter((r) => r.level !== 'INFO').map((r) => {
          const x = by.get(r.id) ?? { shown: 0, overridden: 0 };
          const rate = x.shown ? x.overridden / x.shown : 0;
          // Häufig übergangene Regeln werden überprüft (Warnflut vermeiden).
          return { id: r.id, version: r.version, level: r.level, title: r.title, shown: x.shown, overridden: x.overridden, rate, review: x.shown >= 5 && rate >= 0.5 };
        }),
      };
    });

    // ---- Betäubungsmittel-Übersicht ----
    r.get('/api/staff/btm', { preHandler: allow('ARZT', 'LEITUNG') }, async (req) => {
      const showNames = req.staff!.role === 'ARZT';
      const rows = await q(
        `select o.*, p.ref, p.name_enc, ph.name pharmacy from rx_order o join patient p on p.id = o.patient_id join pharmacy ph on ph.id = p.pharmacy_id
          where o.rx_form_no is not null and ${inScope(1)} order by o.shipped_at desc limit 200`, scopeParams(req.staff!));
      await tx((c) => audit(c, actorOf(req), 'btm.viewed', null, null, {}, req.ip));
      return rows.map((o) => ({ no: orderNo(o.no), formNo: o.rx_form_no, patient: showNames ? name(o.name_enc, o.patient_id) : o.ref, medication: med(o.medication_name_enc, o.patient_id), months: o.approved_months, pharmacy: o.pharmacy, shippedAt: o.shipped_at, status: o.status, flags: o.flags }));
    });

    // ---- Protokoll ----
    r.get('/api/staff/audit', { preHandler: allow('ARZT', 'LEITUNG', 'ADMIN') }, async (req) => {
      const { reads } = req.query as { reads?: string };
      const rows = await q(
        `select id, at, actor_type, actor_label, action, entity, entity_id, details, ip, hash from audit_log
          where ($1 or action not like '%.viewed') order by id desc limit 300`, [reads === '1']);
      // Admin sieht keine Gesundheitsdaten: Details fachlicher Einträge (Monate, Hinweise, Vorrat, Formular-Nr.) werden geschwärzt.
      if (req.staff!.role === 'ADMIN') return rows.map((r) => (ADMIN_AUDIT_DETAILS.test(r.action) ? r : { ...r, details: {} }));
      return rows;
    });
    r.get('/api/staff/audit/verify', { preHandler: allow('ARZT', 'LEITUNG', 'ADMIN') }, async () => verifyChain(pool));

    // ---- Auswertung (nur Kennzahlen, keine Namen) ----
    r.get('/api/staff/stats', { preHandler: allow('LEITUNG', 'ADMIN') }, async () => {
      const byStatus = await q(`select status, count(*)::int n from rx_order group by status`);
      const [t] = await q(`select round(avg(extract(epoch from decided_at - created_at)) / 3600, 1) hours, count(*)::int n from rx_order where decided_at is not null`);
      const [w] = await q(`select count(*)::int n from rx_order where created_at > now() - interval '7 days'`);
      const sites = await q(`select s.name, count(o.id)::int orders, count(distinct p.id)::int patients from site s left join patient p on p.site_id = s.id left join rx_order o on o.patient_id = p.id group by s.name order by s.name`);
      const meds = await q('select m.*, p.ref from medication m join patient p on p.id = m.patient_id');
      const openPatients = new Set((await q(`select patient_id from rx_order where status = any($1::order_status[])`, [OPEN_STATES])).map((r) => r.patient_id));
      const gaps = meds.filter((m) => supplyDays(m) === 0).length;
      const atRisk = meds.filter((m) => supplyDays(m) <= 5 && !openPatients.has(m.patient_id)).length;
      return { byStatus, avgHoursToDecision: t.hours, decided: t.n, lastWeek: w.n, sites, gaps, atRisk, mails: 0, kpis: await kpis() };
    });

    // ---- Verwaltung ----
    r.get('/api/staff/meta', { preHandler: allow('ADMIN', 'MPA') }, async (req) => ({
      sites: await q('select id, name from site where $1::uuid[] is null or id = any($1::uuid[]) order by name', [req.staff!.site_ids]),
      pharmacies: await q('select id, name, city from pharmacy order by name'),
      doctors: await q(`select id, display_name from staff_user where role = 'ARZT' and active order by display_name`),
    }));

    r.get('/api/staff/patients', { preHandler: allow('ADMIN', 'MPA') }, async (req) => {
      const showMed = req.staff!.role === 'MPA'; // Admin sieht keine Gesundheitsdaten
      const rows = await q(
        `select p.id, p.ref, p.name_enc, p.birth_year_enc, p.activated_at, p.activation_expires_at, s.name site, ph.name pharmacy, d.display_name doctor, m.name_enc medication_enc,
                (select count(*)::int from patient_device x where x.patient_id = p.id and x.revoked_at is null) devices
           from patient p join site s on s.id = p.site_id join pharmacy ph on ph.id = p.pharmacy_id join staff_user d on d.id = p.doctor_id
           left join medication m on m.patient_id = p.id where ${inScope(1)} order by p.ref`, scopeParams(req.staff!));
      return rows.map((p) => ({ id: p.id, ref: p.ref, name: name(p.name_enc, p.id), birthYear: born(p.birth_year_enc, p.id), site: p.site, pharmacy: p.pharmacy, doctor: p.doctor, medication: showMed && p.medication_enc ? med(p.medication_enc, p.id) : null, devices: p.devices, activatedAt: p.activated_at, codePending: !!p.activation_expires_at && new Date(p.activation_expires_at) > new Date() }));
    });

    // Patienten anlegen und Codes ausgeben nur durch die MPA: Wer einen Code erzeugt und den Jahrgang sieht, könnte das Konto
    // übernehmen und Gesundheitsdaten lesen. Das darf der Admin nicht (Datenminimierung).
    r.post('/api/staff/patients', { preHandler: allow('MPA') }, async (req) => {
      const b = parse(z.object({
        name: z.string().trim().min(2).max(80), birthYear: z.number().int().min(1920).max(2020),
        siteId: z.string().uuid(), pharmacyId: z.string().uuid(), doctorId: z.string().uuid(),
        medication: z.string().trim().min(2).max(80), doseSchema: z.string().regex(/^\d(-\d){2,3}$/), tabletsOnHand: z.number().int().min(0).max(1000),
        // Pausentage gemäss ärztlichem Plan (z. B. Wochenende ohne); 0 = Sonntag … 6 = Samstag.
        pauseWeekdays: z.array(z.number().int().min(0).max(6)).max(6).optional(),
      }), req.body);
      if (req.staff!.site_ids && !req.staff!.site_ids.includes(b.siteId)) throw new HttpError(403, 'Nur am eigenen Standort', 'FORBIDDEN');
      const tpd = b.doseSchema.split('-').reduce((s, x) => s + Number(x), 0);
      if (tpd <= 0) throw new HttpError(400, 'Dosis muss mindestens 1 Tablette pro Tag ergeben');
      const code = newActivationCode();
      return tx(async (c) => {
        const [{ n }] = await q(`select coalesce(max(substring(ref from 3)::int), 1000) + 1 n from patient`, [], c);
        // ID vorab, weil die Verschlüsselung an die Person gebunden ist.
        const pid = randomUUID();
        const p = await one(
          `insert into patient (id, ref, name_enc, birth_year_enc, site_id, pharmacy_id, doctor_id, last_control_at, activation_code_hash, activation_expires_at)
           values ($1,$2,$3,$4,$5,$6,$7, now(), $8, now() + interval '14 days') returning id, ref`,
          [pid, `P-${n}`, encrypt(b.name, ctx.patientName(pid)), encrypt(String(b.birthYear), ctx.birthYear(pid)), b.siteId, b.pharmacyId, b.doctorId, sha256(normCode(code))], c);
        await c.query('insert into medication (patient_id, name_enc, dose_schema, tablets_per_day, tablets_on_hand, pause_weekdays) values ($1,$2,$3,$4,$5,$6)', [p.id, encrypt(b.medication, ctx.medication(pid)), b.doseSchema, tpd, b.tabletsOnHand, [...new Set(b.pauseWeekdays ?? [])]]);
        await audit(c, actorOf(req), 'patient.created', 'patient', p.ref, {}, req.ip);
        return { id: p.id, ref: p.ref, activationCode: code };
      });
    });

    r.post('/api/staff/patients/:id/activation-code', { preHandler: allow('MPA') }, async (req) => {
      const { id } = req.params as { id: string };
      const code = newActivationCode();
      return tx(async (c) => {
        await patientInScope(c, id, req.staff!);
        // Ist schon ein Gerät angemeldet, erfährt die Person vom neuen Code (Schutz vor unbemerkter Konto-Übernahme).
        const [{ n }] = await q('select count(*)::int n from patient_device where patient_id = $1 and revoked_at is null', [id], c);
        if (n > 0) await sendPracticeMessage(c, id, req.staff!.id, 'Für dein Konto wurde ein neuer Aktivierungscode erstellt. Warst du das nicht? Bitte melde dich in der Praxis.');
        const p = await one(`update patient set activation_code_hash = $2, activation_expires_at = now() + interval '14 days', activation_attempts = 0 where id = $1 returning ref`, [id, sha256(normCode(code))], c);
        if (!p) throw new HttpError(404, 'Nicht gefunden');
        await audit(c, actorOf(req), 'patient.activation_code_issued', 'patient', p.ref, {}, req.ip);
        return { activationCode: code };
      });
    });

    r.post('/api/staff/patients/:id/revoke-devices', { preHandler: allow('ADMIN', 'MPA') }, async (req) => {
      const { id } = req.params as { id: string };
      return tx(async (c) => {
        const p = await patientInScope(c, id, req.staff!);
        await c.query('update patient_device set revoked_at = now() where patient_id = $1 and revoked_at is null', [id]);
        await audit(c, actorOf(req), 'patient.devices_revoked', 'patient', p.ref, {}, req.ip);
        return { ok: true };
      });
    });

    r.get('/api/staff/users', { preHandler: allow('ADMIN') }, async () =>
      q(`select u.id, u.email, u.display_name, u.role, u.totp_enabled, u.active,
                (select string_agg(s.name, ', ' order by s.name) from staff_user_site us join site s on s.id = us.site_id where us.user_id = u.id) site,
                (select max(t.locked_until) from login_throttle t where t.key like 'e%:' || encode(sha256(convert_to(u.email, 'UTF8')), 'hex') || '%' and t.locked_until > now()) locked_until,
                (select max(last_seen_at) from staff_session x where x.user_id = u.id and x.stage = 'FULL') last_seen
           from staff_user u order by u.role, u.display_name`));

    r.post('/api/staff/users/:id/reset-mfa', { preHandler: allow('ADMIN') }, async (req) => {
      const { id } = req.params as { id: string };
      return tx(async (c) => {
        const u = await one('update staff_user set totp_enabled = false, totp_secret_enc = null, totp_last_counter = null where id = $1 returning id', [id], c);
        if (!u) throw new HttpError(404, 'Nicht gefunden');
        await c.query('update staff_session set revoked_at = now() where user_id = $1 and revoked_at is null', [id]);
        await audit(c, actorOf(req), 'user.mfa_reset', 'staff_user', id, {}, req.ip);
        return { ok: true };
      });
    });
  });
}

export const hashPassword = (pw: string) => argonHash(pw, { algorithm: 2, memoryCost: 19456, timeCost: 2, parallelism: 1 });
void encJson;
