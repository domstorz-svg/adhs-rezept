// Rezept-Strasse: Strichcode, Menge in Worten, Sammeldruck als PDF, Scan setzt «versendet», «Droht Lücke».
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument } from 'pdf-lib';
import { PATTERNS, code128Values, code128Bars } from '../src/barcode.js';
import { inWords } from '../src/printBatch.js';
import { buildApp } from '../src/server.js';
import { seed, DEMO_PASSWORD } from '../src/seed.js';
import { pool, one, q } from '../src/db.js';
import { totpAt } from '../src/crypto.js';

describe('Strichcode und Menge', () => {
  test('Code 128: 107 verschiedene Muster, je 11 Module (Stopp 13), Prüfzeichen', () => {
    assert.equal(new Set(PATTERNS).size, 107);
    PATTERNS.forEach((p, i) => assert.equal([...p].reduce((s, c) => s + Number(c), 0), i === 106 ? 13 : 11, String(i)));
    assert.deepEqual(code128Values('B-2043'), [104, 34, 13, 18, 16, 20, 19, 84, 106]);
    assert.equal(code128Bars('B-2043').modules, 11 * 8 + 13);
    assert.throws(() => code128Values('Ä'));
  });
  test('Menge in Worten', () => {
    assert.deepEqual([30, 21, 60, 90, 100, 135, 180, 7].map(inWords), ['dreissig', 'einundzwanzig', 'sechzig', 'neunzig', 'einhundert', 'einhundertfünfunddreissig', 'einhundertachtzig', 'sieben']);
  });
});

