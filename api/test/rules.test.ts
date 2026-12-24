// Warnstufen als Regeltabelle: eine Regel pro Datei mit Version, Stopp blockiert ohne Begründung, Bericht «übergangene Warnungen».
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { RULES, RULESET_VERSION, evaluate } from '../src/rules/index.js';
import { buildApp } from '../src/server.js';
import { seed, DEMO_PASSWORD } from '../src/seed.js';
import { pool, one, q } from '../src/db.js';
import { totpAt } from '../src/crypto.js';

const ctx = { months: 1, flags: [] as string[], supplyDays: 9, daysSinceControl: 60, otherOpenOrders: 0, openRefills: 0, autopilot: false, checkinFlags: [] as string[] };

describe('Regeltabelle', () => {
  test('eine Regel pro Datei, jede mit eindeutiger ID, Version, Stufe und Handlung', () => {
    const files = readdirSync(join(process.cwd(), 'src', 'rules')).filter((f) => /^(stopp|achtung|info)-/.test(f));
    assert.equal(files.length, RULES.length, 'jede Regel-Datei ist eingebunden');
    assert.equal(new Set(RULES.map((r) => r.id)).size, RULES.length);
    for (const r of RULES) {
      assert.ok(Number.isInteger(r.version) && r.version > 0, r.id);
      assert.ok(['STOPP', 'ACHTUNG', 'INFO'].includes(r.level), r.id);
      assert.ok(r.action.length > 5, `${r.id} sagt, was zu tun ist`);
      assert.ok(files.some((f) => f.startsWith(r.level.toLowerCase())), r.id);
    }
    assert.match(RULESET_VERSION, /^R-[0-9a-f]{8}$/);
  });

  test('nur drei Stufen; Reihenfolge Stopp, Achtung, Info', () => {
    const w = evaluate({ ...ctx, months: 3, flags: ['FRUEH', 'TERMIN_GEBUCHT'], daysSinceControl: 400, autopilot: true });
    assert.deepEqual(w.map((x) => x.level), ['STOPP', 'ACHTUNG', 'ACHTUNG', 'INFO', 'INFO']);
    assert.equal(w[0].id, 'kontrolle-ueber-12-monate');
    assert.equal(w[0].detail, 'vor 400 Tagen');
  });

  test('keine Warnung ohne Anlass (Routine bleibt still)', () => {
    assert.deepEqual(evaluate(ctx), []);
    assert.equal(evaluate({ ...ctx, openRefills: 2 })[0].detail, 'noch 2 Monate nicht bezogen');
    assert.equal(evaluate({ ...ctx, daysSinceControl: 200 })[0].id, 'kontrolle-faellig');
    assert.equal(evaluate({ ...ctx, daysSinceControl: null })[0].level, 'STOPP', 'keine Kontrolle erfasst');
  });

  test('Regeln prüfen Organisation, nie Therapie: keine Dosis- oder Wirkstoff-Aussagen', () => {
    for (const r of RULES) assert.doesNotMatch(`${r.title} ${r.action}`, /\bmg\b|Dosis (erhöhen|senken)|Wirkstoff wechseln|Diagnose/i, r.id);
  });
});

