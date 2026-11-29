import { randomBytes } from 'node:crypto';

function required(name: string, fallbackForDemo?: string): string {
  const v = process.env[name];
  if (v) return v;
  if (process.env.NODE_ENV === 'production' && fallbackForDemo === undefined) {
    throw new Error(`Umgebungsvariable ${name} fehlt`);
  }
  return fallbackForDemo ?? '';
}

export const config = {
  port: Number(process.env.PORT ?? 8080),
  databaseUrl: required('DATABASE_URL', 'postgres://adhs:adhs_dev@localhost:5432/adhs'),
  // 32 Byte, base64. In Produktion aus einem HSM/KMS, hier aus der Umgebung.
  dataKey: Buffer.from(required('DATA_KEY', randomBytesDemoKey()), 'base64'),
  // Fail-safe: in Produktion nur mit ausdrücklichem DEMO_MODE=true (Demo-Endpunkte zeigen 2FA-Codes!).
  demoMode: resolveDemoMode(process.env),
  secureCookies: process.env.SECURE_COOKIES === 'true',
  staffIdleMinutes: 15,
  staffMaxHours: 12,
  patientIdleMinutes: 30,
  maxLoginFailures: 5, // pro E-Mail und IP
  maxLoginFailuresGlobal: 50, // pro E-Mail, alle IPs; sperrt nur IPs ohne frühere erfolgreiche Anmeldung
  lockMinutes: 15,
  maxPinFailures: 5,
};

export function resolveDemoMode(env: Record<string, string | undefined>): boolean {
  if (env.DEMO_MODE === 'true') return true;
  if (env.DEMO_MODE === 'false') return false;
  return env.NODE_ENV !== 'production';
}

if (config.dataKey.length !== 32) throw new Error('DATA_KEY muss 32 Byte (base64) lang sein');

function randomBytesDemoKey(): string {
  // Fester Demo-Schlüssel nur für die lokale Entwicklung, damit Seed-Daten lesbar bleiben.
  if (process.env.NODE_ENV === 'production') return '';
  return Buffer.alloc(32, 7).toString('base64');
}
void randomBytes;
