import { readFileSync } from 'node:fs';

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
  // Schlüsselring für die Feld-Verschlüsselung (siehe parseKeyring). In Produktion aus einem KMS/Secret-Store als Datei.
  keyring: loadKeyring(process.env),
  // Fail-safe: in Produktion nur mit ausdrücklichem DEMO_MODE=true (Demo-Endpunkte zeigen 2FA-Codes!).
  demoMode: resolveDemoMode(process.env),
  secureCookies: process.env.SECURE_COOKIES === 'true',
  // Endgültiges Löschen nach Löschkonzept: erst einschalten, wenn die Praxis die Fristen bestätigt hat.
  retentionPurge: process.env.RETENTION_PURGE === 'true',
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

export type Keyring = { active: string; keys: Map<string, Buffer> };

/**
 * Schlüssel für die Feld-Verschlüsselung, mit ID, damit sie sich wechseln lassen (Rotation):
 * - DATA_KEYS="k2:<base64>,k1:<base64>" und DATA_KEY_ACTIVE=k2 (neue Werte mit k2, alte bleiben mit k1 lesbar)
 * - oder DATA_KEYS_FILE=/run/secrets/data_keys mit demselben Inhalt (eine Zeile pro Schlüssel erlaubt),
 *   z. B. vom KMS/Secret-Store eingehängt
 * - oder wie bisher DATA_KEY=<base64> (gilt als «k1»)
 * Ohne Angabe nur ausserhalb von Produktion ein fester Demo-Schlüssel.
 */
export function loadKeyring(env: Record<string, string | undefined>): Keyring {
  let spec = env.DATA_KEYS_FILE ? readFileSync(env.DATA_KEYS_FILE, 'utf8') : env.DATA_KEYS ?? '';
  if (!spec.trim() && env.DATA_KEY) spec = `k1:${env.DATA_KEY}`;
  if (!spec.trim()) {
    if (env.NODE_ENV === 'production') throw new Error('Umgebungsvariable DATA_KEYS, DATA_KEYS_FILE oder DATA_KEY fehlt');
    spec = `k1:${Buffer.alloc(32, 7).toString('base64')}`; // Demo-Schlüssel, damit Seed-Daten lesbar bleiben
  }
  const keys = new Map<string, Buffer>();
  for (const entry of spec.split(/[,\n]/).map((x) => x.trim()).filter(Boolean)) {
    const i = entry.indexOf(':');
    const kid = entry.slice(0, i).trim(), key = Buffer.from(entry.slice(i + 1).trim(), 'base64');
    if (i < 1 || !/^[a-z0-9_-]{1,16}$/i.test(kid)) throw new Error('DATA_KEYS: Format «id:base64», IDs aus Buchstaben/Ziffern');
    if (key.length !== 32) throw new Error(`Schlüssel ${kid} muss 32 Byte (base64) lang sein`);
    if (keys.has(kid)) throw new Error(`Schlüssel ${kid} doppelt`);
    keys.set(kid, key);
  }
  const active = env.DATA_KEY_ACTIVE?.trim() || [...keys.keys()][0];
  if (!keys.has(active)) throw new Error(`DATA_KEY_ACTIVE=${active} ist nicht im Schlüsselring`);
  return { active, keys };
}
