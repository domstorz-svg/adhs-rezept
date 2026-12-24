// Rollen- und Sicherheits-Tests, Teil 2: vollständige Rollenmatrix über alle Cockpit-Routen, Datenminimierung für den Admin,
// Standorte (auch mehrere pro Konto), Sitzungs-Lebensdauer, Patienten-Sitzungen, Demo-Schalter, Proxy-Vertrauen.
// Läuft gegen die lokale Datenbank und setzt sie dafür auf die Demo-Daten zurück.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp, parseTrustProxy } from '../src/server.js';
import { seed, DEMO_PASSWORD, DEMO_CODES } from '../src/seed.js';
import { pool, one, q } from '../src/db.js';
import { totpAt } from '../src/crypto.js';
import { config } from '../src/config.js';

let app: Awaited<ReturnType<typeof buildApp>>;
before(async () => { await seed(); app = await buildApp(); });
after(async () => { await app.close(); await pool.end(); });

const H = { 'x-requested-with': 'cockpit' };
const cookieOf = (r: any) => String(r.headers['set-cookie']).split(';')[0];
const secrets = new Map<string, string>();
let ipN = 0;
const freshIp = () => `10.20.${Math.floor(++ipN / 250)}.${ipN % 250}`;
const get = (url: string, cookie: string) => app.inject({ url, headers: { cookie } });
const post = (url: string, cookie: string, payload?: object) => app.inject({ method: 'POST', url, headers: { cookie, ...H }, payload });
const P = (t: string) => ({ authorization: `Bearer ${t}` });

async function login(email: string, remoteAddress = freshIp()): Promise<string> {
  await pool.query('update staff_user set totp_last_counter = null where email = $1', [email]);
  let r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email, password: DEMO_PASSWORD }, remoteAddress });
  assert.equal(r.statusCode, 200, r.body);
  const cookie = cookieOf(r);
  if (r.json().next === 'MFA_SETUP') {
    r = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/setup', headers: { cookie, ...H } });
    secrets.set(email, r.json().secret);
  }
  r = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/verify', headers: { cookie, ...H }, payload: { code: totpAt(secrets.get(email)!, Math.floor(Date.now() / 30000)) }, remoteAddress });
  assert.equal(r.statusCode, 200, r.body);
  return cookieOf(r);
}

async function activate(code: string, birthYear: number) {
  const r = await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code, birthYear, deviceName: 'Test', pin: '482913' }, remoteAddress: freshIp() });
  assert.equal(r.statusCode, 200, r.body);
  return r.json() as { deviceId: string; deviceSecret: string; token: string };
}

const patientId = async (ref: string) => (await one('select id from patient where ref = $1', [ref])).id as string;
const names = (rows: any[]) => new Set(rows.map((r) => r.name));

