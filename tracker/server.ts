import { createServer, type IncomingMessage, type ServerResponse, type Server } from 'node:http';
import { readFileSync } from 'node:fs';
import { timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';
import { HttpError, type Tracker } from './db.ts';

export type ServerOptions = {
  store: Tracker;
  token: string;
  host?: string;
  port?: number;
  /** Extra Host header values to accept (for a private reverse proxy). */
  allowedHosts?: string[];
  publicDir?: string;
};

const FILES: Record<string, [string, string]> = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/theme.js': ['theme.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
};
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};
const MAX_BODY = 2_000_000;

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new HttpError(415, 'Send Content-Type: application/json.');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, 'Request body exceeds 2 MB.');
    chunks.push(chunk as Buffer);
  }
  if (!size) throw new HttpError(400, 'Request body is empty.');
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpError(400, 'Request body is not valid JSON.'); }
}

function csvCell(value: unknown) {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // neutralise spreadsheet formulas
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const CSV_COLUMNS = ['id', 'type', 'title', 'brand', 'brand_status', 'status', 'priority', 'due', 'source', 'source_link', 'notes', 'waiting_on',
  'initiative_id', 'initiative_title', 'needs_brand', 'brand_hint', 'age_days', 'created_at', 'updated_at', 'completed_at'] as const;
export function toCsv(tasks: Record<string, unknown>[]) {
  return [CSV_COLUMNS.join(','), ...tasks.map(t => CSV_COLUMNS.map(c => csvCell(t[c])).join(','))].join('\r\n') + '\r\n';
}

export function startTracker(options: ServerOptions): Promise<{ server: Server; url: string; port: number; close(): Promise<void> }> {
  const { store, token } = options;
  const publicDir = options.publicDir ?? resolve(import.meta.dirname, 'public');
  const host = options.host ?? '127.0.0.1';
  const hosts = new Set<string>();
  const sse = new Set<ServerResponse>();
  let version = 1;

  const unsubscribe = store.onChange(kinds => {
    version++;
    const payload = `event: change\ndata: ${JSON.stringify({ version, kinds })}\n\n`;
    for (const res of sse) res.write(payload);
  });
  const heartbeat = setInterval(() => { for (const res of sse) res.write(': ping\n\n'); }, 20_000);
  // Writes made by another process (the sqlite3 CLI, a second script) are noticed within a couple of seconds.
  const watcher = setInterval(() => { try { store.checkExternalChanges(); } catch { /* closing */ } }, 2_000);
  // Roll the daily snapshot over at midnight ET even if nothing changes.
  const rollover = setInterval(() => { try { store.snapshot(); } catch { /* closing */ } }, 10 * 60_000);
  for (const t of [heartbeat, watcher, rollover]) t.unref();

  function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
    const isText = typeof body === 'string';
    res.writeHead(status, {
      'Content-Type': isText ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
      'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...headers,
    });
    res.end(isText ? body : JSON.stringify(body));
  }

  function requireToken(req: IncomingMessage) {
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization ?? '');
    if (!m || !safeEqual(m[1].trim(), token)) throw new HttpError(401, 'A valid Bearer token is required for writes (TRACKER_API_TOKEN in .env).');
  }
  const intId = (s: string) => { const n = Number(s); if (!Number.isInteger(n) || n < 1) throw new HttpError(404, 'Not found.'); return n; };

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const method = req.method ?? 'GET';
    // DNS-rebinding guard: only answer for the names this server is actually reachable on.
    if (!hosts.has((req.headers.host ?? '').toLowerCase())) return send(res, 421, { error: 'Unexpected Host header.' });
    const url = new URL(req.url ?? '/', 'http://local');
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const query = Object.fromEntries(url.searchParams) as Record<string, string>;

    if (method === 'GET' && FILES[path]) {
      const [file, type] = FILES[path];
      let body = readFileSync(resolve(publicDir, file), 'utf8');
      if (path === '/') body = body.replace('__API_TOKEN__', token);
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', ...SECURITY_HEADERS });
      return res.end(body);
    }
    if (!path.startsWith('/api/')) return send(res, 404, { error: 'Not found.' });

    const write = ['POST', 'PATCH', 'DELETE'].includes(method);
    if (write) {
      const origin = req.headers.origin;
      if (origin && !hosts.has(new URL(origin).host.toLowerCase())) throw new HttpError(403, 'Cross-origin writes are not allowed.');
      requireToken(req);
    }

    // ---- reads
    if (method === 'GET') {
      if (path === '/api/health') return send(res, 200, { ok: true, version });
      if (path === '/api/tasks') {
        const tasks = store.listTasks(query);
        return send(res, 200, { tasks, meta: { count: tasks.length, today: store.today(), version } });
      }
      if (path === '/api/tasks.csv') {
        return send(res, 200, toCsv(store.listTasks(query)), { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="tasks.csv"' });
      }
      let m = /^\/api\/tasks\/(\d+)$/.exec(path);
      if (m) { const t = store.getTask(intId(m[1])); if (!t) throw new HttpError(404, 'Task not found.'); return send(res, 200, { task: t }); }
      m = /^\/api\/tasks\/(\d+)\/history$/.exec(path);
      if (m) return send(res, 200, { history: store.history(intId(m[1])) });
      if (path === '/api/brands') return send(res, 200, { brands: store.listBrands() });
      if (path === '/api/summary') return send(res, 200, store.summary(query.include_paused === '1' || query.include_paused === 'true'));
      if (path === '/api/snapshots') return send(res, 200, { snapshots: store.snapshots(Number(query.days) || 90) });
      if (path === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no', ...SECURITY_HEADERS });
        res.write(`retry: 3000\nevent: hello\ndata: ${JSON.stringify({ version })}\n\n`);
        sse.add(res);
        req.on('close', () => sse.delete(res));
        return;
      }
      throw new HttpError(404, 'Not found.');
    }

    // ---- writes
    if (method === 'POST' && path === '/api/tasks') {
      const body = await readJson(req);
      if (Array.isArray(body)) throw new HttpError(400, 'Use POST /api/tasks/bulk to send several tasks.');
      const r = store.createTask(body);
      return send(res, r.action === 'created' ? 201 : 200, { action: r.action, deduped: r.deduped, id: r.id, task: r.task });
    }
    if (method === 'POST' && path === '/api/tasks/bulk') {
      const body = await readJson(req);
      const r = store.bulk(Array.isArray(body) ? body : isTasksWrapper(body) ? body.tasks : null);
      const { received, errors } = r.summary;
      return send(res, errors === 0 ? 200 : errors === received ? 400 : 207, r);
    }
    let m = /^\/api\/tasks\/(\d+)$/.exec(path);
    if (m && method === 'PATCH') return send(res, 200, { task: store.updateTask(intId(m[1]), await readJson(req)) });
    if (m && method === 'DELETE') return send(res, 200, store.deleteTask(intId(m[1]), query.purge === '1' || query.purge === 'true'));

    if (method === 'PATCH' && path === '/api/brands') {
      const body = await readJson(req);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Send {"id": "...", "status": "..."}.');
      const b = body as Record<string, unknown>;
      return send(res, 200, { brand: store.updateBrand(b.id, b) });
    }
    m = /^\/api\/brands\/([^/]+)$/.exec(path);
    if (m && method === 'PATCH') return send(res, 200, { brand: store.updateBrand(decodeURIComponent(m[1]), await readJson(req)) });

    throw new HttpError(404, 'Not found.');
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(error => {
      if (res.headersSent) return res.end();
      if (error instanceof HttpError) {
        const extra: Record<string, string> = error.code === 401 ? { 'WWW-Authenticate': 'Bearer' } : {};
        if (error.code === 413) extra.Connection = 'close';
        return send(res, error.code, { error: error.message }, extra);
      }
      console.error('Unhandled error:', error instanceof Error ? error.message : error);
      send(res, 500, { error: 'Internal error.' });
    });
  });

  return new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(options.port ?? 0, host, () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      for (const h of ['127.0.0.1', 'localhost', '[::1]']) hosts.add(`${h}:${port}`);
      for (const h of options.allowedHosts ?? []) hosts.add(h.toLowerCase());
      ok({
        server, port, url: `http://127.0.0.1:${port}`,
        close: () => new Promise<void>(done => {
          clearInterval(heartbeat); clearInterval(watcher); clearInterval(rollover); unsubscribe();
          for (const res of sse) res.end();
          sse.clear();
          server.close(() => done());
          server.closeAllConnections();
        }),
      });
    });
  });
}

function isTasksWrapper(v: unknown): v is { tasks: unknown } {
  return typeof v === 'object' && v !== null && 'tasks' in v;
}
