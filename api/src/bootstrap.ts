// Start im Container: Migrationen anwenden, im Demo-Modus bei leerer Datenbank Demo-Daten laden, dann Server und/oder Jobs.
// DEMO_SEED=if-empty (Standard) | always | never
// ROLE=all (Standard: Web und Jobs) | web (nur Web, für mehrere Instanzen) | worker (nur Jobs, ohne Port)
import { config } from './config.js';
import { pool } from './db.js';
import { migrate } from './migrate.js';
import { seed } from './seed.js';
import { buildApp } from './server.js';
import { startJobs, type JobRunner } from './jobs.js';

const mode = process.env.DEMO_SEED ?? 'if-empty';
const role = (process.env.ROLE ?? 'all') as 'all' | 'web' | 'worker';
if (!['all', 'web', 'worker'].includes(role)) throw new Error(`ROLE=${role} unbekannt (all, web, worker)`);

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
// Mehrere Prozesse starten gleichzeitig: nur einer migriert, die anderen warten auf dieselbe Sperre (eigene Verbindung, Sitzungs-Sperre).
const lock = await pool.connect();
await lock.query('select pg_advisory_lock(4713)');
try {
  if (role !== 'worker' && config.demoMode && (mode === 'always' || (mode === 'if-empty' && (await isEmpty())))) {
    await seed();
    console.log('Demo-Daten geladen.');
  } else {
    await migrate();
  }
} finally {
  await lock.query('select pg_advisory_unlock(4713)');
  lock.release();
}

const app = await buildApp();
let jobs: JobRunner | null = null;
if (role !== 'worker') await app.listen({ port: config.port, host: '0.0.0.0' });
if (role !== 'web') jobs = startJobs(app.log);
app.log.info({ role }, 'Gestartet');

// Sauber herunterfahren (Deploy, Neustart): keine neuen Anfragen, laufende fertig, Job-Durchgang abwarten, Datenbank schliessen.
let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  app.log.info({ signal }, 'Fahre herunter');
  const force = setTimeout(() => { app.log.error('Herunterfahren dauert zu lange, beende hart'); process.exit(1); }, 15_000);
  force.unref();
  try {
    await app.close();
    await jobs?.stop();
    await pool.end();
    process.exit(0);
  } catch (e) {
    app.log.error(e, 'Fehler beim Herunterfahren');
    process.exit(1);
  }
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
