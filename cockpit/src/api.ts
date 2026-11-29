export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

// Alles, was synchron innerhalb von inBackground() angestossen wird, gilt als Hintergrund-Abfrage.
let bgDepth = 0;
export function inBackground<T>(fn: () => T): T {
  bgDepth++;
  try { return fn(); } finally { bgDepth--; }
}

/** background: automatische Abfrage (Polling); verlängert die Sitzung nicht. */
export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; background?: boolean } = {}): Promise<T> {
  const res = await fetch(`/api/staff${path}`, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    credentials: 'same-origin',
    keepalive: opts.body !== undefined, // verzögerte Freigabe beim Schliessen des Tabs noch senden
    headers: { 'x-requested-with': 'cockpit', ...(opts.background || bgDepth > 0 ? { 'x-background': '1' } : {}), ...(opts.body !== undefined ? { 'content-type': 'application/json' } : {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new ApiError(res.status, data.error ?? 'Fehler', data.code);
    if (res.status === 401 && path !== '/auth/me' && !path.startsWith('/auth/')) window.dispatchEvent(new CustomEvent('session-lost', { detail: err.message }));
    throw err;
  }
  return data as T;
}

export const post = <T = any>(path: string, body: unknown = {}) => api<T>(path, { method: 'POST', body });

export type Me = { id: string; email: string; display_name: string; role: 'ARZT' | 'MPA' | 'LEITUNG' | 'ADMIN'; roleLabel: string; demoMode: boolean; idleMinutes: number };

const dfmt = new Intl.DateTimeFormat('de-CH', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Zurich' });
const tfmt = new Intl.DateTimeFormat('de-CH', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Zurich' });
const sfmt = new Intl.DateTimeFormat('de-CH', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'Europe/Zurich' });
export const fmtDate = (d?: string | null) => (d ? dfmt.format(new Date(d)) : '–');
export const fmtTime = (d?: string | null) => (d ? tfmt.format(new Date(d)) : '');
export const fmtDT = (d?: string | null) => (d ? `${fmtDate(d)}, ${fmtTime(d)}` : '–');
export const fmtShort = (d: Date | string) => sfmt.format(new Date(d)).replace(',', '');
