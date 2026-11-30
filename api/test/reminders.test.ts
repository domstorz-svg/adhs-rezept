// Erinnerungs-Leiter: Stufen −10/−7/−5/−2, Anker, Schweizer Zeit, Ruhezeit 21–7, max. 1 pro Tag, Ende bei Bestellung,
// «Später» mit Ankern, Push ohne Inhalt, Statuswechsel.
import { test, before, after, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/server.js';
import { seed, DEMO_CODES } from '../src/seed.js';
import { pool, one, q, tx } from '../src/db.js';
import { zurichTime } from '../src/supply.js';
import { isQuiet, nextAt, outsideQuiet, planFor, sendDue, snooze } from '../src/reminders.js';
import { transition } from '../src/orderState.js';
import type { PushMessage, PushProvider } from '../src/push.js';

const at = (d: string, hm: string) => zurichTime(Number(d.slice(0, 4)), Number(d.slice(5, 7)), Number(d.slice(8, 10)), Number(hm.slice(0, 2)), Number(hm.slice(3, 5)));
const MO = '2026-12-07', DI = '2026-12-08';
const sent: PushMessage[] = [];
const fake: PushProvider = { name: 'test', async send(m) { sent.push(...m); } };
const TOKEN = 'ExponentPushToken[abcdefghijklmnopqrstuv]';

let app: Awaited<ReturnType<typeof buildApp>>;
let pid: string;
before(async () => {
  await seed(); app = await buildApp();
  pid = (await one(`select id from patient where ref = 'P-1006'`)).id; // Elena, Standort B
  await pool.query(`update patient set activated_at = now() where id = $1`, [pid]);
  await pool.query(`insert into patient_device (patient_id, name, secret_hash, pin_hash, push_token) values ($1, 'Test', 'x', 'x', $2)`, [pid, TOKEN]);
});
after(async () => { await app.close(); await pool.end(); });

/** Vorrat so setzen, dass am Zeitpunkt «now» genau `days` Tage übrig sind (1-0-0, ohne Pausen). */
async function setSupply(days: number, now: Date) {
  await pool.query(`update medication set tablets_on_hand = $2, counted_at = $3, dose_schema = '1-0-0', tablets_per_day = 1, pause_weekdays = '{}' where patient_id = $1`, [pid, days, now]);
}
const pending = () => q(`select kind, stage, channel, due_at, sent_at, cancelled_at, cancel_reason from notification where patient_id = $1 order by id`, [pid]);
async function reset() {
  await pool.query(`delete from notification where patient_id = $1`, [pid]);
  await pool.query(`update reminder set done = true where patient_id = $1`, [pid]);
  sent.length = 0;
}

describe('Zeit und Ruhezeit (Europe/Zurich)', () => {
  test('Ruhezeit 21–7 Uhr in Ortszeit, auch im Sommer', () => {
    assert.equal(isQuiet(at(MO, '06:59')), true);
    assert.equal(isQuiet(at(MO, '07:00')), false);
    assert.equal(isQuiet(at(MO, '20:59')), false);
    assert.equal(isQuiet(at(MO, '21:00')), true);
    assert.equal(isQuiet(at('2026-07-07', '21:30')), true);
    assert.equal(outsideQuiet(at(MO, '22:00')).toISOString(), at(DI, '07:00').toISOString());
  });
  test('Anker: heute, falls noch nicht vorbei, sonst morgen; über die Zeitumstellung', () => {
    assert.equal(nextAt('07:30', at(MO, '06:00')).toISOString(), at(MO, '07:30').toISOString());
    assert.equal(nextAt('07:30', at(MO, '08:00')).toISOString(), at(DI, '07:30').toISOString());
    assert.equal(nextAt('07:30', at('2026-03-28', '20:00')).toISOString(), '2026-03-29T05:30:00.000Z', 'Sommerzeit');
  });
});

describe('Leiter', () => {
  beforeEach(reset);

  test('10 Tage: Stufe 1 am Morgen-Anker; davor Ruhezeit, danach genau ein neutraler Push', async () => {
    const now = at(MO, '06:00');
    await setSupply(10, now);
    assert.equal(await tx((c) => planFor(c, pid, now)), 1);
    const [n] = await pending();
    assert.deepEqual([n.kind, n.stage, n.channel], ['LADDER', 1, 'PUSH']);
    assert.equal(new Date(n.due_at).toISOString(), at(MO, '07:30').toISOString());
    assert.equal(await sendDue(at(MO, '06:45'), fake), 0, 'Ruhezeit');
    assert.equal(await sendDue(at(MO, '07:29'), fake), 0, 'noch nicht fällig');
    assert.equal(await sendDue(at(MO, '07:31'), fake), 1);
    assert.deepEqual(sent, [{ to: TOKEN, title: 'Praxis', body: 'Es gibt etwas Neues in der App.', badge: undefined, sound: 'default' }]);
    assert.equal(await tx((c) => planFor(c, pid, at(MO, '08:00'))), 0, 'pro Zyklus jede Stufe nur einmal');
  });

  test('Push ohne Inhalt: kein Medikament, kein Name, kein Status', async () => {
    const now = at(MO, '06:00');
    await setSupply(10, now);
    await tx((c) => planFor(c, pid, now));
    await sendDue(at(MO, '08:00'), fake);
    const blob = JSON.stringify(sent);
    for (const w of ['Methylphenidat', 'Elena', 'Tage', 'Rezept', 'Vorrat']) assert.ok(!blob.includes(w), w);
  });

  test('höchstens eine Erinnerung pro Tag; die nächste Stufe kommt am Folgetag, überholte werden nicht nachgeholt', async () => {
    await setSupply(10, at(MO, '06:00'));
    await tx((c) => planFor(c, pid, at(MO, '06:00')));
    assert.equal(await sendDue(at(MO, '07:31'), fake), 1);
    // Am Nachmittag ist es nur noch 5 Tage (z. B. korrigiert): Stufen 2 und 3 werden fällig.
    await setSupply(5, at(MO, '15:00'));
    await tx((c) => planFor(c, pid, at(MO, '15:00')));
    assert.equal(await sendDue(at(MO, '18:45'), fake), 0, 'heute schon erinnert');
    assert.equal(await sendDue(at(DI, '18:45'), fake), 1, 'Folgetag: höchste fällige Stufe');
    const rows = await pending();
    const s3 = rows.find((r) => r.stage === 3)!;
    const s2 = rows.find((r) => r.stage === 2)!;
    assert.ok(s3.sent_at, 'Stufe 3 (anderer Anker) gesendet');
    assert.equal(s2.cancel_reason, 'überholt');
    await tx((c) => planFor(c, pid, at(DI, '19:00')));
    assert.equal((await pending()).filter((r) => r.stage === 2 && !r.cancelled_at).length, 0, 'überholte Stufe kommt nicht zurück');
  });

  test('Stufe 2 ist nur eine Zahl auf dem App-Symbol (stiller Push ohne Text)', async () => {
    await setSupply(7, at(MO, '06:00'));
    await tx((c) => planFor(c, pid, at(MO, '06:00')));
    await sendDue(at(MO, '07:31'), fake);
    assert.deepEqual(sent, [{ to: TOKEN, badge: 1 }]);
  });

  test('Stufe 5 (2 Tage): kein Push, die MPA sieht es im Cockpit', async () => {
    await setSupply(2, at(MO, '10:00'));
    await tx((c) => planFor(c, pid, at(MO, '10:00')));
    const s5 = (await pending()).find((r) => r.stage === 5)!;
    assert.equal(s5.channel, 'PRAXIS');
    await sendDue(at(MO, '10:01'), fake);
    assert.ok((await pending()).find((r) => r.stage === 5)!.sent_at);
    assert.equal(sent.filter((m) => m.badge === undefined && m.title).length <= 1, true);
  });

  test('Bestellung beendet die Leiter sofort', async () => {
    await setSupply(10, at(MO, '06:00'));
    await tx((c) => planFor(c, pid, at(MO, '06:00')));
    const m = await one('select id, name_enc name, dose_schema from medication where patient_id = $1', [pid]);
    const o = await one(`insert into rx_order (patient_id, medication_id, medication_name_enc, dose_schema, months, status, checkin_enc, supply_days_at_order)
      values ($1,$2,$3,$4,1,'VORBEREITET','v1.x',10) returning id`, [pid, m.id, m.name, m.dose_schema]);
    // Ein Entwurf (Autopilot) ist noch keine Bestellung: Leiter läuft weiter.
    assert.equal(await sendDue(at(MO, '07:31'), fake), 1);
    await reset();
    await tx((c) => planFor(c, pid, at(DI, '06:00')));
    await tx((c) => transition(c, o.id, 'GESENDET', { type: 'PATIENT', id: pid, label: 'Patient' }, { reason: 'Test' }));
    assert.ok((await pending()).filter((r) => r.kind === 'LADDER').every((r) => r.cancel_reason === 'Bestellt'));
    assert.equal(await sendDue(at(DI, '08:00'), fake), 0);
    await tx((c) => transition(c, o.id, 'ZURUECKGEZOGEN', { type: 'PATIENT', id: pid, label: 'Patient' }, { reason: 'Test' }));
  });

  test('«Später»: konkrete Anker, nie in der Ruhezeit; verschiebt die Leiter bis dahin', async () => {
    await setSupply(10, at(MO, '06:00'));
    await tx((c) => planFor(c, pid, at(MO, '06:00')));
    const t = await tx((c) => snooze(c, pid, 'at_home', at(MO, '06:30')));
    assert.equal(t.toISOString(), at(MO, '18:30').toISOString(), 'Standard-Anker «zu Hause» 18:30');
    assert.equal(await sendDue(at(MO, '07:31'), fake), 0, 'Leiter wartet aufs «Später»');
    assert.equal(await sendDue(at(MO, '18:31'), fake), 1);
    assert.equal((await pending()).find((r) => r.stage === 1)!.cancel_reason, 'überholt');
    const w = await tx((c) => snooze(c, pid, 'tomorrow_wake', at(MO, '19:00')));
    assert.equal(w.toISOString(), at(DI, '07:30').toISOString());
    const e = await tx((c) => snooze(c, pid, 'today18', at(MO, '20:00')));
    assert.equal(e.toISOString(), at(DI, '18:00').toISOString(), 'heute 18:00 schon vorbei → morgen');
  });

  test('Statuswechsel (z. B. «liegt bereit») gibt einen neutralen Push, auch nach einer Erinnerung am gleichen Tag', async () => {
    await setSupply(10, at(MO, '06:00'));
    await tx((c) => planFor(c, pid, at(MO, '06:00')));
    await sendDue(at(MO, '07:31'), fake);
    await pool.query(`insert into notification (patient_id, kind, channel, due_at) values ($1, 'STATUS', 'PUSH', $2)`, [pid, at(MO, '09:00')]);
    assert.equal(await sendDue(at(MO, '09:01'), fake), 1);
    assert.equal(sent.at(-1)!.title, 'Praxis');
  });
});

describe('API', () => {
  let P: Record<string, string>;
  before(async () => {
    const a = await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code: DEMO_CODES.luca, birthYear: 1991, deviceName: 'T', pin: '482913' }, remoteAddress: '10.95.0.1' });
    P = { authorization: `Bearer ${a.json().token}` };
  });

  test('Anker nur aus der Auswahl, ausserhalb der Ruhezeit', async () => {
    for (const bad of [{ wake: '06:30', home: '18:30' }, { wake: '07:30', home: '21:00' }, { wake: '7:30', home: '18:30' }]) {
      assert.equal((await app.inject({ method: 'POST', url: '/api/patient/anchors', headers: P, payload: bad })).statusCode, 400, JSON.stringify(bad));
    }
    assert.equal((await app.inject({ method: 'POST', url: '/api/patient/anchors', headers: P, payload: { wake: '08:30', home: '17:30' } })).statusCode, 200);
    const h = (await app.inject({ url: '/api/patient/home', headers: P })).json();
    assert.deepEqual(h.anchors, { wake: '08:30', home: '17:30' });
  });

  test('«Später» über die API: nur Anker, ältere App-Werte werden übersetzt', async () => {
    assert.equal((await app.inject({ method: 'POST', url: '/api/patient/reminders', headers: P, payload: { preset: 'in3hours' } })).statusCode, 400);
    const r = await app.inject({ method: 'POST', url: '/api/patient/reminders', headers: P, payload: { preset: 'tomorrow08' } });
    assert.equal(r.json().preset, 'tomorrow_wake');
    assert.ok(!isQuiet(new Date(r.json().remindAt)));
  });

  test('Push-Token: nur Expo-Format, Abmelden mit null', async () => {
    assert.equal((await app.inject({ method: 'POST', url: '/api/patient/push-token', headers: P, payload: { token: 'https://evil.example' } })).statusCode, 400);
    assert.equal((await app.inject({ method: 'POST', url: '/api/patient/push-token', headers: P, payload: { token: TOKEN } })).statusCode, 200);
    assert.equal((await app.inject({ method: 'POST', url: '/api/patient/push-token', headers: P, payload: { token: null } })).statusCode, 200);
  });

  test('Freigabe erzeugt eine Status-Mitteilung', async () => {
    const o = await one(`select o.id, o.patient_id from rx_order o join patient p on p.id = o.patient_id where p.ref = 'P-1003' and o.status = 'GESENDET'`);
    await tx((c) => transition(c, o.id, 'FREIGEGEBEN', { type: 'SYSTEM', label: 'Test' }, { reason: 'Test' }));
    assert.ok(await one(`select 1 from notification where patient_id = $1 and kind = 'STATUS'`, [o.patient_id]));
  });
});