// ---------------------------------------------------------------------------------------------------------------
// Einzige Quelle der Wahrheit für Rechte im Cockpit. Neue Route ohne Eintrag hier = Test schlägt fehl.
type R = 'ARZT' | 'MPA' | 'LEITUNG' | 'ADMIN';
const MATRIX: Record<string, R[]> = {
  'GET /api/staff/overview': ['ARZT', 'MPA', 'LEITUNG', 'ADMIN'],
  'GET /api/staff/orders/open': ['ARZT', 'MPA'],
  'POST /api/staff/orders/:id/approve': ['ARZT'],
  'POST /api/staff/orders/:id/control': ['ARZT'],
  'POST /api/staff/orders/:id/reject': ['ARZT'],
  'GET /api/staff/shipping': ['ARZT', 'MPA'],
  'GET /api/staff/orders/:id/print': ['ARZT', 'MPA'],
  'POST /api/staff/orders/:id/ship': ['MPA'],
  'POST /api/staff/orders/:id/ready': ['MPA'],
  'POST /api/staff/orders/:id/printed': ['ARZT', 'MPA'],
  'POST /api/staff/orders/:id/signed': ['ARZT', 'MPA'],
  'POST /api/staff/print-batch': ['ARZT', 'MPA'],
  'GET /api/staff/gaps': ['ARZT', 'MPA'],
  'POST /api/staff/patients/:id/gap-call': ['ARZT', 'MPA'],
  'GET /api/staff/recall': ['ARZT', 'MPA'],
  'POST /api/staff/patients/:id/invite': ['ARZT', 'MPA'],
  'POST /api/staff/patients/:id/control-done': ['ARZT'],
  'GET /api/staff/messages': ['ARZT', 'MPA'],
  'GET /api/staff/messages/:patientId': ['ARZT', 'MPA'],
  'GET /api/staff/patients/:id/export': ['ARZT', 'MPA'],
  'POST /api/staff/messages/:patientId': ['ARZT', 'MPA'],
  'GET /api/staff/btm': ['ARZT', 'LEITUNG'],
  'GET /api/staff/audit': ['ARZT', 'LEITUNG', 'ADMIN'],
  'GET /api/staff/audit/verify': ['ARZT', 'LEITUNG', 'ADMIN'],
  'GET /api/staff/stats': ['LEITUNG', 'ADMIN'],
  'GET /api/staff/reports/warnings': ['ARZT', 'LEITUNG'],
  'GET /api/staff/meta': ['MPA', 'ADMIN'],
  'GET /api/staff/patients': ['MPA', 'ADMIN'],
  'POST /api/staff/patients': ['MPA'],
  'POST /api/staff/patients/:id/activation-code': ['MPA'],
  'POST /api/staff/patients/:id/revoke-devices': ['MPA', 'ADMIN'],
  'POST /api/staff/patients/:id/leave': ['MPA'],
  'POST /api/staff/patients/:id/rejoin': ['MPA'],
  'GET /api/staff/users': ['ADMIN'],
  'POST /api/staff/users/:id/sites': ['ADMIN'],
  'POST /api/staff/users/:id/reset-mfa': ['ADMIN'],
};
// Öffentlich bzw. vor/ohne 2FA erreichbar; eigene Prüfungen in security.test.ts.
const PUBLIC = new Set(['POST /api/staff/auth/login', 'POST /api/staff/auth/mfa/setup', 'POST /api/staff/auth/mfa/verify', 'GET /api/staff/auth/demo-code', 'GET /api/staff/auth/me', 'POST /api/staff/auth/logout', 'GET /api/staff/demo-accounts']);
const ACCOUNTS: Record<R, string> = { ARZT: 'keller@demo.example', MPA: 'brunner@demo.example', LEITUNG: 'leitung@demo.example', ADMIN: 'admin@demo.example' };
const NOBODY = '00000000-0000-4000-8000-000000000000';

describe('Vollständige Rollenmatrix', () => {
  test('jede Cockpit-Route steht in der Matrix (keine Route ohne Rollenprüfung)', () => {
    const staffRoutes = app.routeList.filter((r) => r.url.startsWith('/api/staff/')).map((r) => `${r.method} ${r.url}`);
    const missing = staffRoutes.filter((k) => !(k in MATRIX) && !PUBLIC.has(k));
    assert.deepEqual(missing, [], 'Route ohne Eintrag in MATRIX');
    const stale = Object.keys(MATRIX).filter((k) => !staffRoutes.includes(k));
    assert.deepEqual(stale, [], 'Eintrag in MATRIX ohne Route');
  });

  for (const role of Object.keys(ACCOUNTS) as R[]) {
    test(`${role}: verbotene Routen 403, erlaubte nie 403`, async () => {
      const c = await login(ACCOUNTS[role]);
      for (const [key, roles] of Object.entries(MATRIX)) {
        const [method, path] = key.split(' ');
        const url = path.replace(/:(id|patientId)/g, NOBODY);
        const r = await app.inject({ method: method as any, url, headers: { cookie: c, ...H }, payload: method === 'POST' ? {} : undefined });
        if (roles.includes(role)) assert.notEqual(r.statusCode, 403, `${role} ${key} sollte erlaubt sein: ${r.body}`);
        else {
          assert.equal(r.statusCode, 403, `${role} ${key} muss verboten sein`);
          assert.equal(r.json().code, 'FORBIDDEN');
        }
      }
    });
  }
});

