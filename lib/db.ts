import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { brands, easternDate, shiftDate, modes, priorities, sections, statuses, type Entry, type EntryInput, type Sync, type Extra } from './model.ts';

export class InputError extends Error {}

const schema = `
CREATE TABLE IF NOT EXISTS workspace (id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entry (
 id TEXT PRIMARY KEY, brand TEXT NOT NULL REFERENCES workspace(id), kind TEXT NOT NULL,
 title TEXT NOT NULL, notes TEXT NOT NULL, owner TEXT NOT NULL, product TEXT NOT NULL,
 initiativeId TEXT REFERENCES entry(id), priority TEXT NOT NULL, status TEXT NOT NULL,
 dueDate TEXT NOT NULL, reportDate TEXT NOT NULL, sourceUrl TEXT NOT NULL, sourceName TEXT NOT NULL,
 mode TEXT NOT NULL, asOf TEXT NOT NULL, extra TEXT NOT NULL CHECK(json_valid(extra)),
 createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, overridden INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS entry_scope ON entry(brand,kind,reportDate,status);
CREATE TABLE IF NOT EXISTS source_record (
 source TEXT NOT NULL, external_id TEXT NOT NULL, entry_id TEXT NOT NULL UNIQUE REFERENCES entry(id),
 payload TEXT NOT NULL CHECK(json_valid(payload)), imported_at TEXT NOT NULL,
 PRIMARY KEY(source,external_id)
);
CREATE TABLE IF NOT EXISTS source_observation (
 source TEXT NOT NULL, external_id TEXT NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)),
 imported_at TEXT NOT NULL, FOREIGN KEY(source,external_id) REFERENCES source_record(source,external_id)
);
CREATE TABLE IF NOT EXISTS recurrence (
 previous_id TEXT PRIMARY KEY REFERENCES entry(id), next_id TEXT NOT NULL REFERENCES entry(id)
);
CREATE TABLE IF NOT EXISTS sync_run (
 id TEXT PRIMARY KEY, source TEXT NOT NULL, status TEXT NOT NULL,
 startedAt TEXT NOT NULL, finishedAt TEXT NOT NULL DEFAULT '', count INTEGER NOT NULL DEFAULT 0,
 error TEXT NOT NULL DEFAULT '', batch TEXT
);
CREATE TABLE IF NOT EXISTS audit (
 id INTEGER PRIMARY KEY, action TEXT NOT NULL, entry_id TEXT NOT NULL REFERENCES entry(id),
 as_of TEXT NOT NULL, before_json TEXT, after_json TEXT NOT NULL
);
`;

