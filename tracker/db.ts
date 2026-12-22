import { DatabaseSync } from 'node:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { easternDate } from '../lib/model.ts';
import { DEFAULT_BRANDS, seedTasks } from './seed.ts';

export const STATUSES = ['To-Do', 'Pending', 'Complete'] as const;
export const PRIORITIES = ['High', 'Med', 'Low'] as const;
export const TYPES = ['task', 'initiative'] as const;
export const BRAND_STATUSES = ['active', 'paused', 'churned'] as const;
export const SOURCE_KINDS = ['slack', 'dm', 'manual', 'other'] as const;
export type Status = (typeof STATUSES)[number];
export type Priority = (typeof PRIORITIES)[number];
export type BrandStatus = (typeof BRAND_STATUSES)[number];

export class HttpError extends Error {
  code: number;
  constructor(code: number, message: string) { super(message); this.code = code; }
}
const bad = (message: string) => new HttpError(400, message);

const SCHEMA = `
CREATE TABLE brands (
 id TEXT PRIMARY KEY,
 name TEXT NOT NULL UNIQUE COLLATE NOCASE,
 status TEXT NOT NULL CHECK (status IN ('active','paused','churned')),
 is_internal INTEGER NOT NULL DEFAULT 0,
 contacts TEXT NOT NULL DEFAULT '',
 slack_channels TEXT NOT NULL DEFAULT '',
 aliases TEXT NOT NULL DEFAULT '',
 notes TEXT NOT NULL DEFAULT '',
 sort_order INTEGER NOT NULL DEFAULT 0,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE TABLE tasks (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 type TEXT NOT NULL DEFAULT 'task' CHECK (type IN ('task','initiative')),
 title TEXT NOT NULL,
 brand_id TEXT NOT NULL REFERENCES brands(id),
 status TEXT NOT NULL DEFAULT 'To-Do' CHECK (status IN ('To-Do','Pending','Complete')),
 priority TEXT NOT NULL DEFAULT 'Med' CHECK (priority IN ('High','Med','Low')),
 due_date TEXT CHECK (due_date IS NULL OR due_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
 source TEXT NOT NULL DEFAULT 'manual',
 source_kind TEXT NOT NULL DEFAULT 'manual' CHECK (source_kind IN ('slack','dm','manual','other')),
 source_link TEXT,
 notes TEXT NOT NULL DEFAULT '',
 ingest_notes TEXT NOT NULL DEFAULT '',
 waiting_on TEXT NOT NULL DEFAULT '',
 initiative_id INTEGER REFERENCES tasks(id) ON DELETE SET NULL,
 needs_brand INTEGER NOT NULL DEFAULT 0,
 brand_hint TEXT NOT NULL DEFAULT '',
 pending_since TEXT,
 completed_at TEXT,
 deleted_at TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX tasks_source_link ON tasks(source_link) WHERE source_link IS NOT NULL;
CREATE INDEX tasks_brand_status ON tasks(brand_id, status);
CREATE INDEX tasks_initiative ON tasks(initiative_id);
CREATE TABLE task_events (
 id INTEGER PRIMARY KEY,
 task_id INTEGER NOT NULL,
 at TEXT NOT NULL,
 action TEXT NOT NULL,
 changes TEXT NOT NULL CHECK (json_valid(changes))
);
CREATE INDEX task_events_task ON task_events(task_id);
CREATE TABLE daily_snapshots (
 date TEXT PRIMARY KEY,
 taken_at TEXT NOT NULL,
 todo INTEGER NOT NULL,
 pending INTEGER NOT NULL,
 completed INTEGER NOT NULL,
 created INTEGER NOT NULL,
 overdue INTEGER NOT NULL,
 high_open INTEGER NOT NULL,
 by_brand TEXT NOT NULL CHECK (json_valid(by_brand))
);
`;

type Row = Record<string, string | number | null>;
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

// ---- field normalisation -------------------------------------------------------------------

