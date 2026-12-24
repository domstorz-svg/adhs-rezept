import type { FastifyInstance, FastifyRequest } from 'fastify';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import { z } from 'zod';
import { config } from '../config.js';
import { one, pool, q, tx } from '../db.js';
import { decrypt, encJson, encrypt, newToken, sha256 } from '../crypto.js';
import { audit, type Actor } from '../audit.js';
import { HttpError, parse } from '../http.js';
import { requirePatient } from '../patientAuth.js';
import { CHECKIN, CONTROL_INTERVAL_DAYS, DAY, REMIND_AT_DAYS, controlDue, orderNo, supplyDays } from '../domain.js';
import { OPEN_STATES, events, logEvent, transition } from '../orderState.js';
import { supply, zurichDate } from '../supply.js';
import { dispense, openRefill, refillDue, takeRefill } from '../refill.js';
import { orderFlags, prepareFor, sendPrepared } from '../autopilot.js';
import { SNOOZE, cancelPending, planFor, snooze } from '../reminders.js';
import { isExpoToken } from '../push.js';
import { practiceMedians, timeline } from '../forecast.js';
import { INTAKE_TIMES, doses as planDoses, planIntake, recordIntake, today as intakeToday } from '../intake.js';

/** Notfall-Knopf erscheint unter so vielen Tagen Vorrat. */
export const EMERGENCY_BELOW_DAYS = 4;
export const WAKE_TIMES = ['07:00', '07:30', '08:00', '08:30', '09:00', '09:30', '10:00'] as const;
export const HOME_TIMES = ['16:00', '16:30', '17:00', '17:30', '18:00', '18:30', '19:00', '19:30', '20:00', '20:30'] as const;
import { decJson } from '../crypto.js';
import { ctx } from '../fields.js';
import { normCode } from './staff.js';

const pinSchema = z.string().regex(/^\d{6}$/, 'PIN muss 6 Ziffern haben');
const weakPins = new Set(['000000', '111111', '123456', '654321', '121212', '112233']);

async function actorOf(req: FastifyRequest): Promise<Actor> {
  return { type: 'PATIENT', id: req.patient!.patient_id, label: `Patient ${req.patient!.ref}` };
}

/**
 * Transaktion, in der Fehlversuche gezählt werden: Der Zähler muss committet werden, bevor der Fehler fliegt.
 * Ein `throw` innerhalb von tx() würde ihn zurückrollen und die Sperre aushebeln.
 */
async function txCounting<T>(fn: (c: any) => Promise<T | HttpError>): Promise<T> {
  const r = await tx(fn);
  if (r instanceof HttpError) throw r;
  return r;
}

async function newSession(c: any, deviceId: string) {
  const token = newToken();
  await c.query(`insert into patient_session (device_id, token_hash, expires_at) values ($1, $2, now() + interval '12 hours')`, [deviceId, sha256(token)]);
  await c.query('update patient_device set last_seen_at = now(), failed_pins = 0 where id = $1', [deviceId]);
  return token;
}

// Web-Vorschau: Geräte-Geheimnis als HttpOnly-Cookie statt in localStorage (für JavaScript unerreichbar).
const DEVICE_COOKIE = 'pdev';
const deviceCookieOpts = () => ({ httpOnly: true, sameSite: 'strict' as const, secure: config.secureCookies, path: '/api/patient' });

