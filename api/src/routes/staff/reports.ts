// Berichte: übergangene Warnungen, BtM-Übersicht, Protokoll, Kennzahlen.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool, q, tx } from '../../db.js';
import { audit, verifyChain } from '../../audit.js';
import { parse } from '../../http.js';
import { allow } from '../../staffAuth.js';
import { orderNo, supplyDays } from '../../domain.js';
import { OPEN_STATES } from '../../orderState.js';
import { RULES, RULESET_VERSION } from '../../rules/index.js';
import { kpis } from '../../kpi.js';
import { ADMIN_AUDIT_DETAILS, actorOf, inScope, med, name, scopeParams } from './common.js';

export async function reportRoutes(r: FastifyInstance) {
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
    const sites = await q(`select s.name, count(o.id)::int orders, count(distinct p.id)::int patients from site s left join patient p on p.site_id = s.id and p.left_at is null left join rx_order o on o.patient_id = p.id group by s.name order by s.name`);
    const meds = await q('select m.*, p.ref from medication m join patient p on p.id = m.patient_id where p.left_at is null');
    const openPatients = new Set((await q(`select patient_id from rx_order where status = any($1::order_status[])`, [OPEN_STATES])).map((r) => r.patient_id));
    const gaps = meds.filter((m) => supplyDays(m) === 0).length;
    const atRisk = meds.filter((m) => supplyDays(m) <= 5 && !openPatients.has(m.patient_id)).length;
    return { byStatus, avgHoursToDecision: t.hours, decided: t.n, lastWeek: w.n, sites, gaps, atRisk, mails: 0, kpis: await kpis() };
  });

}
