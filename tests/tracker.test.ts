import test from 'node:test';
import assert from 'node:assert/strict';
import { createTracker, HttpError } from '../tracker/db.ts';
import { startTracker, toCsv } from '../tracker/server.ts';
import { easternDate, shiftDate } from '../lib/model.ts';

const TOKEN = 'test-token-0123456789abcdef';

function memory(options: Parameters<typeof createTracker>[1] = {}) {
  return createTracker(':memory:', options);
}
function throwsHttp(fn: () => unknown, code: number) {
  assert.throws(fn, (e: unknown) => e instanceof HttpError && e.code === code, `expected HTTP ${code}`);
}

test('first run seeds brands and the brief\u2019s tasks across all three statuses', () => {
  const t = memory({ seed: true });
  try {
    const brands = t.listBrands();
    const status = (name: string) => brands.find(b => b.name === name)?.status;
    for (const name of ['1st Phorm', 'Alpha Lion', 'Every Man Jack', 'Ritual', 'Hint', 'Internal/Admin']) assert.equal(status(name), 'active', name);
    assert.equal(status('Dole'), 'paused');
    assert.equal(status('BioTRUST'), 'churned');
    const hint = brands.find(b => b.name === 'Hint')!;
    assert.match(hint.contacts, /Bonnie Opdyke/);
    assert.match(hint.slack_channels, /#ctc_hint/);

    const tasks = t.listTasks().filter(x => x.type === 'task');
    assert.equal(tasks.length, 10);
    assert.deepEqual(new Set(tasks.map(x => x.status)), new Set(['To-Do', 'Pending', 'Complete']));
    const bonnie = tasks.find(x => x.title.startsWith('Reply to Bonnie'))!;
    assert.equal(bonnie.priority, 'High');
    assert.equal(bonnie.due, easternDate());
    assert.equal(tasks.find(x => x.title.startsWith('Pay out creators'))?.waiting_on, 'Client deposit');
    assert.equal(tasks.find(x => x.title.startsWith('Get an extension'))?.waiting_on, 'Euka');
    const launch = t.listTasks({ type: 'initiative' })[0];
    assert.deepEqual(launch.progress, { done: 0, total: 3 });
  } finally { t.close(); }
});

test('seed data is not recreated after the user deletes it', () => {
  const t = memory({ seed: true });
  try {
    for (const task of t.listTasks()) t.deleteTask(task.id);
    assert.equal(t.listTasks().length, 0);
    assert.equal(t.summary().todo, 0);
  } finally { t.close(); }
});

test('unknown, missing and churned brands are accepted and routed to Internal/Admin with a needs-brand flag', () => {
  const t = memory();
  try {
    const unknown = t.createTask({ title: 'A', brand: 'Acme Corp' }).task!;
    assert.equal(unknown.brand, 'Internal/Admin');
    assert.equal(unknown.needs_brand, true);
    assert.equal(unknown.brand_hint, 'Acme Corp');
    const churned = t.createTask({ title: 'B', brand: 'BioTRUST' }).task!;
    assert.equal(churned.brand, 'Internal/Admin');
    assert.equal(churned.needs_brand, true);
    assert.equal(churned.brand_hint, 'BioTRUST');
    assert.equal(t.createTask({ title: 'C' }).task!.needs_brand, true);

    // paused brands still receive tasks, and aliases resolve
    const paused = t.createTask({ title: 'D', brand: 'dole' }).task!;
    assert.equal(paused.brand, 'Dole');
    assert.equal(paused.needs_brand, false);
    assert.equal(t.createTask({ title: 'E', brand: 'Hint Water' }).task!.brand, 'Hint');
    assert.equal(t.createTask({ title: 'F', brand: 'EMJ' }).task!.brand, 'Every Man Jack');
    assert.equal(t.createTask({ title: 'G', brand: 'internal/admin' }).task!.needs_brand, false);

    // assigning a real brand clears the flag
    const fixed = t.updateTask(unknown.id, { brand: 'Ritual' });
    assert.equal(fixed.brand, 'Ritual');
    assert.equal(fixed.needs_brand, false);
    assert.equal(fixed.brand_hint, '');
    assert.equal(t.summary().needs_brand, 2);
  } finally { t.close(); }
});

test('a repeated source_link updates notes only and never overwrites manual status, priority, due date or waiting-on', () => {
  const t = memory();
  try {
    const link = 'https://ctc.slack.com/archives/C123/p1700000000000100';
    const first = t.createTask({ title: 'Reply to Bonnie', brand: 'Hint', source: 'slack:#ctc_hint', source_link: link, priority: 'Low', due: '2026-12-30', notes: 'Bonnie wants a plan' });
    assert.equal(first.action, 'created');
    const id = first.id;

    // the strategist works the task by hand
    t.updateTask(id, { status: 'Pending', priority: 'High', due: '2026-12-24', waiting_on: 'Bonnie' });

    // the scheduled scan sends it again with different values and fresher notes
    const again = t.createTask({ title: 'Different title', brand: 'Ritual', source_link: link, status: 'Complete', priority: 'Low', due: '2027-01-15', waiting_on: 'someone else', notes: 'Bonnie also needs pacing numbers' });
    assert.equal(again.action, 'updated_notes');
    assert.equal(again.deduped, true);
    assert.equal(again.id, id);
    const row = t.getTask(id)!;
    assert.equal(row.notes, 'Bonnie also needs pacing numbers');
    assert.equal(row.status, 'Pending');
    assert.equal(row.priority, 'High');
    assert.equal(row.due, '2026-12-24');
    assert.equal(row.waiting_on, 'Bonnie');
    assert.equal(row.title, 'Reply to Bonnie');
    assert.equal(row.brand, 'Hint');
    assert.equal(t.listTasks().length, 1);

    // identical re-send is a no-op
    assert.equal(t.createTask({ title: 'x', source_link: link, notes: 'Bonnie also needs pacing numbers' }).action, 'unchanged');
    // no notes sent: nothing changes
    assert.equal(t.createTask({ title: 'x', source_link: link }).action, 'unchanged');
    // a fragment is not part of the key
    assert.equal(t.createTask({ title: 'x', source_link: `${link}#frag`, notes: 'Bonnie also needs pacing numbers' }).id, id);
  } finally { t.close(); }
});

test('notes edited by hand are preserved: new ingested notes are appended instead of replacing them', () => {
  const t = memory({ clock: () => new Date('2026-12-22T15:00:00Z') });
  try {
    const link = 'https://ctc.slack.com/archives/C1/p1';
    const { id } = t.createTask({ title: 'T', brand: 'Ritual', source_link: link, notes: 'original ask' });
    t.updateTask(id, { notes: 'original ask\nMy plan: do it Thursday' });
    const r = t.createTask({ title: 'T', source_link: link, notes: 'follow-up from Fiona' });
    assert.equal(r.action, 'updated_notes');
    assert.equal(t.getTask(id)!.notes, 'original ask\nMy plan: do it Thursday\n\n\u2014 Update 2026-12-22: follow-up from Fiona');
    // re-sending the same follow-up is idempotent
    assert.equal(t.createTask({ title: 'T', source_link: link, notes: 'follow-up from Fiona' }).action, 'unchanged');
    assert.match(t.history(id).map(h => h.action).join(','), /create,update,ingest_notes/);
  } finally { t.close(); }
});

test('a deleted task is not resurrected by a repeated source_link; purge removes it for good', () => {
  const t = memory();
  try {
    const link = 'https://ctc.slack.com/archives/C1/p2';
    const { id } = t.createTask({ title: 'Gone', brand: 'Ritual', source_link: link, notes: 'n' });
    t.deleteTask(id);
    assert.equal(t.getTask(id), null);
    assert.equal(t.listTasks().length, 0);
    assert.equal(t.createTask({ title: 'Gone', brand: 'Ritual', source_link: link, notes: 'n2' }).action, 'ignored_deleted');
    assert.equal(t.listTasks().length, 0);
    throwsHttp(() => t.deleteTask(id), 404);
    t.deleteTask(id, true);
    assert.equal(t.createTask({ title: 'Back', brand: 'Ritual', source_link: link }).action, 'created');
  } finally { t.close(); }
});

test('status changes track pending age and completion time', () => {
  let now = new Date('2026-12-10T15:00:00Z');
  const t = memory({ clock: () => now });
  try {
    const { id } = t.createTask({ title: 'Wait', brand: 'Alpha Lion' });
    assert.equal(t.getTask(id)!.age_days, null);
    t.updateTask(id, { status: 'Pending', waiting_on: 'Euka' });
    assert.equal(t.getTask(id)!.age_days, 0);
    now = new Date('2026-12-15T15:00:00Z');
    assert.equal(t.getTask(id)!.age_days, 5);
    // idempotent: re-saving Pending keeps the original start
    t.updateTask(id, { status: 'Pending' });
    assert.equal(t.getTask(id)!.age_days, 5);
    const done = t.updateTask(id, { status: 'Complete' });
    assert.equal(done.age_days, null);
    assert.equal(done.completed_at, '2026-12-15T15:00:00.000Z');
    assert.equal(t.updateTask(id, { status: 'To-Do' }).completed_at, null);
    throwsHttp(() => t.updateTask(id, { status: 'Blocked' }), 400);
    assert.equal(t.updateTask(id, { status: 'done' }).status, 'Complete');
  } finally { t.close(); }
});

test('KPI tiles count active brands only unless paused is included; churned never counts; initiatives are not double-counted', () => {
  const t = memory();
  try {
    const today = easternDate();
    t.createTask({ title: 'a', brand: 'Ritual', priority: 'High', due: shiftDate(today, -2) });   // To-Do, overdue, high
    t.createTask({ title: 'b', brand: 'Ritual', status: 'Pending', due: shiftDate(today, -1) });  // Pending, overdue
    t.createTask({ title: 'c', brand: 'Hint', status: 'Complete' });                              // completed today
    t.createTask({ title: 'd', brand: 'Hint', priority: 'High', due: today });                    // To-Do, high, due today (not overdue)
    t.createTask({ title: 'h', brand: 'Ritual' });                                                // To-Do, nothing special
    t.createTask({ title: 'g', brand: 'Ritual', type: 'initiative', priority: 'High' });          // initiative: never counted
    t.createTask({ title: 'e', brand: 'Dole', priority: 'High', due: shiftDate(today, -5) });     // paused: To-Do, high, overdue
    t.createTask({ title: 'f', brand: 'Dole', status: 'Complete' });                              // paused: completed today
    // a task that belonged to a brand before it churned
    t.updateBrand('biotrust', { status: 'active' });
    t.createTask({ title: 'old', brand: 'BioTRUST', priority: 'High', due: shiftDate(today, -9) });
    t.updateBrand('biotrust', { status: 'churned' });

    assert.deepEqual(t.summary(), { today, include_paused: false, brand_scope: ['active'], todo: 3, pending: 1, completed_today: 1, overdue: 2, high_open: 2, needs_brand: 0 });
    const withPaused = t.summary(true);
    assert.deepEqual([withPaused.todo, withPaused.pending, withPaused.completed_today, withPaused.overdue, withPaused.high_open], [4, 1, 2, 3, 3]);
  } finally { t.close(); }
});

test('brand status is editable; Internal/Admin must stay active; churned hides tasks from default views but not the archive', () => {
  const t = memory();
  try {
    t.updateBrand('biotrust', { status: 'active' });
    const hist = t.createTask({ title: 'BioTRUST historical', brand: 'BioTRUST', status: 'Complete' }).task!;
    assert.equal(hist.brand, 'BioTRUST');
    t.updateBrand('biotrust', { status: 'churned' });
    assert.equal(t.listTasks().length, 0);
    assert.equal(t.listTasks({ view: 'archived' }).length, 1);
    assert.equal(t.listTasks({ archived: '1' }).length, 1);
    assert.equal(t.listTasks({ brand: 'BioTRUST' }).length, 1);
    assert.equal(t.listBrands().find(b => b.id === 'biotrust')!.total_tasks, 1);

    throwsHttp(() => t.updateBrand('internal-admin', { status: 'paused' }), 400);
    throwsHttp(() => t.updateBrand('dole', { status: 'gone' }), 400);
    throwsHttp(() => t.updateBrand('nope', { status: 'active' }), 404);
    assert.equal(t.updateBrand('Dole', { status: 'active' }).status, 'active');
  } finally { t.close(); }
});

test('initiatives report complete/total, cannot nest, and unlink their tasks when deleted', () => {
  const t = memory();
  try {
    const init = t.createTask({ title: 'Ritual January video-volume push', brand: 'Ritual', type: 'initiative' }).id;
    const a = t.createTask({ title: 'a', brand: 'Ritual', initiative_id: init }).id;
    t.createTask({ title: 'b', brand: 'Ritual', initiative_id: init });
    t.createTask({ title: 'c', brand: 'Ritual', initiative_id: init, status: 'Complete' });
    assert.deepEqual(t.getTask(init)!.progress, { done: 1, total: 3 });
    t.updateTask(a, { status: 'Complete' });
    assert.deepEqual(t.getTask(init)!.progress, { done: 2, total: 3 });
    assert.equal(t.getTask(a)!.initiative_title, 'Ritual January video-volume push');
    assert.equal(t.listTasks({ initiative_id: String(init) }).length, 3);

    throwsHttp(() => t.createTask({ title: 'nested', brand: 'Ritual', type: 'initiative', initiative_id: init }), 400);
    throwsHttp(() => t.createTask({ title: 'x', brand: 'Ritual', initiative_id: 9999 }), 400);
    throwsHttp(() => t.updateTask(init, { type: 'task' }), 409);

    t.deleteTask(init);
    assert.equal(t.getTask(a)!.initiative_id, null);
    assert.equal(t.listTasks().length, 3);
  } finally { t.close(); }
});

test('filters, today view and search', () => {
  const t = memory();
  try {
    const today = easternDate();
    t.createTask({ title: 'overdue med', brand: 'Ritual', due: shiftDate(today, -1) });
    t.createTask({ title: 'due today', brand: 'Ritual', due: today, priority: 'Low' });
    t.createTask({ title: 'high no date', brand: 'Hint', priority: 'High', source: 'slack:#ctc_hint' });
    t.createTask({ title: 'future low', brand: 'Hint', due: shiftDate(today, 3), priority: 'Low', source: 'dm' });
    t.createTask({ title: 'done high', brand: 'Hint', priority: 'High', status: 'Complete', notes: 'Needle in notes' });
    assert.deepEqual(t.listTasks({ view: 'today' }).map(x => x.title).sort(), ['due today', 'high no date', 'overdue med']);
    assert.deepEqual(t.listTasks({ brand: 'hint', status: 'To-Do' }).map(x => x.title).sort(), ['future low', 'high no date']);
    assert.deepEqual(t.listTasks({ source: 'slack' }).map(x => x.title), ['high no date']);
    assert.deepEqual(t.listTasks({ source: 'dm' }).map(x => x.title), ['future low']);
    assert.deepEqual(t.listTasks({ source: 'slack:#ctc_hint' }).map(x => x.title), ['high no date']);
    assert.deepEqual(t.listTasks({ due: 'overdue' }).map(x => x.title), ['overdue med']);
    assert.deepEqual(t.listTasks({ priority: 'High' }).map(x => x.title).sort(), ['done high', 'high no date']);
    assert.deepEqual(t.listTasks({ q: 'needle' }).map(x => x.title), ['done high']);
    assert.deepEqual(t.listTasks({ q: 'ritual overdue' }).map(x => x.title), ['overdue med']);
    assert.equal(t.listTasks({ q: '100%' }).length, 0);
    // default ordering: priority, then due date
    assert.equal(t.listTasks()[0].priority, 'High');
    throwsHttp(() => t.listTasks({ status: 'nope' }), 400);
  } finally { t.close(); }
});

test('validation: bad dates, priorities, links and oversize titles are rejected; timestamps convert to Eastern dates', () => {
  const t = memory();
  try {
    throwsHttp(() => t.createTask({ title: '' }), 400);
    throwsHttp(() => t.createTask({ title: 'x', due: '2026-02-30' }), 400);
    throwsHttp(() => t.createTask({ title: 'x', due: 'tomorrow' }), 400);
    throwsHttp(() => t.createTask({ title: 'x', priority: 'urgent' }), 400);
    throwsHttp(() => t.createTask({ title: 'x', source_link: 'javascript:alert(1)' }), 400);
    throwsHttp(() => t.createTask({ title: 'x'.repeat(301) }), 400);
    throwsHttp(() => t.createTask('nope'), 400);
    assert.equal(t.createTask({ title: 'x', due: '2026-12-29T03:30:00Z' }).task!.due, '2026-12-28'); // 10:30 PM ET the day before
    assert.equal(t.createTask({ title: 'y', priority: 'medium', status: 'todo' }).task!.priority, 'Med');
    assert.equal(t.createTask({ title: '  multi\nline   title ' }).task!.title, 'multi line title');
  } finally { t.close(); }
});

test('bulk create handles good and bad items independently and keeps the whole batch atomic per item', () => {
  const t = memory();
  try {
    const r = t.bulk([
      { title: 'one', brand: 'Ritual', source_link: 'https://ctc.slack.com/archives/C1/p10' },
      { title: 'two', brand: 'Mystery brand' },
      { title: '', brand: 'Ritual' },
      { title: 'one again', source_link: 'https://ctc.slack.com/archives/C1/p10', notes: 'late note' },
    ]);
    assert.deepEqual(r.summary, { received: 4, created: 2, updated_notes: 1, unchanged: 0, ignored_deleted: 0, needs_brand: 1, errors: 1 });
    assert.equal(r.results[2].ok, false);
    assert.equal(t.listTasks().length, 2);
    throwsHttp(() => t.bulk([]), 400);
    throwsHttp(() => t.bulk(Array.from({ length: 501 }, () => ({ title: 'x' }))), 400);
  } finally { t.close(); }
});

test('daily snapshots upsert one row per Eastern day and keep per-brand numbers', () => {
  let now = new Date('2026-12-10T15:00:00Z');
  const t = memory({ clock: () => now });
  try {
    const a = t.createTask({ title: 'a', brand: 'Ritual' }).id;
    t.updateTask(a, { status: 'Complete' });
    let s = t.snapshots(30);
    assert.equal(s.length, 1);
    assert.equal(s[0].date, '2026-12-10');
    assert.equal(s[0].completed, 1);
    assert.equal(s[0].created, 1);
    assert.equal((s[0].by_brand as Record<string, { completed_today: number }>).ritual.completed_today, 1);
    now = new Date('2026-12-11T15:00:00Z');
    t.createTask({ title: 'b', brand: 'Hint', priority: 'High' });
    s = t.snapshots(30);
    assert.deepEqual(s.map(x => [x.date, x.completed, x.todo, x.high_open]), [['2026-12-10', 1, 0, 0], ['2026-12-11', 0, 1, 1]]);
  } finally { t.close(); }
});

test('CSV export escapes quotes and neutralises spreadsheet formulas', () => {
  const csv = toCsv([{ id: 1, title: '=HYPERLINK("http://x")', notes: 'a, "b"\nc', brand: 'Ritual' }]);
  const [header, row] = csv.split('\r\n');
  assert.match(header, /^id,type,title,brand,/);
  assert.match(row, /^1,,"'=HYPERLINK\(""http:\/\/x""\)",Ritual,/);
  assert.match(row, /"a, ""b""\nc"/);
});

// ---- HTTP ----------------------------------------------------------------------------------

async function withServer(fn: (ctx: { url: string; store: ReturnType<typeof createTracker>; call: (path: string, init?: RequestInit & { auth?: boolean; json?: unknown }) => Promise<{ status: number; body: any; res: Response }> }) => Promise<void>, seed = false) {
  const store = createTracker(':memory:', { seed });
  const app = await startTracker({ store, token: TOKEN, port: 0 });
  const call = async (path: string, init: RequestInit & { auth?: boolean; json?: unknown } = {}) => {
    const headers = new Headers(init.headers);
    if (init.auth !== false && init.method && init.method !== 'GET') headers.set('Authorization', `Bearer ${TOKEN}`);
    if (init.json !== undefined) { headers.set('Content-Type', 'application/json'); init.body = JSON.stringify(init.json); }
    const res = await fetch(app.url + path, { ...init, headers });
    const text = await res.text();
    let body: any = text;
    try { body = JSON.parse(text); } catch { /* csv or html */ }
    return { status: res.status, body, res };
  };
  try { await fn({ url: app.url, store, call }); } finally { await app.close(); store.close(); }
}

test('HTTP: reads are open on loopback, writes need the bearer token, bad Host headers are refused', async () => {
  await withServer(async ({ call, url }) => {
    assert.equal((await call('/api/health')).status, 200);
    assert.equal((await call('/api/tasks')).status, 200);
    const noToken = await call('/api/tasks', { method: 'POST', json: { title: 'x', brand: 'Ritual' }, auth: false });
    assert.equal(noToken.status, 401);
    const wrong = await call('/api/tasks', { method: 'POST', json: { title: 'x' }, headers: { Authorization: 'Bearer nope' }, auth: false });
    assert.equal(wrong.status, 401);
    assert.equal((await call('/api/tasks/1', { method: 'PATCH', json: { title: 'x' }, auth: false })).status, 401);
    assert.equal((await call('/api/tasks/1', { method: 'DELETE', auth: false })).status, 401);
    assert.equal((await call('/api/brands', { method: 'PATCH', json: { id: 'dole', status: 'active' }, auth: false })).status, 401);
    assert.equal((await call('/api/tasks/bulk', { method: 'POST', json: [{ title: 'x' }], auth: false })).status, 401);
    assert.equal((await call('/api/tasks')).body.tasks.length, 0);

    // cross-origin browser writes are refused even with a token; wrong content type is refused
    const evil = await fetch(`${url}/api/tasks`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{"title":"x"}' });
    assert.equal(evil.status, 403);
    const plain = await fetch(`${url}/api/tasks`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'text/plain' }, body: '{"title":"x"}' });
    assert.equal(plain.status, 415);
    assert.equal((await call('/api/tasks', { method: 'POST', json: { title: 'x', brand: 'Ritual' } })).status, 201);
  });
  await withServer(async ({ url }) => {
    // a rebinding attacker reaches the socket under a different Host name
    const { request } = await import('node:http');
    const status = await new Promise<number>(done => {
      const u = new URL(url);
      request({ host: u.hostname, port: u.port, path: '/api/tasks', headers: { Host: 'evil.example' } }, r => { r.resume(); done(r.statusCode ?? 0); }).end();
    });
    assert.equal(status, 421);
  });
});

