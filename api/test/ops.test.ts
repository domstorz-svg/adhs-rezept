// Betrieb: Job-Sperre bei mehreren Servern, Lebenszeichen, Überwachungs-Endpunkte, sauberes Anhalten.
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/server.js';
import { seed } from '../src/seed.js';
import { pool, one } from '../src/db.js';
import { JOB_INTERVAL_MS, jobHealth, runJobsOnce, startJobs } from '../src/jobs.js';

let app: Awaited<ReturnType<typeof buildApp>>;
before(async () => { await seed(); app = await buildApp(); });
after(async () => { await app.close(); await pool.end(); });

const silent = { error: () => {} };

describe('Hintergrund-Jobs', () => {
  test('nur ein Server arbeitet den Takt ab', async () => {
    const other = await pool.connect();
    try {
      await other.query('select pg_advisory_lock(4712)');
      let ran = false;
      assert.equal(await runJobsOnce(async () => { ran = true; }), null, 'gesperrt: nichts tun');
      assert.equal(ran, false);
    } finally {
      await other.query('select pg_advisory_unlock(4712)');
      other.release();
    }
    assert.equal(await runJobsOnce(async () => 'ok'), 'ok');
  });

  test('zwei gleichzeitige Durchgänge: genau einer läuft', async () => {
    let n = 0;
    const work = async () => { n++; await new Promise((r) => setTimeout(r, 100)); return n; };
    const res = await Promise.all([runJobsOnce(work), runJobsOnce(work)]);
    assert.equal(n, 1);
    assert.equal(res.filter((r) => r === null).length, 1);
  });

  test('Lebenszeichen: Erfolg, Fehler, veraltet', async () => {
    await pool.query('delete from job_heartbeat');
    assert.equal((await jobHealth()).stale, true, 'noch nie gelaufen');
    await runJobsOnce(async () => 1);
    let h = await jobHealth();
    assert.equal(h.ok, true);
    await assert.rejects(runJobsOnce(async () => { throw new Error('kaputt'); }));
    h = await jobHealth();
    assert.equal(h.failing, true);
    assert.equal(h.ok, false);
    const row = await one('select last_error from job_heartbeat');
    assert.equal(row.last_error, 'kaputt');
    await runJobsOnce(async () => 1);
    assert.equal((await jobHealth()).ok, true, 'nach Erfolg wieder gut');
    assert.equal((await jobHealth(Date.now() + 3 * JOB_INTERVAL_MS + 1000)).stale, true, 'drei Takte ohne Durchgang');
  });

  test('echter Takt läuft durch und meldet sich', async () => {
    await pool.query('delete from job_heartbeat');
    const r = await runJobsOnce();
    assert.ok(r && typeof r.pushes === 'number');
    assert.equal((await jobHealth()).ok, true);
  });

  test('stop() wartet den laufenden Durchgang ab', async () => {
    await pool.query('delete from job_heartbeat');
    const runner = startJobs(silent, 60_000);
    await runner.stop();
    // Nach stop() ist der erste Durchgang fertig und hat sein Lebenszeichen geschrieben.
    const h = await one('select runs from job_heartbeat');
    assert.equal(h.runs, 1);
  });
});

describe('Überwachungs-Endpunkte', () => {
  test('/api/health/ready und /api/health/jobs', async () => {
    assert.equal((await app.inject({ url: '/api/health/ready' })).statusCode, 200);
    await pool.query('delete from job_heartbeat');
    const stale = await app.inject({ url: '/api/health/jobs' });
    assert.equal(stale.statusCode, 503);
    assert.equal(stale.json().stale, true);
    await runJobsOnce(async () => 1);
    const ok = await app.inject({ url: '/api/health/jobs' });
    assert.equal(ok.statusCode, 200);
    assert.deepEqual(Object.keys(ok.json()).sort(), ['failing', 'lastErrorAt', 'lastOkAt', 'ok', 'stale'], 'nur technische Angaben');
    assert.equal(ok.headers['cache-control'], 'no-store');
  });
});
