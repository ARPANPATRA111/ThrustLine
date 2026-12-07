// Publish the module to every production server named in client/.env.production: the home server
// (VITE_STDB_URI / VITE_STDB_DB) and any match servers listed in VITE_REGIONS. A server at
// https://maincloud.spacetimedb.com is SpacetimeDB's cloud (Virginia); any other is your own, which
// only accepts publishes through SSH, so STDB_SSH must name it (see deploy/README.md).
// Usage: npm run publish:cloud
// Never pass --delete-data here: it would erase every player's level and the season board.
// Migrate instead: new tables, or new columns with .default().
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { openTunnel } from './tunnel.mjs';

const env = readFileSync(new URL('../client/.env.production', import.meta.url), 'utf8');
const db = /VITE_STDB_DB=(.+)/.exec(env)?.[1].trim();
const uri = /VITE_STDB_URI=(.+)/.exec(env)?.[1].trim();
if (!db || !uri) throw new Error('VITE_STDB_DB and VITE_STDB_URI must be set in client/.env.production');
const regions = JSON.parse(/VITE_REGIONS='?(.+?)'?$/m.exec(env)?.[1] ?? '[]');
const servers = [{ uri, db }, ...regions.filter((r) => r.uri !== uri || r.db !== db)];
const extra = process.argv.slice(2).join(' ');

for (const s of servers) {
  const cloud = s.uri.includes('maincloud.spacetimedb.com');
  const tunnel = cloud ? null : await openTunnel();
  try {
    const cmd = `spacetime publish ${s.db} --server ${tunnel ? tunnel.url : 'maincloud'} --module-path server --yes ${extra}`;
    console.log(`> ${cmd}`);
    execSync(cmd, { stdio: 'inherit' });
  } finally {
    tunnel?.close();
  }
}