function text(v: unknown, field: string, max: number, single = false): string {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw bad(`${field} must be a string.`);
  let s = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  if (single) s = s.replace(/\s+/g, ' ');
  if (s.length > max) throw bad(`${field} is too long (max ${max} characters).`);
  return s;
}
const key = (v: unknown) => String(v).toLowerCase().replace(/[^a-z0-9]/g, '');

export function parseStatus(v: unknown): Status {
  const k = typeof v === 'string' ? key(v) : '';
  if (['todo', 'open', 'new'].includes(k)) return 'To-Do';
  if (['pending', 'waiting'].includes(k)) return 'Pending';
  if (['complete', 'completed', 'done'].includes(k)) return 'Complete';
  throw bad(`status must be one of: ${STATUSES.join(', ')}.`);
}
export function parsePriority(v: unknown): Priority {
  const k = typeof v === 'string' ? key(v) : '';
  if (k === 'high') return 'High';
  if (['med', 'medium', 'normal'].includes(k)) return 'Med';
  if (k === 'low') return 'Low';
  throw bad(`priority must be one of: ${PRIORITIES.join(', ')}.`);
}
function parseType(v: unknown): 'task' | 'initiative' {
  const k = typeof v === 'string' ? key(v) : '';
  if (k === 'task') return 'task';
  if (k === 'initiative') return 'initiative';
  throw bad('type must be "task" or "initiative".');
}
/** Due dates are calendar dates in America/New_York. Timestamps with an offset are converted to that date. */
function parseDue(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'string') throw bad('due must be a YYYY-MM-DD date.');
  const s = v.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(`${s}T00:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw bad(`due "${s}" is not a valid calendar date.`);
    return s;
  }
  if (/^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return easternDate(d);
  }
  throw bad('due must be YYYY-MM-DD (or an ISO timestamp that includes a timezone).');
}
/** Normalised permalink used as the dedupe key. Fragment is dropped; query string is kept. */
export function normalizeLink(v: unknown): string | null {
  const s = text(v, 'source_link', 2048);
  if (!s) return null;
  let u: URL;
  try { u = new URL(s); } catch { throw bad('source_link must be an http(s) URL.'); }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw bad('source_link must be an http(s) URL.');
  u.hash = '';
  return u.href;
}
export function sourceKind(source: string): (typeof SOURCE_KINDS)[number] {
  const s = source.toLowerCase();
  if (s === 'dm' || s.startsWith('dm:') || s.startsWith('slack:dm') || s.startsWith('slack:@')) return 'dm';
  if (s === 'slack' || s.startsWith('slack:')) return 'slack';
  if (s === 'manual') return 'manual';
  return 'other';
}

function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}
const escapeLike = (s: string) => s.replace(/[\\%_]/g, c => `\\${c}`);
const truthy = (v: string | undefined) => v === '1' || v === 'true' || v === 'yes';

// ---- store ---------------------------------------------------------------------------------

export type TrackerOptions = { seed?: boolean; clock?: () => Date };
export type Counts = { todo: number; pending: number; completed_today: number; overdue: number; high_open: number };

export function createTracker(path = ':memory:', options: TrackerOptions = {}) {
  const clock = options.clock ?? (() => new Date());
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  if (path !== ':memory:') { try { chmodSync(path, 0o600); } catch { /* best effort: the database holds client task data */ } }
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;');

  const listeners = new Set<(kinds: string[]) => void>();
  let depth = 0;
  function tx<T>(work: () => T): T {
    if (depth > 0) {
      const name = `sp${depth}`;
      db.exec(`SAVEPOINT ${name}`);
      depth++;
      try { const r = work(); db.exec(`RELEASE ${name}`); return r; }
      catch (e) { db.exec(`ROLLBACK TO ${name}`); db.exec(`RELEASE ${name}`); throw e; }
      finally { depth--; }
    }
    db.exec('BEGIN IMMEDIATE');
    depth++;
    try { const r = work(); db.exec('COMMIT'); return r; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
    finally { depth--; }
  }
  /** Run a write transaction, then record today's snapshot and tell live clients. */
  function mutate<T>(kinds: string[], work: () => T): T {
    const result = tx(work);
    try { snapshot(); } catch (e) { console.error('Snapshot failed:', e instanceof Error ? e.message : e); }
    for (const l of listeners) l(kinds);
    return result;
  }

  const nowIso = () => clock().toISOString();
  const get = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as Row | undefined;
  const all = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).all(...args) as Row[];
  const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);

  // ---- schema + first-run seed
  const fresh = (get('PRAGMA user_version')?.user_version ?? 0) === 0;
  if (fresh) {
    db.exec('BEGIN');
    db.exec(SCHEMA);
    const at = nowIso();
    const insert = db.prepare('INSERT INTO brands (id,name,status,is_internal,contacts,slack_channels,aliases,notes,sort_order,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
    DEFAULT_BRANDS.forEach((b, i) => insert.run(b.id, b.name, b.status, b.is_internal ? 1 : 0, b.contacts ?? '', b.slack_channels ?? '', b.aliases ?? '', b.notes ?? '', i, at, at));
    db.exec('PRAGMA user_version = 1');
    db.exec('COMMIT');
  }

  // ---- brands
  type BrandRow = { id: string; name: string; status: BrandStatus; is_internal: number; contacts: string; slack_channels: string; aliases: string; notes: string; sort_order: number; created_at: string; updated_at: string };
  const brandRows = () => all('SELECT * FROM brands ORDER BY sort_order, name') as unknown as BrandRow[];
  const internalBrand = () => brandRows().find(b => b.is_internal)!;
  function findBrand(v: unknown): BrandRow | undefined {
    if (typeof v !== 'string' || !v.trim()) return undefined;
    const k = key(v);
    return brandRows().find(b => key(b.id) === k || key(b.name) === k || b.aliases.split(',').some(a => a.trim() && key(a) === k));
  }
  /** Unknown, missing or churned brands are accepted: they land in Internal/Admin flagged "needs brand". */
  function routeBrand(v: unknown): { id: string; needs: boolean; hint: string } {
    const raw = typeof v === 'string' ? v.trim().slice(0, 200) : '';
    const hit = findBrand(raw);
    if (!hit || hit.status === 'churned') return { id: internalBrand().id, needs: true, hint: raw };
    return { id: hit.id, needs: false, hint: '' };
  }

  function listBrands() {
    const counts = new Map(all(`SELECT brand_id, COUNT(*) AS total, SUM(status != 'Complete') AS open FROM tasks WHERE deleted_at IS NULL AND type = 'task' GROUP BY brand_id`)
      .map(r => [r.brand_id as string, r] as const));
    return brandRows().map(b => ({
      id: b.id, name: b.name, status: b.status, is_internal: Boolean(b.is_internal),
      contacts: b.contacts, slack_channels: b.slack_channels, aliases: b.aliases, notes: b.notes, sort_order: b.sort_order,
      open_tasks: Number(counts.get(b.id)?.open ?? 0), total_tasks: Number(counts.get(b.id)?.total ?? 0),
      updated_at: b.updated_at,
    }));
  }
  function updateBrand(idOrName: unknown, patch: unknown) {
    if (!isObj(patch)) throw bad('Send a JSON object.');
    const brand = findBrand(idOrName);
    if (!brand) throw new HttpError(404, 'Brand not found.');
    const next: Record<string, string> = {};
    if ('status' in patch) {
      const s = typeof patch.status === 'string' ? patch.status.trim().toLowerCase() : '';
      if (!(BRAND_STATUSES as readonly string[]).includes(s)) throw bad(`status must be one of: ${BRAND_STATUSES.join(', ')}.`);
      if (brand.is_internal && s !== 'active') throw bad('Internal/Admin must stay active: it receives tasks for unknown brands.');
      next.status = s;
    }
    if ('name' in patch) {
      const n = text(patch.name, 'name', 100, true);
      if (!n) throw bad('name cannot be empty.');
      next.name = n;
    }
    for (const f of ['contacts', 'slack_channels', 'aliases', 'notes'] as const) if (f in patch) next[f] = text(patch[f], f, 1000);
    const changed = Object.entries(next).filter(([k, v]) => String(brand[k as keyof BrandRow]) !== v);
    if (!changed.length) return listBrands().find(b => b.id === brand.id)!;
    return mutate(['brands'], () => {
      try {
        run(`UPDATE brands SET ${changed.map(([k]) => `${k}=?`).join(',')}, updated_at=? WHERE id=?`, ...changed.map(([, v]) => v), nowIso(), brand.id);
      } catch (e) {
        if (e instanceof Error && /UNIQUE/.test(e.message)) throw new HttpError(409, 'Another brand already uses that name.');
        throw e;
      }
      return listBrands().find(b => b.id === brand.id)!;
    });
  }

  // ---- task serialisation
  const SELECT = `SELECT t.*, b.name AS brand_name, b.status AS brand_status, i.title AS initiative_title,
    (SELECT COUNT(*) FROM tasks c WHERE c.initiative_id = t.id AND c.deleted_at IS NULL) AS child_total,
    (SELECT COUNT(*) FROM tasks c WHERE c.initiative_id = t.id AND c.deleted_at IS NULL AND c.status = 'Complete') AS child_done
    FROM tasks t JOIN brands b ON b.id = t.brand_id LEFT JOIN tasks i ON i.id = t.initiative_id AND i.deleted_at IS NULL`;

  function serialize(r: Row, today: string) {
    const due = r.due_date as string | null;
    return {
      id: r.id as number, type: r.type as string, title: r.title as string,
      brand: r.brand_name as string, brand_id: r.brand_id as string, brand_status: r.brand_status as string,
      status: r.status as string, priority: r.priority as string, due,
      overdue: r.status !== 'Complete' && due !== null && due < today,
      source: r.source as string, source_kind: r.source_kind as string, source_link: r.source_link as string | null,
      notes: r.notes as string, waiting_on: r.waiting_on as string,
      initiative_id: r.initiative_id as number | null, initiative_title: (r.initiative_title as string | null) ?? null,
      progress: r.type === 'initiative' ? { done: Number(r.child_done), total: Number(r.child_total) } : null,
      needs_brand: Boolean(r.needs_brand), brand_hint: r.brand_hint as string,
      age_days: r.status === 'Pending' && r.pending_since ? Math.max(0, daysBetween(easternDate(new Date(r.pending_since as string)), today)) : null,
      pending_since: r.pending_since as string | null, completed_at: r.completed_at as string | null,
      created_at: r.created_at as string, updated_at: r.updated_at as string,
    };
  }
  type Task = ReturnType<typeof serialize>;

  function getTask(id: number): Task | null {
    const r = get(`${SELECT} WHERE t.id = ? AND t.deleted_at IS NULL`, id);
    return r ? serialize(r, easternDate(clock())) : null;
  }
  const rawTask = (id: number) => get('SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL', id);

  function listTasks(f: Record<string, string | undefined> = {}): Task[] {
    const today = easternDate(clock());
    const where = ['t.deleted_at IS NULL'];
    const args: (string | number)[] = [];
    const view = f.view ?? '';
    if (view && !['all', 'open', 'today', 'archived'].includes(view)) throw bad('view must be one of: all, open, today, archived.');

    if (f.brand) { where.push('t.brand_id = ?'); args.push(findBrand(f.brand)?.id ?? '\u0000none'); }
    else if (view === 'archived') where.push("b.status = 'churned'");
    else if (!truthy(f.archived)) where.push("b.status != 'churned'");

    if (view === 'today') { where.push("t.status != 'Complete' AND (t.due_date <= ? OR t.priority = 'High')"); args.push(today); }
    if (view === 'open') where.push("t.status != 'Complete'");

    const list = (v: string) => v.split(',').map(s => s.trim()).filter(Boolean);
    if (f.status) { const s = list(f.status).map(parseStatus); where.push(`t.status IN (${s.map(() => '?').join(',')})`); args.push(...s); }
    if (f.priority) { const p = list(f.priority).map(parsePriority); where.push(`t.priority IN (${p.map(() => '?').join(',')})`); args.push(...p); }
    if (f.type) { where.push('t.type = ?'); args.push(parseType(f.type)); }
    if (f.source) {
      if ((SOURCE_KINDS as readonly string[]).includes(f.source.toLowerCase())) { where.push('t.source_kind = ?'); args.push(f.source.toLowerCase()); }
      else { where.push('LOWER(t.source) = LOWER(?)'); args.push(f.source); }
    }
    if (f.initiative_id) { where.push('t.initiative_id = ?'); args.push(Number(f.initiative_id) || -1); }
    if (truthy(f.needs_brand)) where.push('t.needs_brand = 1');
    if (f.due) {
      if (f.due === 'overdue') { where.push("t.status != 'Complete' AND t.due_date < ?"); args.push(today); }
      else if (f.due === 'today') { where.push('t.due_date = ?'); args.push(today); }
      else if (f.due === 'none') where.push('t.due_date IS NULL');
      else { where.push('t.due_date = ?'); args.push(parseDue(f.due) ?? ''); }
    }
    for (const word of (f.q ?? '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8)) {
      const like = `%${escapeLike(word)}%`;
      where.push(`(${['t.title', 't.notes', 't.waiting_on', 't.source', 't.source_link', 'b.name'].map(c => `${c} LIKE ? ESCAPE '\\'`).join(' OR ')})`);
      args.push(...Array(6).fill(like));
    }
    const rows = all(`${SELECT} WHERE ${where.join(' AND ')}
      ORDER BY CASE t.priority WHEN 'High' THEN 0 WHEN 'Med' THEN 1 ELSE 2 END, t.due_date IS NULL, t.due_date, t.id`, ...args);
    return rows.map(r => serialize(r, today));
  }

  // ---- task writes
  function logEvent(taskId: number, action: string, changes: unknown) {
    run('INSERT INTO task_events (task_id, at, action, changes) VALUES (?,?,?,?)', taskId, nowIso(), action, JSON.stringify(changes));
  }
  function checkInitiative(v: unknown, selfId: number | null): number | null {
    if (v === undefined || v === null || v === '' || v === 0) return null;
    const id = Number(v);
    const target = Number.isInteger(id) ? rawTask(id) : undefined;
    if (!target || target.type !== 'initiative') throw bad('initiative_id must reference an existing initiative.');
    if (id === selfId) throw bad('A task cannot be linked to itself.');
    return id;
  }

  type CreateResult = { action: 'created' | 'updated_notes' | 'unchanged' | 'ignored_deleted'; id: number; task: Task | null; deduped: boolean };

  /** A repeat of a known source_link only ever touches notes. Status, priority, due date and waiting-on are never changed. */
  function dedupe(existing: Row, incoming: unknown): CreateResult {
    const id = existing.id as number;
    if (existing.deleted_at) return { action: 'ignored_deleted', id, task: null, deduped: true };
    const inc = text(incoming, 'notes', 20000);
    const current = existing.notes as string;
    const lastIngested = existing.ingest_notes as string;
    if (!inc || inc === lastIngested) return { action: 'unchanged', id, task: getTask(id), deduped: true };
    let notes = current;
    if (current === lastIngested) notes = inc;                       // notes were never hand-edited: take the new text
    else if (!current.includes(inc)) notes = `${current ? `${current}\n\n` : ''}\u2014 Update ${easternDate(clock())}: ${inc}`; // keep manual edits
    const changed = notes !== current;
    run('UPDATE tasks SET notes = ?, ingest_notes = ?, updated_at = ? WHERE id = ?', notes, inc, changed ? nowIso() : (existing.updated_at as string), id);
    if (changed) logEvent(id, 'ingest_notes', { notes: [current.slice(0, 500), notes.slice(0, 500)] });
    return { action: changed ? 'updated_notes' : 'unchanged', id, task: getTask(id), deduped: true };
  }

  function createInner(input: unknown): CreateResult {
    if (!isObj(input)) throw bad('Each task must be a JSON object.');
    const title = text(input.title, 'title', 300, true);
    if (!title) throw bad('title is required.');
    const link = normalizeLink(input.source_link);
    if (link) {
      const existing = get('SELECT * FROM tasks WHERE source_link = ?', link);
      if (existing) return dedupe(existing, input.notes);
    }
    const type = input.type === undefined || input.type === '' ? 'task' : parseType(input.type);
    const status = input.status === undefined || input.status === '' ? 'To-Do' : parseStatus(input.status);
    const priority = input.priority === undefined || input.priority === '' ? 'Med' : parsePriority(input.priority);
    const due = parseDue(input.due ?? input.due_date);
    const source = text(input.source, 'source', 200, true) || (link ? 'other' : 'manual');
    const notes = text(input.notes, 'notes', 20000);
    const waiting = text(input.waiting_on, 'waiting_on', 200, true);
    const initiative = checkInitiative(input.initiative_id, null);
    if (initiative && type === 'initiative') throw bad('Initiatives cannot be nested.');
    const brand = routeBrand(input.brand);
    const at = nowIso();
    const info = run(`INSERT INTO tasks (type,title,brand_id,status,priority,due_date,source,source_kind,source_link,notes,ingest_notes,waiting_on,initiative_id,needs_brand,brand_hint,pending_since,completed_at,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      type, title, brand.id, status, priority, due, source, sourceKind(source), link, notes, link ? notes : '', waiting, initiative,
      brand.needs ? 1 : 0, brand.hint, status === 'Pending' ? at : null, status === 'Complete' ? at : null, at, at);
    const id = Number(info.lastInsertRowid);
    logEvent(id, 'create', { title, brand: brand.id, needs_brand: brand.needs });
    return { action: 'created', id, task: getTask(id), deduped: false };
  }
  const createTask = (input: unknown) => mutate(['tasks'], () => createInner(input));

  type BulkResult = { index: number; ok: boolean; action?: CreateResult['action']; id?: number; brand?: string; needs_brand?: boolean; error?: string };
  function bulk(items: unknown) {
    if (!Array.isArray(items) || !items.length) throw bad('Send a non-empty array of tasks (or {"tasks": [...]}).');
    if (items.length > 500) throw bad('Bulk requests are limited to 500 tasks.');
    return mutate(['tasks'], () => {
      const results: BulkResult[] = items.map((item, index) => {
        try {
          const r = tx(() => createInner(item));
          return { index, ok: true, action: r.action, id: r.id, brand: r.task?.brand, needs_brand: r.task?.needs_brand };
        } catch (e) {
          if (e instanceof HttpError) return { index, ok: false, error: e.message };
          throw e;
        }
      });
      const count = (a: string) => results.filter(r => r.action === a).length;
      return {
        summary: { received: items.length, created: count('created'), updated_notes: count('updated_notes'), unchanged: count('unchanged'),
          ignored_deleted: count('ignored_deleted'), needs_brand: results.filter(r => r.needs_brand && r.action === 'created').length,
          errors: results.filter(r => !r.ok).length },
        results,
      };
    });
  }

  function updateInner(id: number, patch: unknown): Task {
    if (!isObj(patch)) throw bad('Send a JSON object.');
    const row = rawTask(id);
    if (!row) throw new HttpError(404, 'Task not found.');
    const at = nowIso();
    const next: Record<string, string | number | null> = {};
    if ('title' in patch) {
      const t = text(patch.title, 'title', 300, true);
      if (!t) throw bad('title cannot be empty.');
      next.title = t;
    }
    if ('brand' in patch) {
      const b = routeBrand(patch.brand);
      Object.assign(next, { brand_id: b.id, needs_brand: b.needs ? 1 : 0, brand_hint: b.hint });
    }
    if ('status' in patch) {
      const s = parseStatus(patch.status);
      if (s !== row.status) Object.assign(next, { status: s, pending_since: s === 'Pending' ? at : null, completed_at: s === 'Complete' ? at : null });
    }
    if ('priority' in patch) next.priority = parsePriority(patch.priority);
    if ('due' in patch || 'due_date' in patch) next.due_date = parseDue(patch.due ?? patch.due_date);
    if ('notes' in patch) next.notes = text(patch.notes, 'notes', 20000);
    if ('waiting_on' in patch) next.waiting_on = text(patch.waiting_on, 'waiting_on', 200, true);
    if ('source' in patch) {
      const s = text(patch.source, 'source', 200, true) || 'manual';
      Object.assign(next, { source: s, source_kind: sourceKind(s) });
    }
    if ('source_link' in patch) {
      const link = normalizeLink(patch.source_link);
      if (link && get('SELECT id FROM tasks WHERE source_link = ? AND id != ?', link, id)) throw new HttpError(409, 'Another task already uses that source_link.');
      next.source_link = link;
    }
    const type = 'type' in patch ? parseType(patch.type) : (row.type as string);
    if (type !== row.type) {
      if (type === 'task' && get('SELECT 1 AS x FROM tasks WHERE initiative_id = ? AND deleted_at IS NULL', id)) throw new HttpError(409, 'This initiative still has linked tasks. Unlink or delete them first.');
      next.type = type;
    }
    if ('initiative_id' in patch) {
      const link = checkInitiative(patch.initiative_id, id);
      if (link && type === 'initiative') throw bad('Initiatives cannot be nested.');
      next.initiative_id = link;
    } else if (type === 'initiative' && row.initiative_id !== null) next.initiative_id = null;

    const changes: Record<string, [unknown, unknown]> = {};
    for (const [k, v] of Object.entries(next)) if (row[k] !== v) changes[k] = [row[k], v];
    if (!Object.keys(changes).length) return getTask(id)!;
    const cols = Object.keys(changes);
    run(`UPDATE tasks SET ${cols.map(c => `${c}=?`).join(',')}, updated_at=? WHERE id=?`, ...cols.map(c => next[c]), at, id);
    logEvent(id, 'update', Object.fromEntries(Object.entries(changes).map(([k, [a, b]]) => [k, [typeof a === 'string' ? a.slice(0, 500) : a, typeof b === 'string' ? b.slice(0, 500) : b]])));
    return getTask(id)!;
  }
  const updateTask = (id: number, patch: unknown) => mutate(['tasks'], () => updateInner(id, patch));

  /** Soft delete by default so a re-sent source_link is not resurrected. purge=true removes the row and its history. */
  function deleteTask(id: number, purge = false) {
    return mutate(['tasks'], () => {
      const row = purge ? get('SELECT * FROM tasks WHERE id = ?', id) : rawTask(id);
      if (!row) throw new HttpError(404, 'Task not found.');
      if (purge) {
        run('DELETE FROM task_events WHERE task_id = ?', id);
        run('DELETE FROM tasks WHERE id = ?', id);
      } else {
        run('UPDATE tasks SET deleted_at = ?, updated_at = ? WHERE id = ?', nowIso(), nowIso(), id);
        const unlinked = run('UPDATE tasks SET initiative_id = NULL WHERE initiative_id = ?', id).changes;
        logEvent(id, 'delete', { unlinked_children: Number(unlinked) });
      }
      return { ok: true, id, purged: purge };
    });
  }
  function history(id: number) {
    if (!get('SELECT id FROM tasks WHERE id = ?', id)) throw new HttpError(404, 'Task not found.');
    return all('SELECT at, action, changes FROM task_events WHERE task_id = ? ORDER BY id', id).map(r => ({ at: r.at, action: r.action, changes: JSON.parse(r.changes as string) }));
  }

  // ---- KPIs + daily snapshots
  type KpiRow = { brand_id: string; status: string; priority: string; due_date: string | null; completed_at: string | null; created_at: string; brand_status: string };
  const emptyCounts = (): Counts => ({ todo: 0, pending: 0, completed_today: 0, overdue: 0, high_open: 0 });
  function tally(rows: KpiRow[], today: string): Counts {
    const c = emptyCounts();
    for (const r of rows) {
      if (r.status === 'Complete') { if (r.completed_at && easternDate(new Date(r.completed_at)) === today) c.completed_today++; continue; }
      if (r.status === 'To-Do') c.todo++; else c.pending++;
      if (r.due_date && r.due_date < today) c.overdue++;
      if (r.priority === 'High') c.high_open++;
    }
    return c;
  }
  /** Rows that can matter for today's numbers: everything open, plus anything completed in the last 30 hours. */
  function kpiRows(): KpiRow[] {
    const cutoff = new Date(clock().getTime() - 30 * 3_600_000).toISOString();
    return all(`SELECT t.brand_id, t.status, t.priority, t.due_date, t.completed_at, t.created_at, b.status AS brand_status
      FROM tasks t JOIN brands b ON b.id = t.brand_id
      WHERE t.deleted_at IS NULL AND t.type = 'task' AND (t.status != 'Complete' OR t.completed_at >= ?)`, cutoff) as unknown as KpiRow[];
  }
  /** Tiles count tasks only (initiatives are tracked by progress). Active brands unless includePaused; churned never. */
  function summary(includePaused = false) {
    const today = easternDate(clock());
    const scope = includePaused ? ['active', 'paused'] : ['active'];
    const counts = tally(kpiRows().filter(r => scope.includes(r.brand_status)), today);
    const needsBrand = Number(get("SELECT COUNT(*) AS n FROM tasks WHERE deleted_at IS NULL AND needs_brand = 1 AND status != 'Complete'")?.n ?? 0);
    return { today, include_paused: includePaused, brand_scope: scope, ...counts, needs_brand: needsBrand };
  }
  function snapshot() {
    const today = easternDate(clock());
    const rows = kpiRows();
    const byBrand: Record<string, Counts & { name: string; status: string; created: number }> = {};
    for (const b of brandRows()) byBrand[b.id] = { name: b.name, status: b.status, created: 0, ...emptyCounts() };
    for (const b of Object.keys(byBrand)) Object.assign(byBrand[b], tally(rows.filter(r => r.brand_id === b), today));
    for (const r of rows) if (easternDate(new Date(r.created_at)) === today) byBrand[r.brand_id].created++;
    const total = tally(rows, today);
    const created = Object.values(byBrand).reduce((n, b) => n + b.created, 0);
    run(`INSERT INTO daily_snapshots (date,taken_at,todo,pending,completed,created,overdue,high_open,by_brand) VALUES (?,?,?,?,?,?,?,?,?)
      ON CONFLICT(date) DO UPDATE SET taken_at=excluded.taken_at,todo=excluded.todo,pending=excluded.pending,completed=excluded.completed,
      created=excluded.created,overdue=excluded.overdue,high_open=excluded.high_open,by_brand=excluded.by_brand`,
      today, nowIso(), total.todo, total.pending, total.completed_today, created, total.overdue, total.high_open, JSON.stringify(byBrand));
  }
  function snapshots(days = 90) {
    const from = easternDate(new Date(clock().getTime() - Math.max(1, Math.min(days, 3650)) * 86_400_000));
    return all('SELECT * FROM daily_snapshots WHERE date >= ? ORDER BY date', from).map(r => ({
      date: r.date, taken_at: r.taken_at, todo: r.todo, pending: r.pending, completed: r.completed, created: r.created,
      overdue: r.overdue, high_open: r.high_open, by_brand: JSON.parse(r.by_brand as string),
    }));
  }

  // ---- change detection for writes made by another process (e.g. the sqlite3 CLI)
  const dataVersion = () => Number(get('PRAGMA data_version')?.data_version ?? 0);
  let lastVersion = dataVersion();
  function checkExternalChanges() {
    const v = dataVersion();
    if (v === lastVersion) return;
    lastVersion = v;
    for (const l of listeners) l(['external']);
  }

  const api = {
    createTask, bulk, updateTask, deleteTask, getTask, listTasks, history,
    listBrands, updateBrand, summary, snapshot, snapshots, checkExternalChanges,
    today: () => easternDate(clock()),
    onChange(fn: (kinds: string[]) => void) { listeners.add(fn); return () => listeners.delete(fn); },
    close() { listeners.clear(); db.close(); },
  };

  if (fresh) {
    if (options.seed) seedTasks(api, easternDate(clock()));
    try { snapshot(); } catch { /* snapshots are best-effort */ }
  }
  return api;
}
export type Tracker = ReturnType<typeof createTracker>;