describe('Admin: keine Gesundheitsdaten, keine Konto-Übernahme', () => {
  test('Admin kann keinen Aktivierungscode erzeugen und keine Patienten anlegen', async () => {
    const admin = await login('admin@demo.example');
    const luca = await patientId('P-1001');
    assert.equal((await post(`/api/staff/patients/${luca}/activation-code`, admin)).statusCode, 403);
    const meta = (await get('/api/staff/meta', admin)).json();
    const r = await post('/api/staff/patients', admin, { name: 'Test A.', birthYear: 1990, siteId: meta.sites[0].id, pharmacyId: meta.pharmacies[0].id, doctorId: meta.doctors[0].id, medication: 'Methylphenidat 10 mg', doseSchema: '1-0-0', tabletsOnHand: 10 });
    assert.equal(r.statusCode, 403);
  });

  test('Admin darf Geräte abmelden (Sicherheitsvorfall), ohne Gesundheitsdaten zu sehen', async () => {
    const admin = await login('admin@demo.example');
    const r = await post(`/api/staff/patients/${await patientId('P-1005')}/revoke-devices`, admin);
    assert.equal(r.statusCode, 200);
  });

  test('Protokoll: Admin sieht bei fachlichen Einträgen keine Details, Ärztin schon', async () => {
    const luca = await activate(DEMO_CODES.luca, 1991);
    const o = await app.inject({ method: 'POST', url: '/api/patient/orders', headers: P(luca.token), payload: { Wirkung: 'gut', Nebenwirkungen: 'keine', Schlaf: 'gut', months: 3 } });
    assert.equal(o.statusCode, 200, o.body);
    await app.inject({ method: 'POST', url: '/api/patient/supply', headers: P(luca.token), payload: { tabletsLeft: 7 } });

    const asAdmin = (await get('/api/staff/audit', await login('admin@demo.example'))).json();
    const sub = asAdmin.find((e: any) => e.action === 'order.submitted');
    assert.ok(sub, 'Eintrag sichtbar (wer, wann, was)');
    assert.deepEqual(sub.details, {}, 'aber ohne Monate/Hinweise');
    assert.deepEqual(asAdmin.find((e: any) => e.action === 'supply.corrected').details, {});
    assert.ok(asAdmin.find((e: any) => e.action === 'patient.device_activated').details.device, 'Technik-Details bleiben sichtbar');

    const asDoc = (await get('/api/staff/audit', await login('keller@demo.example'))).json();
    assert.equal(asDoc.find((e: any) => e.action === 'order.submitted').details.months, 3);
  });

  test('Protokoll enthält nirgends Klarnamen von Patienten', async () => {
    const rows = await q('select actor_label, details::text d, entity_id from audit_log');
    const blob = JSON.stringify(rows);
    for (const n of ['Luca M.', 'Nina R.', 'Jonas B.', 'Sara K.', 'Marc T.', 'Elena F.']) assert.ok(!blob.includes(n), n);
  });
});

describe('Neuer Aktivierungscode', () => {
  test('ist schon ein Gerät angemeldet, bekommt die Person eine Nachricht', async () => {
    const mpa = await login('rossi@demo.example'); // Standort B
    const elenaId = await patientId('P-1006');
    const dev = await activate(DEMO_CODES.elena, 2001);
    const r = await post(`/api/staff/patients/${elenaId}/activation-code`, mpa);
    assert.equal(r.statusCode, 200);
    const msgs = (await app.inject({ url: '/api/patient/messages', headers: P(dev.token) })).json();
    assert.match(msgs[0].body, /neuer Aktivierungscode/);
  });
});

