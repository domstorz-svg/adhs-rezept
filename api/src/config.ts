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
  demoMode: process.env.DEMO_MODE !== 'false',
  secureCookies: process.env.SECURE_COOKIES === 'true',
  staffIdleMinutes: 15,
  staffMaxHours: 12,
  patientIdleMinutes: 30,
  maxLoginFailures: 5,
  lockMinutes: 15,
  maxPinFailures: 5,
};

if (config.dataKey.length !== 32) throw new Error('DATA_KEY muss 32 Byte (base64) lang sein');

function randomBytesDemoKey(): string {
  // Fester Demo-Schlüssel nur für die lokale Entwicklung, damit Seed-Daten lesbar bleiben.
  if (process.env.NODE_ENV === 'production') return '';
  return Buffer.alloc(32, 7).toString('base64');
}
void randomBytes;
