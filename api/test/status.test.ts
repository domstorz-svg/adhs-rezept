// App-Status mit Prognose, Notfall-Knopf, «Tage gut versorgt» ohne Rückfall auf 0.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { median, practiceMedians, timeline } from '../src/forecast.js';
import { buildApp } from '../src/server.js';
import { seed, DEMO_PASSWORD, DEMO_CODES } from '../src/seed.js';
import { pool, one } from '../src/db.js';
import { totpAt } from '../src/crypto.js';

const H = 3_600_000;
const T0 = Date.UTC(2026, 11, 7, 7, 0);

describe('Prognose (rein)', () => {
  test('Median', () => {
    assert.equal(median([]), null);
    assert.equal(median([5, 1, 3]), 3);
    assert.equal(median([4, 1, 3, 2]), 2.5);
  });
  test('Zeitleiste: echte Zeitstempel, erwartete nächste Stufen aus den Medianen', () => {
    const tl = timeline('GESENDET', [{ state: 'GESENDET', at: new Date(T0) }], [6, 20, 24], T0 + 2 * H)!;
    assert.equal(tl.current, 0);
    assert.equal(tl.stages[0].at, new Date(T0).toISOString());
    assert.deepEqual(tl.stages.slice(1).map((s) => s.expected), [T0 + 6 * H, T0 + 26 * H, T0 + 50 * H].map((t) => new Date(t).toISOString()));
    assert.equal(tl.readyBy, new Date(T0 + 50 * H).toISOString());
    assert.equal(tl.delayed, false);
  });
  test('Verzögerung: die App sagt es zuerst', () => {
    const tl = timeline('GESENDET', [{ state: 'GESENDET', at: new Date(T0) }], [6, 20, 24], T0 + 10 * H)!;
    assert.equal(tl.delayed, true, '10 h statt üblich 6 h');
    assert.ok(new Date(tl.stages[1].expected!).getTime() > T0 + 10 * H, 'Prognose in der Zukunft');
  });
  test('gedruckt und unterschrieben zählen zur Stufe «Ärztin erledigt»; ohne Fortschritt keine Prognose', () => {
    const ev = [{ state: 'GESENDET', at: new Date(T0) }, { state: 'FREIGEGEBEN', at: new Date(T0 + 3 * H) }];
    assert.equal(timeline('UNTERSCHRIEBEN', ev, [6, 20, 24], T0 + 4 * H)!.current, 1);
    for (const s of ['VORBEREITET', 'KONTROLLE', 'ABGEGEBEN', 'ABGELEHNT']) assert.equal(timeline(s, ev, [6, 20, 24], T0), null, s);
  });
});

