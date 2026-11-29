import type { FastifyReply, FastifyRequest } from 'fastify';
import { config } from './config.js';
import { one, pool } from './db.js';
import { sha256 } from './crypto.js';
import { HttpError } from './http.js';

export type Role = 'ARZT' | 'MPA' | 'LEITUNG' | 'ADMIN';
export type StaffUser = { id: string; email: string; display_name: string; role: Role; /** Standorte, an denen die Person arbeitet; null = standortübergreifend (nur Praxisleitung und Admin). */
  site_ids: string[] | null; session_id: string };

declare module 'fastify' {
  interface FastifyRequest { staff?: StaffUser }
}

export const COOKIE = 'sid';

export function setSessionCookie(reply: FastifyReply, token: string) {
  reply.setCookie(COOKIE, token, {
    httpOnly: true, sameSite: 'strict', secure: config.secureCookies, path: '/api/staff',
    maxAge: config.staffMaxHours * 3600,
  });
}

/** Lädt die Sitzung aus dem Cookie. Stage MFA reicht nur für die 2FA-Routen. */
export async function loadSession(req: FastifyRequest, stage: 'MFA' | 'FULL') {
  const token = req.cookies[COOKIE];
  if (!token) throw new HttpError(401, 'Nicht angemeldet', 'NO_SESSION');
  const s = await one(
    `select s.*, u.email, u.display_name, u.role, u.active,
            (select array_agg(us.site_id order by us.site_id) from staff_user_site us where us.user_id = u.id) site_ids
       from staff_session s join staff_user u on u.id = s.user_id
      where s.token_hash = $1 and s.revoked_at is null`, [sha256(token)]);
  if (!s || !s.active) throw new HttpError(401, 'Sitzung ungültig', 'NO_SESSION');
  const idleMs = Date.now() - new Date(s.last_seen_at).getTime();
  if (new Date(s.expires_at).getTime() < Date.now() || (s.stage === 'FULL' && idleMs > config.staffIdleMinutes * 60_000)) {
    await pool.query('update staff_session set revoked_at = now() where id = $1', [s.id]);
    throw new HttpError(401, 'Sitzung abgelaufen. Bitte neu anmelden.', 'EXPIRED');
  }
  if (stage === 'FULL' && s.stage !== 'FULL') throw new HttpError(401, 'Zwei-Faktor fehlt', 'MFA_REQUIRED');
  if (stage === 'MFA' && s.stage !== 'MFA') throw new HttpError(400, 'Bereits angemeldet');
  return s;
}

export async function requireStaff(req: FastifyRequest) {
  // CSRF-Schutz: Cookie ist SameSite=Strict, zusätzlich verlangt jede ändernde Anfrage
  // einen eigenen Header, den fremde Seiten ohne CORS-Freigabe nicht setzen können.
  if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'cockpit') throw new HttpError(403, 'CSRF-Prüfung fehlgeschlagen');
  const s = await loadSession(req, 'FULL');
  // Automatische Abfragen im Hintergrund (Zähler, Listen) verlängern die Sitzung nicht, sonst griffe die Inaktivitäts-Sperre nie.
  if (!isBackground(req)) await pool.query('update staff_session set last_seen_at = now() where id = $1', [s.id]);
  // Fail-safe: Ärztin/MPA ohne Standort sehen keine fremden Patienten (leere Liste), nie «alle».
  const site_ids = s.role === 'LEITUNG' || s.role === 'ADMIN' ? null : (s.site_ids ?? []);
  req.staff = { id: s.user_id, email: s.email, display_name: s.display_name, role: s.role, site_ids, session_id: s.id };
}

/** Vom Client markierte Hintergrund-Abfrage (Polling), keine Aktivität der Person. */
export const isBackground = (req: FastifyRequest) => req.headers['x-background'] === '1';

export function allow(...roles: Role[]) {
  return async (req: FastifyRequest) => {
    if (!req.staff || !roles.includes(req.staff.role)) throw new HttpError(403, 'Für diese Rolle nicht erlaubt', 'FORBIDDEN');
  };
}
