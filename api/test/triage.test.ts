// Fokus-Strasse: Ampel-Sortierung Notfall > Auffälligkeit > Routine mit Gründen, Zeit pro Freigabe.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { triage } from '../src/triage.js';
import { buildApp } from '../src/server.js';
import { seed, DEMO_PASSWORD, DEMO_CODES } from '../src/seed.js';
import { pool, one } from '../src/db.js';
import { totpAt } from '../src/crypto.js';

const good = { Wirkung: 'gut', Nebenwirkungen: 'keine', Schlaf: 'gut' };
const base = { supplyDays: 9, flags: [] as string[], months: 1, controlDue: false, checkin: good, previous: { checkin: good, medication: 'MPH 36 mg', dose: '1-0-0' }, medication: 'MPH 36 mg', dose: '1-0-0' };

describe('Regeln (rein)', () => {
  test('Routine nur, wenn alles gleich und unauffällig ist', () => {
    const r = triage(base);
    assert.equal(r.lane, 'ROUTINE');
    assert.ok(r.why.length >= 3);
  });
  test('Notfall: ≤ 3 Tage oder Notfall-Knopf, vor allem anderen', () => {
    assert.deepEqual(triage({ ...base, supplyDays: 3, months: 3 }), { lane: 'NOTFALL', why: ['Vorrat reicht nur noch 3 Tage'] });
    assert.equal(triage({ ...base, supplyDays: 0 }).why[0], 'Vorrat ist aufgebraucht');
    assert.equal(triage({ ...base, flags: ['NOTFALL'] }).lane, 'NOTFALL');
  });
  test('Auffälligkeit: jede Abweichung wird mit Grund genannt', () => {
    const cases: [Partial<typeof base>, RegExp][] = [
      [{ flags: ['FRUEH'] }, /Frühe Bestellung/],
      [{ flags: ['KURZ_NACH_LETZTER'] }, /20 Tage/],
      [{ controlDue: true }, /Kontrolle fällig/],
      [{ months: 3 }, /3 Monate/],
      [{ checkin: { ...good, Wirkung: 'mittel' } }, /Check-in Wirkung: «mittel» \(zuletzt «gut»\)/],
      [{ checkin: { ...good, Schlaf: 'schlecht' }, previous: { ...base.previous, checkin: { ...good, Schlaf: 'schlecht' } } }, /wie beim letzten Mal/],
      [{ dose: '1-1-0' }, /Dosis anders/],
      [{ previous: null as any }, /Erste Bestellung/],
    ];
    for (const [patch, re] of cases) {
      const r = triage({ ...base, ...patch });
      assert.equal(r.lane, 'AUFFAELLIG', String(re));
      assert.ok(r.why.some((w) => re.test(w)), `${re} in ${r.why.join(' | ')}`);
    }
  });
});

describe('Fokus-Strasse über die API', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let doc: string;
  const H = { 'x-requested-with': 'cockpit' };
  before(async () => {
    await seed(); app = await buildApp();
    await pool.query(`update staff_user set totp_last_counter = null where email = 'keller@demo.example'`);
    let r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email: 'keller@demo.example', password: DEMO_PASSWORD }, remoteAddress: '10.96.0.1' });
    const cookie = String(r.headers['set-cookie']).split(';')[0];
    const secret = (await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/setup', headers: { cookie, ...H } })).json().secret;
    r = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/verify', headers: { cookie, ...H }, payload: { code: totpAt(secret, Math.floor(Date.now() / 30000)) }, remoteAddress: '10.96.0.1' });
    doc = String(r.headers['set-cookie']).split(';')[0];
    // Luca bestätigt den Autopiloten: gleiches Medikament, Check-in unverändert → Routine.
    const a = await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code: DEMO_CODES.luca, birthYear: 1991, deviceName: 'T', pin: '482913' }, remoteAddress: '10.96.0.2' });
    const P = { authorization: `Bearer ${a.json().token}` };
    await app.inject({ url: '/api/patient/home', headers: P });
    assert.equal((await app.inject({ method: 'POST', url: '/api/patient/orders/current/send', headers: P })).statusCode, 200);
  });
  after(async () => { await app.close(); await pool.end(); });

  test('Reihenfolge: Notfall, dann Auffälligkeit, dann Routine; jede mit «Warum»', async () => {
    const list = (await app.inject({ url: '/api/staff/orders/open', headers: { cookie: doc } })).json();
    const lanes = list.map((o: any) => o.lane);
    assert.deepEqual(lanes, [...lanes].sort((a: string, b: string) => ['NOTFALL', 'AUFFAELLIG', 'ROUTINE'].indexOf(a) - ['NOTFALL', 'AUFFAELLIG', 'ROUTINE'].indexOf(b)));
    const by = (n: string) => list.find((o: any) => o.patient.name === n);
    assert.equal(by('Nina R.').lane, 'NOTFALL');
    assert.equal(by('Jonas B.').lane, 'AUFFAELLIG');
    assert.ok(by('Jonas B.').why.some((w: string) => /Wirkung/.test(w)));
    assert.equal(by('Marc T.').lane, 'AUFFAELLIG', '3 Monate gewünscht');
    assert.equal(by('Luca M.').lane, 'ROUTINE');
    assert.equal(by('Tim W.').lane, 'ROUTINE', 'Demo-Routinefall');
    assert.ok(list.every((o: any) => o.why.length > 0 && o.patient.id));
  });

  test('Zeit pro Freigabe wird mit der Spur gespeichert; unsinnige Werte abgelehnt', async () => {
    const luca = (await app.inject({ url: '/api/staff/orders/open', headers: { cookie: doc } })).json().find((o: any) => o.patient.name === 'Luca M.');
    const bad = await app.inject({ method: 'POST', url: `/api/staff/orders/${luca.id}/approve`, headers: { cookie: doc, ...H }, payload: { months: 1, durationMs: -5 } });
    assert.equal(bad.statusCode, 400);
    const r = await app.inject({ method: 'POST', url: `/api/staff/orders/${luca.id}/approve`, headers: { cookie: doc, ...H }, payload: { months: 1, durationMs: 8400 } });
    assert.equal(r.statusCode, 200, r.body);
    const o = await one('select decision_ms, decision_lane from rx_order where id = $1', [luca.id]);
    assert.deepEqual(o, { decision_ms: 8400, decision_lane: 'ROUTINE' });
    const nina = (await app.inject({ url: '/api/staff/orders/open', headers: { cookie: doc } })).json().find((x: any) => x.patient.name === 'Nina R.');
    await app.inject({ method: 'POST', url: `/api/staff/orders/${nina.id}/control`, headers: { cookie: doc, ...H }, payload: { durationMs: 21000 } });
    assert.deepEqual(await one('select decision_ms, decision_lane from rx_order where id = $1', [nina.id]), { decision_ms: 21000, decision_lane: 'NOTFALL' });
  });

  test('keine Sammelfreigabe: die API kennt nur Einzelfreigaben pro Bestellung', () => {
    const bulk = app.routeList.filter((r) => /approve/.test(r.url));
    assert.deepEqual(bulk.map((r) => r.url), ['/api/staff/orders/:id/approve']);
  });
});
