// The game server only exposes what a player's browser needs. Publishing, SQL and logs go to its
// SpacetimeDB at 127.0.0.1:3000 through SSH instead, reached here as http://127.0.0.1:3100.
//
//   node scripts/tunnel.mjs [ssh-host]     keep a tunnel open, for spacetime sql / logs by hand
//
// ssh-host defaults to STDB_SSH in client/.env.production (an alias from ~/.ssh/config).
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const TUNNEL_URL = 'http://127.0.0.1:3100';

export function sshHost() {
  const env = readFileSync(new URL('../client/.env.production', import.meta.url), 'utf8');
  return process.env.STDB_SSH ?? /^STDB_SSH=(.+)$/m.exec(env)?.[1].trim();
}

/** Opens the tunnel and resolves once SpacetimeDB answers through it. Call close() when done. */
export async function openTunnel(host = sshHost()) {
  if (!host) throw new Error('Set STDB_SSH in client/.env.production to the SSH host of the game server');
  const busy = await fetch(`${TUNNEL_URL}/v1/ping`).then(() => true, () => false);
  if (busy) throw new Error('Port 3100 is already in use: close the other tunnel first');
  const ssh = spawn('ssh', ['-N', '-o', 'ExitOnForwardFailure=yes', '-L', '3100:127.0.0.1:3000', host], { stdio: 'inherit' });
  let exited = false;
  ssh.on('exit', () => (exited = true));
  for (let i = 0; i < 40 && !exited; i++) {
    try {
      if ((await fetch(`${TUNNEL_URL}/v1/ping`)).ok) return { url: TUNNEL_URL, close: () => ssh.kill() };
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  ssh.kill();
  throw new Error(`No answer from SpacetimeDB through ssh ${host}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { url } = await openTunnel(process.argv[2]);
  console.log(`Tunnel open: use --server ${url}. Ctrl+C to close.`);
}
