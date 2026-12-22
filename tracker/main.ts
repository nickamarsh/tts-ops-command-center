// Entry point: `npm run tracker`. Loads .env, makes sure an API token exists, opens the database and serves the dashboard.
import { existsSync, appendFileSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { createTracker } from './db.ts';
import { startTracker } from './server.ts';

const root = resolve(import.meta.dirname, '..');
const envFile = resolve(process.env.TRACKER_ENV_FILE ?? resolve(root, '.env'));
if (existsSync(envFile)) process.loadEnvFile(envFile); // never overrides variables already set in the shell

let token = process.env.TRACKER_API_TOKEN?.trim() ?? '';
if (!token) {
  token = randomBytes(32).toString('hex');
  const existing = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';
  const line = `${existing && !existing.endsWith('\n') ? '\n' : ''}TRACKER_API_TOKEN=${token}\n`;
  if (existing) appendFileSync(envFile, line); else writeFileSync(envFile, line, { mode: 0o600 });
  try { chmodSync(envFile, 0o600); } catch { /* best effort */ }
  console.log(`Generated a new API token and saved it to ${envFile}`);
} else if (token.length < 16) {
  console.error('TRACKER_API_TOKEN must be at least 16 characters. Remove it from .env to generate a strong one.');
  process.exit(1);
}

const host = process.env.TRACKER_HOST || '127.0.0.1';
const port = Number(process.env.TRACKER_PORT || 4300);
const dbPath = resolve(root, process.env.TRACKER_DB || 'data/tracker.sqlite');
const allowedHosts = (process.env.TRACKER_ALLOWED_HOSTS ?? '').split(',').map(s => s.trim()).filter(Boolean);

const store = createTracker(dbPath, { seed: true });
const app = await startTracker({ store, token, host, port, allowedHosts }).catch(error => {
  console.error(error?.code === 'EADDRINUSE' ? `Port ${port} is already in use. Set TRACKER_PORT in .env or stop the other process.` : error);
  store.close();
  process.exit(1);
});
if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
  console.warn(`Warning: listening on ${host}. Set TRACKER_ALLOWED_HOSTS to the names you will use, and keep this off untrusted networks.`);
}
console.log(`Task tracker running at ${app.url}`);
console.log(`Database: ${dbPath}`);
console.log('API token: TRACKER_API_TOKEN in .env (needed for POST/PATCH/DELETE)');

let closing = false;
async function shutdown() {
  if (closing) return;
  closing = true;
  await app.close();
  store.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
