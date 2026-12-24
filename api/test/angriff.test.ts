// Eigener Angriffstest (Selbst-Pentest, Dezember 2026): versucht gezielt, die Plattform zu brechen.
// Ergänzt security.test.ts und roles.test.ts um Angriffe, die dort nicht abgedeckt sind:
// Sitzungs-Fixierung, gefälschte Tokens, Injection-Fuzzing, Mass Assignment, gespeichertes XSS,
// Wettlauf bei der Freigabe, fremde Patienten (IDOR), HTTP-Verben, Pfad-Traversal, Grenzwerte.
// Am Schluss muss die Protokoll-Kette noch intakt sein. Bericht: docs/sicherheit/SELBSTTEST.md
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/server.js';
import { seed, DEMO_PASSWORD, DEMO_CODES } from '../src/seed.js';
import { pool, one } from '../src/db.js';
import { totpAt } from '../src/crypto.js';
import { verifyChain } from '../src/audit.js';

let app: Awaited<ReturnType<typeof buildApp>>;
let LUCA: { deviceId: string; deviceSecret: string; token: string };
let ELENA: typeof LUCA;
before(async () => { await seed(); app = await buildApp(); LUCA = await activate(DEMO_CODES.luca, 1991); ELENA = await activate(DEMO_CODES.elena, 2001); });
after(async () => { await app.close(); await pool.end(); });

const H = { 'x-requested-with': 'cockpit' };
const cookieOf = (r: any) => String(r.headers['set-cookie']).split(';')[0];
const secrets = new Map<string, string>();
let ipN = 0;
const freshIp = () => `10.77.${Math.floor(++ipN / 250)}.${ipN % 250}`;
const P = (t: string) => ({ authorization: `Bearer ${t}` });

async function login(email: string) {
  const remoteAddress = freshIp();
  await pool.query('update staff_user set totp_last_counter = null where email = $1', [email]);
  let r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email, password: DEMO_PASSWORD }, remoteAddress });
  assert.equal(r.statusCode, 200, r.body);
  const pre = cookieOf(r);
  if (r.json().next === 'MFA_SETUP') {
    r = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/setup', headers: { cookie: pre, ...H } });
    secrets.set(email, r.json().secret);
  }
  r = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/verify', headers: { cookie: pre, ...H }, payload: { code: totpAt(secrets.get(email)!, Math.floor(Date.now() / 30000)) }, remoteAddress });
  assert.equal(r.statusCode, 200, r.body);
  return { pre, cookie: cookieOf(r) };
}

async function activate(code: string, birthYear: number) {
  const r = await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code, birthYear, deviceName: 'Angriff', pin: '482913' }, remoteAddress: freshIp() });
  assert.equal(r.statusCode, 200, r.body);
  return r.json() as { deviceId: string; deviceSecret: string; token: string };
}

const CHECKIN = { Wirkung: 'gut', Nebenwirkungen: 'keine', Schlaf: 'gut' };

const NASTY: unknown[] = [
  "' or '1'='1", "'; drop table patient; --", '"; select pg_sleep(5); --', '\\', '%00', '\u0000',
  '<script>alert(1)</script>', '{{7*7}}', '${7*7}', '../../../../etc/passwd',
  { $ne: null }, { $gt: '' }, ['a', 'b'], -1, 1e308, Number.MAX_SAFE_INTEGER + 2, true, null,
  'A'.repeat(5000), '😀'.repeat(300), '‮‭',
];

