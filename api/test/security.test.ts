// Sicherheits-Tests: Rollen, Sitzungen, 2FA, CSRF, Patienten-Isolation, Eingaben, Header.
// Läuft gegen die lokale Datenbank und setzt sie dafür auf die Demo-Daten zurück.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/server.js';
import { seed, DEMO_PASSWORD, DEMO_CODES } from '../src/seed.js';
import { pool, one } from '../src/db.js';
import { totpAt } from '../src/crypto.js';
import { resolveDemoMode } from '../src/config.js';

let app: Awaited<ReturnType<typeof buildApp>>;
before(async () => { await seed(); app = await buildApp(); });
after(async () => { await app.close(); await pool.end(); });

const H = { 'x-requested-with': 'cockpit' };
const cookieOf = (r: any) => String(r.headers['set-cookie']).split(';')[0];
const secrets = new Map<string, string>();
let ipN = 0;
const freshIp = () => `10.9.${Math.floor(++ipN / 250)}.${ipN % 250}`; // eigene IP je Anmeldung, damit Rate-Limits nicht stören

/** Login mit Passwort + 2FA. Setzt den Replay-Zähler zurück, damit Tests sich mehrfach anmelden können. */
async function login(email: string): Promise<string> {
  await pool.query('update staff_user set totp_last_counter = null where email = $1', [email]);
  const remoteAddress = freshIp();
  let r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email, password: DEMO_PASSWORD }, remoteAddress });
  assert.equal(r.statusCode, 200, r.body);
  const cookie = cookieOf(r);
  if (r.json().next === 'MFA_SETUP') {
    r = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/setup', headers: { cookie, ...H } });
    secrets.set(email, r.json().secret);
  }
  const code = totpAt(secrets.get(email)!, Math.floor(Date.now() / 30000));
  r = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/verify', headers: { cookie, ...H }, payload: { code }, remoteAddress });
  assert.equal(r.statusCode, 200, r.body);
  return cookieOf(r);
}

async function activate(code: string, birthYear: number) {
  const r = await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code, birthYear, deviceName: 'Test', pin: '482913' }, remoteAddress: freshIp() });
  assert.equal(r.statusCode, 200, r.body);
  return r.json() as { deviceId: string; deviceSecret: string; token: string };
}

const get = (url: string, cookie: string) => app.inject({ url, headers: { cookie } });

describe('Rollen und Datenminimierung', () => {
  const matrix: Record<string, Record<string, number>> = {
    'keller@demo.example': { '/api/staff/orders/open': 200, '/api/staff/btm': 200, '/api/staff/audit': 200, '/api/staff/stats': 403, '/api/staff/users': 403, '/api/staff/patients': 403 },
    'brunner@demo.example': { '/api/staff/orders/open': 200, '/api/staff/shipping': 200, '/api/staff/patients': 200, '/api/staff/btm': 403, '/api/staff/audit': 403, '/api/staff/stats': 403, '/api/staff/users': 403 },
    'leitung@demo.example': { '/api/staff/stats': 200, '/api/staff/btm': 200, '/api/staff/orders/open': 403, '/api/staff/messages': 403, '/api/staff/shipping': 403, '/api/staff/recall': 403, '/api/staff/patients': 403 },
    'admin@demo.example': { '/api/staff/users': 200, '/api/staff/patients': 200, '/api/staff/orders/open': 403, '/api/staff/messages': 403, '/api/staff/btm': 403, '/api/staff/shipping': 403, '/api/staff/recall': 403 },
  };
  for (const [email, routes] of Object.entries(matrix)) {
    test(`Rollenmatrix ${email.split('@')[0]}`, async () => {
      const c = await login(email);
      for (const [url, status] of Object.entries(routes)) {
        const r = await get(url, c);
        assert.equal(r.statusCode, status, `${email} ${url}`);
      }
    });
  }

  test('Admin sieht kein Medikament, MPA schon', async () => {
    const admin = (await get('/api/staff/patients', await login('admin@demo.example'))).json();
    assert.ok(admin.length > 0);
    assert.ok(admin.every((p: any) => p.medication === null), 'Admin darf keine Gesundheitsdaten sehen');
    const mpa = (await get('/api/staff/patients', await login('brunner@demo.example'))).json();
    assert.ok(mpa.some((p: any) => typeof p.medication === 'string'));
  });

  test('Praxisleitung sieht BtM-Liste nur pseudonymisiert', async () => {
    const rows = (await get('/api/staff/btm', await login('leitung@demo.example'))).json();
    assert.ok(rows.length > 0);
    for (const r of rows) assert.match(r.patient, /^P-\d+$/);
  });

  test('Ärztin sieht nur Bestellungen ihrer eigenen Patienten', async () => {
    const rows = (await get('/api/staff/orders/open', await login('huber@demo.example'))).json();
    for (const o of rows) assert.equal(o.patient.doctor, 'Dr. med. M. Huber');
  });
});

