import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';

/**
 * Feld-Verschlüsselung: AES-256-GCM mit Schlüsselring.
 * Format v2.<kid>.<iv>.<tag>.<ciphertext> (base64url). Der Kontext (z. B. «patient.name/<id>») geht als
 * Additional Authenticated Data ein: Ein Wert lässt sich nicht unbemerkt in ein anderes Feld oder zu einer
 * anderen Person kopieren. Altes Format v1 (ohne Schlüssel-ID und Kontext) wird nur noch gelesen, mit Schlüssel «k1».
 */
export function encrypt(plain: string, context: string): string {
  if (!context) throw new Error('Verschlüsselung braucht einen Kontext');
  const kid = config.keyring.active;
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyFor(kid), iv);
  c.setAAD(Buffer.from(context, 'utf8'));
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v2', kid, iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

export function decrypt(blob: string, context: string): string {
  const parts = blob.split('.');
  if (parts[0] === 'v1' && parts.length === 4) return open(keyFor('k1'), parts[1], parts[2], parts[3], null);
  if (parts[0] === 'v2' && parts.length === 5) return open(keyFor(parts[1]), parts[2], parts[3], parts[4], context);
  throw new Error('Unbekanntes Format der Verschlüsselung');
}

function open(key: Buffer, iv: string, tag: string, ct: string, context: string | null) {
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  if (context !== null) d.setAAD(Buffer.from(context, 'utf8'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}

function keyFor(kid: string) {
  const k = config.keyring.keys.get(kid);
  if (!k) throw new Error(`Schlüssel ${kid} fehlt im Schlüsselring`);
  return k;
}

/** Schlüssel-ID eines verschlüsselten Werts; «v1» für das alte Format. */
export function keyIdOf(blob: string): string {
  const parts = blob.split('.');
  return parts[0] === 'v2' ? parts[1] : 'v1';
}

/** Muss neu verschlüsselt werden: altes Format oder nicht mit dem aktiven Schlüssel. */
export const needsRekey = (blob: string) => keyIdOf(blob) !== config.keyring.active;

export const encJson = (o: unknown, context: string) => encrypt(JSON.stringify(o), context);
export const decJson = <T = any>(s: string, context: string): T => JSON.parse(decrypt(s, context));

export const newToken = () => randomBytes(32).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function safeEqual(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

// ---- TOTP (RFC 6238, SHA-1, 6 Stellen, 30 s) ----
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32Encode(buf: Buffer) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(s: string) {
  const clean = s.replace(/=+$/, '').toUpperCase().replace(/\s/g, '');
  let bits = 0, value = 0; const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch); if (i < 0) throw new Error('base32');
    value = (value << 5) | i; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
export const newTotpSecret = () => base32Encode(randomBytes(20));

export function totpAt(secret: string, counter: number) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = createHmac('sha1', base32Decode(secret)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  const code = ((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
  return code;
}
export function totpNow(secret: string, t = Date.now()) { return totpAt(secret, Math.floor(t / 30000)); }
/** Gibt das passende 30-Sek.-Fenster zurück (±1 für Uhrabweichung) oder null. */
export function matchTotp(secret: string, code: string, t = Date.now()): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const c = Math.floor(t / 30000);
  for (const w of [-1, 0, 1]) if (safeEqual(totpAt(secret, c + w), code)) return c + w;
  return null;
}
export const verifyTotp = (secret: string, code: string, t = Date.now()) => matchTotp(secret, code, t) !== null;
export function totpUri(secret: string, account: string) {
  const issuer = 'Rezept-Cockpit Demo';
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}