test('HTTP: the page is served with the token embedded and a strict CSP', async () => {
  await withServer(async ({ call }) => {
    const page = await call('/');
    assert.equal(page.status, 200);
    assert.match(page.body, new RegExp(`name="api-token" content="${TOKEN}"`));
    assert.match(page.res.headers.get('content-security-policy') ?? '', /default-src 'none'/);
    for (const asset of ['/app.js', '/styles.css', '/theme.js', '/favicon.svg']) assert.equal((await call(asset)).status, 200, asset);
    assert.equal((await call('/../package.json')).status, 404);
    assert.equal((await call('/data/tracker.sqlite')).status, 404);
  });
});

test('HTTP: POST/PATCH/DELETE tasks, dedupe response codes, and brands API', async () => {
  await withServer(async ({ call }) => {
    const link = 'https://ctc.slack.com/archives/C9/p99';
    const created = await call('/api/tasks', { method: 'POST', json: { title: 'Hello', brand: 'Hint', source: 'slack:#ctc_hint', source_link: link, notes: 'n1' } });
    assert.equal(created.status, 201);
    assert.equal(created.body.action, 'created');
    const id = created.body.id;

    const patched = await call(`/api/tasks/${id}`, { method: 'PATCH', json: { status: 'Pending', waiting_on: 'Jamie', priority: 'High', due: '2026-12-24' } });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.task.status, 'Pending');

    const dup = await call('/api/tasks', { method: 'POST', json: { title: 'Hello', brand: 'Hint', source_link: link, notes: 'n2', status: 'Complete', priority: 'Low' } });
    assert.equal(dup.status, 200);
    assert.equal(dup.body.action, 'updated_notes');
    const after = (await call(`/api/tasks/${id}`)).body.task;
    assert.deepEqual([after.notes, after.status, after.priority, after.due, after.waiting_on], ['n2', 'Pending', 'High', '2026-12-24', 'Jamie']);

    assert.equal((await call('/api/tasks/9999', { method: 'PATCH', json: { title: 'x' } })).status, 404);
    assert.equal((await call('/api/tasks/abc', { method: 'PATCH', json: { title: 'x' } })).status, 404);
    assert.equal((await call(`/api/tasks/${id}`, { method: 'PATCH', json: { status: 'nope' } })).status, 400);
    assert.equal((await call('/api/tasks', { method: 'POST', json: [{ title: 'x' }] })).status, 400);

    const brands = (await call('/api/brands')).body.brands;
    assert.equal(brands.length, 8);
    assert.equal((await call('/api/brands', { method: 'PATCH', json: { id: 'dole', status: 'churned' } })).body.brand.status, 'churned');
    assert.equal((await call('/api/brands/hint', { method: 'PATCH', json: { status: 'paused' } })).body.brand.status, 'paused');
    assert.equal((await call('/api/brands/internal-admin', { method: 'PATCH', json: { status: 'churned' } })).status, 400);
    assert.equal((await call('/api/summary')).body.pending, 0, 'Hint is paused so its pending task leaves the default tiles');
    assert.equal((await call('/api/summary?include_paused=1')).body.pending, 1);

    assert.equal((await call(`/api/tasks/${id}`, { method: 'DELETE' })).status, 200);
    assert.equal((await call(`/api/tasks/${id}`)).status, 404);
  });
});

