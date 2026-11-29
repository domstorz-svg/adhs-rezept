import { createHash } from 'node:crypto';
import { Q, q } from './db.js';

export type Actor = { type: 'STAFF' | 'PATIENT' | 'SYSTEM' | 'PHARMACY'; id?: string | null; label: string };

const GENESIS = '0'.repeat(64);

// jsonb ordnet Schlüssel um, darum vor dem Hashen kanonisch sortieren.
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canonical((v as any)[k])]));
  return v;
}

function rowHash(prev: string, r: { at: string; actor_type: string; actor_id: string | null; actor_label: string; action: string; entity: string | null; entity_id: string | null; details: unknown }) {
  return createHash('sha256').update(prev + JSON.stringify([r.at, r.actor_type, r.actor_id, r.actor_label, r.action, r.entity, r.entity_id, canonical(r.details)])).digest('hex');
}

/** Hängt einen Eintrag an die Hash-Kette an. Muss innerhalb einer Transaktion laufen. */
export async function audit(c: Q, actor: Actor, action: string, entity?: string | null, entityId?: string | null, details: Record<string, unknown> = {}, ip?: string) {
  await c.query('select pg_advisory_xact_lock(4711)');
  const last = (await q<{ hash: string }>('select hash from audit_log order by id desc limit 1', [], c))[0];
  const prev = last?.hash ?? GENESIS;
  const at = new Date().toISOString();
  const r = { at, actor_type: actor.type, actor_id: actor.id ?? null, actor_label: actor.label, action, entity: entity ?? null, entity_id: entityId ?? null, details };
  const hash = rowHash(prev, r);
  await c.query(
    `insert into audit_log (at, actor_type, actor_id, actor_label, action, entity, entity_id, details, ip, prev_hash, hash)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [at, r.actor_type, r.actor_id, r.actor_label, action, r.entity, r.entity_id, JSON.stringify(details), ip ?? null, prev, hash],
  );
}

/** Prüft die gesamte Kette. Gibt die erste kaputte Zeile zurück, falls es eine gibt. */
export async function verifyChain(c: Q) {
  const rows = await q('select * from audit_log order by id', [], c);
  let prev = GENESIS;
  for (const r of rows) {
    const expect = rowHash(prev, { at: new Date(r.at).toISOString(), actor_type: r.actor_type, actor_id: r.actor_id, actor_label: r.actor_label, action: r.action, entity: r.entity, entity_id: r.entity_id, details: r.details });
    if (r.prev_hash !== prev || r.hash !== expect) return { ok: false, count: rows.length, brokenAt: r.id };
    prev = r.hash;
  }
  return { ok: true, count: rows.length };
}