describe('Sitzungen und 2FA', () => {
  test('ohne Anmeldung: alle geschützten Routen 401', async () => {
    for (const url of ['/api/staff/auth/me', '/api/staff/orders/open', '/api/staff/audit', '/api/staff/patients', '/api/staff/stats']) {
      assert.equal((await app.inject({ url })).statusCode, 401, url);
    }
    for (const url of ['/api/patient/home', '/api/patient/messages', '/api/patient/devices']) {
      assert.equal((await app.inject({ url })).statusCode, 401, url);
      assert.equal((await app.inject({ url, headers: { authorization: 'Bearer erfunden' } })).statusCode, 401, url);
    }
  });

  test('Sitzung nur mit Passwort (vor 2FA) reicht nicht', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email: 'huber@demo.example', password: DEMO_PASSWORD }, remoteAddress: freshIp() });
    const half = cookieOf(r);
    const me = await get('/api/staff/auth/me', half);
    assert.equal(me.statusCode, 401);
    assert.equal(me.json().code, 'MFA_REQUIRED');
    assert.equal((await get('/api/staff/orders/open', half)).statusCode, 401);
  });

  test('Cookie: HttpOnly, SameSite=Strict, nur für /api/staff', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email: 'keller@demo.example', password: DEMO_PASSWORD }, remoteAddress: freshIp() });
    const sc = String(r.headers['set-cookie']);
    assert.match(sc, /HttpOnly/i);
    assert.match(sc, /SameSite=Strict/i);
    assert.match(sc, /Path=\/api\/staff/);
  });

  test('2FA-Code kann nicht zweimal verwendet werden (Replay)', async () => {
    const email = 'keller@demo.example';
    await login(email); // sicherstellen, dass 2FA eingerichtet ist
    await pool.query('update staff_user set totp_last_counter = null where email = $1', [email]);
    const code = totpAt(secrets.get(email)!, Math.floor(Date.now() / 30000));
    const once = async () => {
      const ip = freshIp();
      const r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email, password: DEMO_PASSWORD }, remoteAddress: ip });
      return app.inject({ method: 'POST', url: '/api/staff/auth/mfa/verify', headers: { cookie: cookieOf(r), ...H }, payload: { code }, remoteAddress: ip });
    };
    assert.equal((await once()).statusCode, 200);
    const again = await once();
    assert.equal(again.statusCode, 401, 'gleicher Code darf nicht nochmals gelten');
    assert.match(again.json().error, /schon verwendet/);
  });

  test('5 falsche 2FA-Codes beenden die Sitzung, danach hilft auch der richtige nicht', async () => {
    const email = 'huber@demo.example';
    await login(email);
    await pool.query('update staff_user set totp_last_counter = null where email = $1', [email]);
    const ip = freshIp();
    const r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email, password: DEMO_PASSWORD }, remoteAddress: ip });
    const cookie = cookieOf(r);
    const right = totpAt(secrets.get(email)!, Math.floor(Date.now() / 30000));
    const wrong = right === '000000' ? '000001' : '000000';
    for (let i = 0; i < 5; i++) await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/verify', headers: { cookie, ...H }, payload: { code: wrong }, remoteAddress: ip });
    const last = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/verify', headers: { cookie, ...H }, payload: { code: right }, remoteAddress: ip });
    assert.equal(last.statusCode, 401);
  });

  test('Inaktivität: nach 15 Minuten ist die Sitzung zu', async () => {
    const c = await login('brunner@demo.example');
    assert.equal((await get('/api/staff/auth/me', c)).statusCode, 200);
    await pool.query(`update staff_session set last_seen_at = now() - interval '16 minutes' where user_id = (select id from staff_user where email = 'brunner@demo.example') and revoked_at is null`);
    const r = await get('/api/staff/auth/me', c);
    assert.equal(r.statusCode, 401);
    assert.equal(r.json().code, 'EXPIRED');
  });

  test('Abmelden macht das Cookie wertlos', async () => {
    const c = await login('leitung@demo.example');
    await app.inject({ method: 'POST', url: '/api/staff/auth/logout', headers: { cookie: c, ...H } });
    assert.equal((await get('/api/staff/auth/me', c)).statusCode, 401);
  });

  test('Admin-Reset der 2FA beendet alle Sitzungen der Person', async () => {
    const victim = await login('huber@demo.example');
    const admin = await login('admin@demo.example');
    const id = (await one(`select id from staff_user where email = 'huber@demo.example'`)).id;
    const r = await app.inject({ method: 'POST', url: `/api/staff/users/${id}/reset-mfa`, headers: { cookie: admin, ...H } });
    assert.equal(r.statusCode, 200);
    assert.equal((await get('/api/staff/auth/me', victim)).statusCode, 401);
    secrets.delete('huber@demo.example');
  });
});

