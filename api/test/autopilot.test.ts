// Autopilot-Nachbestellung: vorbereiten bei Schwelle, «Passt, senden», «Etwas ändern», Einstellungen, Verfall, Job.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/server.js';
import { seed, DEMO_PASSWORD, DEMO_CODES } from '../src/seed.js';
import { pool, one, q, tx } from '../src/db.js';
import { totpAt } from '../src/crypto.js';
import { runJobs } from '../src/jobs.js';
import { expireStale } from '../src/orderState.js';

let app: Awaited<ReturnType<typeof buildApp>>;
before(async () => { await seed(); app = await buildApp(); });
after(async () => { await app.close(); await pool.end(); });

const H = { 'x-requested-with': 'cockpit' };
const cookieOf = (r: any) => String(r.headers['set-cookie']).split(';')[0];
let ipN = 0;
const ip = () => `10.91.0.${++ipN}`;
const good = { Wirkung: 'gut', Nebenwirkungen: 'keine', Schlaf: 'gut' };

async function activate(code: string, birthYear: number) {
  const r = await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code, birthYear, deviceName: 'T', pin: '482913' }, remoteAddress: ip() });
  assert.equal(r.statusCode, 200, r.body);
  return { authorization: `Bearer ${r.json().token}` };
}
const home = async (P: Record<string, string>) => (await app.inject({ url: '/api/patient/home', headers: P })).json();
const post = (url: string, P: Record<string, string>, payload?: object) => app.inject({ method: 'POST', url, headers: P, payload: payload ?? {} });

async function staff(email: string) {
  await pool.query('update staff_user set totp_last_counter = null, totp_enabled = false, totp_secret_enc = null where email = $1', [email]);
  const a = ip();
  let r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email, password: DEMO_PASSWORD }, remoteAddress: a });
  const cookie = cookieOf(r);
  const secret = (await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/setup', headers: { cookie, ...H } })).json().secret;
  r = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/verify', headers: { cookie, ...H }, payload: { code: totpAt(secret, Math.floor(Date.now() / 30000)) }, remoteAddress: a });
  return cookieOf(r);
}

