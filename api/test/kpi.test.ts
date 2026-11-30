// Leitungs-Kennzahlen: PDC (Nordstern), Durchlaufzeit, Anteil Autopilot, Notfälle pro Monat, Routine-Zeit, Vorrat bei Bestellung.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { pdc } from '../src/kpi.js';
import { buildApp } from '../src/server.js';
import { seed, DEMO_PASSWORD, DEMO_CODES } from '../src/seed.js';
import { pool } from '../src/db.js';
import { totpAt } from '../src/crypto.js';

const D = 86_400_000;
const T = Date.UTC(2026, 11, 1);

describe('PDC (rein)', () => {
  test('lückenlos: 100 %', () => {
    assert.deepEqual(pdc([{ at: T - 40 * D, days: 30 }, { at: T - 10 * D, days: 30 }], T - 30 * D, T), { covered: 30, observed: 30 });
  });
  test('Lücke von 5 Tagen', () => {
    const r = pdc([{ at: T - 30 * D, days: 20 }, { at: T - 5 * D, days: 30 }], T - 30 * D, T);
    assert.deepEqual(r, { covered: 25, observed: 30 });
  });
  test('Übertrag: zu früh bezogen verschiebt nach hinten statt doppelt zu zählen', () => {
    const r = pdc([{ at: T - 30 * D, days: 30 }, { at: T - 25 * D, days: 30 }], T - 30 * D, T + 30 * D);
    assert.equal(r.covered, 60);
  });
  test('beobachtet erst ab dem ersten Bezug; ohne Bezug nicht im Nenner', () => {
    assert.deepEqual(pdc([{ at: T - 10 * D, days: 30 }], T - 30 * D, T), { covered: 10, observed: 10 });
    assert.deepEqual(pdc([], T - 30 * D, T), { covered: 0, observed: 0 });
  });
});

describe('Über die API', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  const H = { 'x-requested-with': 'cockpit' };
  async function login(email: string) {
    await pool.query('update staff_user set totp_last_counter = null, totp_enabled = false, totp_secret_enc = null where email = $1', [email]);
    let r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email, password: DEMO_PASSWORD }, remoteAddress: '10.101.0.1' });
    const cookie = String(r.headers['set-cookie']).split(';')[0];
    const secret = (await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/setup', headers: { cookie, ...H } })).json().secret;
    r = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/verify', headers: { cookie, ...H }, payload: { code: totpAt(secret, Math.floor(Date.now() / 30000)) }, remoteAddress: '10.101.0.1' });
    return String(r.headers['set-cookie']).split(';')[0];
  }
  before(async () => { await seed(); app = await buildApp(); });
  after(async () => { await app.close(); await pool.end(); });

  test('Kennzahlen für die Leitung: Nordstern, Durchlaufzeit, Autopilot, Notfälle; keine Namen', async () => {
    // Ein Autopilot-Versand und ein Notfall, damit die Zahlen etwas zeigen.
    const a = await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code: DEMO_CODES.luca, birthYear: 1991, deviceName: 'T', pin: '482913' }, remoteAddress: '10.101.0.2' });
    const P = { authorization: `Bearer ${a.json().token}` };
    await app.inject({ url: '/api/patient/home', headers: P });
    await app.inject({ method: 'POST', url: '/api/patient/orders/current/send', headers: P });
    const lead = await login('leitung@demo.example');
    const r = await app.inject({ url: '/api/staff/stats', headers: { cookie: lead } });
    assert.equal(r.statusCode, 200);
    const k = r.json().kpis;
    assert.ok(k.northStar.pdc30 > 0.8 && k.northStar.pdc30 <= 1, String(k.northStar.pdc30));
    assert.ok(k.northStar.patients >= 5);
    assert.equal(k.northStar.target, 0.95);
    assert.ok(k.throughputHours.median > 0 && k.throughputHours.samples >= 3);
    assert.ok(k.autopilotShare.auto >= 1 && k.autopilotShare.share > 0 && k.autopilotShare.share < 1);
    assert.equal(k.emergenciesPerMonth.length, 6);
    assert.ok(k.supplyDaysAtOrder.median !== null);
    assert.doesNotMatch(r.body, /Luca|Nina|Jonas|Sara|Marc|Elena/);
  });

  test('Notfälle pro Monat und Routine-Zeit zählen mit', async () => {
    await pool.query(`update rx_order set flags = flags || '["NOTFALL"]'::jsonb where no = 2038`);
    await pool.query(`update rx_order set decision_lane = 'ROUTINE', decision_ms = 9000, decided_at = now() where no = 2036`);
    const lead = await login('leitung@demo.example');
    const k = (await app.inject({ url: '/api/staff/stats', headers: { cookie: lead } })).json().kpis;
    assert.ok(k.emergenciesPerMonth.at(-1).n >= 1);
    assert.equal(k.routineDecisionSeconds.median, 9);
  });
});