describe('Über die API', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  const H = { 'x-requested-with': 'cockpit' };
  const c: Record<string, string> = {};
  let n = 0;
  async function login(email: string) {
    await pool.query('update staff_user set totp_last_counter = null, totp_enabled = false, totp_secret_enc = null where email = $1', [email]);
    const ip = `10.98.0.${++n}`;
    let r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email, password: DEMO_PASSWORD }, remoteAddress: ip });
    const cookie = String(r.headers['set-cookie']).split(';')[0];
    const secret = (await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/setup', headers: { cookie, ...H } })).json().secret;
    r = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/verify', headers: { cookie, ...H }, payload: { code: totpAt(secret, Math.floor(Date.now() / 30000)) }, remoteAddress: ip });
    c[email] = String(r.headers['set-cookie']).split(';')[0];
  }
  const post = (who: string, url: string, payload: object = {}) => app.inject({ method: 'POST', url, headers: { cookie: c[who], ...H }, payload });
  let ids: string[] = [];
  before(async () => {
    await seed(); app = await buildApp();
    for (const e of ['keller@demo.example', 'brunner@demo.example', 'graf@demo.example']) await login(e);
    const open = (await app.inject({ url: '/api/staff/orders/open', headers: { cookie: c['keller@demo.example'] } })).json();
    ids = open.filter((o: any) => ['Tim W.', 'Lea H.'].includes(o.patient.name)).map((o: any) => o.id);
    for (const id of ids) assert.equal((await post('keller@demo.example', `/api/staff/orders/${id}/approve`, { months: 1 })).statusCode, 200);
  });
  after(async () => { await app.close(); await pool.end(); });

  test('Sammeldruck: ein PDF, je eine Seite pro Rezept plus Begleitliste pro Apotheke; Zustand «gedruckt»', async () => {
    const r = await post('brunner@demo.example', '/api/staff/print-batch', { ids, offsetX: 1.5, offsetY: -2 });
    assert.equal(r.statusCode, 200, r.body);
    assert.match(String(r.headers['content-type']), /application\/pdf/);
    assert.equal(r.rawPayload.subarray(0, 5).toString(), '%PDF-');
    const doc = await PDFDocument.load(r.rawPayload);
    assert.equal(doc.getPageCount(), 4, '2 Formulare + 2 Begleitlisten (zwei Apotheken)');
    const st = await q(`select status from rx_order where id = any($1::uuid[])`, [ids]);
    assert.ok(st.every((x) => x.status === 'GEDRUCKT'));
    assert.ok(await one(`select 1 from audit_log where action = 'rx.batch_printed'`));
    // Nochmals drucken geht (z. B. Papierstau), ohne erneuten Übergang
    assert.equal((await post('brunner@demo.example', '/api/staff/print-batch', { ids })).statusCode, 200);
  });

  test('Sammeldruck prüft Standort, Zustand und Druckränder', async () => {
    const sara = await one(`select o.id from rx_order o join patient p on p.id = o.patient_id where p.ref = 'P-1004' and o.status = 'FREIGEGEBEN'`);
    assert.equal((await post('brunner@demo.example', '/api/staff/print-batch', { ids: [sara.id] })).statusCode, 404, 'fremder Standort');
    const nina = await one(`select o.id from rx_order o join patient p on p.id = o.patient_id where p.ref = 'P-1002' and o.status = 'GESENDET'`);
    assert.equal((await post('brunner@demo.example', '/api/staff/print-batch', { ids: [nina.id] })).statusCode, 404, 'noch nicht freigegeben');
    assert.equal((await post('brunner@demo.example', '/api/staff/print-batch', { ids, offsetX: 20 })).statusCode, 400);
    assert.equal((await post('brunner@demo.example', '/api/staff/print-batch', { ids: [] })).statusCode, 400);
  });

  test('Scan: Formularnummer setzt «versendet»; ein gedrucktes Formular braucht die Bestätigung der Unterschrift', async () => {
    const [a, b] = ids;
    let r = await post('brunner@demo.example', `/api/staff/orders/${a}/ship`, { formNo: 'ZH 0481 3001' });
    assert.equal(r.statusCode, 409, 'gedruckt, aber noch nicht unterschrieben');
    r = await post('brunner@demo.example', `/api/staff/orders/${a}/ship`, { formNo: 'ZH 0481 3001', confirmSigned: true });
    assert.equal(r.statusCode, 200, r.body);
    const ev = await q(`select to_state, reason from order_event where order_id = $1 order by id`, [a]);
    assert.deepEqual(ev.slice(-3).map((e) => e.to_state), ['GEDRUCKT', 'UNTERSCHRIEBEN', 'VERSENDET']);
    assert.equal(ev.at(-2)!.reason, 'Unterschrift beim Scannen bestätigt');
    assert.equal((await one('select rx_form_no from rx_order where id = $1', [a])).rx_form_no, 'ZH 0481 3001');
    await post('brunner@demo.example', `/api/staff/orders/${b}/signed`);
    assert.equal((await post('brunner@demo.example', `/api/staff/orders/${b}/ship`, { formNo: 'ZH 0481 3002' })).statusCode, 200);
  });

  test('«Droht Lücke»: ≤ 2 Tage ohne Bestellung, nach Standort; Anruf mit Ergebnis', async () => {
    const list = (await app.inject({ url: '/api/staff/gaps', headers: { cookie: c['brunner@demo.example'] } })).json();
    const ben = list.find((x: any) => x.name === 'Ben K.');
    assert.ok(ben && ben.supplyDays <= 2 && ben.app === false);
    assert.ok(!list.some((x: any) => x.name === 'Nina R.'), 'Nina hat eine Bestellung');
    const graf = (await app.inject({ url: '/api/staff/gaps', headers: { cookie: c['graf@demo.example'] } })).json();
    assert.ok(!graf.some((x: any) => x.name === 'Ben K.'), 'Standort C sieht Standort A nicht');
    assert.equal((await post('brunner@demo.example', `/api/staff/patients/${ben.patientId}/gap-call`, { outcome: 'VIELLEICHT' })).statusCode, 400);
    assert.equal((await post('brunner@demo.example', `/api/staff/patients/${ben.patientId}/gap-call`, { outcome: 'NICHT_ERREICHT' })).statusCode, 200);
    assert.equal((await post('graf@demo.example', `/api/staff/patients/${ben.patientId}/gap-call`, { outcome: 'ERREICHT' })).statusCode, 404);
    const again = (await app.inject({ url: '/api/staff/gaps', headers: { cookie: c['brunner@demo.example'] } })).json().find((x: any) => x.name === 'Ben K.');
    assert.equal(again.lastOutcome, 'NICHT_ERREICHT');
    const ov = (await app.inject({ url: '/api/staff/overview', headers: { cookie: c['brunner@demo.example'] } })).json();
    assert.ok(ov.luecke >= 1);
  });
});