describe('Sitzungen', () => {
  test('Sitzungs-Fixierung: nach der 2FA gibt es ein neues Cookie, das alte gilt nicht als angemeldet', async () => {
    const { pre, cookie } = await login('keller@demo.example');
    assert.notEqual(pre, cookie, 'Sitzungskennung muss nach der Anmeldung wechseln');
    const r = await app.inject({ url: '/api/staff/orders/open', headers: { cookie: pre } });
    assert.equal(r.statusCode, 401);
  });

  test('gefälschte und manipulierte Cockpit-Cookies: 401', async () => {
    const { cookie } = await login('brunner@demo.example');
    const [name, value] = cookie.split('=');
    const flipped = value.slice(0, -1) + (value.endsWith('A') ? 'B' : 'A');
    for (const v of [flipped, '', 'null', "' or 1=1 --", 'A'.repeat(4096), value + value]) {
      const r = await app.inject({ url: '/api/staff/orders/open', headers: { cookie: `${name}=${v}` } });
      assert.equal(r.statusCode, 401, `Cookie ${v.slice(0, 20)}`);
    }
  });

  test('gefälschte und manipulierte Patienten-Tokens: 401', async () => {
    const luca = LUCA;
    const t = luca.token;
    const flipped = t.slice(0, -1) + (t.endsWith('a') ? 'b' : 'a');
    for (const v of [flipped, '', 'null', 'undefined', "' or '1'='1", t + 'x', t.toUpperCase(), 'eyJhbGciOiJub25lIn0.e30.']) {
      const r = await app.inject({ url: '/api/patient/home', headers: P(v) });
      assert.equal(r.statusCode, 401, `Token ${v.slice(0, 20)}`);
    }
    for (const h of [`Basic ${t}`, t, `Bearer  ${t} x`]) {
      const r = await app.inject({ url: '/api/patient/home', headers: { authorization: h } });
      assert.equal(r.statusCode, 401, `Header ${h.slice(0, 12)}`);
    }
  });
});

describe('Injection-Fuzzing', () => {
  test('böse Eingaben an Login, Patienten- und Cockpit-Routen: nie 5xx, nie Datenleck', async () => {
    const luca = LUCA;
    const { cookie } = await login('brunner@demo.example');
    const before = Number((await one('select count(*) n from patient')).n);
    for (const v of NASTY) {
      const calls = [
        app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email: v, password: v }, remoteAddress: freshIp() }),
        app.inject({ method: 'POST', url: '/api/patient/supply', headers: P(luca.token), payload: { tabletsLeft: v } }),
        app.inject({ method: 'POST', url: '/api/patient/orders', headers: P(luca.token), payload: { ...CHECKIN, Wirkung: v, months: v } }),
        app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code: v, birthYear: v, deviceName: v, pin: v }, remoteAddress: freshIp() }),
        app.inject({ method: 'POST', url: '/api/staff/patients', headers: { cookie, ...H }, payload: { name: v, birthYear: v, siteId: v, pharmacyId: v, doctorId: v, medication: v, doseSchema: v, tabletsOnHand: v } }),
        app.inject({ url: `/api/staff/messages/${encodeURIComponent(String(v)).slice(0, 200)}`, headers: { cookie } }),
      ];
      for (const r of await Promise.all(calls)) {
        assert.ok(r.statusCode < 500, `${r.statusCode} bei ${JSON.stringify(v)?.slice(0, 40)}: ${r.body.slice(0, 200)}`);
        assert.doesNotMatch(r.body, /stack|node_modules|\.ts:\d+|syntax error|relation "|pg_/i);
      }
    }
    const afterN = Number((await one('select count(*) n from patient')).n);
    assert.equal(afterN, before, 'keine Datensätze durch Fuzzing entstanden oder verschwunden');
  });

  test('Prototype Pollution über JSON wird nicht übernommen', async () => {
    const luca = LUCA;
    const r = await app.inject({ method: 'POST', url: '/api/patient/supply', headers: { ...P(luca.token), 'content-type': 'application/json' }, payload: '{"tabletsLeft":5,"__proto__":{"isAdmin":true},"constructor":{"prototype":{"polluted":1}}}' });
    assert.ok(r.statusCode < 500);
    assert.equal(({} as any).isAdmin, undefined);
    assert.equal(({} as any).polluted, undefined);
  });

  test('falscher Content-Type und kaputtes JSON: 4xx', async () => {
    const luca = LUCA;
    for (const [type, body] of [['text/plain', 'tabletsLeft=5'], ['application/json', '{"tabletsLeft":'], ['application/x-www-form-urlencoded', 'tabletsLeft=5'], ['application/xml', '<a/>']]) {
      const r = await app.inject({ method: 'POST', url: '/api/patient/supply', headers: { ...P(luca.token), 'content-type': type }, payload: body });
      assert.ok(r.statusCode >= 400 && r.statusCode < 500, `${type}: ${r.statusCode}`);
    }
  });
});

