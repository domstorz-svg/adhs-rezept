// Wiederkehrende Aufgaben: Autopilot vorbereiten, Entwürfe und Kontrollen verfallen lassen.
import { tx } from './db.js';
import { expireStale } from './orderState.js';
import { prepareAll } from './autopilot.js';
import { planAll, sendDue } from './reminders.js';
import { planIntakeAll, sendIntake } from './intake.js';

export async function runJobs() {
  const stale = await tx((c) => expireStale(c));
  const ap = await prepareAll();
  const planned = await planAll();
  const pushes = await sendDue();
  const intakePlanned = await planIntakeAll();
  const intakePushes = await sendIntake();
  return { stale, ...ap, planned, pushes, intakePlanned, intakePushes };
}

/** Startet den Takt (Standard alle 5 Minuten). Fehler landen im Log, der Server läuft weiter. */
export function startJobs(log: { error: (o: unknown, m?: string) => void }, everyMs = 5 * 60_000) {
  const run = () => runJobs().catch((e) => log.error(e, 'Job fehlgeschlagen'));
  void run();
  const t = setInterval(run, everyMs);
  t.unref();
  return t;
}
