// Bestellkern als Zustandsmaschine: gültige und ungültige Übergänge, Ereignisse, Hash-Protokoll, Datenbank-Schutz, Verfall.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/server.js';
import { seed, DEMO_PASSWORD } from '../src/seed.js';
import { pool, one, q, tx } from '../src/db.js';
import { decrypt, totpAt } from '../src/crypto.js';
import { ctx } from '../src/fields.js';
import { verifyChain } from '../src/audit.js';
import { STATES, TRANSITIONS, OPEN_STATES, canTransition, expireStale, transition, type State } from '../src/orderState.js';

let app: Awaited<ReturnType<typeof buildApp>>;
before(async () => { await seed(); app = await buildApp(); });
after(async () => { await app.close(); await pool.end(); });

const SYS = { type: 'SYSTEM' as const, label: 'Test' };
const H = { 'x-requested-with': 'cockpit' };
const cookieOf = (r: any) => String(r.headers['set-cookie']).split(';')[0];
let ipN = 0;

/** Legt für einen Patienten ohne offene Bestellung eine neue an (über die App-Regel: nur VORBEREITET oder GESENDET). */
async function newOrder(ref: string, status: 'GESENDET' | 'VORBEREITET' = 'GESENDET', createdAgo = '0 seconds') {
  const p = await one(`select p.id pid, m.id mid, m.name_enc name, m.dose_schema from patient p join medication m on m.patient_id = p.id where p.ref = $1`, [ref]);
  return (await one(
    `insert into rx_order (patient_id, medication_id, medication_name_enc, dose_schema, months, status, checkin_enc, supply_days_at_order, created_at, updated_at)
     values ($1,$2,$3,$4,1,$5,'v1.x',5, now() - $6::interval, now() - $6::interval) returning id`, [p.pid, p.mid, p.name, p.dose_schema, status, createdAgo])).id as string;
}
const statusOf = async (id: string) => (await one('select status from rx_order where id = $1', [id])).status as State;
const close = (id: string) => tx((c) => transition(c, id, 'ZURUECKGEZOGEN', SYS, { reason: 'Test aufräumen' }));

describe('Übergangstabelle', () => {
  test('Code und Datenbank kennen dieselben Übergänge', async () => {
    const db = (await q('select from_state, to_state from order_transition')).map((r) => `${r.from_state}>${r.to_state}`).sort();
    const code = STATES.flatMap((f) => TRANSITIONS[f].map((t) => `${f}>${t}`)).sort();
    assert.deepEqual(db, code);
    const enumVals = (await q(`select unnest(enum_range(null::order_status))::text s`)).map((r) => r.s);
    assert.deepEqual(enumVals, [...STATES]);
  });

  test('Endzustände haben keinen Ausgang, jeder andere Zustand ist erreichbar', () => {
    for (const s of ['ABGEGEBEN', 'ABGELEHNT', 'ZURUECKGEZOGEN', 'VERFALLEN'] as State[]) assert.deepEqual(TRANSITIONS[s], []);
    const reachable = new Set<State>(['VORBEREITET', 'GESENDET']);
    for (let i = 0; i < STATES.length; i++) for (const f of [...reachable]) for (const t of TRANSITIONS[f]) reachable.add(t);
    assert.deepEqual([...reachable].sort(), [...STATES].sort());
  });

  test('Freigabe ist nur aus «gesendet» möglich, nie direkt aus Entwurf oder Kontrolle', () => {
    assert.equal(canTransition('GESENDET', 'FREIGEGEBEN'), true);
    assert.equal(canTransition('VORBEREITET', 'FREIGEGEBEN'), false);
    assert.equal(canTransition('KONTROLLE', 'FREIGEGEBEN'), false);
    assert.equal(canTransition('FREIGEGEBEN', 'VERSENDET'), false, 'Versand nur nach Druck und Unterschrift');
  });
});

