// Schlüsselwechsel: verschlüsselt alle Felder mit dem aktiven Schlüssel (DATA_KEY_ACTIVE) neu.
// Ablauf: neuen Schlüssel in DATA_KEYS ergänzen und aktiv setzen, Server neu starten, «npm run keys:rotate -w api»,
// danach den alten Schlüssel aus DATA_KEYS entfernen. Siehe docs/SCHLUESSEL.md.
import { pool, tx } from './db.js';
import { config } from './config.js';
import { audit } from './audit.js';
import { rekeyAll } from './fields.js';

const counts = await tx(async (c) => {
  const r = await rekeyAll(c);
  await audit(c, { type: 'SYSTEM', label: 'Schlüsselwechsel' }, 'keys.rotated', null, null, { active: config.keyring.active, rewritten: r });
  return r;
});
console.log(`Aktiver Schlüssel: ${config.keyring.active}`);
for (const [f, n] of Object.entries(counts)) console.log(`${f}: ${n} neu verschlüsselt`);
await pool.end();