test('HTTP: bulk returns 200, 207 or 400 depending on item errors', async () => {
  await withServer(async ({ call }) => {
    const ok = await call('/api/tasks/bulk', { method: 'POST', json: { tasks: [{ title: 'a', brand: 'Ritual' }, { title: 'b', brand: 'Nowhere' }] } });
    assert.equal(ok.status, 200);
    assert.equal(ok.body.summary.created, 2);
    assert.equal(ok.body.summary.needs_brand, 1);
    const mixed = await call('/api/tasks/bulk', { method: 'POST', json: [{ title: 'c', brand: 'Ritual' }, { brand: 'Ritual' }] });
    assert.equal(mixed.status, 207);
    const allBad = await call('/api/tasks/bulk', { method: 'POST', json: [{ brand: 'Ritual' }] });
    assert.equal(allBad.status, 400);
    assert.equal((await call('/api/tasks/bulk', { method: 'POST', json: { nope: true } })).status, 400);
  });
});

test('HTTP: a bulk POST is pushed to live clients over server-sent events', async () => {
  await withServer(async ({ url, call }) => {
    const ctl = new AbortController();
    const stream = await fetch(`${url}/api/events`, { signal: ctl.signal });
    assert.equal(stream.headers.get('content-type'), 'text/event-stream; charset=utf-8');
    const reader = stream.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const until = async (needle: RegExp) => {
      const deadline = Date.now() + 3000;
      while (!needle.test(buffer)) {
        if (Date.now() > deadline) throw new Error(`timed out waiting for ${needle}; got ${JSON.stringify(buffer)}`);
        const { value, done } = await Promise.race([reader.read(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('read timeout')), 3000))]);
        if (done) throw new Error('stream closed');
        buffer += decoder.decode(value, { stream: true });
      }
    };
    await until(/event: hello/);
    assert.ok(!/event: change/.test(buffer));
    await call('/api/tasks/bulk', { method: 'POST', json: [{ title: 'pushed', brand: 'Hint' }] });
    await until(/event: change\ndata: \{"version":\d+,"kinds":\["tasks"\]\}/);
    ctl.abort();
  });
});

test('HTTP: CSV export honours filters and sends a download header', async () => {
  await withServer(async ({ call }) => {
    await call('/api/tasks/bulk', { method: 'POST', json: [{ title: '=cmd|calc', brand: 'Ritual' }, { title: 'plain', brand: 'Hint' }] });
    const r = await call('/api/tasks.csv?brand=ritual');
    assert.equal(r.status, 200);
    assert.match(r.res.headers.get('content-type') ?? '', /text\/csv/);
    assert.match(r.res.headers.get('content-disposition') ?? '', /attachment/);
    assert.match(r.body, /'=cmd\|calc/);
    assert.ok(!r.body.includes('plain'));
  });
});

test('HTTP: oversize bodies are rejected', async () => {
  await withServer(async ({ url }) => {
    const res = await fetch(`${url}/api/tasks`, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ title: 'x', notes: 'a'.repeat(2_100_000) }) });
    assert.equal(res.status, 413);
  });
});
