import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type pg from 'pg';
import { pool } from './db.js';
import { encrypt } from './crypto.js';
import { ctx, rekeyAll } from './fields.js';

const dir = join(process.cwd(), 'migrations');

/**
 * Code-Migrationen: laufen zwischen den SQL-Dateien (nach Namen sortiert), wenn eine Änderung den Schlüssel braucht.
 * Einmal angewendet, nie ändern; stattdessen eine neue anlegen.
 */
export const CODE_MIGRATIONS: Record<string, (c: pg.PoolClient) => Promise<void>> = {
  // Medikament und Jahrgang aus dem Klartext verschlüsseln, alle alten Werte (v1) an ihren Kontext binden.
  '014b_encrypt_health': async (c) => {
    for (const r of (await c.query('select id, birth_year from patient where birth_year_enc is null')).rows)
      await c.query('update patient set birth_year_enc = $1 where id = $2', [encrypt(String(r.birth_year), ctx.birthYear(r.id)), r.id]);
    for (const r of (await c.query('select id, patient_id, name from medication where name_enc is null')).rows)
      await c.query('update medication set name_enc = $1 where id = $2', [encrypt(r.name, ctx.medication(r.patient_id)), r.id]);
    for (const r of (await c.query('select id, patient_id, medication_name from rx_order where medication_name_enc is null')).rows)
      await c.query('update rx_order set medication_name_enc = $1 where id = $2', [encrypt(r.medication_name, ctx.medication(r.patient_id)), r.id]);
    await rekeyAll(c);
  },
};

export async function migrate() {
  await pool.query('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
  const done = new Set((await pool.query('select name from schema_migrations')).rows.map((r) => r.name));
  const steps = [...readdirSync(dir).filter((f) => f.endsWith('.sql')), ...Object.keys(CODE_MIGRATIONS)].sort();
  for (const f of steps) {
    if (done.has(f)) continue;
    const c = await pool.connect();
    try {
      await c.query('begin');
      if (f.endsWith('.sql')) await c.query(readFileSync(join(dir, f), 'utf8').replace(/create table schema_migrations[^;]+;/i, ''));
      else await CODE_MIGRATIONS[f](c);
      await c.query('insert into schema_migrations (name) values ($1)', [f]);
      await c.query('commit');
      console.log('Migration angewendet:', f);
    } catch (e) {
      await c.query('rollback');
      throw e;
    } finally { c.release(); }
  }
}

if (process.argv[1]?.endsWith('migrate.ts') || process.argv[1]?.endsWith('migrate.js')) {
  await migrate();
  await pool.end();
}
