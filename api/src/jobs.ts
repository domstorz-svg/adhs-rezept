// Wiederkehrende Aufgaben: Autopilot vorbereiten, Entwürfe und Kontrollen verfallen lassen, Erinnerungen senden.
import { pool, tx } from './db.js';
import { expireStale } from './orderState.js';
import { prepareAll } from './autopilot.js';
import { planAll, sendDue } from './reminders.js';
import { planIntakeAll, sendIntake } from './intake.js';
import { runRetention } from './retention.js';

export const JOB_NAME = 'takt';
export const JOB_INTERVAL_MS = 5 * 60_000;
/** Datenbank-Sperre: Bei mehreren Servern arbeitet immer nur einer den Takt ab. */
const JOB_LOCK = 4712;

export async function runJobs() {
  const stale = await tx((c) => expireStale(c));
  const ap = await prepareAll();
  const planned = await planAll();
  const pushes = await sendDue();
  const intakePlanned = await planIntakeAll();
  const intakePushes = await sendIntake();
  const retention = await runRetention();
  return { stale, ...ap, planned, pushes, intakePlanned, intakePushes, retention };
}

/**
 * Ein Durchgang mit Sperre und Lebenszeichen (Tabelle job_heartbeat, für die Überwachung).
 * null = ein anderer Server arbeitet gerade, nichts getan.
 */
export async function runJobsOnce<T>(work: () => Promise<T> = runJobs as () => Promise<T>): Promise<T | null> {
  const c = await pool.connect();
  try {
    const { rows: [{ ok }] } = await c.query('select pg_try_advisory_lock($1) ok', [JOB_LOCK]);
    if (!ok) return null;
    try {
      const r = await work();
      await pool.query(`insert into job_heartbeat (name, last_ok_at, runs) values ($1, now(), 1)
        on conflict (name) do update set last_ok_at = now(), runs = job_heartbeat.runs + 1`, [JOB_NAME]);
      return r;
    } catch (e) {
      // Nur Fehlertext ohne Daten (Fehler aus dem Code, keine Inhalte), gekürzt.
      const msg = String((e as Error)?.message ?? e).slice(0, 300);
      await pool.query(`insert into job_heartbeat (name, last_error_at, last_error, runs) values ($1, now(), $2, 1)
        on conflict (name) do update set last_error_at = now(), last_error = $2, runs = job_heartbeat.runs + 1`, [JOB_NAME, msg]).catch(() => {});
      throw e;
    } finally {
      await c.query('select pg_advisory_unlock($1)', [JOB_LOCK]).catch(() => {});
    }
  } finally {
    c.release();
  }
}

/** Zustand für /api/health/jobs: veraltet, wenn seit drei Takten kein Durchgang gelungen ist. */
export async function jobHealth(now = Date.now(), everyMs = JOB_INTERVAL_MS) {
  const h = (await pool.query('select * from job_heartbeat where name = $1', [JOB_NAME])).rows[0];
  const lastOk = h?.last_ok_at ? new Date(h.last_ok_at).getTime() : null;
  const stale = lastOk === null || now - lastOk > 3 * everyMs;
  const failing = !!h?.last_error_at && (lastOk === null || new Date(h.last_error_at).getTime() > lastOk);
  return { ok: !stale && !failing, lastOkAt: h?.last_ok_at ?? null, lastErrorAt: h?.last_error_at ?? null, failing, stale };
}

export type JobRunner = { stop: () => Promise<void> };

/** Startet den Takt. Fehler landen im Log, der Server läuft weiter. stop() wartet den laufenden Durchgang ab. */
export function startJobs(log: { error: (o: unknown, m?: string) => void }, everyMs = JOB_INTERVAL_MS): JobRunner {
  let running: Promise<unknown> | null = null;
  let stopped = false;
  const run = () => {
    if (stopped || running) return;
    running = runJobsOnce().catch((e) => log.error(e, 'Job fehlgeschlagen')).finally(() => { running = null; });
  };
  run();
  const t = setInterval(run, everyMs);
  t.unref();
  return {
    stop: async () => {
      stopped = true;
      clearInterval(t);
      if (running) await running;
    },
  };
}