function clean(value: unknown, max = 10000) {
  if (value == null) return '';
  if (typeof value !== 'string' || value.length > max) throw new InputError('Invalid text field.');
  return value.trim();
}
function cleanDate(value: unknown) {
  const date = clean(value, 10);
  if (date && (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date)) {
    throw new InputError('Enter a valid calendar date.');
  }
  return date;
}
function cleanUrl(value: unknown) {
  const url = clean(value, 2048);
  if (!url) return '';
  try {
    const parsed = new URL(url);
    if (['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password) return parsed.href;
  } catch {}
  throw new InputError('Source links must use HTTP or HTTPS.');
}

type Row = Omit<Entry,'extra'|'overridden'|'initiativeId'> & {extra:string; overridden:number; initiativeId:string|null};
function decode(row: Row): Entry {
  return {...row, initiativeId:row.initiativeId??'', extra:JSON.parse(row.extra), overridden:Boolean(row.overridden)};
}
const fields = ['id','brand','kind','title','notes','owner','product','initiativeId','priority','status','dueDate','reportDate','sourceUrl','sourceName','mode','asOf','extra','createdAt','updatedAt','overridden'] as const;

export function createStore(path = process.env.TTS_OPS_DB || resolve('data','command-center.sqlite')) {
  if (path !== ':memory:') mkdirSync(dirname(path), {recursive:true,mode:0o700});
  const db = new DatabaseSync(path);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;');
  transactional(() => {
    db.exec(schema);
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
    if (version < 2) {
      db.exec("ALTER TABLE sync_run ADD COLUMN method TEXT NOT NULL DEFAULT 'Import'; PRAGMA user_version = 2;");
    }
  });
  const seed = db.prepare('INSERT OR IGNORE INTO workspace VALUES (?,?)');
  for (const brand of brands) seed.run(brand.id,brand.name);
  const get = (id: string) => {
    const row = db.prepare('SELECT * FROM entry WHERE id = ?').get(id) as unknown as Row | undefined;
    return row ? decode(row) : null;
  };
  const statement = db.prepare(`INSERT INTO entry (${fields.join(',')}) VALUES (${fields.map(()=>'?').join(',')})
    ON CONFLICT(id) DO UPDATE SET ${fields.slice(1).map(key=>`${key}=excluded.${key}`).join(',')}`);
  function transactional<T>(work: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  function save(input: EntryInput, action: string, existing: Entry | null = null) {
    if (!input || !Object.hasOwn(sections,input.kind) || !brands.some(b=>b.id===input.brand)) throw new InputError('Choose a valid workspace and record type.');
    const title = clean(input.title, 300);
    if (!title) throw new InputError('A title is required.');
    if (existing && (existing.kind !== input.kind || existing.brand !== input.brand)) throw new InputError('Workspace and type are fixed after creation.');
    const extra: Extra = {};
    for (const field of sections[input.kind].fields) {
      const value = input.extra?.[field.key];
      if (value == null || value === '') continue;
      if (field.type === 'number') {
        if (typeof value !== 'number' || !Number.isFinite(value)) throw new InputError(`${field.label} must be numeric.`);
        if (['approved','shipped','videos','creators'].includes(field.key) && (!Number.isInteger(value)||value<0)) throw new InputError(`${field.label} must be a nonnegative count.`);
        extra[field.key] = value;
      } else {
        extra[field.key] = field.type === 'date' ? cleanDate(value) : field.type === 'url' ? cleanUrl(value) : clean(value);
      }
    }
    const id = existing?.id ?? randomUUID();
    const now = new Date().toISOString();
    const initiativeId = clean(input.initiativeId,100);
    const initiative = initiativeId ? get(initiativeId) : null;
    if (initiativeId && (initiative?.kind !== 'strategy' || initiative.brand !== input.brand)) throw new InputError('Select an initiative from this workspace.');
    const dependency = extra.dependency ? get(String(extra.dependency)) : null;
    if (extra.dependency && (dependency?.kind !== 'tasks' || dependency.id === id)) throw new InputError('Choose a valid dependency task.');
    const mode = action === 'import' ? (input.mode === 'Live' || input.mode === 'Estimated' ? input.mode : 'Imported') : (existing?.mode ?? (input.mode === 'Estimated' ? 'Estimated' : 'Manual'));
    const reportDate = cleanDate(input.reportDate);
    const sourceUrl = cleanUrl(input.sourceUrl);
    const asOfInput = clean(input.asOf,60);
    if (asOfInput && !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(asOfInput)) throw new InputError('As-of timestamps need a timezone.');
    if (asOfInput && !Number.isFinite(Date.parse(asOfInput))) throw new InputError('Invalid as-of timestamp.');
    const dueDate=cleanDate(input.dueDate);
    if (input.kind==='tasks' && extra.recurrence && (!dueDate || !['daily','weekly','monthly'].includes(String(extra.recurrence)))) {
      throw new InputError('Recurring tasks need a due date and a supported cadence.');
    }
    if (input.kind === 'performance' && (!reportDate || input.brand === 'internal')) throw new InputError('Snapshots need a brand and a reporting date.');
    if (input.kind === 'performance' && extra.currency && extra.currency !== 'USD') throw new InputError('The portfolio currently supports USD snapshots.');
    if (input.kind === 'documents' && !sourceUrl) throw new InputError('Add the original document link.');
    if (action === 'import' && (!sourceUrl || !asOfInput)) throw new InputError('Imports require a source URL and as-of timestamp.');
    const entry: Entry = {
      id, kind:input.kind, brand:input.brand,title, notes:clean(input.notes),
      owner:clean(input.owner,200), product:clean(input.product,300), initiativeId,
      priority: priorities.find(value=>value===input.priority) ?? 'Normal',
      status: statuses.find(value=>value===input.status) ?? 'Open',
      dueDate,reportDate,sourceUrl,
      sourceName:clean(input.sourceName,100) || 'Local entry', mode,
      asOf:asOfInput ? new Date(asOfInput).toISOString(): now, extra,
      createdAt:existing?.createdAt??now, updatedAt:now,
      overridden:Boolean(existing?.overridden || (existing && modes.slice(1,3).some(value=>value===existing.mode) && action!=='import') ||
        (existing && action!=='import' && db.prepare('SELECT 1 FROM source_record WHERE entry_id=?').get(existing.id))),
    };
    if (existing) {
      const comparable = ({updatedAt,...rest}:Entry) => JSON.stringify(rest);
      if (comparable(existing)===comparable(entry)) return existing;
    }
    statement.run(...fields.map(key => key==='extra' ? JSON.stringify(entry.extra) : key==='overridden' ? Number(entry.overridden) : key==='initiativeId' ? initiativeId||null : entry[key] as string));
    db.prepare('INSERT INTO audit(action,entry_id,as_of,before_json,after_json) VALUES (?,?,?,?,?)')
      .run(action,id,now,existing ? JSON.stringify(existing) : null,JSON.stringify(entry));
    return entry;
  }
  function saveManual(input: EntryInput) {
    return transactional(()=>{
      const existing = input?.id ? get(input.id) : null;
      if (input?.id && !existing) throw new InputError('This record is unavailable.');
      if (existing && 'updatedAt' in input && input.updatedAt !== existing.updatedAt) throw new InputError('This record changed. Reload it before saving.');
      const result=save(input,'edit',existing);
      if (result.kind==='tasks' && result.status==='Done' && existing?.status!=='Done' && result.extra.recurrence
        && !db.prepare('SELECT 1 FROM recurrence WHERE previous_id=?').get(result.id)) {
        const base=result.dueDate>easternDate()?result.dueDate:easternDate();
        let nextDate=shiftDate(base,result.extra.recurrence==='weekly'?7:1);
        if (result.extra.recurrence==='monthly') {
          const date=new Date(base+'T12:00:00Z');
          const originalDay=Number(result.dueDate.slice(-2));
          date.setUTCDate(1);
          date.setUTCMonth(date.getUTCMonth()+1);
          const lastDay=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0)).getUTCDate();
          date.setUTCDate(Math.min(originalDay,lastDay));
          nextDate=date.toISOString().slice(0,10);
        }
        const next=save({...result,status:'Open',mode:'Manual',dueDate:nextDate},'recurrence');
        db.prepare('INSERT INTO recurrence VALUES (?,?)').run(result.id,next.id);
      }
      return result;
    });
  }
  function recordSyncFailure(source: string, startedAt: string, error: string) {
    db.prepare("INSERT INTO sync_run(id,source,status,startedAt,finishedAt,error,method) VALUES (?,?,'Failed',?,?,?,'Sync')")
      .run(randomUUID(),source,startedAt,new Date().toISOString(),error);
  }
  function importBatch(sourceInput: unknown, entries: EntryInput[], sync?: { startedAt: string }) {
    const source = clean(sourceInput,100);
    if (!source || !Array.isArray(entries) || (!sync && !entries.length) || entries.length>2000) throw new InputError('Choose a source and provide 1–2,000 records.');
    const id = randomUUID();
    const started = sync?.startedAt ?? new Date().toISOString();
    try {
      return transactional(()=>{
        const seen = new Set<string>();
        let count = 0;
        for (const input of entries) {
          const key = clean(input?.externalId,300);
          if (!key || seen.has(key)) throw new InputError('Each import row needs a unique externalId.');
          seen.add(key);
          const prior = db.prepare('SELECT entry_id,payload FROM source_record WHERE source=? AND external_id=?').get(source,key);
          const previous = prior ? get(String(prior.entry_id)) : null;
          const payload = JSON.stringify({...input,sourceName:source});
          if (prior?.payload === payload) continue;
          if (previous) {
            const priorPayload = JSON.parse(String(prior?.payload));
            if (Date.parse(input.asOf ?? '') < Date.parse(priorPayload.asOf ?? '')) continue;
            if (sync && priorPayload.mode === 'Live' &&
                JSON.stringify({...input,sourceName:source,asOf:priorPayload.asOf}) === prior?.payload) {
              // Advance the source watermark so an older in-flight run cannot replace this observation.
              db.prepare('UPDATE source_record SET payload=?,imported_at=? WHERE source=? AND external_id=?')
                .run(payload,new Date().toISOString(),source,key);
              continue;
            }
          }
          // Validate an overridden record against its latest source while preserving the local entry.
          db.exec('SAVEPOINT incoming');
          const validated = save({...input,sourceName:source},'import',previous);
          if (previous?.overridden) db.exec('ROLLBACK TO incoming');
          db.exec('RELEASE incoming');
          db.prepare(`INSERT INTO source_record VALUES (?,?,?,?,?) ON CONFLICT(source,external_id)
            DO UPDATE SET payload=excluded.payload,imported_at=excluded.imported_at`)
            .run(source,key,validated.id,payload,new Date().toISOString());
          db.prepare('INSERT INTO source_observation VALUES (?,?,?,?)').run(source,key,payload,new Date().toISOString());
          count++;
        }
        db.prepare("INSERT INTO sync_run(id,source,status,startedAt,finishedAt,count,method) VALUES (?,?,'Completed',?,?,?,?)").run(id,source,started,new Date().toISOString(),count,sync ? 'Sync' : 'Import');
        return count;
      });
    } catch (error) {
      const message = error instanceof InputError ? error.message : 'The batch could not be saved.';
      if (sync) recordSyncFailure(source,started,message);
      else db.prepare("INSERT INTO sync_run(id,source,status,startedAt,finishedAt,error,batch) VALUES (?,?,'Failed',?,?,?,?)")
        .run(id,source,started,new Date().toISOString(),message,JSON.stringify(entries));
      throw error;
    }
  }
  function convert(id: string) {
    return transactional(()=>{
      const alert = get(id);
      if (!alert || alert.kind!=='inbox') throw new InputError('Alert is unavailable.');
      const link = db.prepare("SELECT id FROM entry WHERE kind='tasks' AND json_extract(extra,'$.alertId')=?").get(id);
      if (link) return get(String(link.id));
      if (alert.status==='Done') throw new InputError('This alert has already been closed.');
      const task = save({...alert,kind:'tasks',mode:'Manual',status:'Open',extra:{}},'convert');
      db.prepare("UPDATE entry SET extra=json_set(extra,'$.alertId',?) WHERE id=?").run(id,task.id);
      save({...alert,status:'Done',extra:{...alert.extra,resolution:'Converted to task'}},'convert',alert);
      return get(task.id);
    });
  }
  return {
    saveManual, importBatch, convert, recordSyncFailure,
    retry(id: string) {
      const run = db.prepare("SELECT source,batch FROM sync_run WHERE id=? AND status='Failed' AND method='Import'").get(id);
      if (!run?.batch) throw new InputError('This import is unavailable for retry.');
      return importBatch(run.source,JSON.parse(String(run.batch)));
    },
    state() {
      return {
        entries:(db.prepare('SELECT * FROM entry ORDER BY updatedAt DESC').all() as unknown as Row[]).map(decode),
        runs:db.prepare('SELECT id,source,status,startedAt,finishedAt,count,error,method FROM sync_run ORDER BY startedAt DESC, rowid DESC LIMIT 100').all().map(row=>({...row})) as unknown as Sync[],
      };
    },
    close:()=>db.close(),
  };
}
let instance: ReturnType<typeof createStore> | undefined;
export function store() { return instance ??= createStore(); }