describe('Standorte', () => {
  test('fremde Ärztin: Bestellung an anderem Standort 404, am eigenen Standort 403 (nicht verschreibend)', async () => {
    const huber = await login('huber@demo.example'); // Standort B
    const marc = await one(`select o.id from rx_order o join patient p on p.id = o.patient_id where p.ref = 'P-1005' and o.status = 'GESENDET'`); // A, Keller
    const jonas = await one(`select o.id from rx_order o join patient p on p.id = o.patient_id where p.ref = 'P-1003' and o.status = 'GESENDET'`); // B, Keller
    assert.equal((await post(`/api/staff/orders/${marc.id}/approve`, huber, { months: 1 })).statusCode, 404);
    assert.equal((await post(`/api/staff/orders/${marc.id}/reject`, huber, { reason: 'Test Test' })).statusCode, 404);
    const r = await post(`/api/staff/orders/${jonas.id}/approve`, huber, { months: 1 });
    assert.equal(r.statusCode, 403);
    assert.equal(r.json().code, 'NOT_PRESCRIBER');
    assert.equal((await post(`/api/staff/patients/${await patientId('P-1005')}/control-done`, huber)).statusCode, 404);
    assert.equal((await post(`/api/staff/patients/${await patientId('P-1003')}/control-done`, huber)).statusCode, 403);
  });

  test('Springerin mit zwei Standorten sieht genau B und C', async () => {
    const w = await login('weber@demo.example');
    const pts = names((await get('/api/staff/patients', w)).json());
    assert.ok(pts.has('Jonas B.') && pts.has('Elena F.') && pts.has('Sara K.'), [...pts].join(', '));
    assert.ok(!pts.has('Luca M.') && !pts.has('Nina R.') && !pts.has('Marc T.'));
    const meta = (await get('/api/staff/meta', w)).json();
    assert.deepEqual(meta.sites.map((s: any) => s.name), ['Standort B', 'Standort C']);
    const base = { name: 'Test W.', birthYear: 1990, pharmacyId: meta.pharmacies[0].id, doctorId: meta.doctors[0].id, medication: 'Methylphenidat 10 mg', doseSchema: '1-0-0', tabletsOnHand: 10 };
    for (const s of meta.sites) assert.equal((await post('/api/staff/patients', w, { ...base, siteId: s.id })).statusCode, 200, s.name);
    const a = await one(`select id from site where name = 'Standort A'`);
    assert.equal((await post('/api/staff/patients', w, { ...base, siteId: a.id })).statusCode, 403);
    assert.equal((await get(`/api/staff/messages/${await patientId('P-1002')}`, w)).statusCode, 404, 'Nina (A) nicht erreichbar');
    assert.equal((await get(`/api/staff/patients/${await patientId('P-1002')}/export`, w)).statusCode, 404, 'Auskunft für Nina (A) nicht erreichbar');
  });

  test('Admin sieht beide Standorte der Springerin in der Kontenliste', async () => {
    const users = (await get('/api/staff/users', await login('admin@demo.example'))).json();
    assert.equal(users.find((u: any) => u.email === 'weber@demo.example').site, 'Standort B, Standort C');
  });

  test('fail-safe: MPA ohne Standort sieht niemanden (nicht «alle»)', async () => {
    const graf = await one(`select id from staff_user where email = 'graf@demo.example'`);
    const saved = await q('select site_id from staff_user_site where user_id = $1', [graf.id]);
    await pool.query('delete from staff_user_site where user_id = $1', [graf.id]);
    try {
      const c = await login('graf@demo.example');
      assert.deepEqual((await get('/api/staff/patients', c)).json(), []);
      assert.deepEqual((await get('/api/staff/shipping', c)).json(), []);
      assert.deepEqual((await get('/api/staff/meta', c)).json().sites, []);
    } finally {
      for (const s of saved) await pool.query('insert into staff_user_site (user_id, site_id) values ($1,$2)', [graf.id, s.site_id]);
    }
  });
});