describe('Über die API', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  const HX = { 'x-requested-with': 'cockpit' };
  let ip = 0;
  async function staff(email: string) {
    await pool.query('update staff_user set totp_last_counter = null, totp_enabled = false, totp_secret_enc = null where email = $1', [email]);
    const a = `10.99.1.${++ip}`;
    let r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: HX, payload: { email, password: DEMO_PASSWORD }, remoteAddress: a });
    const cookie = String(r.headers['set-cookie']).split(';')[0];
    const secret = (await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/setup', headers: { cookie, ...HX } })).json().secret;
    r = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/verify', headers: { cookie, ...HX }, payload: { code: totpAt(secret, Math.floor(Date.now() / 30000)) }, remoteAddress: a });
    return String(r.headers['set-cookie']).split(';')[0];
  }
  async function activate(code: string, birthYear: number) {
    const r = await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code, birthYear, deviceName: 'T', pin: '482913' }, remoteAddress: `10.99.2.${++ip}` });
    assert.equal(r.statusCode, 200, r.body);
    return { authorization: `Bearer ${r.json().token}` };
  }
  let mpa: string, doc: string;
  const newCode = async (ref: string) => (await app.inject({ method: 'POST', url: `/api/staff/patients/${(await one('select id from patient where ref = $1', [ref])).id}/activation-code`, headers: { cookie: mpa, ...HX } })).json().activationCode;
  const home = async (P: any) => (await app.inject({ url: '/api/patient/home', headers: P })).json();
  before(async () => { await seed(); app = await buildApp(); mpa = await staff('brunner@demo.example'); doc = await staff('keller@demo.example'); });
  after(async () => { await app.close(); await pool.end(); });

  test('Mediane aus den Durchlaufzeiten der Praxis (Demo-Verlauf)', async () => {
    const m = await practiceMedians();
    assert.ok(m.samples.every((n) => n >= 3), JSON.stringify(m));
    assert.ok(m.hours.every((h) => h > 0));
  });

  test('Status mit Zeitstempel und Prognose in der App', async () => {
    const P = await activate(DEMO_CODES.luca, 1991);
    await home(P);
    await app.inject({ method: 'POST', url: '/api/patient/orders/current/send', headers: P });
    const h = await home(P);
    assert.equal(h.order.timeline.current, 0);
    assert.ok(h.order.timeline.stages[0].at);
    assert.ok(new Date(h.order.timeline.readyBy).getTime() > Date.now());
    assert.equal(h.order.emergency, false);
  });

  test('«Tage gut versorgt»: ohne Lücke die Summe, nach einer Lücke neuer Abschnitt, nie 0', async () => {
    const nina = await home(await activate(await newCode('P-1002'), 1987));
    assert.equal(nina.care.newSection, true);
    assert.equal(nina.care.totalDays, 420);
    const tim = await home(await activate(await newCode('P-1007'), 1989));
    assert.deepEqual([tim.care.newSection, tim.care.totalDays], [false, 300]);
  });

  test('Notfall-Knopf: erst unter 4 Tagen; Bestellung ganz oben im Cockpit und bei der MPA zum Rückruf', async () => {
    const tim = await activate(await newCode('P-1007'), 1989); // 9 Tage, Bestellung offen
    assert.equal((await home(tim)).emergencyAvailable, false);
    assert.equal((await app.inject({ method: 'POST', url: '/api/patient/orders/emergency', headers: tim })).json().code, 'NOT_EMERGENCY');
    const ben = await activate(await newCode('P-1008'), 1985); // 2 Tage, keine Bestellung
    assert.equal((await home(ben)).emergencyAvailable, true);
    const r = await app.inject({ method: 'POST', url: '/api/patient/orders/emergency', headers: ben });
    assert.equal(r.statusCode, 200, r.body);
    const h = await home(ben);
    assert.equal(h.order.status, 'GESENDET');
    assert.equal(h.order.emergency, true);
    const open = (await app.inject({ url: '/api/staff/orders/open', headers: { cookie: doc } })).json();
    assert.equal(open[0].lane, 'NOTFALL');
    const b = open.find((o: any) => o.patient.name === 'Ben K.');
    assert.equal(b.lane, 'NOTFALL');
    assert.ok(b.why.includes('Patient meldet: fast nichts mehr'));
    const gaps = (await app.inject({ url: '/api/staff/gaps', headers: { cookie: mpa } })).json();
    assert.equal(gaps[0].name, 'Ben K.');
    assert.equal(gaps[0].emergency, true);
    // nochmals drücken: keine zweite Bestellung
    assert.equal((await app.inject({ method: 'POST', url: '/api/patient/orders/emergency', headers: ben })).statusCode, 200);
    assert.equal((await one(`select count(*)::int n from rx_order o join patient p on p.id = o.patient_id where p.ref = 'P-1008'`)).n, 1);
  });

  test('Lücke beim Abholen: Abschnitt wird zur Summe, neuer Abschnitt beginnt', async () => {
    const pid = (await one(`select id from patient where ref = 'P-1008'`)).id;
    await pool.query(`update patient set supply_ok_since = now() - interval '50 days' where id = $1`, [pid]);
    await pool.query(`update medication set tablets_on_hand = 0, counted_at = now() - interval '1 day' where patient_id = $1`, [pid]);
    const o = await one(`select id from rx_order where patient_id = $1 and status = 'GESENDET'`, [pid]);
    const post = (who: string, url: string, payload: object = {}) => app.inject({ method: 'POST', url, headers: { cookie: who, ...HX }, payload });
    assert.equal((await post(doc, `/api/staff/orders/${o.id}/approve`, { months: 1 })).statusCode, 200);
    for (const s of ['printed', 'signed']) await post(mpa, `/api/staff/orders/${o.id}/${s}`);
    await post(mpa, `/api/staff/orders/${o.id}/ship`, { formNo: 'ZH 0481 5555' });
    await post(mpa, `/api/staff/orders/${o.id}/ready`);
    const ben = await activate(await newCode('P-1008'), 1985);
    assert.equal((await app.inject({ method: 'POST', url: '/api/patient/orders/current/pickup', headers: ben })).statusCode, 200);
    const h = await home(ben);
    assert.equal(h.care.newSection, true);
    assert.ok(h.care.totalDays >= 48 && h.care.totalDays <= 50, String(h.care.totalDays));
  });
});
