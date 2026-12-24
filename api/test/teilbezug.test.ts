// Teilbezug bei 3-Monats-Rezepten, Apotheke wechseln, Termin absagen, Verlauf.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/server.js';
import { seed, DEMO_CODES } from '../src/seed.js';
import { pool, one, q, tx } from '../src/db.js';
import { openRefillsSql, takeRefill } from '../src/refill.js';
import { triage } from '../src/triage.js';
import { gaps } from '../src/routes/staff/common.js';
import { prepareFor } from '../src/autopilot.js';
import { transition } from '../src/orderState.js';
import { practicePdc } from '../src/kpi.js';
import * as C from '../../contract/index.js';

let app: Awaited<ReturnType<typeof buildApp>>;
let P: { authorization: string };
let pid: string, keller: string;
const get = async (url: string) => { const r = await app.inject({ url: `/api/patient${url}`, headers: P }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const post = (url: string, payload: object = {}) => app.inject({ method: 'POST', url: `/api/patient${url}`, headers: P, payload });
const answers = { Wirkung: 'gut', Nebenwirkungen: 'keine', Schlaf: 'gut' };
const K = () => ({ type: 'STAFF' as const, id: keller, label: 'Keller' });

/** Rezept bis zur Apotheke bringen. */
async function toPharmacy(months: 1 | 3) {
  const o = await one(`select id from rx_order where patient_id = $1 and status = 'GESENDET'`, [pid]);
  await tx(async (c) => {
    await transition(c, o.id, 'FREIGEGEBEN', K(), { reason: 't', set: { approved_months: months, decided_by: keller, decided_at: new Date() } });
    for (const s of ['GEDRUCKT', 'UNTERSCHRIEBEN', 'VERSENDET', 'EINGETROFFEN'] as const) await transition(c, o.id, s, K(), { reason: 't' });
  });
  return o.id as string;
}
const setTablets = (n: number) => pool.query('update medication set tablets_on_hand = $2, counted_at = now() where patient_id = $1', [pid, n]);
const ageDispense = () => pool.query(`update dispense set at = at - interval '30 days' where patient_id = $1`, [pid]);

before(async () => {
  await seed(); app = await buildApp();
  const a = await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code: DEMO_CODES.luca, birthYear: 1991, deviceName: 'T', pin: '482913' }, remoteAddress: '10.77.0.1' });
  P = { authorization: `Bearer ${a.json().token}` };
  pid = (await one(`select id from patient where ref = 'P-1001'`)).id;
  keller = (await one(`select id from staff_user where email = 'keller@demo.example'`)).id;
  await post('/settings', { autopilot: false, autopilotDays: 10 });
});
after(async () => { await app.close(); await pool.end(); });