describe('CSRF', () => {
  test('ändernde Cockpit-Anfragen ohne Header werden abgelehnt, auch Login und Logout', async () => {
    let r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', payload: { email: 'keller@demo.example', password: DEMO_PASSWORD }, remoteAddress: freshIp() });
    assert.equal(r.statusCode, 403);
    const c = await login('keller@demo.example');
    r = await app.inject({ method: 'POST', url: '/api/staff/auth/logout', headers: { cookie: c } });
    assert.equal(r.statusCode, 403);
    assert.equal((await get('/api/staff/auth/me', c)).statusCode, 200, 'Sitzung lebt noch');
    r = await app.inject({ method: 'POST', url: '/api/staff/auth/logout', headers: { cookie: c, 'x-requested-with': 'XMLHttpRequest' } });
    assert.equal(r.statusCode, 403, 'nur der eigene Header-Wert zählt');
  });
});

describe('Patienten-Isolation', () => {
  let luca: Awaited<ReturnType<typeof activate>>;
  let elena: Awaited<ReturnType<typeof activate>>;
  before(async () => { luca = await activate(DEMO_CODES.luca, 1991); elena = await activate(DEMO_CODES.elena, 2001); });
  const P = (t: string) => ({ authorization: `Bearer ${t}` });

  test('jede Person sieht nur sich selbst', async () => {
    assert.equal((await app.inject({ url: '/api/patient/home', headers: P(luca.token) })).json().firstName, 'Luca');
    assert.equal((await app.inject({ url: '/api/patient/home', headers: P(elena.token) })).json().firstName, 'Elena');
    const devs = (await app.inject({ url: '/api/patient/devices', headers: P(luca.token) })).json();
    assert.ok(devs.every((d: any) => d.id !== elena.deviceId));
  });

  test('Termin einer fremden Ärztin kann nicht gebucht werden', async () => {
    const foreign = await one(
      `select a.id from appointment_slot a where a.patient_id is null and a.starts_at > now()
         and a.doctor_id <> (select doctor_id from patient p join patient_device d on d.patient_id = p.id where d.id = $1)`, [luca.deviceId]);
    if (!foreign) return; // Demo-Daten ohne fremde Termine
    const r = await app.inject({ method: 'POST', url: `/api/patient/slots/${foreign.id}/book`, headers: P(luca.token) });
    assert.equal(r.statusCode, 409);
  });

  test('Patienten-Token öffnet kein Cockpit, Cockpit-Cookie keine Patienten-API', async () => {
    assert.equal((await app.inject({ url: '/api/staff/orders/open', headers: P(luca.token) })).statusCode, 401);
    const c = await login('brunner@demo.example');
    assert.equal((await app.inject({ url: '/api/patient/home', headers: { cookie: c } })).statusCode, 401);
  });

  test('Geräte-Geheimnis eines anderen Geräts entsperrt nicht', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/patient/unlock', payload: { deviceId: luca.deviceId, deviceSecret: elena.deviceSecret, pin: '482913' }, remoteAddress: freshIp() });
    assert.equal(r.statusCode, 401);
  });

  test('5 falsche PINs melden das Gerät ab, danach hilft die richtige PIN nicht', async () => {
    const ip = freshIp();
    for (let i = 0; i < 5; i++) await app.inject({ method: 'POST', url: '/api/patient/unlock', payload: { deviceId: elena.deviceId, deviceSecret: elena.deviceSecret, pin: '975310' }, remoteAddress: ip });
    const r = await app.inject({ method: 'POST', url: '/api/patient/unlock', payload: { deviceId: elena.deviceId, deviceSecret: elena.deviceSecret, pin: '482913' }, remoteAddress: freshIp() });
    assert.equal(r.statusCode, 401);
    assert.equal(r.json().code, 'DEVICE_REVOKED');
    assert.equal((await app.inject({ url: '/api/patient/home', headers: P(elena.token) })).statusCode, 401, 'laufende Sitzung des Geräts endet auch');
  });

  test('Aktivierungscode: 5 falsche Jahrgänge machen ihn ungültig', async () => {
    const mpa = await login('brunner@demo.example');
    const pid = (await one(`select id from patient where activated_at is null limit 1`))?.id
      ?? (await one(`select id from patient limit 1`)).id;
    const { activationCode } = (await app.inject({ method: 'POST', url: `/api/staff/patients/${pid}/activation-code`, headers: { cookie: mpa, ...H } })).json();
    const born = (await one('select birth_year from patient where id = $1', [pid])).birth_year;
    for (let i = 0; i < 5; i++) {
      await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code: activationCode, birthYear: born + 1, deviceName: 'x', pin: '482913' }, remoteAddress: freshIp() });
    }
    const r = await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code: activationCode, birthYear: born, deviceName: 'x', pin: '482913' }, remoteAddress: freshIp() });
    assert.equal(r.statusCode, 401);
  });

  test('schwache PIN wird abgelehnt', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code: 'ABCD-EFGH', birthYear: 1990, deviceName: 'x', pin: '123456' }, remoteAddress: freshIp() });
    assert.equal(r.statusCode, 400);
    assert.equal(r.json().code, 'WEAK_PIN');
  });
});

