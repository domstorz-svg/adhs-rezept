// Austritt, Löschung nach Frist, Standorte von Konten ändern.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/server.js';
import { seed, DEMO_PASSWORD, DEMO_CODES } from '../src/seed.js';
import { pool, one, q, tx } from '../src/db.js';
import { totpAt } from '../src/crypto.js';
import { verifyChain } from '../src/audit.js';
import { runRetention } from '../src/retention.js';

let app: Awaited<ReturnType<typeof buildApp>>;
before(async () => { await seed(); app = await buildApp(); });
after(async () => { await app.close(); await pool.end(); });

const H = { 'x-requested-with': 'cockpit' };
let n = 0;
const ip = () => `10.88.0.${++n}`;
async function login(email: string) {
  let r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email, password: DEMO_PASSWORD }, remoteAddress: ip() });
  const cookie = String(r.headers['set-cookie']).split(';')[0];
  const { secret } = (await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/setup', headers: { cookie, ...H } })).json();
  r = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/verify', headers: { cookie, ...H }, payload: { code: totpAt(secret, Math.floor(Date.now() / 30000)) }, remoteAddress: ip() });
  assert.equal(r.statusCode, 200, r.body);
  return String(r.headers['set-cookie']).split(';')[0];
}
const post = (c: string, url: string, payload: object = {}) => app.inject({ method: 'POST', url: `/api/staff${url}`, headers: { cookie: c, ...H }, payload });
const get = async (c: string, url: string) => (await app.inject({ url: `/api/staff${url}`, headers: { cookie: c } })).json();
const idOf = async (ref: string) => (await one('select id from patient where ref = $1', [ref])).id as string;
const NIGHT = new Date(Date.UTC(2027, 0, 15, 2, 0)); // 03:00 in Zürich

describe('Austritt', () => {
  let mpa: string, luca: string, token: string;
  before(async () => {
    mpa = await login('brunner@demo.example'); luca = await idOf('P-1001');
    token = (await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code: DEMO_CODES.luca, birthYear: 1991, deviceName: 'T', pin: '482913' }, remoteAddress: ip() })).json().token;
    await app.inject({ url: '/api/patient/home', headers: { authorization: `Bearer ${token}` } }); // Autopilot bereitet vor
  });

  test('Zugang sofort zu, offene Bestellung zurückgezogen, keine Erinnerungen, nicht mehr in den Listen', async () => {
    assert.equal((await post(mpa, `/patients/${luca}/leave`)).statusCode, 200);
    assert.equal((await app.inject({ url: '/api/patient/home', headers: { authorization: `Bearer ${token}` } })).statusCode, 401);
    assert.equal(await one(`select 1 from rx_order where patient_id = $1 and status not in ('ABGEGEBEN','ZURUECKGEZOGEN')`, [luca]), undefined);
    assert.equal(await one('select 1 from notification where patient_id = $1 and sent_at is null and cancelled_at is null', [luca]), undefined);
    assert.ok(!(await get(mpa, '/recall')).some((p: any) => p.id === luca));
    assert.ok((await get(mpa, '/patients')).find((p: any) => p.id === luca).leftAt);
    assert.equal((await post(mpa, `/patients/${luca}/activation-code`)).json().code, 'LEFT');
    assert.equal((await post(mpa, `/patients/${luca}/leave`)).statusCode, 409);
  });

  test('zurücknehmen: neuer Code wieder möglich', async () => {
    assert.equal((await post(mpa, `/patients/${luca}/rejoin`)).statusCode, 200);
    assert.equal((await post(mpa, `/patients/${luca}/rejoin`)).statusCode, 409);
    assert.equal((await post(mpa, `/patients/${luca}/activation-code`)).statusCode, 200);
  });

  test('Rezept unterwegs: zuerst abschliessen', async () => {
    const graf = await login('graf@demo.example');
    const r = await post(graf, `/patients/${await idOf('P-1004')}/leave`);
    assert.equal(r.statusCode, 409);
    assert.equal(r.json().code, 'OPEN_ORDER');
  });

  test('anderer Standort: 404', async () => {
    assert.equal((await post(mpa, `/patients/${await idOf('P-1003')}/leave`)).statusCode, 404);
  });
});

