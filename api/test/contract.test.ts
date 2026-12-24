// Vertrag: echte Antworten der API streng gegen contract/ prüfen. Fehlt ein Feld oder kommt eines dazu, schlägt der Test fehl,
// bevor Cockpit oder App mit falschen Annahmen arbeiten.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { z } from 'zod';
import { buildApp } from '../src/server.js';
import { seed, DEMO_PASSWORD, DEMO_CODES } from '../src/seed.js';
import { pool, one } from '../src/db.js';
import { totpAt } from '../src/crypto.js';
import * as C from '../../contract/index.js';

let app: Awaited<ReturnType<typeof buildApp>>;
const H = { 'x-requested-with': 'cockpit' };
const cookieOf = (r: any) => String(r.headers['set-cookie']).split(';')[0];
let ipN = 0;
const ip = () => `10.66.0.${++ipN}`;

before(async () => { await seed(); app = await buildApp(); });
after(async () => { await app.close(); await pool.end(); });

async function login(email: string) {
  let r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email, password: DEMO_PASSWORD }, remoteAddress: ip() });
  const cookie = cookieOf(r);
  r = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/setup', headers: { cookie, ...H } });
  const secret = r.json().secret;
  r = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/verify', headers: { cookie, ...H }, payload: { code: totpAt(secret, Math.floor(Date.now() / 30000)) }, remoteAddress: ip() });
  assert.equal(r.statusCode, 200, r.body);
  return cookieOf(r);
}

function check<T extends z.ZodTypeAny>(schema: T, body: unknown, what: string) {
  const r = schema.safeParse(body);
  assert.ok(r.success, `${what} passt nicht zum Vertrag:\n${r.success ? '' : JSON.stringify(r.error.issues, null, 2)}`);
}
const many = <T extends z.ZodTypeAny>(schema: T, list: unknown, what: string) => {
  assert.ok(Array.isArray(list) && list.length > 0, `${what}: leere Liste prüft nichts`);
  for (const x of list as unknown[]) check(schema, x, what);
};

test('Patienten-App: /home', async () => {
  const a = (await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code: DEMO_CODES.luca, birthYear: 1991, deviceName: 'V', pin: '482913' }, remoteAddress: ip() })).json();
  const home = (await app.inject({ url: '/api/patient/home', headers: { authorization: `Bearer ${a.token}` } })).json();
  check(C.PatientHome, home, '/api/patient/home');
  assert.ok(home.order, 'Luca hat eine Bestellung, damit auch dieser Teil geprüft wird');
});

test('Cockpit Ärztin: Freigaben, Versand, Druck, Lücke, Kontrollen, Nachrichten, BtM', async () => {
  const k = await login('keller@demo.example');
  const get = async (url: string) => { const r = await app.inject({ url, headers: { cookie: k } }); assert.equal(r.statusCode, 200, `${url}: ${r.body}`); return r.json(); };
  many(C.OpenOrder, await get('/api/staff/orders/open'), 'orders/open');
  const ship = await get('/api/staff/shipping');
  many(C.ShippingRow, ship, 'shipping');
  check(C.PrintSheet, await get(`/api/staff/orders/${ship[0].id}/print`), 'print');
  many(C.Gap, await get('/api/staff/gaps'), 'gaps');
  many(C.RecallRow, await get('/api/staff/recall'), 'recall');
  const threads = await get('/api/staff/messages');
  many(C.MessageThread, threads, 'messages');
  check(C.ThreadMessages, await get(`/api/staff/messages/${threads[0].patientId}`), 'messages/:id');
  many(C.BtmRow, await get('/api/staff/btm'), 'btm');
});

test('Cockpit MPA und Admin: Patientenliste (Admin ohne Medikament)', async () => {
  for (const email of ['brunner@demo.example', 'admin@demo.example']) {
    const c = await login(email);
    const list = (await app.inject({ url: '/api/staff/patients', headers: { cookie: c } })).json();
    many(C.PatientRow, list, `patients (${email})`);
    if (email.startsWith('admin')) assert.ok(list.every((p: any) => p.medication === null));
  }
});

test('Vertrag erkennt Abweichungen', () => {
  const ok = { patientId: 'x', ref: 'P-1', name: 'n', site: 's', doctor: 'd', supplyDays: 1, until: 'u', app: true, emergency: false, openRefills: 0, lastCall: null, lastOutcome: null };
  assert.ok(C.Gap.safeParse(ok).success);
  assert.ok(!C.Gap.safeParse({ ...ok, extra: 1 }).success, 'zusätzliches Feld');
  const { emergency, ...missing } = ok; void emergency;
  assert.ok(!C.Gap.safeParse(missing).success, 'fehlendes Feld');
  void one;
});
