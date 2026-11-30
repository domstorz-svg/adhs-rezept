// End-to-End über die API: Patient bestellt, Ärztin gibt frei, MPA versendet, Patient holt ab.
// Läuft gegen die lokale Datenbank und setzt sie dafür auf die Demo-Daten zurück.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/server.js';
import { seed, DEMO_PASSWORD, DEMO_CODES } from '../src/seed.js';
import { pool, one } from '../src/db.js';
import { decrypt, totpNow } from '../src/crypto.js';
import { ctx } from '../src/fields.js';

let app: Awaited<ReturnType<typeof buildApp>>;
before(async () => { await seed(); app = await buildApp(); });
after(async () => { await app.close(); await pool.end(); });

const H = { 'x-requested-with': 'cockpit' };
const cookieOf = (r: any) => String(r.headers['set-cookie']).split(';')[0];

async function staffLogin(email: string) {
  let r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email, password: DEMO_PASSWORD } });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().next, 'MFA_SETUP');
  const cookie = cookieOf(r);
  r = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/setup', headers: { cookie , ...H } });
  const { secret } = r.json();
  r = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/verify', headers: { cookie , ...H }, payload: { code: '000000' } });
  assert.equal(r.statusCode, 401);
  r = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/verify', headers: { cookie , ...H }, payload: { code: totpNow(secret) } });
  assert.equal(r.statusCode, 200, r.body);
  const full = cookieOf(r);
  // alte Sitzung (vor 2FA) darf nicht weiterleben
  r = await app.inject({ url: '/api/staff/auth/me', headers: { cookie } });
  assert.equal(r.statusCode, 401);
  return full;
}

