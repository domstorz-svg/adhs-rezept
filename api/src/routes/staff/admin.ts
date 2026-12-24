// Verwaltung: Patienten, Codes, Geräte, Konten.
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { one, q, tx } from '../../db.js';
import { encrypt, sha256 } from '../../crypto.js';
import { ctx } from '../../fields.js';
import { audit } from '../../audit.js';
import { HttpError, parse } from '../../http.js';
import { allow } from '../../staffAuth.js';
import { OPEN_STATES, canTransition, transition, type State } from '../../orderState.js';
import { actorOf, born, inScope, med, name, newActivationCode, normCode, patientInScope, scopeParams, sendPracticeMessage } from './common.js';

export async function adminRoutes(r: FastifyInstance) {
  // ---- Verwaltung ----
  r.get('/api/staff/meta', { preHandler: allow('ADMIN', 'MPA') }, async (req) => ({
    sites: await q('select id, name from site where $1::uuid[] is null or id = any($1::uuid[]) order by name', [req.staff!.site_ids]),
    pharmacies: await q('select id, name, city from pharmacy order by name'),
    doctors: await q(`select id, display_name from staff_user where role = 'ARZT' and active order by display_name`),
  }));

  r.get('/api/staff/patients', { preHandler: allow('ADMIN', 'MPA') }, async (req) => {
    const showMed = req.staff!.role === 'MPA'; // Admin sieht keine Gesundheitsdaten
    const rows = await q(
      `select p.id, p.ref, p.name_enc, p.birth_year_enc, p.activated_at, p.activation_expires_at, p.left_at, s.name site, ph.name pharmacy, d.display_name doctor, m.name_enc medication_enc,
              (select count(*)::int from patient_device x where x.patient_id = p.id and x.revoked_at is null) devices
         from patient p join site s on s.id = p.site_id join pharmacy ph on ph.id = p.pharmacy_id join staff_user d on d.id = p.doctor_id
         left join medication m on m.patient_id = p.id where ${inScope(1)} order by p.ref`, scopeParams(req.staff!));
    return rows.map((p) => ({ id: p.id, ref: p.ref, name: name(p.name_enc, p.id), birthYear: born(p.birth_year_enc, p.id), site: p.site, pharmacy: p.pharmacy, doctor: p.doctor, medication: showMed && p.medication_enc ? med(p.medication_enc, p.id) : null, devices: p.devices, activatedAt: p.activated_at, codePending: !!p.activation_expires_at && new Date(p.activation_expires_at) > new Date(), leftAt: p.left_at }));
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
      if ((await patientInScope(c, id, req.staff!)).left_at) throw new HttpError(409, 'Diese Person ist ausgetreten. Zuerst den Austritt zurücknehmen.', 'LEFT');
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

  // Austritt: Zugang sofort zu, keine Erinnerungen mehr, offene Bestellung zurückgezogen. Gelöscht wird erst nach Frist (retention.ts).
  r.post('/api/staff/patients/:id/leave', { preHandler: allow('MPA') }, async (req) => {
    const { id } = req.params as { id: string };
    return tx(async (c) => {
      const p = await patientInScope(c, id, req.staff!);
      if (p.left_at) throw new HttpError(409, 'Austritt ist schon eingetragen', 'LEFT');
      const o = await one<{ id: string; status: State }>(`select id, status from rx_order where patient_id = $1 and status = any($2::order_status[]) for update`, [id, OPEN_STATES], c);
      if (o && !canTransition(o.status, 'ZURUECKGEZOGEN')) throw new HttpError(409, 'Ein Rezept ist noch unterwegs. Bitte zuerst abschliessen.', 'OPEN_ORDER');
      if (o) await transition(c, o.id, 'ZURUECKGEZOGEN', actorOf(req), { reason: 'Austritt aus der Praxis', ip: req.ip });
      await c.query('update patient set left_at = now(), activation_code_hash = null, activation_expires_at = null where id = $1', [id]);
      await c.query('update patient_device set revoked_at = now(), push_token = null where patient_id = $1 and revoked_at is null', [id]);
      await c.query(`update notification set cancelled_at = now(), cancel_reason = 'Austritt' where patient_id = $1 and sent_at is null and cancelled_at is null`, [id]);
      await c.query('update reminder set done = true where patient_id = $1 and not done', [id]);
      await c.query('update appointment_slot set patient_id = null, booked_at = null where patient_id = $1 and starts_at > now()', [id]);
      await audit(c, actorOf(req), 'patient.left', 'patient', p.ref, {}, req.ip);
      return { ok: true };
    });
  });

  // Versehen oder Wiedereintritt: Konto wieder aktiv, die App braucht einen neuen Code.
  r.post('/api/staff/patients/:id/rejoin', { preHandler: allow('MPA') }, async (req) => {
    const { id } = req.params as { id: string };
    return tx(async (c) => {
      const p = await patientInScope(c, id, req.staff!);
      if (!p.left_at) throw new HttpError(409, 'Kein Austritt eingetragen');
      await c.query('update patient set left_at = null where id = $1', [id]);
      await audit(c, actorOf(req), 'patient.rejoined', 'patient', p.ref, {}, req.ip);
      return { ok: true };
    });
  });

  // Standorte eines Kontos ändern (nur Ärztin und MPA haben Standorte). Gilt ab der nächsten Anfrage der Person.
  r.post('/api/staff/users/:id/sites', { preHandler: allow('ADMIN') }, async (req) => {
    const { id } = req.params as { id: string };
    const b = parse(z.object({ siteIds: z.array(z.string().uuid()).max(50) }), req.body);
    const ids = [...new Set(b.siteIds)];
    return tx(async (c) => {
      const u = await one('select id, role from staff_user where id = $1 for update', [id], c);
      if (!u) throw new HttpError(404, 'Nicht gefunden');
      if (!['ARZT', 'MPA'].includes(u.role)) throw new HttpError(400, 'Diese Rolle arbeitet standortübergreifend.', 'NO_SITES');
      const sites = await q('select id, name from site where id = any($1::uuid[]) order by name', [ids], c);
      if (sites.length !== ids.length) throw new HttpError(404, 'Standort nicht gefunden');
      await c.query('delete from staff_user_site where user_id = $1', [id]);
      await c.query('insert into staff_user_site (user_id, site_id) select $1, unnest($2::uuid[])', [id, ids]);
      await audit(c, actorOf(req), 'user.sites_changed', 'staff_user', id, { sites: sites.map((s) => s.name) }, req.ip);
      return { ok: true };
    });
  });

  r.get('/api/staff/users', { preHandler: allow('ADMIN') }, async () =>
    q(`select u.id, u.email, u.display_name, u.role, u.totp_enabled, u.active,
              (select string_agg(s.name, ', ' order by s.name) from staff_user_site us join site s on s.id = us.site_id where us.user_id = u.id) site,
              coalesce((select array_agg(us.site_id) from staff_user_site us where us.user_id = u.id), '{}') site_ids,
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
}