describe('Sitzungen Praxis', () => {
  test('deaktiviertes Konto: laufende Sitzung endet, neue Anmeldung scheitert wie ein falsches Passwort', async () => {
    const c = await login('graf@demo.example');
    await pool.query(`update staff_user set active = false where email = 'graf@demo.example'`);
    try {
      assert.equal((await get('/api/staff/auth/me', c)).statusCode, 401);
      const r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email: 'graf@demo.example', password: DEMO_PASSWORD }, remoteAddress: freshIp() });
      assert.equal(r.statusCode, 401);
      assert.equal(r.json().code, 'BAD_CREDENTIALS');
    } finally {
      await pool.query(`update staff_user set active = true where email = 'graf@demo.example'`);
    }
  });

  test('automatische Abfragen (x-background) halten die Sitzung nicht am Leben', async () => {
    const c = await login('rossi@demo.example');
    const sid = `(select id from staff_session where user_id = (select id from staff_user where email = 'rossi@demo.example') and stage = 'FULL' and revoked_at is null order by created_at desc limit 1)`;
    await pool.query(`update staff_session set last_seen_at = now() - interval '14 minutes' where id = ${sid}`);
    const bg = await app.inject({ url: '/api/staff/overview', headers: { cookie: c, 'x-background': '1' } });
    assert.equal(bg.statusCode, 200);
    const age = async () => (await one(`select extract(epoch from now() - last_seen_at)::int s from staff_session where id = ${sid}`)).s as number;
    assert.ok((await age()) >= 14 * 60 - 5, 'Hintergrund-Abfrage verlängert nicht');
    await pool.query(`update staff_session set last_seen_at = now() - interval '16 minutes' where id = ${sid}`);
    assert.equal((await app.inject({ url: '/api/staff/overview', headers: { cookie: c, 'x-background': '1' } })).statusCode, 401, 'nach 15 Min. auch für Abfragen zu');
    const c2 = await login('rossi@demo.example');
    assert.equal((await get('/api/staff/overview', c2)).statusCode, 200);
    assert.ok((await age()) < 5, 'normale Anfrage verlängert');
  });

  test('Höchstdauer: auch eine aktive Sitzung endet nach 12 Stunden', async () => {
    const c = await login('brunner@demo.example');
    await pool.query(`update staff_session set expires_at = now() - interval '1 second' where user_id = (select id from staff_user where email = 'brunner@demo.example') and revoked_at is null`);
    const r = await get('/api/staff/auth/me', c);
    assert.equal(r.statusCode, 401);
    assert.equal(r.json().code, 'EXPIRED');
  });

  test('Halbe Anmeldung (Passwort ohne 2FA) verfällt nach 10 Minuten', async () => {
    const email = 'keller@demo.example';
    await login(email);
    const r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email, password: DEMO_PASSWORD }, remoteAddress: freshIp() });
    const half = cookieOf(r);
    await pool.query(`update staff_session set expires_at = now() - interval '1 second' where stage = 'MFA' and revoked_at is null`);
    await pool.query('update staff_user set totp_last_counter = null where email = $1', [email]);
    const v = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/verify', headers: { cookie: half, ...H }, payload: { code: totpAt(secrets.get(email)!, Math.floor(Date.now() / 30000)) } });
    assert.equal(v.statusCode, 401);
  });

  test('eingerichtete 2FA kann nicht über eine halbe Anmeldung neu eingerichtet werden', async () => {
    const email = 'keller@demo.example';
    await login(email);
    const r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email, password: DEMO_PASSWORD }, remoteAddress: freshIp() });
    assert.equal(r.json().next, 'MFA');
    const s = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/setup', headers: { cookie: cookieOf(r), ...H } });
    assert.equal(s.statusCode, 400);
  });

  test('Gross-/Kleinschreibung der E-Mail umgeht die Sperre nicht', async () => {
    const ip = freshIp();
    for (const e of ['Huber@demo.example', 'HUBER@demo.example', 'huber@DEMO.example', 'hUbEr@demo.example', 'huber@demo.EXAMPLE']) {
      await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email: e, password: 'falsch-falsch' }, remoteAddress: ip });
    }
    const r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email: 'huber@demo.example', password: DEMO_PASSWORD }, remoteAddress: ip });
    assert.equal(r.statusCode, 423);
  });

  test('2FA-Reset für unbekanntes Konto: 404, kein Protokolleintrag', async () => {
    const admin = await login('admin@demo.example');
    const before = (await one(`select count(*)::int n from audit_log where action = 'user.mfa_reset'`)).n;
    assert.equal((await post(`/api/staff/users/${NOBODY}/reset-mfa`, admin)).statusCode, 404);
    assert.equal((await one(`select count(*)::int n from audit_log where action = 'user.mfa_reset'`)).n, before);
  });
});