describe('Rechte und fremde Daten', () => {
  test('Mass Assignment: Patient kann Status, Patient oder Freigabe nicht mitschicken', async () => {
    const elena = ELENA;
    const lucaId = (await one(`select id from patient where ref = 'P-1001'`)).id;
    const r = await app.inject({ method: 'POST', url: '/api/patient/orders', headers: P(elena.token), remoteAddress: freshIp(),
      payload: { ...CHECKIN, months: 1, status: 'FREIGEGEBEN', patientId: lucaId, patient_id: lucaId, approved_months: 3, decided_by: lucaId } });
    assert.equal(r.statusCode, 200, r.body);
    const o = await one('select status, patient_id, approved_months, decided_by from rx_order where id = $1', [r.json().id]);
    assert.notEqual(o.status, 'FREIGEGEBEN');
    assert.notEqual(o.patient_id, lucaId);
    assert.equal(o.approved_months, null);
    assert.equal(o.decided_by, null);
  });

  test('Arzt kann die Bestellung eines fremden Patienten nicht freigeben (IDOR)', async () => {
    const luca = LUCA;
    await app.inject({ method: 'POST', url: '/api/patient/supply', headers: P(luca.token), payload: { tabletsLeft: 7 } });
    let r = await app.inject({ method: 'POST', url: '/api/patient/orders', headers: P(luca.token), payload: { ...CHECKIN, months: 1 }, remoteAddress: freshIp() });
    assert.equal(r.statusCode, 200, r.body);
    const id = r.json().id;
    const huber = (await login('huber@demo.example')).cookie; // Luca ist Patient von Dr. Keller, Standort A
    r = await app.inject({ method: 'POST', url: `/api/staff/orders/${id}/approve`, headers: { cookie: huber, ...H }, payload: { months: 1 } });
    assert.equal(r.statusCode, 404, 'fremde Bestellung muss unsichtbar sein');
    const rossi = (await login('rossi@demo.example')).cookie; // MPA an Standort B
    r = await app.inject({ url: `/api/staff/orders/${id}/print`, headers: { cookie: rossi } });
    assert.equal(r.statusCode, 404);
    assert.equal((await one('select status from rx_order where id = $1', [id])).status, 'GESENDET');
  });

  test('Wettlauf: zwei gleichzeitige Freigaben derselben Bestellung, nur eine gilt', async () => {
    const o = await one(`select o.id from rx_order o join patient p on p.id = o.patient_id where p.ref = 'P-1001' and o.status = 'GESENDET'`);
    assert.ok(o, 'offene Bestellung von Luca aus dem Test davor');
    const keller = (await login('keller@demo.example')).cookie;
    const fire = () => app.inject({ method: 'POST', url: `/api/staff/orders/${o.id}/approve`, headers: { cookie: keller, ...H }, payload: { months: 1 } });
    const res = await Promise.all([fire(), fire(), fire()]);
    const ok = res.filter((r) => r.statusCode === 200).length;
    assert.equal(ok, 1, res.map((r) => `${r.statusCode} ${r.body}`).join(' | '));
    for (const r of res) assert.ok(r.statusCode < 500, r.body);
    const n = Number((await one(`select count(*) n from audit_log where action = 'order.approved' and entity_id = (select 'B-' || no from rx_order where id = $1)`, [o.id])).n);
    assert.ok(n <= 1, 'höchstens ein Freigabe-Eintrag im Protokoll');
  });

  test('gespeichertes XSS: Nachricht kommt als JSON-Text zurück, nie als HTML', async () => {
    const luca = LUCA;
    const evil = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    let r = await app.inject({ method: 'POST', url: '/api/patient/messages', headers: P(luca.token), payload: { body: evil } });
    assert.equal(r.statusCode, 200, r.body);
    const { cookie } = await login('brunner@demo.example');
    const pid = (await one(`select id from patient where ref = 'P-1001'`)).id;
    r = await app.inject({ url: `/api/staff/messages/${pid}`, headers: { cookie } });
    assert.equal(r.statusCode, 200);
    assert.match(String(r.headers['content-type']), /^application\/json/);
    assert.equal(r.headers['x-content-type-options'], 'nosniff');
  });
});

