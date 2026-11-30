// Feld-Verschlüsselung: Kontextbindung, Schlüsselring, Rotation, keine Gesundheitsdaten im Klartext, Umstieg alter Datenbanken.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../src/server.js';
import { seed, DEMO_CODES } from '../src/seed.js';
import { pool, one, q, tx } from '../src/db.js';
import { config, loadKeyring } from '../src/config.js';
import { decrypt, encrypt, keyIdOf } from '../src/crypto.js';
import { FIELDS, ctx, rekeyAll } from '../src/fields.js';
import { migrate } from '../src/migrate.js';

let app: Awaited<ReturnType<typeof buildApp>>;
const k1 = config.keyring.keys.get('k1')!;
const b64 = (b: Buffer) => b.toString('base64');

/** Altes Format v1 (vor der Kontextbindung), um bestehende Datenbanken nachzustellen. */
function encryptV1(plain: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', k1, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

before(async () => { await seed(); app = await buildApp(); });
after(async () => { await app.close(); await pool.end(); });

describe('Verschlüsselung', () => {
  test('Wert ist an Feld und Person gebunden', () => {
    const a = encrypt('Methylphenidat', ctx.medication('A'));
    assert.equal(decrypt(a, ctx.medication('A')), 'Methylphenidat');
    assert.throws(() => decrypt(a, ctx.medication('B')), 'andere Person');
    assert.throws(() => decrypt(a, ctx.patientName('A')), 'anderes Feld');
    assert.throws(() => encrypt('x', ''), 'ohne Kontext');
  });

  test('Manipulation fällt auf, unbekannter Schlüssel ebenso', () => {
    const a = encrypt('geheim', 'test/1');
    const p = a.split('.');
    p[4] = Buffer.from('anders').toString('base64url');
    assert.throws(() => decrypt(p.join('.'), 'test/1'));
    p[1] = 'kX';
    assert.throws(() => decrypt(p.join('.'), 'test/1'), /kX fehlt/);
    assert.throws(() => decrypt('v9.a.b', 'test/1'), /Format/);
  });

  test('altes Format v1 bleibt lesbar', () => {
    assert.equal(decrypt(encryptV1('alt'), 'egal'), 'alt');
    assert.equal(keyIdOf(encryptV1('alt')), 'v1');
  });

  test('Schlüsselring: DATA_KEYS, aktiver Schlüssel, Datei, alte Variable, Fehler', () => {
    const a = b64(randomBytes(32)), b = b64(randomBytes(32));
    const r = loadKeyring({ DATA_KEYS: `k2:${b}, k1:${a}`, DATA_KEY_ACTIVE: 'k2' });
    assert.equal(r.active, 'k2');
    assert.equal(r.keys.size, 2);
    assert.equal(loadKeyring({ DATA_KEYS: `k2:${b},k1:${a}` }).active, 'k2', 'ohne Angabe: der erste');
    assert.equal(b64(loadKeyring({ DATA_KEY: a }).keys.get('k1')!), a, 'DATA_KEY gilt als k1');
    const dir = mkdtempSync(join(tmpdir(), 'keys-'));
    writeFileSync(join(dir, 'keys'), `k3:${a}\nk4:${b}\n`);
    assert.deepEqual([...loadKeyring({ DATA_KEYS_FILE: join(dir, 'keys') }).keys.keys()], ['k3', 'k4']);
    assert.throws(() => loadKeyring({ NODE_ENV: 'production' }), /fehlt/);
    assert.throws(() => loadKeyring({ DATA_KEYS: 'k1:kurz' }), /32 Byte/);
    assert.throws(() => loadKeyring({ DATA_KEYS: `k1:${a},k1:${b}` }), /doppelt/);
    assert.throws(() => loadKeyring({ DATA_KEYS: `k1:${a}`, DATA_KEY_ACTIVE: 'k9' }), /nicht im Schlüsselring/);
    assert.throws(() => loadKeyring({ DATA_KEYS: `k 1:${a}` }), /Format/);
  });
});

describe('Datenbank', () => {
  test('keine Gesundheitsdaten im Klartext: Medikament, Jahrgang, Name, Check-in', async () => {
    const cols = await q(`select table_name, column_name from information_schema.columns where table_schema = 'public' and table_name in ('patient','medication','rx_order')`);
    const names = new Set(cols.map((c) => `${c.table_name}.${c.column_name}`));
    for (const gone of ['patient.birth_year', 'medication.name', 'rx_order.medication_name']) assert.ok(!names.has(gone), `${gone} ist entfernt`);
    // Alle Textspalten der Tabellen mit Personenbezug durchsuchen.
    for (const t of ['patient', 'medication', 'rx_order', 'message', 'warning_event']) {
      const [{ dump }] = await q(`select coalesce(string_agg(t::text, ' '), '') dump from ${t} t`);
      assert.doesNotMatch(dump, /Methylphenidat|Lisdexamfetamin|Luca|Nina|\b19[0-9]{2}\b(?!-)|Wirkung/, `Klartext in ${t}`);
    }
  });

  test('jede *_enc-Spalte steht in der Liste für die Rotation', async () => {
    const cols = await q(`select table_name, column_name from information_schema.columns where table_schema = 'public' and column_name like '%\\_enc'`);
    const known = new Set(FIELDS.map((f) => `${f.table}.${f.column}`));
    for (const c of cols) assert.ok(known.has(`${c.table_name}.${c.column_name}`), `${c.table_name}.${c.column_name} fehlt in FIELDS`);
    assert.equal(cols.length, FIELDS.length);
  });

  test('vertauschter Name zwischen zwei Personen wird erkannt', async () => {
    const [a, b] = await q(`select id, name_enc from patient where ref in ('P-1001','P-1002') order by ref`);
    assert.equal(decrypt(a.name_enc, ctx.patientName(a.id)), 'Luca M.');
    assert.throws(() => decrypt(a.name_enc, ctx.patientName(b.id)));
  });

  test('Schlüsselwechsel: alles neu verschlüsselt, alter Schlüssel danach entbehrlich, Protokoll bleibt geschützt', async () => {
    const order = await one(`select id from rx_order limit 1`);
    const staff = await one(`select id from staff_user where role = 'ARZT' limit 1`);
    await pool.query(`insert into warning_event (order_id, rule_id, rule_version, ruleset_version, level, decision, overridden, reason_enc, staff_id)
      values ($1, 'test', 1, 't', 'STOPP', 'approve', true, $2, $3)`, [order.id, encrypt('Begründung', ctx.warningReason(order.id)), staff.id]);
    const before = await one(`select count(*)::int n from patient`);
    const original = { active: config.keyring.active, keys: new Map(config.keyring.keys) };
    try {
      config.keyring.keys.set('k2', randomBytes(32));
      config.keyring.active = 'k2';
      const counts = await tx((c) => rekeyAll(c, 3)); // kleine Seiten, damit das Blättern mitgeprüft wird
      assert.equal(counts['patient.name_enc'], before.n);
      assert.ok(counts['warning_event.reason_enc'] >= 1);
      for (const f of FIELDS) {
        const rows = await q(`select ${f.column} v from ${f.table} where ${f.column} is not null`);
        for (const r of rows) assert.equal(keyIdOf(r.v), 'k2', `${f.table}.${f.column}`);
      }
      assert.deepEqual(await tx((c) => rekeyAll(c)), Object.fromEntries(FIELDS.map((f) => [`${f.table}.${f.column}`, 0])), 'zweiter Lauf ändert nichts');
      config.keyring.keys.delete('k1');
      // App funktioniert ohne den alten Schlüssel.
      const r = await app.inject({ method: 'POST', url: '/api/patient/activate', payload: { code: DEMO_CODES.elena, birthYear: 2001, deviceName: 'Rotation', pin: '482913' }, remoteAddress: '10.88.0.1' });
      assert.equal(r.statusCode, 200, r.body);
      const home = (await app.inject({ method: 'GET', url: '/api/patient/home', headers: { authorization: `Bearer ${r.json().token}` } })).json();
      assert.equal(home.firstName, 'Elena');
      assert.match(home.medication.name, /Methylphenidat/);
      // Ausnahme gilt nur für reason_enc und nur mit app.rekey.
      await assert.rejects(tx(async (c) => { await c.query(`select set_config('app.rekey', 'on', true)`); await c.query(`update warning_event set overridden = false`); }));
      await assert.rejects(pool.query(`update warning_event set reason_enc = null`));
      await assert.rejects(pool.query(`delete from warning_event`));
    } finally {
      config.keyring.active = original.active;
      for (const [k, v] of original.keys) config.keyring.keys.set(k, v);
      await tx((c) => rekeyAll(c));
      config.keyring.keys.delete('k2');
    }
  });
});

describe('Umstieg bestehender Datenbanken', () => {
  test('Klartext und altes Format werden bei der Migration verschlüsselt und gebunden', async () => {
    await pool.query('drop schema public cascade; create schema public;');
    await pool.query('create table schema_migrations (name text primary key, applied_at timestamptz not null default now())');
    const dir = join(process.cwd(), 'migrations');
    for (const f of readdirSync(dir).filter((f) => f.endsWith('.sql') && f < '014').sort()) {
      await pool.query(readFileSync(join(dir, f), 'utf8'));
      await pool.query('insert into schema_migrations (name) values ($1)', [f]);
    }
    const site = (await one(`insert into site (name) values ('S') returning id`)).id;
    const ph = (await one(`insert into pharmacy (name, city, hin_address) values ('A','B','a@b') returning id`)).id;
    const doc = (await one(`insert into staff_user (email, display_name, role, password_hash) values ('d@x','D','ARZT','x') returning id`)).id;
    const pt = (await one(`insert into patient (ref, name_enc, birth_year, site_id, pharmacy_id, doctor_id) values ('P-1', $1, 1990, $2, $3, $4) returning id`, [encryptV1('Alt Person'), site, ph, doc])).id;
    const med = (await one(`insert into medication (patient_id, name, dose_schema, tablets_per_day, tablets_on_hand) values ($1, 'Methylphenidat 10 mg', '1-0-0', 1, 20) returning id`, [pt])).id;
    await pool.query(`insert into rx_order (patient_id, medication_id, medication_name, dose_schema, months, status, checkin_enc, supply_days_at_order) values ($1,$2,'Methylphenidat 10 mg','1-0-0',1,'GESENDET',$3,5)`, [pt, med, encryptV1(JSON.stringify({ Wirkung: 'gut' }))]);
    await pool.query(`insert into message (patient_id, from_patient, body_enc) values ($1, true, $2)`, [pt, encryptV1('Hallo')]);

    await migrate();

    const p = await one('select * from patient where id = $1', [pt]);
    assert.equal(decrypt(p.name_enc, ctx.patientName(pt)), 'Alt Person');
    assert.equal(decrypt(p.birth_year_enc, ctx.birthYear(pt)), '1990');
    assert.ok(!('birth_year' in p));
    const m = await one('select * from medication where id = $1', [med]);
    assert.equal(decrypt(m.name_enc, ctx.medication(pt)), 'Methylphenidat 10 mg');
    const o = await one('select * from rx_order where patient_id = $1', [pt]);
    assert.equal(decrypt(o.medication_name_enc, ctx.medication(pt)), 'Methylphenidat 10 mg');
    assert.equal(JSON.parse(decrypt(o.checkin_enc, ctx.checkin(pt))).Wirkung, 'gut');
    assert.equal(keyIdOf(o.checkin_enc), 'k1', 'v1 ist jetzt v2 mit Kontext');
    const msg = await one('select body_enc from message where patient_id = $1', [pt]);
    assert.equal(decrypt(msg.body_enc, ctx.message(pt)), 'Hallo');
    await seed(); // Demo-Zustand für weitere Dateien
  });
});