describe('Sitzungen Patienten-App', () => {
  let mpa: string;
  before(async () => { mpa = await login('brunner@demo.example'); });
  const newCode = async (ref: string) => (await post(`/api/staff/patients/${await patientId(ref)}/activation-code`, mpa)).json().activationCode as string;

  test('«Alle Geräte abmelden» beendet die Sitzungen aller Geräte', async () => {
    const one1 = await activate(await newCode('P-1002'), 1987);
    const two = await activate(await newCode('P-1002'), 1987);
    assert.equal((await app.inject({ url: '/api/patient/home', headers: P(two.token) })).statusCode, 200);
    assert.equal((await app.inject({ method: 'POST', url: '/api/patient/devices/logout-all', headers: P(one1.token) })).statusCode, 200);
    for (const d of [one1, two]) {
      assert.equal((await app.inject({ url: '/api/patient/home', headers: P(d.token) })).statusCode, 401);
      const u = await app.inject({ method: 'POST', url: '/api/patient/unlock', payload: { deviceId: d.deviceId, deviceSecret: d.deviceSecret, pin: '482913' }, remoteAddress: freshIp() });
      assert.equal(u.statusCode, 401);
    }
  });

  test('nach 30 Minuten ohne Aktivität ist die App-Sitzung zu, PIN öffnet wieder', async () => {
    const d = await activate(await newCode('P-1005'), 1994);
    await pool.query(`update patient_session set last_seen_at = now() - interval '31 minutes' where device_id = $1`, [d.deviceId]);
    const r = await app.inject({ url: '/api/patient/home', headers: P(d.token) });
    assert.equal(r.statusCode, 401);
    assert.equal(r.json().code, 'EXPIRED');
    const u = await app.inject({ method: 'POST', url: '/api/patient/unlock', payload: { deviceId: d.deviceId, deviceSecret: d.deviceSecret, pin: '482913' }, remoteAddress: freshIp() });
    assert.equal(u.statusCode, 200);
  });

  test('App: automatische Abfragen verlängern die Sitzung nicht', async () => {
    const d = await activate(await newCode('P-1001'), 1991);
    await pool.query(`update patient_session set last_seen_at = now() - interval '29 minutes' where device_id = $1`, [d.deviceId]);
    assert.equal((await app.inject({ url: '/api/patient/home', headers: { ...P(d.token), 'x-background': '1' } })).statusCode, 200);
    await pool.query(`update patient_session set last_seen_at = last_seen_at - interval '2 minutes' where device_id = $1`, [d.deviceId]);
    assert.equal((await app.inject({ url: '/api/patient/home', headers: { ...P(d.token), 'x-background': '1' } })).statusCode, 401);
  });

  test('Abmelden macht das Token wertlos', async () => {
    const d = await activate(await newCode('P-1001'), 1991);
    await app.inject({ method: 'POST', url: '/api/patient/logout', headers: P(d.token) });
    assert.equal((await app.inject({ url: '/api/patient/home', headers: P(d.token) })).statusCode, 401);
  });

  test('Check-in nimmt nur vorgegebene Antworten an (kein Freitext mit Gesundheitsdaten)', async () => {
    const d = await activate(await newCode('P-1001'), 1991);
    const r = await app.inject({ method: 'POST', url: '/api/patient/orders', headers: P(d.token), payload: { Wirkung: 'Ich habe seit Tagen Herzrasen', Nebenwirkungen: 'keine', Schlaf: 'gut', months: 1 } });
    assert.equal(r.statusCode, 400);
    const m = await app.inject({ method: 'POST', url: '/api/patient/orders', headers: P(d.token), payload: { Wirkung: 'gut', Nebenwirkungen: 'keine', Schlaf: 'gut', months: 6 } });
    assert.equal(m.statusCode, 400, 'nur 1 oder 3 Monate');
  });
});

