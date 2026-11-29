import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fstatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { config } from './config.js';
import { HttpError } from './http.js';
import { staffRoutes } from './routes/staff.js';
import { patientRoutes } from './routes/patient.js';

export async function buildApp() {
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? 'info', redact: ['req.headers.authorization', 'req.headers.cookie'] },
    trustProxy: process.env.TRUST_PROXY === 'true',
    bodyLimit: 64 * 1024,
  });

  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        fontSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        objectSrc: ["'none'"],
        // Nur hinter HTTPS erzwingen; sonst bricht die lokale HTTP-Vorschau.
        upgradeInsecureRequests: config.secureCookies ? [] : null,
      },
    },
    hsts: config.secureCookies ? { maxAge: 31536000, includeSubDomains: true } : false,
    referrerPolicy: { policy: 'no-referrer' },
  });
  await app.register(cookie);
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' });

  // CSRF: jede ändernde Anfrage ans Cockpit (auch Login/2FA/Logout) braucht den eigenen Header.
  app.addHook('onRequest', async (req) => {
    if (req.url.startsWith('/api/staff/') && req.method !== 'GET' && req.method !== 'HEAD' && req.headers['x-requested-with'] !== 'cockpit') {
      throw new HttpError(403, 'CSRF-Prüfung fehlgeschlagen', 'CSRF');
    }
  });
  // IDs in der URL sind UUIDs; alles andere ist 404 statt Datenbankfehler.
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  app.addHook('preValidation', async (req) => {
    const params = (req.params ?? {}) as Record<string, string>;
    for (const k of ['id', 'patientId']) if (k in params && !UUID.test(params[k])) throw new HttpError(404, 'Nicht gefunden', 'NOT_FOUND');
  });

  app.addHook('onSend', async (req, reply) => {
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
  });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message, code: err.code });
    if (err.statusCode === 429) return reply.status(429).send({ error: 'Zu viele Anfragen. Bitte kurz warten.', code: 'RATE_LIMIT' });
    if (err.statusCode && err.statusCode < 500) return reply.status(err.statusCode).send({ error: 'Ungültige Anfrage' });
    if (err.code === '23505') return reply.status(409).send({ error: 'Konflikt: existiert bereits', code: 'CONFLICT' });
    req.log.error(err);
    return reply.status(500).send({ error: 'Interner Fehler' });
  });

  app.get('/api/health', async () => ({ ok: true, demo: config.demoMode }));
  await app.register(staffRoutes);
  await app.register(patientRoutes);

  // Gebautes Cockpit unter /, Web-Vorschau der Patienten-App unter /app/
  const root = resolve(process.env.STATIC_ROOT ?? join(process.cwd(), '..'));
  const cockpitDist = join(root, 'cockpit', 'dist');
  const appDist = join(root, 'app', 'dist');
  if (existsSync(appDist)) {
    await app.register(fstatic, { root: appDist, prefix: '/app/', decorateReply: false });
  }
  if (existsSync(cockpitDist)) {
    await app.register(fstatic, { root: cockpitDist, prefix: '/' });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.status(404).send({ error: 'Nicht gefunden' });
      if (req.url.startsWith('/app')) return reply.type('text/html').sendFile('index.html', appDist);
      return reply.type('text/html').sendFile('index.html', cockpitDist);
    });
  }
  return app;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop()!)) {
  const app = await buildApp();
  await app.listen({ port: config.port, host: '0.0.0.0' });
}