describe('Über die API', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  const H = { 'x-requested-with': 'cockpit' };
  const cookies: Record<string, string> = {};
  async function login(email: string) {
    await pool.query('update staff_user set totp_last_counter = null, totp_enabled = false, totp_secret_enc = null where email = $1', [email]);
    const ip = `10.97.0.${Object.keys(cookies).length + 1}`;
    let r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email, password: DEMO_PASSWORD }, remoteAddress: ip });
    const cookie = String(r.headers['set-cookie']).split(';')[0];
    const secret = (await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/setup', headers: { cookie, ...H } })).json().secret;
    r = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/verify', headers: { cookie, ...H }, payload: { code: totpAt(secret, Math.floor(Date.now() / 30000)) }, remoteAddress: ip });
    return (cookies[email] = String(r.headers['set-cookie']).split(';')[0]);
  }
  before(async () => { await seed(); app = await buildApp(); await login('keller@demo.example'); await login('leitung@demo.example'); });
  after(async () => { await app.close(); await pool.end(); });
  const open = async () => (await app.inject({ url: '/api/staff/orders/open', headers: { cookie: cookies['keller@demo.example'] } })).json();

  test('Bestellungen tragen ihre Warnungen und die Regelwerk-Version', async () => {
    const list = await open();
    const jonas = list.find((o: any) => o.patient.name === 'Jonas B.');
    assert.equal(jonas.warnings[0].level, 'STOPP');
    assert.equal(jonas.rulesetVersion, RULESET_VERSION);
    const marc = list.find((o: any) => o.patient.name === 'Marc T.');
    assert.ok(marc.warnings.some((w: any) => w.id === 'drei-monate-ohne-begruendung'));
    const tim = list.find((o: any) => o.patient.name === 'Tim W.');
    assert.deepEqual(tim.warnings, [], 'Routine ohne Warnung');
  });

  test('Stopp: Freigabe ohne Begründung abgelehnt; mit Begründung möglich, verschlüsselt gespeichert, im Protokoll nur die Regel', async () => {
    const jonas = (await open()).find((o: any) => o.patient.name === 'Jonas B.');
    const url = `/api/staff/orders/${jonas.id}/approve`;
    const headers = { cookie: cookies['keller@demo.example'], ...H };
    let r = await app.inject({ method: 'POST', url, headers, payload: { months: 1 } });
    assert.equal(r.statusCode, 409);
    assert.equal(r.json().code, 'WARNING_STOP');
    assert.match(r.json().error, /Kontrolle verlangen/);
    r = await app.inject({ method: 'POST', url, headers, payload: { months: 1, override: { reason: 'zu kurz'.slice(0, 3) } } });
    assert.equal(r.statusCode, 400, 'Begründung zu kurz');
    r = await app.inject({ method: 'POST', url, headers, payload: { months: 1, override: { reason: 'Kontrolle letzte Woche, Bericht folgt' } } });
    assert.equal(r.statusCode, 200, r.body);
    const ev = await one(`select overridden, reason_enc, ruleset_version, rule_version from warning_event where order_id = $1 and rule_id = 'kontrolle-ueber-12-monate'`, [jonas.id]);
    assert.equal(ev.overridden, true);
    assert.ok(ev.reason_enc.startsWith('v2.') && !ev.reason_enc.includes('Bericht'));
    assert.equal(ev.ruleset_version, RULESET_VERSION);
    const a = await one(`select details from audit_log where action = 'order.approved' order by id desc limit 1`);
    assert.deepEqual(a.details.overridden, ['kontrolle-ueber-12-monate']);
    assert.equal(a.details.rulesetVersion, RULESET_VERSION);
    assert.ok(!JSON.stringify(a.details).includes('Bericht'));
  });

  test('Achtung blockiert nicht; Kontrolle verlangen zählt als beachtet', async () => {
    const marc = (await open()).find((o: any) => o.patient.name === 'Marc T.');
    const r = await app.inject({ method: 'POST', url: `/api/staff/orders/${marc.id}/control`, headers: { cookie: cookies['keller@demo.example'], ...H }, payload: {} });
    assert.equal(r.statusCode, 200);
    const rows = await q(`select rule_id, decision, overridden from warning_event where order_id = $1`, [marc.id]);
    assert.ok(rows.length > 0 && rows.every((x) => x.decision === 'control' && !x.overridden));
  });

  test('Bericht «übergangene Warnungen» pro Monat, ohne Patientendaten, für Ärztin und Leitung', async () => {
    const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Zurich', year: 'numeric', month: '2-digit' }).format(new Date());
    const r = await app.inject({ url: `/api/staff/reports/warnings?month=${month}`, headers: { cookie: cookies['leitung@demo.example'] } });
    assert.equal(r.statusCode, 200);
    const rep = r.json();
    const stop = rep.rules.find((x: any) => x.id === 'kontrolle-ueber-12-monate');
    assert.deepEqual([stop.shown, stop.overridden, stop.rate], [1, 1, 1]);
    assert.ok(rep.rules.every((x: any) => x.level !== 'INFO'));
    assert.doesNotMatch(r.body, /Jonas|Marc|P-10/);
    assert.equal((await app.inject({ url: '/api/staff/reports/warnings?month=2026-13', headers: { cookie: cookies['leitung@demo.example'] } })).statusCode, 400);
  });
});