test('ganzer Ablauf', async () => {
  // App aktivieren
  let r = await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code: DEMO_CODES.luca, birthYear: 1990, deviceName: 'Test', pin: '482913' } });
  assert.equal(r.statusCode, 401, 'falscher Jahrgang');
  r = await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code: DEMO_CODES.luca.toLowerCase(), birthYear: 1991, deviceName: 'Test', pin: '482913' } });
  assert.equal(r.statusCode, 200, r.body);
  const { deviceId, deviceSecret } = r.json();
  r = await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code: DEMO_CODES.luca, birthYear: 1991, deviceName: 'X', pin: '482913' } });
  assert.equal(r.statusCode, 401, 'Code nur einmal');
  r = await app.inject({ method: 'POST', url: '/api/patient/unlock', payload: { deviceId, deviceSecret, pin: '111112' } });
  assert.equal(r.statusCode, 401);
  r = await app.inject({ method: 'POST', url: '/api/patient/unlock', payload: { deviceId, deviceSecret, pin: '482913' } });
  const P = { authorization: `Bearer ${r.json().token}` };

  r = await app.inject({ url: '/api/patient/home', headers: P });
  assert.equal(r.json().supplyDays, 9);
  // Autopilot (Standard an, Schwelle 10 Tage): Bei 9 Tagen liegt die Bestellung mit dem letzten Check-in bereit.
  assert.equal(r.json().order.status, 'VORBEREITET');
  assert.equal(r.json().order.autopilot, true);
  assert.deepEqual(r.json().order.prepared, { needsCheckin: false, checkin: { Wirkung: 'gut', Nebenwirkungen: 'keine', Schlaf: 'gut' } });

  r = await app.inject({ method: 'POST', url: '/api/patient/orders', headers: P, payload: { Wirkung: 'gut', Nebenwirkungen: 'keine', Schlaf: 'gut', months: 1 } });
  assert.equal(r.statusCode, 200, r.body);
  const orderId = r.json().id;
  r = await app.inject({ method: 'POST', url: '/api/patient/orders', headers: P, payload: { Wirkung: 'gut', Nebenwirkungen: 'keine', Schlaf: 'gut', months: 1 } });
  assert.equal(r.statusCode, 409, 'nur eine offene Bestellung');
  r = await app.inject({ method: 'POST', url: '/api/patient/orders', headers: P, payload: { Wirkung: '<script>', Nebenwirkungen: 'keine', Schlaf: 'gut', months: 1 } });
  assert.equal(r.statusCode, 400);

  // Check-in liegt verschlüsselt in der DB
  const raw = await one('select checkin_enc, patient_id from rx_order where id = $1', [orderId]);
  assert.ok(raw.checkin_enc.startsWith('v2.') && !raw.checkin_enc.includes('gut'));
  assert.equal(JSON.parse(decrypt(raw.checkin_enc, ctx.checkin(raw.patient_id))).Wirkung, 'gut');

  const mpa = await staffLogin('brunner@demo.example');
  const arzt = await staffLogin('keller@demo.example');
  const huber = await staffLogin('huber@demo.example');

  r = await app.inject({ method: 'POST', url: `/api/staff/orders/${orderId}/approve`, headers: { cookie: mpa, ...H }, payload: { months: 1 } });
  assert.equal(r.statusCode, 403, 'MPA darf nicht freigeben');
  r = await app.inject({ method: 'POST', url: `/api/staff/orders/${orderId}/approve`, headers: { cookie: huber, ...H }, payload: { months: 1 } });
  assert.equal(r.statusCode, 404, 'fremde Ärztin an anderem Standort: sieht die Bestellung nicht einmal');
  r = await app.inject({ method: 'POST', url: `/api/staff/orders/${orderId}/approve`, headers: { cookie: arzt }, payload: { months: 1 } });
  assert.equal(r.statusCode, 403, 'ohne CSRF-Header');

  r = await app.inject({ url: '/api/staff/orders/open', headers: { cookie: arzt } });
  const open = r.json();
  assert.equal(open[0].patient.name, 'Nina R.', 'dringendste zuerst');
  assert.ok(open.find((o: any) => o.id === orderId));

  r = await app.inject({ method: 'POST', url: `/api/staff/orders/${orderId}/approve`, headers: { cookie: arzt, ...H }, payload: { months: 1 } });
  assert.equal(r.statusCode, 200, r.body);
  r = await app.inject({ method: 'POST', url: `/api/staff/orders/${orderId}/approve`, headers: { cookie: arzt, ...H }, payload: { months: 1 } });
  assert.equal(r.statusCode, 409, 'nicht doppelt');

  r = await app.inject({ method: 'POST', url: `/api/staff/orders/${orderId}/ship`, headers: { cookie: mpa, ...H }, payload: { formNo: 'ZH 0481 9999' } });
  assert.equal(r.statusCode, 409, 'erst drucken und unterschreiben');
  for (const step of ['printed', 'signed']) {
    r = await app.inject({ method: 'POST', url: `/api/staff/orders/${orderId}/${step}`, headers: { cookie: mpa, ...H } });
    assert.equal(r.statusCode, 200, r.body);
  }
  r = await app.inject({ method: 'POST', url: `/api/staff/orders/${orderId}/ship`, headers: { cookie: mpa, ...H }, payload: { formNo: 'ZH 0481 9999' } });
  assert.equal(r.statusCode, 200, r.body);
  r = await app.inject({ method: 'POST', url: `/api/staff/orders/${orderId}/ready`, headers: { cookie: mpa, ...H } });
  assert.equal(r.statusCode, 200);
  r = await app.inject({ method: 'POST', url: '/api/patient/orders/current/pickup', headers: P });
  assert.equal(r.statusCode, 200);
  r = await app.inject({ url: '/api/patient/home', headers: P });
  assert.equal(r.json().supplyDays, 39);
  assert.deepEqual(r.json().order.events.map((e: any) => e.state),
    ['VORBEREITET', 'GESENDET', 'FREIGEGEBEN', 'GEDRUCKT', 'UNTERSCHRIEBEN', 'VERSENDET', 'EINGETROFFEN', 'ABGEGEBEN'], 'App liest dieselben Ereignisse');

  // Leitung sieht Kennzahlen, aber keine Freigabe-Liste
  const leitung = await staffLogin('leitung@demo.example');
  r = await app.inject({ url: '/api/staff/orders/open', headers: { cookie: leitung } });
  assert.equal(r.statusCode, 403);
  r = await app.inject({ url: '/api/staff/stats', headers: { cookie: leitung } });
  assert.equal(r.statusCode, 200);

  // Protokoll: Kette intakt, Datenbank verweigert Änderungen
  r = await app.inject({ url: '/api/staff/audit/verify', headers: { cookie: leitung } });
  assert.equal(r.json().ok, true);
  await assert.rejects(pool.query('update audit_log set actor_label = $1', ['x']));
  await assert.rejects(pool.query('delete from audit_log'));

  // Alle Geräte abmelden
  r = await app.inject({ method: 'POST', url: '/api/patient/devices/logout-all', headers: P });
  r = await app.inject({ method: 'POST', url: '/api/patient/unlock', payload: { deviceId, deviceSecret, pin: '482913' } });
  assert.equal(r.statusCode, 401);
});

test('Sperre nach 5 falschen Passwörtern gilt für diese IP, nicht für andere', async () => {
  for (let i = 0; i < 5; i++) await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email: 'admin@demo.example', password: 'falsch' }, remoteAddress: '10.0.0.1' });
  let r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email: 'admin@demo.example', password: DEMO_PASSWORD }, remoteAddress: '10.0.0.1' });
  assert.equal(r.statusCode, 423, 'gesperrte IP kommt auch mit richtigem Passwort nicht rein');
  r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email: 'admin@demo.example', password: DEMO_PASSWORD }, remoteAddress: '10.0.1.1' });
  assert.equal(r.statusCode, 200, 'andere IP (z. B. Praxis) ist nicht ausgesperrt');
});
