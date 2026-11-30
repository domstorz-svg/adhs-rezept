// Rezept-Strasse: Versand, Druck, Scan, «Droht Lücke».
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from '../../config.js';
import { one, q, tx } from '../../db.js';
import { audit } from '../../audit.js';
import { HttpError, parse } from '../../http.js';
import { allow } from '../../staffAuth.js';
import { orderNo } from '../../domain.js';
import { SHIPPING_STATES, transition } from '../../orderState.js';
import { renderBatch } from '../../printBatch.js';
import { actorOf, born, gaps, inScope, med, name, patientInScope, scopeParams } from './common.js';

export async function shippingRoutes(r: FastifyInstance) {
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
    const b = parse(z.object({ formNo: z.string().trim().regex(/^[A-Za-z0-9 -]{4,30}$/), confirmSigned: z.boolean().optional() }), req.body);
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

}