describe('Autopilot', () => {
  let luca: Record<string, string>;
  before(async () => { luca = await activate(DEMO_CODES.luca, 1991); });

  test('bei 9 Tagen (Schwelle 10) liegt eine fertige Bestellung mit dem letzten Check-in bereit, die Ärztin sieht sie noch nicht', async () => {
    const h = await home(luca);
    assert.deepEqual(h.autopilot, { on: true, days: 10, chosen: false });
    assert.equal(h.order.status, 'VORBEREITET');
    assert.deepEqual(h.order.prepared.checkin, good);
    assert.equal(h.order.months, 1, 'sichere, häufigste Wahl vorbelegt (G7)');
    const doc = await staff('keller@demo.example');
    const open = (await app.inject({ url: '/api/staff/orders/open', headers: { cookie: doc } })).json();
    assert.ok(!open.some((o: any) => o.patient.name === 'Luca M.'), 'Entwurf ist noch keine Bestellung');
    assert.equal((await home(luca)).order.id, h.order.id, 'nicht doppelt vorbereitet');
  });

  test('«Passt, senden»: ein Tipp, Ereignis mit Grund, danach bei der Ärztin', async () => {
    const r = await post('/api/patient/orders/current/send', luca);
    assert.equal(r.statusCode, 200, r.body);
    const h = await home(luca);
    assert.equal(h.order.status, 'GESENDET');
    assert.deepEqual(h.order.events.map((e: any) => e.state), ['VORBEREITET', 'GESENDET']);
    const ev = await one(`select actor_type, reason from order_event where order_id = $1 and to_state = 'GESENDET'`, [h.order.id]);
    assert.deepEqual([ev.actor_type, ev.reason], ['PATIENT', 'Autopilot: vom Patienten bestätigt']);
    const doc = await staff('keller@demo.example');
    const open = (await app.inject({ url: '/api/staff/orders/open', headers: { cookie: doc } })).json();
    assert.ok(open.some((o: any) => o.id === h.order.id));
    assert.equal((await post('/api/patient/orders/current/send', luca)).statusCode, 409, 'nur einmal');
  });

  test('ohne früheren Check-in: Senden verlangt die Fragen, «Etwas ändern» sendet mit neuen Antworten', async () => {
    const mpa = await staff('brunner@demo.example');
    const meta = (await app.inject({ url: '/api/staff/meta', headers: { cookie: mpa } })).json();
    const r = await app.inject({ method: 'POST', url: '/api/staff/patients', headers: { cookie: mpa, ...H }, payload: { name: 'Auto A.', birthYear: 1990, siteId: meta.sites[0].id, pharmacyId: meta.pharmacies[0].id, doctorId: meta.doctors[0].id, medication: 'Methylphenidat 10 mg', doseSchema: '1-0-0', tabletsOnHand: 6 } });
    const P = await activate(r.json().activationCode, 1990);
    const h = await home(P);
    assert.equal(h.order.status, 'VORBEREITET');
    assert.deepEqual(h.order.prepared, { needsCheckin: true, checkin: null });
    const s = await post('/api/patient/orders/current/send', P);
    assert.equal(s.statusCode, 409);
    assert.equal(s.json().code, 'CHECKIN_NEEDED');
    const o = await post('/api/patient/orders', P, { Wirkung: 'mittel', Nebenwirkungen: 'keine', Schlaf: 'gut', months: 1 });
    assert.equal(o.statusCode, 200, o.body);
    assert.equal(o.json().id, h.order.id, 'die vorbereitete Bestellung wird verwendet');
    const after = await home(P);
    assert.equal(after.order.status, 'GESENDET');
    const ev = await one(`select reason from order_event where order_id = $1 and to_state = 'GESENDET'`, [h.order.id]);
    assert.match(ev.reason, /angepasst/);
  });

  test('Einstellungen: Schwelle 7–14, ausschalten zieht den Entwurf zurück, danach Pause von 72 h', async () => {
    const elena = await activate(DEMO_CODES.elena, 2001); // 20 Tage Vorrat
    assert.equal((await home(elena)).order, null, '20 Tage: noch nichts vorbereitet');
    for (const d of [6, 15]) assert.equal((await post('/api/patient/settings', elena, { autopilot: true, autopilotDays: d })).statusCode, 400, String(d));
    assert.equal((await post('/api/patient/settings', elena, { autopilot: true, autopilotDays: 14 })).statusCode, 200);
    await post('/api/patient/supply', elena, { tabletsLeft: 12 });
    let h = await home(elena);
    assert.deepEqual(h.autopilot, { on: true, days: 14, chosen: true });
    assert.equal(h.order.status, 'VORBEREITET', '12 Tage ≤ Schwelle 14');
    assert.equal((await post('/api/patient/settings', elena, { autopilot: false, autopilotDays: 14 })).statusCode, 200);
    h = await home(elena);
    assert.equal(h.order.status, 'ZURUECKGEZOGEN');
    await post('/api/patient/settings', elena, { autopilot: true, autopilotDays: 14 });
    assert.equal((await home(elena)).order.status, 'ZURUECKGEZOGEN', 'nicht sofort wieder vorbereitet (72 h Pause)');
  });

  test('steigt der Vorrat deutlich über die Schwelle, verfällt der Entwurf; Entwürfe des Autopiloten verfallen nicht nach 48 h', async () => {
    const mpa = await staff('brunner@demo.example');
    const meta = (await app.inject({ url: '/api/staff/meta', headers: { cookie: mpa } })).json();
    const r = await app.inject({ method: 'POST', url: '/api/staff/patients', headers: { cookie: mpa, ...H }, payload: { name: 'Auto B.', birthYear: 1990, siteId: meta.sites[0].id, pharmacyId: meta.pharmacies[0].id, doctorId: meta.doctors[0].id, medication: 'Methylphenidat 10 mg', doseSchema: '1-0-0', tabletsOnHand: 8 } });
    const P = await activate(r.json().activationCode, 1990);
    const h = await home(P);
    assert.equal(h.order.status, 'VORBEREITET');
    await pool.query(`update rx_order set created_at = now() - interval '3 days' where id = $1`, [h.order.id]);
    await tx((c) => expireStale(c));
    assert.equal((await home(P)).order.status, 'VORBEREITET', 'Autopilot-Entwurf bleibt');
    await post('/api/patient/supply', P, { tabletsLeft: 40 });
    const after = await home(P);
    assert.equal(after.order.status, 'VERFALLEN');
    const ev = await one(`select actor_type, reason from order_event where order_id = $1 and to_state = 'VERFALLEN'`, [h.order.id]);
    assert.deepEqual([ev.actor_type, ev.reason], ['SYSTEM', 'Vorrat reicht wieder']);
  });

  test('Job: bereitet nur für aktivierte Personen mit Gerät vor (Nina, 3 Tage, ohne App: nichts)', async () => {
    const res = await runJobs();
    assert.equal(typeof res.prepared, 'number');
    const nina = await q(`select o.status from rx_order o join patient p on p.id = o.patient_id where p.ref = 'P-1002' and o.status = 'VORBEREITET'`);
    assert.equal(nina.length, 0);
  });

  test('Protokoll: Vorbereitung durch das System, Senden durch den Patienten', async () => {
    const rows = await q(`select actor_type, action from audit_log where action in ('order.prepared', 'order.submitted') order by id`);
    assert.ok(rows.some((r) => r.action === 'order.prepared' && r.actor_type === 'SYSTEM'));
    assert.ok(rows.some((r) => r.action === 'order.submitted' && r.actor_type === 'PATIENT'));
  });
});
