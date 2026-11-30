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
}