describe('Teilbezug', () => {
  test('3 Monate bestellt, ein Monat erhalten: Vorrat +30 statt +90, zwei Bezüge offen', async () => {
    assert.equal((await post('/orders', { ...answers, months: 3 })).statusCode, 200);
    await toPharmacy(3);
    const before = (await get('/home')).medication.tabletsLeft;
    const r = await post('/orders/current/pickup', { months: 1 });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().refillsLeft, 2);
    const h = await get('/home');
    C.PatientHome.parse(h);
    assert.equal(h.medication.tabletsLeft, before + 30);
    assert.equal(h.refill.left, 2);
    assert.equal(h.refill.due, false, 'erst bei wenig Vorrat ans Abholen erinnern');
  });

  test('bei wenig Vorrat: abholen statt bestellen, der Autopilot bereitet nichts vor', async () => {
    await setTablets(6);
    await pool.query('update patient set autopilot = true where id = $1', [pid]);
    assert.equal(await tx((c) => prepareFor(c, pid)), null);
    const h = await get('/home');
    assert.equal(h.refill.due, true);
    assert.equal(h.order.status, 'ABGEGEBEN');
  });

  test('Praxis sieht offene Bezüge: «Droht Lücke» sagt abholen, eine neue Bestellung wird angezeigt statt Routine', async () => {
    await setTablets(1);
    const [u] = await q(`select id, role from staff_user where id = $1`, [keller]);
    const sites = (await q('select site_id from staff_user_site where user_id = $1', [keller])).map((x) => x.site_id);
    const g = (await gaps({ ...u, site_ids: sites } as never)).find((x) => x.patientId === pid)!;
    C.Gap.parse(JSON.parse(JSON.stringify(g)));
    assert.equal(g.openRefills, 2);
    const [row] = await q(`select ${openRefillsSql('o.patient_id')} n from rx_order o where o.patient_id = $1 limit 1`, [pid]);
    assert.equal(row.n, 2);
    const t = triage({ supplyDays: 9, flags: [], months: 1, controlDue: false, checkin: answers, previous: { checkin: answers, medication: 'M', dose: '1-0-0' }, medication: 'M', dose: '1-0-0', openRefills: 2 });
    assert.equal(t.lane, 'AUFFAELLIG');
    await setTablets(6);
  });

  test('«Später» ist erledigt, sobald abgeholt ist', async () => {
    assert.equal((await post('/reminders', { preset: 'tomorrow_wake' })).statusCode, 200);
    await tx(async (c) => {
      await c.query('savepoint s');
      await c.query(`update dispense set at = at - interval '1 day' where patient_id = $1`, [pid]);
      await takeRefill(c, pid, K());
      const [n] = await q(`select count(*)::int n from notification where patient_id = $1 and kind = 'SNOOZE' and sent_at is null and cancelled_at is null`, [pid], c);
      assert.equal(n.n, 0);
      await c.query('rollback to savepoint s');
    });
  });

  test('gleich nach dem Bezug nicht doppelt buchbar, auch nicht gleichzeitig', async () => {
    assert.equal((await post('/refill')).json().code, 'ALREADY');
    await ageDispense(); await setTablets(6);
    const rs = await Promise.all([post('/refill'), post('/refill')]);
    assert.deepEqual(rs.map((r) => r.statusCode).sort(), [200, 409]);
    const h = await get('/home');
    assert.ok(h.medication.tabletsLeft >= 35 && h.medication.tabletsLeft <= 36, String(h.medication.tabletsLeft));
    assert.equal(h.refill.left, 1);
  });

  test('Apotheke ist fest, solange Bezüge offen sind', async () => {
    const other = (await get('/pharmacies')).find((x: any) => !x.current);
    assert.equal((await post('/pharmacy', { pharmacyId: other.id })).json().code, 'RX_BOUND');
  });

  test('letzter Bezug: danach übernimmt wieder der Autopilot', async () => {
    await ageDispense();
    assert.deepEqual((await post('/refill')).json(), { ok: true, left: 0 });
    assert.equal((await get('/home')).refill, null);
    assert.equal((await post('/refill')).json().code, 'NO_REFILL');
    await setTablets(6);
    assert.equal((await get('/home')).order.status, 'VORBEREITET');
  });

  test('Kennzahl zählt nur, was wirklich bezogen wurde', async () => {
    assert.equal((await q('select months from dispense where patient_id = $1 order by at desc limit 3', [pid])).reduce((s, x) => s + x.months, 0), 3);
    assert.ok((await practicePdc(30)).pdc! > 0);
  });

  test('abgelaufenes Rezept (über 3 Monate): kein offener Bezug mehr', async () => {
    const o = await one(`select id from rx_order where patient_id = $1 and status = 'ABGEGEBEN' order by picked_up_at desc limit 1`, [pid]);
    await post('/orders/current/withdraw');
    await pool.query('update rx_order set refills_left = 1 where id = $1', [o.id]);
    assert.equal((await get('/home')).refill.left, 1);
    await pool.query(`update rx_order set decided_at = now() - interval '93 days' where id = $1`, [o.id]);
    assert.equal((await get('/home')).refill, null);
  });

  test('alles aufs Mal erhalten: +90 und nichts offen; 1 Monat freigegeben: nie mehr als 1 Monat', async () => {
    await post('/orders', { ...answers, months: 3 }); await toPharmacy(3); await setTablets(5);
    assert.equal((await post('/orders/current/pickup', { months: 3 })).json().refillsLeft, 0);
    assert.ok((await get('/home')).medication.tabletsLeft >= 94);
    await post('/orders', { ...answers, months: 3 }); await toPharmacy(1); await setTablets(5);
    assert.equal((await post('/orders/current/pickup', { months: 3 })).json().refillsLeft, 0);
    assert.ok((await get('/home')).medication.tabletsLeft <= 35);
  });
});

describe('Apotheke, Termin, Verlauf', () => {
  test('Apotheke wechseln: gilt sofort, steht im Protokoll; mit Rezept unterwegs gesperrt', async () => {
    const list = await get('/pharmacies');
    list.forEach((x: any) => C.PharmacyChoice.parse(x));
    const other = list.find((x: any) => !x.current);
    assert.equal((await post('/pharmacy', { pharmacyId: other.id })).statusCode, 200);
    assert.equal((await get('/home')).pharmacy, other.name);
    assert.ok(await one(`select 1 from audit_log where action = 'patient.pharmacy_changed' and entity_id = 'P-1001'`));
    assert.equal((await post('/pharmacy', { pharmacyId: pid })).statusCode, 404);
    await post('/orders', { ...answers, months: 1 }); await toPharmacy(1);
    assert.equal((await post('/pharmacy', { pharmacyId: list[0].id })).json().code, 'RX_BOUND');
    await post('/orders/current/pickup');
  });

  test('Termin absagen: Slot wieder frei; hängt eine Bestellung daran, wartet sie wieder', async () => {
    await post('/orders', { ...answers, months: 1 });
    const o = await one(`select id from rx_order where patient_id = $1 and status = 'GESENDET'`, [pid]);
    await tx((c) => transition(c, o.id, 'KONTROLLE', K(), { reason: 't' }));
    const slot = (await get('/slots'))[0];
    assert.equal((await post(`/slots/${slot.id}/book`)).json().orderReturned, true);
    assert.equal((await get('/home')).order.status, 'GESENDET');
    assert.deepEqual((await post('/slots/cancel')).json(), { ok: true, orderWaiting: true });
    const h = await get('/home');
    assert.equal(h.order.status, 'KONTROLLE');
    assert.equal(h.nextAppointment, null);
    assert.deepEqual((await one('select flags from rx_order where id = $1', [o.id])).flags.includes('TERMIN_GEBUCHT'), false);
    assert.equal((await post('/slots/cancel')).statusCode, 409);
  });

  test('Verlauf: 28 Tage und Bestellungen, nur eigene', async () => {
    await post('/intake', { dose: 1, taken: true });
    const h = C.PatientHistory.parse(await get('/history'));
    assert.equal(h.days.length, 28);
    assert.equal(h.days.at(-1)!.state, 'taken');
    assert.ok(h.orders.length >= 3);
    const mine = new Set((await q('select id from rx_order where patient_id = $1', [pid])).map((x) => x.id));
    assert.ok(h.orders.every((x) => mine.has(x.id)));
    assert.equal(h.orders.at(-1)!.checkin.Wirkung, 'gut');
  });
});
