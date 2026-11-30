// Kontrollen und Nachrichten.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool, q, tx } from '../../db.js';
import { decrypt } from '../../crypto.js';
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

}
