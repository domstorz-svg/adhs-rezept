// Tägliche Einnahme-Erinnerung (PR 11): Uhrzeit, zweite Dosis, Push ohne Gesundheitsdaten, «Genommen» zählt den Vorrat,
// «ausgelassen» ohne Schuld, Ruhezeit, Europe/Zurich, eigener Sender ohne Tageslimit der Leiter.
import { test, before, after, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/server.js';
import { seed, DEMO_CODES } from '../src/seed.js';
import { pool, one, q, tx } from '../src/db.js';
import { supply, zurichTime } from '../src/supply.js';
import { intakeMessage, planIntake, recordIntake, sendIntake, today } from '../src/intake.js';
import { planFor, sendDue } from '../src/reminders.js';
import type { PushMessage, PushProvider } from '../src/push.js';

const at = (d: string, hm: string) => zurichTime(Number(d.slice(0, 4)), Number(d.slice(5, 7)), Number(d.slice(8, 10)), Number(hm.slice(0, 2)), Number(hm.slice(3, 5)));
const MO = '2026-12-07', DI = '2026-12-08';
const sent: PushMessage[] = [];
const fake: PushProvider = { name: 'test', async send(m) { sent.push(...m); } };
const TOKEN = 'ExponentPushToken[intakeintakeintake01]';
let app: Awaited<ReturnType<typeof buildApp>>;
let pid: string; // Jonas: Plan 1-1-0 (zwei Einnahmen)

before(async () => {
  await seed(); app = await buildApp();
  pid = (await one(`select id from patient where ref = 'P-1003'`)).id;
  await pool.query(`update patient set activated_at = now(), intake_enabled = true, intake_time1 = '07:30', intake_time2 = '12:00' where id = $1`, [pid]);
  await pool.query(`insert into patient_device (patient_id, name, secret_hash, pin_hash, push_token) values ($1,'T','x','x',$2)`, [pid, TOKEN]);
});
after(async () => { await app.close(); await pool.end(); });
beforeEach(async () => {
  sent.length = 0;
  await pool.query(`delete from notification where patient_id = $1`, [pid]);
  await pool.query(`delete from intake_log where patient_id = $1`, [pid]);
});

describe('Erinnerung', () => {
  test('Push-Text ohne Gesundheitsdaten, am Morgen mit Sonne', () => {
    assert.deepEqual(intakeMessage(at(MO, '07:30')), { title: 'Guten Morgen ☀️', body: 'Kurz an dich denken.' });
    const noon = JSON.stringify(intakeMessage(at(MO, '12:00')));
    for (const w of ['Medikament', 'Tablette', 'Methylphenidat', 'vergessen', 'verpasst', 'mg']) assert.ok(!noon.includes(w), w);
  });

  test('geplant zur gewählten Schweizer Uhrzeit, je Dosis; nur gesendet, wenn noch nicht notiert', async () => {
    assert.equal(await tx((c) => planIntake(c, pid, at(MO, '06:00'))), 2);
    const rows = await q(`select stage, due_at from notification where patient_id = $1 and kind = 'INTAKE' order by stage`, [pid]);
    assert.deepEqual(rows.map((r) => new Date(r.due_at).toISOString()), [at(MO, '07:30').toISOString(), at(MO, '12:00').toISOString()]);
    assert.equal(await sendIntake(at(MO, '07:31'), fake), 1);
    assert.equal(sent[0].title, 'Guten Morgen ☀️');
    // Dosis 2 vorher als genommen notiert → keine Erinnerung
    await tx((c) => recordIntake(c, pid, 2, true, at(MO, '11:00')));
    assert.equal(await sendIntake(at(MO, '12:01'), fake), 0);
    assert.equal((await one(`select cancel_reason from notification where patient_id = $1 and stage = 2`, [pid])).cancel_reason, 'Schon notiert');
  });

  test('Ruhezeit: nachts nichts; Sommerzeit richtig', async () => {
    await tx((c) => planIntake(c, pid, at('2026-07-07', '06:00')));
    assert.equal(new Date((await one(`select due_at from notification where patient_id = $1 and stage = 1`, [pid])).due_at).toISOString(), '2026-07-07T05:30:00.000Z');
    await pool.query(`update notification set due_at = $2 where patient_id = $1`, [pid, at(MO, '22:00')]);
    assert.equal(await sendIntake(at(MO, '22:30'), fake), 0);
  });

  test('zählt nicht zum Tageslimit der Erinnerungs-Leiter (und die Leiter verschickt sie nicht)', async () => {
    await pool.query(`update medication set tablets_on_hand = 20, counted_at = $2, dose_schema = '1-1-0', tablets_per_day = 2 where patient_id = $1`, [pid, at(MO, '06:00')]);
    await pool.query(`update rx_order set status = 'ABGELEHNT' where patient_id = $1 and status = 'GESENDET'`, [pid]);
    await tx(async (c) => { await planFor(c, pid, at(MO, '06:00')); await planIntake(c, pid, at(MO, '06:00')); });
    assert.equal(await sendDue(at(MO, '07:31'), fake), 1, 'Leiter: Stufe 1');
    assert.equal(sent.filter((m) => m.title === 'Guten Morgen ☀️').length, 0, 'Leiter nimmt Einnahme nicht mit');
    assert.equal(await sendIntake(at(MO, '07:31'), fake), 1, 'Einnahme trotzdem');
  });

  test('aus: geplante Erinnerungen fallen weg', async () => {
    await tx((c) => planIntake(c, pid, at(MO, '06:00')));
    await pool.query(`update patient set intake_enabled = false where id = $1`, [pid]);
    await tx((c) => planIntake(c, pid, at(MO, '06:10')));
    assert.ok((await q(`select cancel_reason from notification where patient_id = $1 and kind = 'INTAKE'`, [pid])).every((r) => r.cancel_reason === 'Erinnerung aus'));
    await pool.query(`update patient set intake_enabled = true where id = $1`, [pid]);
  });
});

describe('«Genommen» zählt mit', () => {
  const setPlan = (n: number, t: Date) => pool.query(`update medication set tablets_on_hand = $2, counted_at = $3, dose_schema = '1-1-0', tablets_per_day = 2, pause_weekdays = '{}' where patient_id = $1`, [pid, n, t]);
  const left = async (t: Date) => supply(await one('select * from medication where patient_id = $1', [pid]), t).tabletsLeft;

  test('früher genommen: Vorrat sinkt sofort, die Engine zieht die Dosis nicht doppelt ab', async () => {
    await setPlan(10, at(MO, '06:00'));
    assert.equal(await left(at(MO, '07:00')), 10);
    const r = await tx((c) => recordIntake(c, pid, 1, true, at(MO, '07:00')));
    assert.equal(r.tabletsLeft, 9);
    assert.equal(await left(at(MO, '09:00')), 9, 'um 8 Uhr nicht nochmals');
    assert.equal(await left(at(MO, '13:00')), 8, 'Mittagsdosis wie geplant');
  });

  test('später genommen: nichts doppelt; zweite Dosis früh: erste mitgerechnet', async () => {
    await setPlan(10, at(MO, '06:00'));
    assert.equal((await tx((c) => recordIntake(c, pid, 1, true, at(MO, '09:00')))).tabletsLeft, 9);
    await setPlan(10, at(DI, '06:00'));
    await pool.query(`delete from intake_log where patient_id = $1`, [pid]);
    assert.equal((await tx((c) => recordIntake(c, pid, 2, true, at(DI, '07:15')))).tabletsLeft, 8, 'Dosis 1 und 2 vor 8 Uhr');
    assert.equal(await left(at(DI, '13:00')), 8);
  });

  test('ausgelassen: Tablette bleibt im Vorrat, kein Vorwurf; doppelt tippen ändert nichts', async () => {
    await setPlan(10, at(MO, '06:00'));
    const r = await tx((c) => recordIntake(c, pid, 1, false, at(MO, '10:00')));
    assert.equal(r.tabletsLeft, 10);
    const again = await tx((c) => recordIntake(c, pid, 1, true, at(MO, '10:05')));
    assert.equal(again.already, true);
    const t = await tx((c) => today(c, pid, at(MO, '10:10')));
    assert.deepEqual(t.doses.map((d) => d.state), ['skipped', 'open']);
    // Nächster Tag: offen ist wieder offen, nichts «verpasst»
    const tomorrow = await tx((c) => today(c, pid, at(DI, '07:00')));
    assert.deepEqual(tomorrow.doses.map((d) => d.state), ['open', 'open']);
    assert.ok(!JSON.stringify(tomorrow).match(/verpasst|vergessen|missed/i));
  });
});

describe('API', () => {
  let P: Record<string, string>;
  before(async () => {
    const a = await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code: DEMO_CODES.luca, birthYear: 1991, deviceName: 'T', pin: '482913' }, remoteAddress: '10.111.0.1' });
    P = { authorization: `Bearer ${a.json().token}` };
  });

  test('Einstellung: Standard aus und 07:30; zweite Dosis nur mit passendem Plan, später als die erste', async () => {
    let h = (await app.inject({ url: '/api/patient/home', headers: P })).json();
    assert.deepEqual([h.intake.enabled, h.intake.time1, h.intake.time2, h.intake.secondPossible], [false, '07:30', null, false]);
    const set = (b: object) => app.inject({ method: 'POST', url: '/api/patient/intake-settings', headers: P, payload: b });
    assert.equal((await set({ enabled: true, time1: '07:30', time2: '12:00' })).json().code, 'NO_SECOND_DOSE', 'Luca: 1-0-0');
    assert.equal((await set({ enabled: true, time1: '06:30', time2: null })).statusCode, 400, 'Ruhezeit');
    assert.equal((await set({ enabled: true, time1: '08:00', time2: null })).statusCode, 200);
    h = (await app.inject({ url: '/api/patient/home', headers: P })).json();
    assert.deepEqual([h.intake.enabled, h.intake.time1, h.intake.doses.length], [true, '08:00', 1]);
    assert.ok(await one(`select 1 from notification n join patient p on p.id = n.patient_id where p.ref = 'P-1001' and n.kind = 'INTAKE' and n.cancelled_at is null`));
  });

  test('«Genommen» über die API: einmal pro Dosis und Tag, protokolliert ohne Medikament', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/patient/intake', headers: P, payload: { dose: 1, taken: true } });
    assert.equal(r.statusCode, 200);
    assert.equal(r.json().already, false);
    assert.equal((await app.inject({ method: 'POST', url: '/api/patient/intake', headers: P, payload: { dose: 1, taken: true } })).json().already, true);
    assert.equal((await app.inject({ method: 'POST', url: '/api/patient/intake', headers: P, payload: { dose: 2, taken: true } })).statusCode, 400, 'Plan hat keine zweite Dosis');
    const h = (await app.inject({ url: '/api/patient/home', headers: P })).json();
    assert.equal(h.intake.doses[0].state, 'taken');
    const a = await one(`select details from audit_log where action = 'intake.taken' order by id desc limit 1`);
    assert.deepEqual(a.details, { dose: 1 });
  });
});
