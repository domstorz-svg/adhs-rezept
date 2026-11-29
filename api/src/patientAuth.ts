import type { FastifyRequest } from 'fastify';
import { config } from './config.js';
import { one, pool } from './db.js';
import { sha256 } from './crypto.js';
import { HttpError } from './http.js';
import { isBackground } from './staffAuth.js';

export type PatientCtx = { patient_id: string; device_id: string; ref: string };
declare module 'fastify' {
  interface FastifyRequest { patient?: PatientCtx }
}

export async function requirePatient(req: FastifyRequest) {
  const h = req.headers.authorization ?? '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token) throw new HttpError(401, 'Nicht angemeldet', 'NO_SESSION');
  const s = await one(
    `select s.id, s.last_seen_at, s.expires_at, d.id as device_id, d.revoked_at as device_revoked, p.id as patient_id, p.ref
       from patient_session s join patient_device d on d.id = s.device_id join patient p on p.id = d.patient_id
      where s.token_hash = $1 and s.revoked_at is null`, [sha256(token)]);
  if (!s || s.device_revoked) throw new HttpError(401, 'Sitzung ungültig', 'NO_SESSION');
  if (new Date(s.expires_at).getTime() < Date.now() || Date.now() - new Date(s.last_seen_at).getTime() > config.patientIdleMinutes * 60_000) {
    await pool.query('update patient_session set revoked_at = now() where id = $1', [s.id]);
    throw new HttpError(401, 'Sitzung abgelaufen', 'EXPIRED');
  }
  if (!isBackground(req)) await pool.query('update patient_session set last_seen_at = now() where id = $1', [s.id]);
  req.patient = { patient_id: s.patient_id, device_id: s.device_id, ref: s.ref };
}