describe('Eingaben und Fehler', () => {
  test('ungültige IDs: 404 statt Datenbankfehler', async () => {
    const c = await login('keller@demo.example');
    for (const id of ['1', "x' or '1'='1", '00000000-0000-0000-0000-00000000000g']) {
      const r = await app.inject({ method: 'POST', url: `/api/staff/orders/${encodeURIComponent(id)}/approve`, headers: { cookie: c, ...H }, payload: { months: 1 } });
      assert.equal(r.statusCode, 404, id);
    }
    const r = await app.inject({ method: 'POST', url: '/api/patient/slots/nicht-uuid/book', headers: { authorization: 'Bearer x' } });
    assert.ok([401, 404].includes(r.statusCode));
  });

  test('unbekannte, gültige UUID: 404', async () => {
    const c = await login('keller@demo.example');
    const r = await app.inject({ method: 'POST', url: '/api/staff/orders/00000000-0000-4000-8000-000000000000/approve', headers: { cookie: c, ...H }, payload: { months: 1 } });
    assert.equal(r.statusCode, 404);
  });

  test('zu grosse Anfrage wird abgewiesen', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/patient/messages', headers: { authorization: 'Bearer x', 'content-type': 'application/json' }, payload: JSON.stringify({ body: 'x'.repeat(70 * 1024) }) });
    assert.equal(r.statusCode, 413);
  });

  test('Fehler verraten keine Interna', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: { ...H, 'content-type': 'application/json' }, payload: '{"email": ' });
    assert.equal(r.statusCode, 400);
    assert.doesNotMatch(r.body, /stack|at .*\.ts|postgres|SELECT/i);
  });

  test('Aktivierung ist pro IP begrenzt', async () => {
    let last = 0;
    for (let i = 0; i < 7; i++) {
      last = (await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code: 'ZZZZ-ZZZZ', birthYear: 1990, deviceName: 'x', pin: '975310' }, remoteAddress: '10.99.99.99' })).statusCode;
    }
    assert.equal(last, 429);
  });
});

describe('Daten und Protokoll', () => {
  test('Namen und Nachrichten liegen verschlüsselt in der Datenbank', async () => {
    const p = await one(`select name_enc from patient where ref = 'P-1001'`);
    assert.ok(p.name_enc.startsWith('v1.'));
    const raw = await one(`select string_agg(body_enc, '') b from message`);
    assert.doesNotMatch(raw.b, /Rezept|Apotheke|Termin/);
  });

  test('Protokoll ist nur anhängbar, auch TRUNCATE ist gesperrt', async () => {
    await assert.rejects(pool.query('truncate audit_log'));
    await assert.rejects(pool.query('update audit_log set hash = $1 where id = (select min(id) from audit_log)', ['x']));
  });

  test('Fehlversuche landen im Protokoll', async () => {
    await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email: 'niemand@demo.example', password: 'x' }, remoteAddress: freshIp() });
    const r = await one(`select action from audit_log where action = 'auth.login_failed' order by id desc limit 1`);
    assert.ok(r);
  });
});

describe('HTTP-Härtung und Konfiguration', () => {
  test('Sicherheits-Header', async () => {
    const r = await app.inject({ url: '/api/health' });
    assert.equal(r.headers['cache-control'], 'no-store');
    const csp = String(r.headers['content-security-policy']);
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.doesNotMatch(csp, /googleapis|gstatic/, 'keine Google-Schriften');
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
    assert.equal(r.headers['referrer-policy'], 'no-referrer');
  });

  test('Demo-Modus ist in Produktion standardmässig aus', () => {
    assert.equal(resolveDemoMode({ NODE_ENV: 'production' }), false);
    assert.equal(resolveDemoMode({ NODE_ENV: 'production', DEMO_MODE: 'true' }), true);
    assert.equal(resolveDemoMode({ NODE_ENV: 'production', DEMO_MODE: 'ja' }), false);
    assert.equal(resolveDemoMode({}), true);
    assert.equal(resolveDemoMode({ DEMO_MODE: 'false' }), false);
  });
});
