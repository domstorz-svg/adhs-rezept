// Kontrollen und Nachrichten.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool, q, tx } from '../../db.js';
import { decJson, decrypt } from '../../crypto.js';
import { ctx } from '../../fields.js';
import { audit } from '../../audit.js';
import { HttpError, parse } from '../../http.js';
import { allow } from '../../staffAuth.js';
import { controlDue } from '../../domain.js';
import { actorOf, inScope, name, patientInScope, scopeParams, sendPracticeMessage } from './common.js';

export async function careRoutes(r: FastifyInstance) {
  // ---- Kontrollen ----
  r.get('/api/staff/recall', { preHandler: allow('ARZT', 'MPA') }, async (req) => {
    const u = req.staff!;
    const rows = await q(
      `select p.id, p.ref, p.name_enc, p.last_control_at, p.doctor_id, s.name site, d.display_name doctor,
              (select min(a.starts_at) from appointment_slot a where a.patient_id = p.id and a.starts_at > now()) next_appointment
         from patient p join site s on s.id = p.site_id join staff_user d on d.id = p.doctor_id
        where p.left_at is null and ($1::uuid is null or p.doctor_id = $1) and ${inScope(2)} order by p.last_control_at nulls first`, [u.role === 'ARZT' ? u.id : null, ...scopeParams(u)]);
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

  // ---- Auskunft (revDSG Art. 25): alle Daten einer Person, entschlüsselt, als JSON ----
  // Zugangs- und Sitzungs-Hashes bleiben draussen (keine Personendaten, nur Sicherheitsmerkmale).
  r.get('/api/staff/patients/:id/export', { preHandler: allow('ARZT', 'MPA') }, async (req, reply) => {
    const { id } = req.params as { id: string };
    const p = await patientInScope(pool, id, req.staff!);
    const site = await q('select s.name site, ph.name pharmacy, d.display_name doctor from site s, pharmacy ph, staff_user d where s.id = $1 and ph.id = $2 and d.id = $3', [p.site_id, p.pharmacy_id, p.doctor_id]);
    const [meds, bezuege, orders, messages, slots, reminders, devices, intake, log] = await Promise.all([
      q('select * from medication where patient_id = $1', [id]),
      q('select d.at, d.months monate, o.no bestellung from dispense d join rx_order o on o.id = d.order_id where d.patient_id = $1 order by d.at', [id]),
      q('select * from rx_order where patient_id = $1 order by created_at', [id]),
      q('select m.*, s.display_name staff from message m left join staff_user s on s.id = m.staff_id where patient_id = $1 order by created_at', [id]),
      q('select starts_at, minutes, kind, booked_at from appointment_slot where patient_id = $1 order by starts_at', [id]),
      q('select remind_at, kind, done, created_at from reminder where patient_id = $1 order by remind_at', [id]),
      q('select name, created_at, last_seen_at, revoked_at from patient_device where patient_id = $1 order by created_at', [id]),
      q('select day, dose, taken, at from intake_log where patient_id = $1 order by day, dose', [id]),
      q(`select at, actor_label, action from audit_log where entity = 'patient' and entity_id = $1 order by id`, [p.ref]),
    ]);
    const data = {
      erstellt: new Date().toISOString(),
      hinweis: 'Auskunft nach Art. 25 revDSG. Enthält alle in der Plattform gespeicherten Daten zu dieser Person.',
      person: { ref: p.ref, name: name(p.name_enc, id), geburtsjahr: Number(decrypt(p.birth_year_enc, ctx.birthYear(id))), ...site[0], letzteKontrolle: p.last_control_at, aktiviert: p.activated_at, ausgetreten: p.left_at, erfasst: p.created_at, einnahmeErinnerung: p.intake_enabled ? [p.intake_time1, p.intake_time2].filter(Boolean) : null },
      medikamente: meds.map((m) => ({ name: decrypt(m.name_enc, ctx.medication(id)), dosierung: m.dose_schema, tablettenProTag: Number(m.tablets_per_day), vorrat: Number(m.tablets_on_hand), gezaehlt: m.counted_at })),
      bestellungen: orders.map((o) => ({ nr: o.no, medikament: decrypt(o.medication_name_enc, ctx.medication(id)), monate: o.months, status: o.status, checkin: decJson(o.checkin_enc, ctx.checkin(id)), ablehnungsgrund: o.reject_reason_enc ? decrypt(o.reject_reason_enc, ctx.rejectReason(id)) : null, bestellt: o.created_at, entschieden: o.decided_at, versendet: o.shipped_at, bereit: o.ready_at, abgeholt: o.picked_up_at })),
      nachrichten: messages.map((m) => ({ von: m.from_patient ? 'Patient' : (m.staff ?? 'Praxis'), text: decrypt(m.body_enc, ctx.message(id)), am: m.created_at, gelesen: m.read_at })),
      bezuege, termine: slots, erinnerungen: reminders, geraete: devices, einnahmen: intake,
      zugriffe: log.map((l) => ({ am: l.at, wer: l.actor_label, was: l.action })),
    };
    await tx((c) => audit(c, actorOf(req), 'patient.exported', 'patient', p.ref, {}, req.ip));
    reply.header('content-disposition', `attachment; filename="auskunft-${p.ref}.json"`);
    return data;
  });

}