describe('Demo-Schalter', () => {
  test('ohne Demo-Modus: keine Demo-Konten, kein 2FA-Code ohne App, kein Seed', async () => {
    const r0 = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email: 'leitung@demo.example', password: DEMO_PASSWORD }, remoteAddress: freshIp() });
    const half = cookieOf(r0);
    const saved = config.demoMode;
    config.demoMode = false;
    try {
      assert.equal((await app.inject({ url: '/api/staff/demo-accounts' })).statusCode, 404);
      assert.equal((await get('/api/staff/auth/demo-code', half)).statusCode, 404);
      assert.equal((await app.inject({ url: '/api/health' })).json().demo, false);
      await assert.rejects(seed(), /Demo-Modus/);
    } finally {
      config.demoMode = saved;
    }
  });
});

describe('Proxy-Vertrauen (TRUST_PROXY)', () => {
  test('Werte werden sicher gelesen', () => {
    assert.equal(parseTrustProxy(undefined), false);
    assert.equal(parseTrustProxy(''), false);
    assert.equal(parseTrustProxy('false'), false);
    assert.equal(parseTrustProxy('true'), true);
    assert.deepEqual(parseTrustProxy('10.0.0.5, 10.0.1.0/24'), ['10.0.0.5', '10.0.1.0/24']);
    const hops = parseTrustProxy('1') as (a: string, i: number) => boolean;
    assert.equal(hops('x', 0), true);
    assert.equal(hops('x', 1), false);
  });

  const fail = (a: typeof app, remoteAddress: string, xff: string) =>
    a.inject({ method: 'POST', url: '/api/staff/auth/login', headers: { ...H, 'x-forwarded-for': xff }, payload: { email: 'leitung@demo.example', password: 'falsch-falsch' }, remoteAddress });

  test('ohne TRUST_PROXY: gefälschtes X-Forwarded-For umgeht die Sperre nicht', async () => {
    for (let i = 0; i < 5; i++) await fail(app, '10.30.0.1', `203.0.113.${i}`);
    const r = await fail(app, '10.30.0.1', '203.0.113.99');
    assert.equal(r.statusCode, 423);
  });

  test('mit Proxy-IP: X-Forwarded-For zählt nur, wenn die Anfrage vom Proxy kommt', async () => {
    process.env.TRUST_PROXY = '10.40.0.1';
    const proxied = await buildApp();
    delete process.env.TRUST_PROXY;
    try {
      // Über den Proxy: zwei verschiedene Clients, nur der eine wird gesperrt.
      for (let i = 0; i < 5; i++) await fail(proxied, '10.40.0.1', '198.51.100.1');
      assert.equal((await fail(proxied, '10.40.0.1', '198.51.100.1')).statusCode, 423);
      assert.equal((await fail(proxied, '10.40.0.1', '198.51.100.2')).statusCode, 401, 'anderer Client hinter dem Proxy nicht gesperrt');
      // Direkt (nicht vom Proxy): Header wird ignoriert.
      for (let i = 0; i < 5; i++) await fail(proxied, '10.41.0.1', `198.51.100.${10 + i}`);
      assert.equal((await fail(proxied, '10.41.0.1', '198.51.100.50')).statusCode, 423);
    } finally {
      await proxied.close();
    }
  });
});