export async function patientRoutes(app: FastifyInstance) {
  // Aktivierung: Code von der Praxis + Jahrgang. Danach ist das Gerät gebunden und mit PIN geschützt.
  app.post('/api/patient/activate', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req, reply) => {
    const b = parse(z.object({ code: z.string().min(8).max(20), birthYear: z.number().int(), deviceName: z.string().trim().min(1).max(60), pin: pinSchema, webCookie: z.boolean().optional() }), req.body);
    if (weakPins.has(b.pin)) throw new HttpError(400, 'Diese PIN ist zu einfach. Bitte eine andere wählen.', 'WEAK_PIN');
    const res = await txCounting(async (c) => {
      const p = await one('select * from patient where activation_code_hash = $1 for update', [sha256(normCode(b.code))], c);
      if (!p || !p.activation_expires_at || new Date(p.activation_expires_at) < new Date()) {
        await audit(c, { type: 'SYSTEM', label: 'App-Aktivierung' }, 'patient.activation_failed', null, null, {}, req.ip);
        return new HttpError(401, 'Code ungültig oder abgelaufen', 'BAD_CODE');
      }
      if (Number(decrypt(p.birth_year_enc, ctx.birthYear(p.id))) !== b.birthYear) {
        const r = await one(`update patient set activation_attempts = activation_attempts + 1,
             activation_expires_at = case when activation_attempts + 1 >= 5 then null else activation_expires_at end where id = $1 returning activation_expires_at`, [p.id], c);
        await audit(c, { type: 'SYSTEM', label: 'App-Aktivierung' }, 'patient.activation_failed', 'patient', p.ref, { reason: 'birth_year' }, req.ip);
        return new HttpError(401, r.activation_expires_at ? 'Angaben stimmen nicht' : 'Zu viele Versuche. Bitte neuen Code in der Praxis verlangen.', 'BAD_CODE');
      }
      const secret = newToken();
      const d = await one(
        `insert into patient_device (patient_id, name, secret_hash, pin_hash) values ($1,$2,$3,$4) returning id`,
        [p.id, b.deviceName, sha256(secret), await argonHash(b.pin, { algorithm: 2 })], c);
      // Der Code gilt nur einmal.
      await c.query('update patient set activation_code_hash = null, activation_expires_at = null, activation_attempts = 0, activated_at = coalesce(activated_at, now()) where id = $1', [p.id]);
      const token = await newSession(c, d.id);
      await audit(c, { type: 'PATIENT', id: p.id, label: `Patient ${p.ref}` }, 'patient.device_activated', 'patient_device', d.id, { device: b.deviceName }, req.ip);
      return { deviceId: d.id, deviceSecret: secret, token };
    });
    if (!b.webCookie) return res;
    reply.setCookie(DEVICE_COOKIE, `${res.deviceId}.${res.deviceSecret}`, { ...deviceCookieOpts(), maxAge: 180 * 24 * 3600 });
    return { deviceId: res.deviceId, token: res.token };
  });

  // Web-Vorschau: Gerät auf diesem Browser vergessen.
  app.post('/api/patient/forget-device', async (req, reply) => {
    reply.clearCookie(DEVICE_COOKIE, deviceCookieOpts());
    return { ok: true };
  });

  // Entsperren: Geräte-Geheimnis (sicher auf dem Gerät gespeichert) + PIN. 5 Fehlversuche sperren das Gerät.
  app.post('/api/patient/unlock', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const b = parse(z.object({ deviceId: z.string().uuid(), deviceSecret: z.string().min(20).max(100).optional(), pin: pinSchema }), req.body);
    let secret = b.deviceSecret;
    const fromCookie = !secret;
    if (fromCookie) {
      // Cookie wird automatisch mitgeschickt: zusätzlich eigener Header gegen untergeschobene Anfragen.
      if (req.headers['x-requested-with'] !== 'app') throw new HttpError(403, 'CSRF-Prüfung fehlgeschlagen', 'CSRF');
      const raw = req.cookies[DEVICE_COOKIE] ?? '';
      const dot = raw.indexOf('.');
      if (dot < 0 || raw.slice(0, dot) !== b.deviceId) throw new HttpError(401, 'Dieses Gerät ist nicht mehr angemeldet', 'DEVICE_REVOKED');
      secret = raw.slice(dot + 1);
    }
    try {
      return await unlock(req, b.deviceId, secret!, b.pin);
    } catch (e) {
      if (fromCookie && (e as HttpError).code === 'DEVICE_REVOKED') reply.clearCookie(DEVICE_COOKIE, deviceCookieOpts());
      throw e;
    }
  });

  const unlock = (req: FastifyRequest, deviceId: string, deviceSecret: string, pin: string) => {
    const b = { deviceId, deviceSecret, pin };
    return txCounting(async (c) => {
      const d = await one('select d.*, p.ref from patient_device d join patient p on p.id = d.patient_id where d.id = $1 for update of d', [b.deviceId], c);
      if (!d || d.revoked_at || d.secret_hash !== sha256(b.deviceSecret)) return new HttpError(401, 'Dieses Gerät ist nicht mehr angemeldet', 'DEVICE_REVOKED');
      if (!(await argonVerify(d.pin_hash, b.pin))) {
        const r = await one('update patient_device set failed_pins = failed_pins + 1, revoked_at = case when failed_pins + 1 >= $2 then now() end where id = $1 returning failed_pins, revoked_at', [d.id, config.maxPinFailures], c);
        await audit(c, { type: 'PATIENT', id: d.patient_id, label: `Patient ${d.ref}` }, r.revoked_at ? 'patient.device_locked' : 'patient.pin_failed', 'patient_device', d.id, {}, req.ip);
        if (r.revoked_at) return new HttpError(401, 'Zu viele falsche Versuche. Das Gerät wurde abgemeldet. Bitte in der Praxis einen neuen Code verlangen.', 'DEVICE_REVOKED');
        return new HttpError(401, `PIN falsch. Noch ${config.maxPinFailures - r.failed_pins} Versuche.`, 'BAD_PIN');
      }
      const token = await newSession(c, d.id);
      return { token };
    });
  };

  app.register(async (r) => {
    r.addHook('preHandler', requirePatient);

    r.get('/api/patient/home', async (req) => {
      const pid = req.patient!.patient_id;
      // Autopilot sofort prüfen (zusätzlich zum Job), damit die vorbereitete Bestellung beim Öffnen da ist.
      await tx(async (c) => { await prepareFor(c, pid); await planFor(c, pid); await planIntake(c, pid); });
      const p = await one(
        `select p.*, ph.name pharmacy, d.display_name doctor, m.id med_id, m.name_enc med_enc, m.dose_schema, m.tablets_per_day, m.tablets_on_hand, m.counted_at, m.pause_weekdays
           from patient p join pharmacy ph on ph.id = p.pharmacy_id join staff_user d on d.id = p.doctor_id join medication m on m.patient_id = p.id
          where p.id = $1`, [pid]);
      const o = await one('select * from rx_order where patient_id = $1 order by created_at desc limit 1', [pid]);
      const appt = await one('select starts_at, minutes, kind from appointment_slot where patient_id = $1 and starts_at > now() order by starts_at limit 1', [pid]);
      const [msgs] = await q('select count(*)::int n, count(*) filter (where not from_patient and read_at is null)::int unread from message where patient_id = $1', [pid]);
      const rem = await one('select remind_at from reminder where patient_id = $1 and not done and remind_at > now() order by remind_at limit 1', [pid]);
      const sup = supply(p);
      const days = sup.days;
      const refill = await openRefill(pool, pid);
      const fullName = decrypt(p.name_enc, ctx.patientName(pid));
      return {
        firstName: fullName.split(' ')[0],
        medication: { name: decrypt(p.med_enc, ctx.medication(pid)), dose: p.dose_schema, tabletsPerDay: p.tablets_per_day, tabletsLeft: sup.tabletsLeft, pauseWeekdays: p.pause_weekdays },
        supplyDays: days, supplyUntil: sup.until, supplyUncertainDays: sup.uncertaintyDays, remindAtDays: REMIND_AT_DAYS,
        // Wöchentliche Mini-Frage «Stimmt es noch?» (G2: nichts merken, nur bestätigen).
        supplyCheck: { due: sup.checkDue, tablets: sup.tabletsLeft },
        pharmacy: p.pharmacy, doctor: p.doctor,
        streakDays: Math.floor((Date.now() - new Date(p.supply_ok_since).getTime()) / DAY),
        // «Tage gut versorgt»: fällt nie auf 0. Nach einer Lücke beginnt ein neuer Abschnitt, die Gesamtsumme bleibt.
        care: { totalDays: p.covered_days_before + Math.floor((Date.now() - new Date(p.supply_ok_since).getTime()) / DAY), since: p.supply_ok_since, newSection: p.covered_days_before > 0 },
        // Teilbezug: vom 3-Monats-Rezept ist noch etwas abzuholen, keine neue Bestellung nötig.
        refill: refill ? { left: refill.left, due: refillDue(days), validUntil: refill.validUntil } : null,
        emergencyAvailable: days < EMERGENCY_BELOW_DAYS,
        intake: await intakeToday(pool, pid),
        controlDueBy: p.last_control_at ? new Date(new Date(p.last_control_at).getTime() + CONTROL_INTERVAL_DAYS * DAY).toISOString() : null,
        controlDue: controlDue(p.last_control_at),
        nextAppointment: appt ? { at: appt.starts_at, minutes: appt.minutes, kind: appt.kind } : null,
        // Statusleiste der App liest dieselben Ereignisse wie das Cockpit (eine Wahrheit). Ohne Personennamen der Praxis.
        order: o ? { id: o.id, no: orderNo(o.no), status: o.status, months: o.approved_months ?? o.months, createdAt: o.created_at, updatedAt: o.updated_at,
          ...(await (async () => {
            const ev = (await events(pool, o.id)).map((e) => ({ state: e.to_state, at: e.at }));
            return { events: ev, timeline: timeline(o.status, ev, (await practiceMedians()).hours), emergency: (o.flags as string[]).includes('NOTFALL') };
          })()), autopilot: o.autopilot,
          prepared: o.status === 'VORBEREITET' ? { needsCheckin: o.needs_checkin, checkin: o.needs_checkin ? null : decJson(o.checkin_enc, ctx.checkin(pid)) } : null } : null,
        autopilot: { on: p.autopilot, days: p.autopilot_days, chosen: !!p.autopilot_chosen_at },
        anchors: { wake: String(p.anchor_wake).slice(0, 5), home: String(p.anchor_home).slice(0, 5) },
        messages: msgs.n, unreadMessages: msgs.unread,
        reminder: rem?.remind_at ?? null,
      };
    });

    // «Stimmt es noch?» → «Ja»: der berechnete Bestand gilt als gezählt.
    r.post('/api/patient/supply/confirm', async (req) => {
      return tx(async (c) => {
        const m = await one('select * from medication where patient_id = $1 for update', [req.patient!.patient_id], c);
        const left = supply(m).tabletsLeft;
        await c.query('update medication set tablets_on_hand = $2, counted_at = now() where id = $1', [m.id, left]);
        await audit(c, await actorOf(req), 'supply.confirmed', 'patient', req.patient!.ref, { tabletsLeft: left }, req.ip);
        return { ok: true, tabletsLeft: left };
      });
    });

    r.post('/api/patient/supply', async (req) => {
      const b = parse(z.object({ tabletsLeft: z.number().int().min(0).max(1000) }), req.body);
      return tx(async (c) => {
        await c.query('update medication set tablets_on_hand = $2, counted_at = now() where patient_id = $1', [req.patient!.patient_id, b.tabletsLeft]);
        await audit(c, await actorOf(req), 'supply.corrected', 'patient', req.patient!.ref, { tabletsLeft: b.tabletsLeft }, req.ip);
        return { ok: true };
      });
    });

    r.post('/api/patient/orders', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
      const b = parse(z.object({
        Wirkung: z.enum(CHECKIN.Wirkung), Nebenwirkungen: z.enum(CHECKIN.Nebenwirkungen), Schlaf: z.enum(CHECKIN.Schlaf),
        months: z.union([z.literal(1), z.literal(3)]),
      }), req.body);
      const pid = req.patient!.patient_id;
      return tx(async (c) => {
        const open = await one(`select id, status from rx_order where patient_id = $1 and status = any($2::order_status[])`, [pid, OPEN_STATES], c);
        // Liegt eine Autopilot-Bestellung bereit, wird sie mit den geänderten Antworten gesendet («Etwas ändern»).
        if (open?.status === 'VORBEREITET') return sendPrepared(c, pid, await actorOf(req), req.ip, { checkin: { Wirkung: b.Wirkung, Nebenwirkungen: b.Nebenwirkungen, Schlaf: b.Schlaf }, months: b.months });
        if (open) throw new HttpError(409, 'Es läuft schon eine Bestellung', 'OPEN_ORDER');
        const m = await one('select * from medication where patient_id = $1', [pid], c);
        const days = supplyDays(m);
        const flags = await orderFlags(c, pid, days);
        const o = await one(
          `insert into rx_order (patient_id, medication_id, medication_name_enc, dose_schema, months, checkin_enc, flags, supply_days_at_order)
           values ($1,$2,$3,$4,$5,$6,$7,$8) returning id, no`,
          [pid, m.id, m.name_enc, m.dose_schema, b.months, encJson({ Wirkung: b.Wirkung, Nebenwirkungen: b.Nebenwirkungen, Schlaf: b.Schlaf }, ctx.checkin(pid)), JSON.stringify(flags), days], c);
        await logEvent(c, o.id, null, 'GESENDET', await actorOf(req), 'Bestellung aus der App');
        await cancelPending(c, pid, 'Bestellt');
        await c.query(`update reminder set done = true where patient_id = $1 and kind = 'ORDER'`, [pid]);
        await audit(c, await actorOf(req), 'order.submitted', 'rx_order', orderNo(o.no), { months: b.months, flags }, req.ip);
        return { id: o.id, no: orderNo(o.no) };
      });
    });

    // Notfall-Knopf («Ich brauche es schnell»): unter 4 Tagen Vorrat. Ganz oben im Cockpit, Rückruf der MPA am gleichen Tag.
    r.post('/api/patient/orders/emergency', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (req) => {
      const pid = req.patient!.patient_id;
      return tx(async (c) => {
        const m = await one('select * from medication where patient_id = $1', [pid], c);
        const days = supplyDays(m);
        if (days >= EMERGENCY_BELOW_DAYS) throw new HttpError(409, 'Dein Vorrat reicht noch. Bestell einfach wie gewohnt.', 'NOT_EMERGENCY');
        const open = await one(`select id, status, flags from rx_order where patient_id = $1 and status = any($2::order_status[]) for update`, [pid, OPEN_STATES], c);
        const actor = await actorOf(req);
        const flag = (f: string[]) => Array.from(new Set([...f, 'NOTFALL']));
        if (open && !['VORBEREITET', 'GESENDET', 'KONTROLLE'].includes(open.status)) throw new HttpError(409, 'Dein Rezept ist schon freigegeben und unterwegs. Die Praxis weiss Bescheid.', 'ALREADY_APPROVED');
        if (open?.status === 'VORBEREITET') {
          await c.query('update rx_order set flags = $2, needs_checkin = false where id = $1', [open.id, JSON.stringify(flag(open.flags))]);
          await sendPrepared(c, pid, actor, req.ip);
          await c.query(`update rx_order set flags = (select jsonb_agg(distinct x) from jsonb_array_elements(flags || '["NOTFALL"]'::jsonb) x) where id = $1`, [open.id]);
        } else if (open) {
          await c.query('update rx_order set flags = $2, updated_at = now() where id = $1', [open.id, JSON.stringify(flag(open.flags))]);
        } else {
          const last = await one(`select checkin_enc from rx_order where patient_id = $1 and not needs_checkin and status <> 'VORBEREITET' order by created_at desc limit 1`, [pid], c);
          const o = await one(
            `insert into rx_order (patient_id, medication_id, medication_name_enc, dose_schema, months, checkin_enc, flags, supply_days_at_order)
             values ($1,$2,$3,$4,1,$5,$6,$7) returning id, no`,
            [pid, m.id, m.name_enc, m.dose_schema, last?.checkin_enc ?? encJson({}, ctx.checkin(pid)), JSON.stringify(['NOTFALL']), days], c);
          await logEvent(c, o.id, null, 'GESENDET', actor, 'Notfall-Knopf');
          await cancelPending(c, pid, 'Bestellt');
        }
        await audit(c, actor, 'order.emergency', 'patient', req.patient!.ref, { days }, req.ip);
        return { ok: true };
      });
    });

    // Tägliche Einnahme: «Genommen» oder «Heute ausgelassen». Der Vorrat zählt mit. Nichts notiert = kein Vorwurf.
    r.post('/api/patient/intake', async (req) => {
      const b = parse(z.object({ dose: z.union([z.literal(1), z.literal(2)]), taken: z.boolean() }), req.body);
      return tx(async (c) => {
        const res = await recordIntake(c, req.patient!.patient_id, b.dose, b.taken);
        if (!res.already) await audit(c, await actorOf(req), b.taken ? 'intake.taken' : 'intake.skipped', 'patient', req.patient!.ref, { dose: b.dose }, req.ip);
        return { ok: true, ...res };
      });
    });

    // Einstellung: Erinnerung an/aus, Uhrzeit (Standard 07:30), optional zweite Dosis (nur wenn der Plan eine hat).
    r.post('/api/patient/intake-settings', async (req) => {
      const b = parse(z.object({ enabled: z.boolean(), time1: z.enum(INTAKE_TIMES), time2: z.enum(INTAKE_TIMES).nullable() }), req.body);
      const pid = req.patient!.patient_id;
      return tx(async (c) => {
        const m = await one('select dose_schema, tablets_per_day from medication where patient_id = $1', [pid], c);
        if (b.time2 && planDoses(m.dose_schema, m.tablets_per_day).length < 2) throw new HttpError(400, 'Dein Plan hat nur eine Einnahme pro Tag.', 'NO_SECOND_DOSE');
        if (b.time2 && b.time2 <= b.time1) throw new HttpError(400, 'Die zweite Erinnerung kommt nach der ersten.', 'VALIDATION');
        await c.query('update patient set intake_enabled = $2, intake_time1 = $3, intake_time2 = $4 where id = $1', [pid, b.enabled, b.time1, b.time2]);
        await c.query(`update notification set cancelled_at = now(), cancel_reason = 'Einstellung geändert' where patient_id = $1 and kind = 'INTAKE' and sent_at is null and cancelled_at is null`, [pid]);
        await planIntake(c, pid);
        await audit(c, await actorOf(req), 'settings.intake', 'patient', req.patient!.ref, { enabled: b.enabled, time1: b.time1, time2: b.time2 }, req.ip);
        return { ok: true };
      });
    });

    // Autopilot: «Passt, senden» – ein Tipp, gleiche Antworten wie beim letzten Mal.
    r.post('/api/patient/orders/current/send', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) =>
      tx(async (c) => sendPrepared(c, req.patient!.patient_id, await actorOf(req), req.ip)));

    // Einstellungen: Autopilot an/aus und Schwelle (7–14 Tage).
    r.post('/api/patient/settings', async (req) => {
      const b = parse(z.object({ autopilot: z.boolean(), autopilotDays: z.number().int().min(7).max(14) }), req.body);
      const pid = req.patient!.patient_id;
      return tx(async (c) => {
        await c.query('update patient set autopilot = $2, autopilot_days = $3, autopilot_chosen_at = now() where id = $1', [pid, b.autopilot, b.autopilotDays]);
        if (!b.autopilot) {
          const d = await one(`select id from rx_order where patient_id = $1 and status = 'VORBEREITET'`, [pid], c);
          if (d) await transition(c, d.id, 'ZURUECKGEZOGEN', await actorOf(req), { reason: 'Autopilot ausgeschaltet', ip: req.ip });
        }
        await audit(c, await actorOf(req), 'settings.autopilot', 'patient', req.patient!.ref, { on: b.autopilot, days: b.autopilotDays }, req.ip);
        return { ok: true };
      });
    });

    // Abgeholt. Bei 3 Monaten gibt die Apotheke meist nur einen Monat ab: Die Person sagt, was sie wirklich bekommen hat.
    r.post('/api/patient/orders/current/pickup', async (req) => {
      const b = parse(z.object({ months: z.union([z.literal(1), z.literal(3)]).optional() }), req.body ?? {});
      const pid = req.patient!.patient_id;
      return tx(async (c) => {
        const o = await one(`select * from rx_order where patient_id = $1 and status = 'EINGETROFFEN' for update`, [pid], c);
        if (!o) throw new HttpError(409, 'Nichts zum Abholen');
        const got = Math.min(b.months ?? 1, o.approved_months);
        await transition(c, o.id, 'ABGEGEBEN', await actorOf(req), { reason: 'Patient hat abgeholt', action: 'rx.picked_up', ip: req.ip, set: { picked_up_at: new Date() }, details: { months: got } });
        await c.query('update rx_order set refills_left = 0 where patient_id = $1 and id <> $2 and refills_left > 0', [pid, o.id]);
        await c.query('update rx_order set refills_left = $2 where id = $1', [o.id, o.approved_months - got]);
        await dispense(c, pid, o.id, got);
        return { ok: true, refillsLeft: o.approved_months - got };
      });
    });

    // Teilbezug: nächsten Monat desselben Rezepts abgeholt.
    r.post('/api/patient/refill', async (req) =>
      tx(async (c) => ({ ok: true, ...(await takeRefill(c, req.patient!.patient_id, await actorOf(req), req.ip)) })));

    // Stammapotheke selbst wechseln, solange kein Rezept unterwegs ist oder dort liegt.
    r.get('/api/patient/pharmacies', async (req) =>
      q(`select ph.id, ph.name, ph.city, ph.id = p.pharmacy_id as current from pharmacy ph, patient p where p.id = $1 order by ph.name`, [req.patient!.patient_id]));
    r.post('/api/patient/pharmacy', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
      const b = parse(z.object({ pharmacyId: z.string().uuid() }), req.body);
      const pid = req.patient!.patient_id;
      return tx(async (c) => {
        await c.query('select id from patient where id = $1 for update', [pid]);
        const ph = await one('select id, name from pharmacy where id = $1', [b.pharmacyId], c);
        if (!ph) throw new HttpError(404, 'Diese Apotheke gibt es nicht');
        const bound = await one(`select 1 from rx_order where patient_id = $1 and status in ('FREIGEGEBEN','GEDRUCKT','UNTERSCHRIEBEN','VERSENDET','EINGETROFFEN') for update`, [pid], c);
        if (bound || (await openRefill(c, pid))) throw new HttpError(409, 'Dein Rezept ist schon für die bisherige Apotheke bestimmt. Schreib der Praxis, wenn es dringend ist.', 'RX_BOUND');
        await c.query('update patient set pharmacy_id = $2 where id = $1', [pid, ph.id]);
        await audit(c, await actorOf(req), 'patient.pharmacy_changed', 'patient', req.patient!.ref, { pharmacy: ph.name }, req.ip);
        return { ok: true, pharmacy: ph.name };
      });
    });

    // Verlauf für die Person selbst (und fürs Arztgespräch): Einnahme der letzten 28 Tage, letzte Bestellungen mit Antworten.
    r.get('/api/patient/history', async (req) => {
      const pid = req.patient!.patient_id;
      const now = new Date();
      const [m] = await q('select dose_schema, tablets_per_day, pause_weekdays from medication where patient_id = $1', [pid]);
      const logs = await q(`select to_char(day, 'YYYY-MM-DD') as day, dose, taken from intake_log where patient_id = $1 and day > current_date - 40`, [pid]);
      const [y, mo, d] = zurichDate(now);
      const days = Array.from({ length: 28 }, (_, i) => {
        const at = new Date(Date.UTC(y, mo - 1, d - 27 + i));
        const day = at.toISOString().slice(0, 10);
        const own = logs.filter((l) => l.day === day);
        const state = own.some((l) => l.taken) ? 'taken' : own.length ? 'skipped' : (m.pause_weekdays as number[]).includes(at.getUTCDay()) ? 'pause' : 'none';
        return { day, state };
      });
      const rows = await q(`select * from rx_order where patient_id = $1 and status <> 'VORBEREITET' order by created_at desc limit 12`, [pid]);
      return {
        days,
        orders: rows.map((o) => ({ id: o.id, no: orderNo(o.no), status: o.status, months: o.approved_months ?? o.months, createdAt: o.created_at, pickedUpAt: o.picked_up_at, checkin: o.needs_checkin ? {} : decJson(o.checkin_enc, ctx.checkin(pid)) ?? {} })),
      };
    });

    // Patient zieht die eigene Bestellung zurück (solange die Ärztin noch nicht freigegeben hat).
    r.post('/api/patient/orders/current/withdraw', async (req) => {
      const pid = req.patient!.patient_id;
      return tx(async (c) => {
        const o = await one(`select id from rx_order where patient_id = $1 and status in ('VORBEREITET','GESENDET','KONTROLLE') for update`, [pid], c);
        if (!o) throw new HttpError(409, 'Nichts zum Zurückziehen', 'INVALID_TRANSITION');
        await transition(c, o.id, 'ZURUECKGEZOGEN', await actorOf(req), { reason: 'Vom Patienten zurückgezogen', action: 'order.withdrawn', ip: req.ip });
        return { ok: true };
      });
    });

    // «Später» nur mit konkreten Ankern (G6), in Schweizer Zeit, nie in der Ruhezeit 21–7 Uhr.
    r.post('/api/patient/reminders', async (req) => {
      const b = parse(z.object({ preset: z.enum([...SNOOZE, 'tomorrow08']) }), req.body);
      const preset = b.preset === 'tomorrow08' ? 'tomorrow_wake' : b.preset; // ältere App-Versionen
      return tx(async (c) => {
        const at = await snooze(c, req.patient!.patient_id, preset);
        await audit(c, await actorOf(req), 'reminder.snoozed', 'patient', req.patient!.ref, { preset }, req.ip);
        return { remindAt: at.toISOString(), preset };
      });
    });

    // Alltags-Anker für Erinnerungen (Auswahl, keine freie Uhrzeit).
    r.post('/api/patient/anchors', async (req) => {
      const b = parse(z.object({ wake: z.enum(WAKE_TIMES), home: z.enum(HOME_TIMES) }), req.body);
      return tx(async (c) => {
        await c.query('update patient set anchor_wake = $2, anchor_home = $3 where id = $1', [req.patient!.patient_id, b.wake, b.home]);
        // Geplante, noch nicht gesendete Stufen mit den neuen Ankern neu planen.
        await c.query(`update notification set cancelled_at = now(), cancel_reason = 'Anker geändert' where patient_id = $1 and kind = 'LADDER' and sent_at is null and cancelled_at is null`, [req.patient!.patient_id]);
        await planFor(c, req.patient!.patient_id);
        return { ok: true };
      });
    });

    // Push-Token dieses Geräts (Expo). Ohne Token gibt es keine Pushs, die App funktioniert trotzdem.
    r.post('/api/patient/push-token', async (req) => {
      const b = parse(z.object({ token: z.string().max(250).nullable() }), req.body);
      if (b.token !== null && !isExpoToken(b.token)) throw new HttpError(400, 'Ungültiges Token', 'VALIDATION');
      await q('update patient_device set push_token = $2 where id = $1', [req.patient!.device_id, b.token]);
      return { ok: true };
    });

    r.get('/api/patient/slots', async (req) => {
      const rows = await q(
        `select a.id, a.starts_at, a.minutes, a.kind, a.patient_id = $1 as mine from appointment_slot a join patient p on p.doctor_id = a.doctor_id
          where p.id = $1 and a.starts_at > now() + interval '2 hours' and (a.patient_id is null or a.patient_id = $1)
          order by a.starts_at limit 6`, [req.patient!.patient_id]);
      return rows.map((s) => ({ id: s.id, at: s.starts_at, minutes: s.minutes, kind: s.kind, mine: !!s.mine }));
    });

    r.post('/api/patient/slots/:id/book', async (req) => {
      const { id } = req.params as { id: string };
      const pid = req.patient!.patient_id;
      return tx(async (c) => {
        const s = await one(
          `select a.* from appointment_slot a join patient p on p.doctor_id = a.doctor_id where a.id = $1 and p.id = $2 and a.patient_id is null and a.starts_at > now() for update of a`, [id, pid], c);
        if (!s) throw new HttpError(409, 'Dieser Termin ist leider schon weg', 'TAKEN');
        // Ein Termin pro Patient: alten freigeben.
        await c.query('update appointment_slot set patient_id = null, booked_at = null where patient_id = $1 and starts_at > now()', [pid]);
        await c.query('update appointment_slot set patient_id = $2, booked_at = now() where id = $1', [id, pid]);
        // Wartet eine Bestellung auf eine Kontrolle, kommt sie zurück zur Ärztin, mit Hinweis auf den Termin.
        const o = await one(`select id, no, flags from rx_order where patient_id = $1 and status = 'KONTROLLE'`, [pid], c);
        if (o) {
          const flags = Array.from(new Set([...(o.flags as string[]), 'TERMIN_GEBUCHT']));
          await transition(c, o.id, 'GESENDET', await actorOf(req), { reason: 'Kontrolltermin gebucht', action: 'order.returned', ip: req.ip, set: { flags } });
        }
        await audit(c, await actorOf(req), 'appointment.booked', 'appointment_slot', id, { at: s.starts_at, order: o ? orderNo(o.no) : null }, req.ip);
        return { ok: true, orderReturned: !!o };
      });
    });

    // Termin absagen. Kam eine Bestellung nur wegen dieses Termins zurück zur Ärztin, wartet sie danach wieder auf einen Termin.
    r.post('/api/patient/slots/cancel', async (req) => {
      const pid = req.patient!.patient_id;
      return tx(async (c) => {
        const s = await one('update appointment_slot set patient_id = null, booked_at = null where patient_id = $1 and starts_at > now() returning id, starts_at', [pid], c);
        if (!s) throw new HttpError(409, 'Kein Termin gebucht', 'NO_APPOINTMENT');
        const o = await one(`select id, flags from rx_order where patient_id = $1 and status = 'GESENDET' and flags ? 'TERMIN_GEBUCHT' for update`, [pid], c);
        if (o) await transition(c, o.id, 'KONTROLLE', await actorOf(req), { reason: 'Kontrolltermin abgesagt', action: 'order.appointment_cancelled', ip: req.ip, set: { flags: (o.flags as string[]).filter((f) => f !== 'TERMIN_GEBUCHT') } });
        await audit(c, await actorOf(req), 'appointment.cancelled', 'appointment_slot', s.id, { at: s.starts_at }, req.ip);
        return { ok: true, orderWaiting: !!o };
      });
    });

    r.get('/api/patient/messages', async (req) => {
      const pid = req.patient!.patient_id;
      const rows = await q('select * from message where patient_id = $1 order by created_at desc limit 100', [pid]);
      await q('update message set read_at = now() where patient_id = $1 and not from_patient and read_at is null', [pid]);
      return rows.map((m) => ({ id: m.id, fromPatient: m.from_patient, body: decrypt(m.body_enc, ctx.message(pid)), at: m.created_at }));
    });

    r.post('/api/patient/messages', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
      const b = parse(z.object({ body: z.string().trim().min(1).max(2000) }), req.body);
      return tx(async (c) => {
        await c.query('insert into message (patient_id, from_patient, body_enc) values ($1, true, $2)', [req.patient!.patient_id, encrypt(b.body, ctx.message(req.patient!.patient_id))]);
        await audit(c, await actorOf(req), 'message.sent', 'patient', req.patient!.ref, {}, req.ip);
        return { ok: true };
      });
    });

    r.get('/api/patient/devices', async (req) =>
      (await q('select id, name, created_at, last_seen_at from patient_device where patient_id = $1 and revoked_at is null order by created_at', [req.patient!.patient_id]))
        .map((d) => ({ ...d, current: d.id === req.patient!.device_id })));

    r.post('/api/patient/devices/logout-all', async (req) =>
      tx(async (c) => {
        await c.query('update patient_device set revoked_at = now() where patient_id = $1 and revoked_at is null', [req.patient!.patient_id]);
        await audit(c, await actorOf(req), 'patient.devices_revoked', 'patient', req.patient!.ref, { by: 'patient' }, req.ip);
        return { ok: true };
      }));

    r.post('/api/patient/logout', async (req) => {
      await q('update patient_session set revoked_at = now() where device_id = $1 and revoked_at is null', [req.patient!.device_id]);
      return { ok: true };
    });
  });
}
