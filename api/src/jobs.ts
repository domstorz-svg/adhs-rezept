// Wiederkehrende Aufgaben: Autopilot vorbereiten, Entwürfe und Kontrollen verfallen lassen.
import { tx } from './db.js';
import { expireStale } from './orderState.js';
import { prepareAll } from './autopilot.js';

export async function runJobs() {
  const stale = await tx((c) => expireStale(c));
  const ap = await prepareAll();
  return { stale, ...ap };
}

/** Startet den Takt (Standard alle 10 Minuten). Fehler landen im Log, der Server läuft weiter. */
export function startJobs(log: { error: (o: unknown, m?: string) => void }, everyMs = 10 * 60_000) {
  const run = () => runJobs().catch((e) => log.error(e, 'Job fehlgeschlagen'));
  void run();
  const t = setInterval(run, everyMs);
  t.unref();
  return t;
}
