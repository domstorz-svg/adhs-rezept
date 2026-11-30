// Anmeldung mit Passwort und 2FA, Abmelden, Demo-Hilfen.
import type { FastifyInstance } from 'fastify';
import { verify as argonVerify } from '@node-rs/argon2';
import QRCode from 'qrcode';
import { z } from 'zod';
import { config } from '../../config.js';
import { one, pool, q, tx } from '../../db.js';
import { decrypt, encrypt, matchTotp, newToken, newTotpSecret, sha256, totpAt, totpUri } from '../../crypto.js';
import { ctx } from '../../fields.js';
import { audit } from '../../audit.js';
import { HttpError, parse } from '../../http.js';
import { COOKIE, loadSession, requireStaff, setSessionCookie } from '../../staffAuth.js';
import { LOCKED_MSG, bump, getDummyHash, isLocked, roleLabel, throttleKeys } from './common.js';

export async function authRoutes(app: FastifyInstance) {
  // ---------------- Anmeldung ----------------
  app.post('/api/staff/auth/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = parse(z.object({ email: z.string().email().max(200), password: z.string().min(1).max(200) }), req.body);
    const email = body.email.toLowerCase().trim();
    const u = await one('select * from staff_user where email = $1 and active', [email]);
    const keys = throttleKeys(email, req.ip);
    // Gleiche Antwort für existierende und unbekannte Konten.
    if (await isLocked(keys, u?.id ?? null, req.ip)) throw new HttpError(423, LOCKED_MSG, 'LOCKED');
    const ok = await argonVerify(u?.password_hash ?? (await getDummyHash()), body.password).catch(() => false);
    if (!u || !ok) {
      await tx(async (c) => {
        const local = await bump(c, keys.local, config.maxLoginFailures);
        const global = await bump(c, keys.global, config.maxLoginFailuresGlobal);
        await audit(c, { type: 'SYSTEM', label: 'Anmeldung' }, local || global ? 'auth.account_locked' : 'auth.login_failed', u ? 'staff_user' : null, u?.id ?? null, { email, scope: global ? 'global' : local ? 'ip' : undefined }, req.ip);
      });
      throw new HttpError(401, 'E-Mail oder Passwort falsch', 'BAD_CREDENTIALS');
    }
    const token = newToken();
    await tx(async (c) => {
      await c.query('delete from login_throttle where key = $1', [keys.local]);
      await c.query(`insert into staff_session (user_id, token_hash, stage, expires_at, ip, user_agent) values ($1,$2,'MFA', now() + interval '10 minutes', $3, $4)`, [u.id, sha256(token), req.ip, String(req.headers['user-agent'] ?? '').slice(0, 300)]);
      await audit(c, { type: 'STAFF', id: u.id, label: u.display_name }, 'auth.password_ok', 'staff_user', u.id, {}, req.ip);
    });
    setSessionCookie(reply, token);
    return { next: u.totp_enabled ? 'MFA' : 'MFA_SETUP', name: u.display_name };
  });

  app.post('/api/staff/auth/mfa/setup', async (req) => {
    const s = await loadSession(req, 'MFA');
    const u = await one('select * from staff_user where id = $1', [s.user_id]);
    if (u.totp_enabled) throw new HttpError(400, 'Zwei-Faktor ist bereits eingerichtet');
    const secret = newTotpSecret();
    await pool.query('update staff_session set pending_totp_secret_enc = $1 where id = $2', [encrypt(secret, ctx.pendingTotp(s.id)), s.id]);
    const uri = totpUri(secret, u.email);
    return { secret, uri, qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) };
  });

  app.post('/api/staff/auth/mfa/verify', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { code } = parse(z.object({ code: z.string().regex(/^\d{6}$/) }), req.body);
    const s = await loadSession(req, 'MFA');
    const u = await one('select * from staff_user where id = $1', [s.user_id]);
    const secret = u.totp_enabled ? decrypt(u.totp_secret_enc, ctx.totp(u.id)) : s.pending_totp_secret_enc ? decrypt(s.pending_totp_secret_enc, ctx.pendingTotp(s.id)) : null;
    if (!secret) throw new HttpError(400, 'Zuerst Zwei-Faktor einrichten');
    const counter = matchTotp(secret, code);
    // Ein Code gilt nur einmal: das Fenster muss neuer sein als das zuletzt akzeptierte (atomar, auch bei parallelen Anfragen).
    const fresh = counter !== null && !!(await one('update staff_user set totp_last_counter = $2 where id = $1 and (totp_last_counter is null or totp_last_counter < $2) returning id', [u.id, counter]));
    if (!fresh) {
      const r = await one('update staff_session set mfa_attempts = mfa_attempts + 1, revoked_at = case when mfa_attempts + 1 >= 5 then now() end where id = $1 returning revoked_at', [s.id]);
      await tx((c) => audit(c, { type: 'STAFF', id: u.id, label: u.display_name }, counter === null ? 'auth.mfa_failed' : 'auth.mfa_replay', 'staff_user', u.id, {}, req.ip));
      throw new HttpError(401, r.revoked_at ? 'Zu viele Versuche. Bitte neu anmelden.' : counter === null ? 'Code stimmt nicht' : 'Dieser Code wurde schon verwendet. Bitte den nächsten abwarten.', 'BAD_CODE');
    }
    // Neue Sitzungs-ID nach erfolgreicher 2FA (Schutz vor Session Fixation).
    const token = newToken();
    await tx(async (c) => {
      await c.query('update staff_session set revoked_at = now() where id = $1', [s.id]);
      if (!u.totp_enabled) {
        await c.query('update staff_user set totp_secret_enc = $1, totp_enabled = true where id = $2', [encrypt(secret, ctx.totp(u.id)), u.id]);
        await audit(c, { type: 'STAFF', id: u.id, label: u.display_name }, 'auth.mfa_enrolled', 'staff_user', u.id, {}, req.ip);
      }
      await c.query(`insert into staff_session (user_id, token_hash, stage, expires_at, ip, user_agent) values ($1,$2,'FULL', now() + ($3 || ' hours')::interval, $4, $5)`, [u.id, sha256(token), String(config.staffMaxHours), req.ip, String(req.headers['user-agent'] ?? '').slice(0, 300)]);
      await audit(c, { type: 'STAFF', id: u.id, label: u.display_name }, 'auth.login', 'staff_user', u.id, {}, req.ip);
    });
    setSessionCookie(reply, token);
    return { ok: true };
  });

  // Nur im Demo-Modus: zeigt den aktuellen 2FA-Code, damit Testpersonen ohne Authenticator-App durchkommen.
  app.get('/api/staff/auth/demo-code', async (req) => {
    if (!config.demoMode) throw new HttpError(404, 'Nicht verfügbar');
    const s = await loadSession(req, 'MFA');
    const u = await one('select * from staff_user where id = $1', [s.user_id]);
    const secret = u.totp_enabled ? decrypt(u.totp_secret_enc, ctx.totp(u.id)) : s.pending_totp_secret_enc ? decrypt(s.pending_totp_secret_enc, ctx.pendingTotp(s.id)) : null;
    if (!secret) throw new HttpError(400, 'Zuerst Zwei-Faktor einrichten');
    // Nächster noch nicht verwendeter Code innerhalb des gültigen Fensters.
    const now = Math.floor(Date.now() / 30000);
    const next = Math.max(now, (u.totp_last_counter ?? -Infinity) + 1);
    if (next > now + 1) throw new HttpError(409, 'Bitte 30 Sekunden warten und nochmals versuchen.', 'WAIT');
    return { code: totpAt(secret, next) };
  });

  app.get('/api/staff/auth/me', async (req) => {
    await requireStaff(req);
    return { ...req.staff, roleLabel: roleLabel[req.staff!.role], demoMode: config.demoMode, idleMinutes: config.staffIdleMinutes };
  });

  app.post('/api/staff/auth/logout', async (req, reply) => {
    const token = req.cookies[COOKIE];
    if (token) {
      const s = await one('update staff_session set revoked_at = now() where token_hash = $1 and revoked_at is null returning user_id', [sha256(token)]);
      if (s) await tx((c) => audit(c, { type: 'STAFF', id: s.user_id, label: 'Abmeldung' }, 'auth.logout', 'staff_user', s.user_id, {}, req.ip));
    }
    reply.clearCookie(COOKIE, { path: '/api/staff' });
    return { ok: true };
  });

  app.get('/api/staff/demo-accounts', async () => {
    if (!config.demoMode) throw new HttpError(404, 'Nicht verfügbar');
    return q(`select email, display_name, role from staff_user where active order by case role when 'ARZT' then 1 when 'MPA' then 2 when 'LEITUNG' then 3 else 4 end, email`);
  });

}