describe('Übergänge ausführen', () => {
  test('ganzer Weg: jeder Schritt schreibt Ereignis und Protokoll, Kette bleibt intakt', async () => {
    const id = await newOrder('P-1006', 'VORBEREITET');
    const path: State[] = ['GESENDET', 'FREIGEGEBEN', 'GEDRUCKT', 'UNTERSCHRIEBEN', 'VERSENDET', 'EINGETROFFEN', 'ABGEGEBEN'];
    const before = (await one(`select count(*)::int n from audit_log`)).n;
    for (const to of path) await tx((c) => transition(c, id, to, SYS, { reason: `Test ${to}` }));
    const ev = await q('select from_state, to_state, reason, actor_label from order_event where order_id = $1 order by id', [id]);
    assert.deepEqual(ev.map((e) => e.to_state), path);
    assert.equal(ev[0].from_state, 'VORBEREITET');
    assert.ok(ev.every((e) => e.reason.startsWith('Test') && e.actor_label === 'Test'));
    assert.equal((await one(`select count(*)::int n from audit_log`)).n - before, path.length);
    const last = await one(`select action, details from audit_log order by id desc limit 1`);
    assert.equal(last.action, 'order.abgegeben');
    assert.deepEqual([last.details.from, last.details.to], ['EINGETROFFEN', 'ABGEGEBEN']);
    assert.equal((await verifyChain(pool)).ok, true);
    assert.ok((await one('select closed_at from rx_order where id = $1', [id])).closed_at, 'Endzustand setzt closed_at');
  });

  test('jeder ungültige Übergang wirft 409 und ändert nichts', async () => {
    // Für jeden Ausgangszustand eine Bestellung bis dorthin führen und alle verbotenen Ziele probieren.
    const routes: Record<State, State[]> = {
      VORBEREITET: [], GESENDET: ['GESENDET'], KONTROLLE: ['GESENDET', 'KONTROLLE'], FREIGEGEBEN: ['GESENDET', 'FREIGEGEBEN'],
      GEDRUCKT: ['GESENDET', 'FREIGEGEBEN', 'GEDRUCKT'], UNTERSCHRIEBEN: ['GESENDET', 'FREIGEGEBEN', 'GEDRUCKT', 'UNTERSCHRIEBEN'],
      VERSENDET: ['GESENDET', 'FREIGEGEBEN', 'GEDRUCKT', 'UNTERSCHRIEBEN', 'VERSENDET'],
      EINGETROFFEN: ['GESENDET', 'FREIGEGEBEN', 'GEDRUCKT', 'UNTERSCHRIEBEN', 'VERSENDET', 'EINGETROFFEN'],
      ABGEGEBEN: ['GESENDET', 'FREIGEGEBEN', 'GEDRUCKT', 'UNTERSCHRIEBEN', 'VERSENDET', 'EINGETROFFEN', 'ABGEGEBEN'],
      ABGELEHNT: ['GESENDET', 'ABGELEHNT'], ZURUECKGEZOGEN: ['GESENDET', 'ZURUECKGEZOGEN'], VERFALLEN: ['GESENDET', 'KONTROLLE', 'VERFALLEN'],
    };
    let tried = 0;
    for (const from of STATES) {
      const id = await newOrder('P-1006', 'VORBEREITET');
      for (const to of routes[from]) await tx((c) => transition(c, id, to, SYS, { reason: 'Weg' }));
      assert.equal(await statusOf(id), from);
      for (const to of STATES.filter((t) => !TRANSITIONS[from].includes(t))) {
        await assert.rejects(tx((c) => transition(c, id, to, SYS, { reason: 'verboten' })), (e: any) => e.status === 409 && e.code === 'INVALID_TRANSITION', `${from} → ${to}`);
        assert.equal(await statusOf(id), from);
        tried++;
      }
      if (OPEN_STATES.includes(from)) {
        // aufräumen, damit die nächste Bestellung angelegt werden kann
        const way: State[] = from === 'FREIGEGEBEN' ? ['GEDRUCKT', 'UNTERSCHRIEBEN', 'VERSENDET', 'EINGETROFFEN', 'ABGEGEBEN']
          : from === 'GEDRUCKT' ? ['UNTERSCHRIEBEN', 'VERSENDET', 'EINGETROFFEN', 'ABGEGEBEN'] : from === 'UNTERSCHRIEBEN' ? ['VERSENDET', 'EINGETROFFEN', 'ABGEGEBEN']
          : from === 'VERSENDET' ? ['EINGETROFFEN', 'ABGEGEBEN'] : from === 'EINGETROFFEN' ? ['ABGEGEBEN'] : ['ZURUECKGEZOGEN'];
        for (const to of way) await tx((c) => transition(c, id, to, SYS, { reason: 'aufräumen' }));
      }
    }
    assert.ok(tried > 100, `${tried} verbotene Übergänge geprüft`);
  });

  test('die Datenbank selbst verweigert ungültige Übergänge und falsche Startzustände', async () => {
    const id = await newOrder('P-1006');
    await assert.rejects(pool.query(`update rx_order set status = 'VERSENDET' where id = $1`, [id]), /Ungültiger Übergang GESENDET → VERSENDET/);
    await assert.rejects(pool.query(`update rx_order set status = 'ABGEGEBEN' where id = $1`, [id]), /Ungültiger Übergang/);
    const p = await one(`select p.id, m.id mid from patient p join medication m on m.patient_id = p.id where p.ref = 'P-1001'`);
    await assert.rejects(pool.query(
      `insert into rx_order (patient_id, medication_id, medication_name_enc, dose_schema, months, status, checkin_enc, supply_days_at_order) values ($1,$2,'x','1-0-0',1,'FREIGEGEBEN','v1.x',5)`, [p.id, p.mid]), /Neue Bestellung/);
    await close(id);
  });

  test('Ereignisse sind unveränderlich', async () => {
    await assert.rejects(pool.query(`update order_event set reason = 'x' where id = (select min(id) from order_event)`));
    await assert.rejects(pool.query(`delete from order_event where id = (select min(id) from order_event)`));
  });

  test('Ablehnungsgrund (Gesundheitsdatum) steht nicht im Ereignis und nicht im Protokoll', async () => {
    const keller = await staffLogin('keller@demo.example');
    const o = await one(`select o.id, o.no from rx_order o join patient p on p.id = o.patient_id where p.ref = 'P-1003' and o.status = 'GESENDET'`);
    const secret = 'Verdacht auf Missbrauch laut Apotheke';
    const r = await app.inject({ method: 'POST', url: `/api/staff/orders/${o.id}/reject`, headers: { cookie: keller, ...H }, payload: { reason: secret } });
    assert.equal(r.statusCode, 200, r.body);
    const ev = await one('select reason from order_event where order_id = $1 and to_state = $2', [o.id, 'ABGELEHNT']);
    assert.ok(ev && !ev.reason.includes('Missbrauch'));
    const audit = await q(`select details::text d from audit_log where entity_id = $1`, [`B-${o.no}`]);
    assert.ok(audit.every((a) => !a.d.includes('Missbrauch')));
    const again = await app.inject({ method: 'POST', url: `/api/staff/orders/${o.id}/approve`, headers: { cookie: keller, ...H }, payload: { months: 1 } });
    assert.equal(again.statusCode, 409);
    assert.equal(again.json().code, 'INVALID_TRANSITION');
  });
});

