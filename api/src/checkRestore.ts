// Prüft eine wiederhergestellte Datenbank: Protokoll-Kette intakt, jedes verschlüsselte Feld mit den Schlüsseln lesbar, Zeilenzahlen.
// Aufruf (nach ops/restore-check.sh): DATABASE_URL=<Wiederherstellung> DATA_KEYS=… node dist/checkRestore.js
// Gibt nur Zahlen aus, nie Inhalte.
import { pool } from './db.js';
import { verifyChain } from './audit.js';
import { decrypt } from './crypto.js';
import { FIELDS } from './fields.js';

const problems: string[] = [];
const chain = await verifyChain(pool);
if (!chain.ok) problems.push(`Protokoll-Kette bricht bei Eintrag ${chain.brokenAt}`);
console.log(`Protokoll: ${chain.count} Einträge, Kette ${chain.ok ? 'intakt' : 'DEFEKT'}`);
for (const t of ['patient', 'rx_order', 'message', 'staff_user']) {
  const { rows: [{ n }] } = await pool.query(`select count(*)::int n from ${t}`);
  console.log(`${t}: ${n} Zeilen`);
}
for (const f of FIELDS) {
  const { rows } = await pool.query(`select ${f.owner} o, ${f.column} v from ${f.table} where ${f.column} is not null`);
  let bad = 0;
  for (const r of rows) { try { decrypt(r.v, f.context(String(r.o))); } catch { bad++; } }
  if (bad) problems.push(`${f.table}.${f.column}: ${bad} von ${rows.length} nicht lesbar`);
  console.log(`${f.table}.${f.column}: ${rows.length - bad}/${rows.length} lesbar`);
}
await pool.end();
if (problems.length) {
  console.error('WIEDERHERSTELLUNG FEHLERHAFT:\n- ' + problems.join('\n- '));
  process.exit(1);
}
console.log('Wiederherstellung geprüft: in Ordnung.');
