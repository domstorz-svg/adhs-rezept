// Ausgang für Bestellungen ohne Verbindung («Keine Verbindung. Deine Antworten sind gespeichert, wir senden automatisch.»)
// und Entwürfe, die 48 Stunden bleiben (G13: die App öffnet genau dort, wo man aufgehört hat).
// Auf dem Telefon im sicheren Speicher (Keychain/Keystore), in der Web-Vorschau im Browser.
import { api, ApiError } from './api';
import { delItem, getItem, setItem } from './storage';

const OUTBOX = 'outbox';
const DRAFT = 'flow_draft';
const DRAFT_HOURS = 48;

type Pending = { path: string; body: unknown; at: number };

export async function queue(path: string, body: unknown) {
  await setItem(OUTBOX, JSON.stringify({ path, body, at: Date.now() } satisfies Pending));
}
export async function hasQueued() { return !!(await getItem(OUTBOX)); }

/** Versucht, Gespeichertes zu senden. true = gesendet (oder nicht mehr nötig). */
export async function flush(): Promise<boolean> {
  const raw = await getItem(OUTBOX);
  if (!raw) return false;
  const p = JSON.parse(raw) as Pending;
  try {
    await api(p.path, p.body);
    await delItem(OUTBOX);
    return true;
  } catch (e) {
    // Fachlich abgelehnt (z. B. schon bestellt): nicht endlos wiederholen.
    if ((e as ApiError).status && (e as ApiError).status !== 401) await delItem(OUTBOX);
    return false;
  }
}

export type Draft = { step: number; draft: Record<string, string>; at: number };
export async function saveDraft(step: number, draft: Record<string, string>) {
  await setItem(DRAFT, JSON.stringify({ step, draft, at: Date.now() } satisfies Draft));
}
export async function loadDraft(): Promise<Draft | null> {
  const raw = await getItem(DRAFT);
  if (!raw) return null;
  const d = JSON.parse(raw) as Draft;
  if (Date.now() - d.at > DRAFT_HOURS * 3_600_000 || !Object.keys(d.draft).length) { await delItem(DRAFT); return null; }
  return d;
}
export const clearDraft = () => delItem(DRAFT);
