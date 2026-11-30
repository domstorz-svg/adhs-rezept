// Start im Container: Migrationen anwenden, im Demo-Modus bei leerer Datenbank Demo-Daten laden, dann Server starten.
// DEMO_SEED=if-empty (Standard) | always | never
import { config } from './config.js';
import { pool } from './db.js';
import { migrate } from './migrate.js';
import { seed } from './seed.js';
import { buildApp } from './server.js';
import { startJobs } from './jobs.js';

const mode = process.env.DEMO_SEED ?? 'if-empty';

async function isEmpty(): Promise<boolean> {
  const r = await pool.query("select to_regclass('public.staff_user') as t");
  if (!r.rows[0].t) return true;
  const n = await pool.query('select count(*)::int as n from staff_user');
  return n.rows[0].n === 0;
}

async function waitForDb(tries = 30) {
  for (let i = 1; ; i++) {
    try { await pool.query('select 1'); return; } catch (e) {
      if (i >= tries) throw e;
      console.log(`Warte auf Datenbank (${i}/${tries}) …`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

await waitForDb();
if (config.demoMode && (mode === 'always' || (mode === 'if-empty' && (await isEmpty())))) {
  await seed();
  console.log('Demo-Daten geladen.');
} else {
  await migrate();
}

const app = await buildApp();
await app.listen({ port: config.port, host: '0.0.0.0' });
startJobs(app.log);