describe('Löschung nach Frist', () => {
  test('nur nachts und nur mit ausdrücklicher Einstellung', async () => {
    assert.equal(await runRetention(NIGHT), null, 'Standard: aus');
    assert.equal(await runRetention(new Date(Date.UTC(2027, 0, 15, 11, 0)), true), null, 'tagsüber nie');
  });

  test('2 Jahre nach Austritt ist alles weg, das Protokoll bleibt gültig; andere bleiben', async () => {
    const nina = await idOf('P-1002'), tim = await idOf('P-1007');
    const order = await one('select id from rx_order where patient_id = $1 limit 1', [nina]);
    const staff = await one(`select id from staff_user where role = 'ARZT' limit 1`);
    await pool.query(`insert into warning_event (order_id, rule_id, rule_version, ruleset_version, level, decision, overridden, staff_id) values ($1,'x',1,'R','ACHTUNG','approve',true,$2)`, [order.id, staff.id]);
    await pool.query(`update patient set left_at = $2::timestamptz - interval '25 months' where id = $1`, [nina, NIGHT]);
    await pool.query(`update patient set left_at = $2::timestamptz - interval '23 months' where id = $1`, [tim, NIGHT]);
    const before = (await one('select count(*)::int n from patient')).n;
    const r = await runRetention(NIGHT, true);
    assert.equal(r!.patients, 1);
    assert.equal((await one('select count(*)::int n from patient')).n, before - 1);
    // Jede Tabelle mit patient_id: nichts mehr von dieser Person.
    for (const t of await q(`select table_name from information_schema.columns where table_schema = 'public' and column_name = 'patient_id'`)) {
      assert.equal((await one(`select count(*)::int n from ${t.table_name} where patient_id = $1`, [nina])).n, 0, t.table_name);
    }
    assert.equal((await one('select count(*)::int n from order_event where order_id = $1', [order.id])).n, 0);
    assert.ok(await one('select 1 from patient where id = $1', [tim]), 'Frist noch nicht um');
    assert.ok(await one(`select 1 from audit_log where action = 'patient.purged' and entity_id = 'P-1002'`));
    assert.equal((await verifyChain(pool)).ok, true);
  });

  test('Betriebsdaten nach 90 Tagen, neuere bleiben', async () => {
    const id = await idOf('P-1005');
    await pool.query(`insert into intake_log (patient_id, day, dose, taken) values ($1, ($2::timestamptz - interval '95 days')::date, 1, true), ($1, ($2::timestamptz - interval '80 days')::date, 1, true)`, [id, NIGHT]);
    const r = await runRetention(NIGHT, true);
    assert.equal(r!.intake, 1);
    assert.equal((await q('select 1 from intake_log where patient_id = $1', [id])).length, 1);
  });

  test('ausserhalb des Lösch-Jobs bleibt der Verlauf unveränderlich', async () => {
    await assert.rejects(pool.query('delete from order_event'));
    await assert.rejects(pool.query(`update order_event set reason = 'x'`));
    await assert.rejects(tx(async (c) => { await c.query(`select set_config('app.purge','on',true)`); await c.query('delete from audit_log'); }), /unveränderlich/);
    await assert.rejects(tx(async (c) => { await c.query(`select set_config('app.purge','on',true)`); await c.query(`update order_event set reason = 'x'`); }));
  });
});

describe('Standorte von Konten', () => {
  test('Admin ändert Standorte: die MPA sieht sofort nur noch die neuen', async () => {
    const admin = await login('admin@demo.example'), rossi = await login('rossi@demo.example');
    const users = await get(admin, '/users'), meta = await get(admin, '/meta');
    const u = users.find((x: any) => x.email === 'rossi@demo.example');
    const A = meta.sites.find((s: any) => s.name === 'Standort A').id;
    assert.ok((await get(rossi, '/patients')).every((p: any) => p.site === 'Standort B'));
    assert.equal((await post(admin, `/users/${u.id}/sites`, { siteIds: [A] })).statusCode, 200);
    const seen = await get(rossi, '/patients');
    assert.ok(seen.length && seen.every((p: any) => p.site === 'Standort A'));
    assert.equal((await post(admin, `/users/${u.id}/sites`, { siteIds: [] })).statusCode, 200);
    assert.equal((await get(rossi, '/patients')).length, 0, 'ohne Standort: niemand');
    assert.equal((await post(admin, `/users/${u.id}/sites`, { siteIds: [u.id] })).statusCode, 404, 'unbekannter Standort');
    const lead = users.find((x: any) => x.role === 'LEITUNG');
    assert.equal((await post(admin, `/users/${lead.id}/sites`, { siteIds: [A] })).json().code, 'NO_SITES');
  });
});