describe('Verfall und Zurückziehen', () => {
  test('Entwurf über 48 h und Kontrolle ohne Termin über 30 Tage verfallen, frische nicht', async () => {
    const old = await newOrder('P-1006', 'VORBEREITET', '49 hours');
    assert.equal(await tx((c) => expireStale(c)), 1);
    assert.equal(await statusOf(old), 'VERFALLEN');
    const fresh = await newOrder('P-1006', 'VORBEREITET', '47 hours');
    assert.equal(await tx((c) => expireStale(c)), 0);
    await tx((c) => transition(c, fresh, 'GESENDET', SYS, { reason: 't' }));
    await tx((c) => transition(c, fresh, 'KONTROLLE', SYS, { reason: 't' }));
    await pool.query(`update rx_order set updated_at = now() - interval '31 days' where id = $1`, [fresh]);
    assert.equal(await tx((c) => expireStale(c)), 1);
    assert.equal(await statusOf(fresh), 'VERFALLEN');
    const ev = await one(`select actor_type, reason from order_event where order_id = $1 and to_state = 'VERFALLEN'`, [fresh]);
    assert.equal(ev.actor_type, 'SYSTEM');
    assert.match(ev.reason, /30 Tagen/);
  });

  test('Patient zieht eine gesendete Bestellung zurück, eine freigegebene nicht', async () => {
    const mpa = await staffLogin('brunner@demo.example');
    const pid = await one(`select id, birth_year_enc from patient where ref = 'P-1001'`);
    const code = (await app.inject({ method: 'POST', url: `/api/staff/patients/${pid.id}/activation-code`, headers: { cookie: mpa, ...H } })).json().activationCode;
    const a = (await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code, birthYear: Number(decrypt(pid.birth_year_enc, ctx.birthYear(pid.id))), deviceName: 'T', pin: '482913' }, remoteAddress: `10.77.0.${++ipN}` })).json();
    const P = { authorization: `Bearer ${a.token}` };
    const o = await app.inject({ method: 'POST', url: '/api/patient/orders', headers: P, payload: { Wirkung: 'gut', Nebenwirkungen: 'keine', Schlaf: 'gut', months: 1 } });
    assert.equal(o.statusCode, 200, o.body);
    let home = (await app.inject({ url: '/api/patient/home', headers: P })).json();
    assert.deepEqual(home.order.events.map((e: any) => e.state), ['GESENDET']);
    assert.equal((await app.inject({ method: 'POST', url: '/api/patient/orders/current/withdraw', headers: P })).statusCode, 200);
    home = (await app.inject({ url: '/api/patient/home', headers: P })).json();
    assert.equal(home.order.status, 'ZURUECKGEZOGEN');
    assert.equal((await app.inject({ method: 'POST', url: '/api/patient/orders/current/withdraw', headers: P })).statusCode, 409);
    // danach wieder bestellbar (nur eine offene Bestellung pro Patient)
    const o2 = await app.inject({ method: 'POST', url: '/api/patient/orders', headers: P, payload: { Wirkung: 'gut', Nebenwirkungen: 'keine', Schlaf: 'gut', months: 1 } });
    assert.equal(o2.statusCode, 200);
    await tx((c) => transition(c, o2.json().id, 'FREIGEGEBEN', SYS, { reason: 't' }));
    assert.equal((await app.inject({ method: 'POST', url: '/api/patient/orders/current/withdraw', headers: P })).statusCode, 409, 'nach Freigabe nicht mehr');
  });
});

async function staffLogin(email: string) {
  await pool.query('update staff_user set totp_last_counter = null, totp_enabled = false, totp_secret_enc = null where email = $1', [email]);
  const ip = `10.78.0.${++ipN}`;
  let r = await app.inject({ method: 'POST', url: '/api/staff/auth/login', headers: H, payload: { email, password: DEMO_PASSWORD }, remoteAddress: ip });
  const cookie = cookieOf(r);
  r = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/setup', headers: { cookie, ...H } });
  const secret = r.json().secret;
  r = await app.inject({ method: 'POST', url: '/api/staff/auth/mfa/verify', headers: { cookie, ...H }, payload: { code: totpAt(secret, Math.floor(Date.now() / 30000)) }, remoteAddress: ip });
  assert.equal(r.statusCode, 200, r.body);
  return cookieOf(r);
}
