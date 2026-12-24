// Übersicht und Freigaben (Fokus-Strasse, Warnstufen, Entscheidungen).
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool, q, tx } from '../../db.js';
import { decJson, encrypt } from '../../crypto.js';
import { ctx } from '../../fields.js';
import { audit } from '../../audit.js';
import { HttpError, parse } from '../../http.js';
import { allow, type StaffUser } from '../../staffAuth.js';
import { CHECKIN_OK, controlDue, daysSince, orderNo } from '../../domain.js';
import { SHIPPING_STATES, transition } from '../../orderState.js';
import { supply } from '../../supply.js';
import { LANE_ORDER, triage } from '../../triage.js';
import { RULESET_VERSION, evaluate, type Warning } from '../../rules/index.js';
import { openRefillsSql } from '../../refill.js';
import { actorOf, born, gaps, inScope, med, name, orderForDecision, scopeParams, sendPracticeMessage } from './common.js';

export async function orderRoutes(r: FastifyInstance) {
  r.get('/api/staff/overview', async (req) => {
    const u = req.staff!;
    const sc = scopeParams(u);
    const [f] = await q(`select count(*)::int n from rx_order o join patient p on p.id = o.patient_id where o.status = 'GESENDET' and ($1::uuid is null or p.doctor_id = $1) and ${inScope(2)}`, [u.role === 'ARZT' ? u.id : null, ...sc]);
    const [v] = await q(`select count(*)::int n from rx_order o join patient p on p.id = o.patient_id where o.status = any($3::order_status[]) and ${inScope(1)}`, [...sc, SHIPPING_STATES]);
    const pts = await q(`select p.last_control_at from patient p where p.left_at is null and ($1::uuid is null or p.doctor_id = $1) and ${inScope(2)}`, [u.role === 'ARZT' ? u.id : null, ...sc]);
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
              ${openRefillsSql('o.patient_id')} open_refills,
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
        previous: o.prev_med ? { checkin: prevCheckin, medication: med(o.prev_med, o.patient_id), dose: o.prev_dose } : null, medication, dose: o.dose_schema, openRefills: o.open_refills,
      });
      const checkinFlags = Object.entries(checkin).filter(([, v]) => !CHECKIN_OK.has(String(v))).map(([k]) => k);
      const warnings = evaluate({ months: o.months, flags: o.flags, supplyDays: s.days, daysSinceControl: daysSince(o.last_control_at), otherOpenOrders: o.other_open, openRefills: o.open_refills, autopilot: o.autopilot, checkinFlags });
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

}