describe('HTTP-Ebene', () => {
  test('unerwartete HTTP-Verben: nie 2xx', async () => {
    const { cookie } = await login('keller@demo.example');
    for (const method of ['PUT', 'DELETE', 'PATCH', 'OPTIONS'] as const) {
      for (const url of ['/api/staff/orders/open', '/api/staff/audit', '/api/patient/home', '/api/staff/users']) {
        const r = await app.inject({ method, url, headers: { cookie, ...H } });
        assert.ok(r.statusCode >= 400 || r.statusCode === 204 && method === 'OPTIONS', `${method} ${url}: ${r.statusCode}`);
        assert.doesNotMatch(r.body, /"name"|medication|Methylphenidat/);
      }
    }
  });

  test('Pfad-Traversal und versteckte Dateien werden nicht ausgeliefert', async () => {
    for (const url of ['/../../etc/passwd', '/%2e%2e/%2e%2e/etc/passwd', '/app/..%2f..%2fpackage.json', '/.env', '/.git/config', '/api/../.env', '/..%5c..%5cetc/passwd']) {
      const r = await app.inject({ url });
      assert.doesNotMatch(r.body, /root:x:0|DATABASE_URL|\[core\]|"dependencies"/, url);
    }
  });

  test('keine Server-Version und keine offenen CORS-Freigaben', async () => {
    const r = await app.inject({ url: '/api/health', headers: { origin: 'https://boese.example' } });
    assert.equal(r.headers['x-powered-by'], undefined);
    assert.notEqual(r.headers['access-control-allow-origin'], '*');
    assert.notEqual(r.headers['access-control-allow-origin'], 'https://boese.example');
  });

  test('Grenzwerte: negative oder riesige Mengen werden abgelehnt', async () => {
    const luca = LUCA;
    for (const v of [-1, 1001, 1.5, '5', 1e9]) {
      const r = await app.inject({ method: 'POST', url: '/api/patient/supply', headers: P(luca.token), payload: { tabletsLeft: v } });
      assert.equal(r.statusCode, 400, `tabletsLeft ${v}`);
    }
  });
});

describe('Datenschutz', () => {
  test('Auskunft: Arzt erhält alle Daten der Person entschlüsselt, ohne Geheimnisse, und es wird protokolliert', async () => {
    const pid = (await one('select patient_id from patient_device where id = $1', [LUCA.deviceId])).patient_id;
    await app.inject({ method: 'POST', url: '/api/patient/messages', headers: P(LUCA.token), payload: { body: 'Auskunft-Test' } });
    const { cookie } = await login('keller@demo.example');
    const r = await app.inject({ url: `/api/staff/patients/${pid}/export`, headers: { cookie } });
    assert.equal(r.statusCode, 200, r.body);
    assert.match(String(r.headers['content-disposition']), /attachment; filename="auskunft-P-\d+\.json"/);
    const d = r.json();
    assert.equal(d.person.name, 'Luca M.');
    assert.equal(d.person.geburtsjahr, 1991);
    assert.ok(d.medikamente.length >= 1 && typeof d.medikamente[0].name === 'string');
    assert.ok(d.geraete.some((g: any) => g.name === 'Angriff'));
    for (const k of ['secret_hash', 'pin_hash', 'token_hash', 'activation_code_hash', '_enc"', '"v2.']) assert.ok(!r.body.includes(k), `enthält ${k}`);
    const log = await one(`select count(*)::int n from audit_log where action = 'patient.exported' and entity_id = $1`, [d.person.ref]);
    assert.equal(log.n, 1);
  });

  test('Auskunft: fremder Arzt 404, Patient selbst und Admin nie', async () => {
    const pid = (await one('select patient_id from patient_device where id = $1', [LUCA.deviceId])).patient_id;
    const { cookie: huber } = await login('huber@demo.example');
    assert.equal((await app.inject({ url: `/api/staff/patients/${pid}/export`, headers: { cookie: huber } })).statusCode, 404);
    const { cookie: admin } = await login('admin@demo.example');
    assert.equal((await app.inject({ url: `/api/staff/patients/${pid}/export`, headers: { cookie: admin } })).statusCode, 403);
    assert.equal((await app.inject({ url: `/api/staff/patients/${pid}/export`, headers: P(LUCA.token) })).statusCode, 401);
  });
});

describe('Nach dem Angriff', () => {
  test('Protokoll-Kette ist nach allen Angriffen noch lückenlos', async () => {
    const r = await verifyChain(pool);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.ok(r.count > 0);
  });
});
