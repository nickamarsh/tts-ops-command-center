(() => {
  'use strict';
  const TOKEN = document.querySelector('meta[name="api-token"]').content;
  const TZ = 'America/New_York';
  const STATUSES = ['To-Do', 'Pending', 'Complete'];
  const PRIORITIES = ['High', 'Med', 'Low'];
  const PRANK = { High: 0, Med: 1, Low: 2 };
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = u => (/^https?:\/\//i.test(u || '') ? u : '');
  const slug = s => s.toLowerCase().replace(/[^a-z]/g, '');

  // ---- dates (everything is America/New_York, matching the server) ----
  const etDate = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  const etTime = iso => new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) + ' ET';
  const clock = () => new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(new Date()) + ' ET';
  const dayDiff = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);

  // ---- preferences (survive reloads) and state ----
  const PREF_KEY = 'tts-tracker-prefs';
  const prefs = Object.assign({ view: 'all', groupBy: 'brand', includePaused: false, showArchived: false, doneOpen: false, collapsed: {}, collapsedInit: {}, lastBrand: '' },
    (() => { try { return JSON.parse(localStorage.getItem(PREF_KEY) || '{}'); } catch { return {}; } })());
  const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* storage blocked */ } };

  const state = {
    tasks: [], initiatives: [], brands: [], summary: null, today: etDate(),
    filters: { brand: '', status: '', priority: '', source: '', q: '', due: '', needsBrand: false },
    expanded: new Set(), addingTo: null, editing: false, stale: false, showAllDone: false, knownSources: new Set(),
  };

  // ---- API ----
  async function api(path, { method = 'GET', body } = {}) {
    const headers = method === 'GET' ? {} : { Authorization: 'Bearer ' + TOKEN, 'Content-Type': 'application/json' };
    const res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || res.statusText || 'Request failed');
    return data;
  }
  function taskParams(extra = {}) {
    const f = state.filters, p = new URLSearchParams();
    if (prefs.view === 'today' || prefs.view === 'archived') p.set('view', prefs.view);
    if (f.brand) p.set('brand', f.brand);
    if (f.status) p.set('status', f.status);
    if (f.priority) p.set('priority', f.priority);
    if (f.source) p.set('source', f.source);
    if (f.q.trim()) p.set('q', f.q.trim());
    if (f.due) p.set('due', f.due);
    if (f.needsBrand) p.set('needs_brand', '1');
    for (const [k, v] of Object.entries(extra)) p.set(k, v);
    return p;
  }

  // ---- loading + live refresh ----
  let loadSeq = 0, refreshTimer = null, lastSig = '';
  const scheduleRefresh = (delay = 60) => { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => refresh(), delay); };
  async function refresh({ force = false } = {}) {
    if (state.editing) { state.stale = true; return; }
    const seq = ++loadSeq;
    try {
      const [t, b, s, i] = await Promise.all([
        api('/api/tasks?' + taskParams()),
        api('/api/brands'),
        api('/api/summary?include_paused=' + (prefs.includePaused ? 1 : 0)),
        api('/api/tasks?type=initiative'),
      ]);
      if (seq !== loadSeq) return;
      state.tasks = t.tasks; state.brands = b.brands; state.summary = s; state.initiatives = i.tasks; state.today = s.today;
      for (const task of t.tasks) if (task.source_kind === 'slack') state.knownSources.add(task.source);
      $('#live-text').textContent = 'Live · ' + clock();
      setLive(true);
      const sig = JSON.stringify([t.tasks, b.brands, s, i.tasks.map(x => x.id + x.title)]);
      if (force || sig !== lastSig) { lastSig = sig; render(); }
    } catch (err) {
      if (seq === loadSeq) setLive(false, err.message);
    }
  }
  function setLive(on, msg) {
    const el = $('#live');
    el.classList.toggle('on', on); el.classList.toggle('off', !on);
    if (!on) $('#live-text').textContent = 'Offline · retrying' + (msg ? ' (' + msg + ')' : '');
  }
  function connectEvents() {
    const es = new EventSource('/api/events');
    es.addEventListener('hello', () => scheduleRefresh(0));
    es.addEventListener('change', () => scheduleRefresh());
    es.onerror = () => setLive(false);
  }
  // Fallback: a 30 second poll, plus a refresh whenever the tab comes back into view.
  setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });

  // ---- feedback ----
  let savedTimer;
  function flashSaved(text = 'Saved') {
    const el = $('#saved');
    el.textContent = text + ' \u2713'; el.classList.add('show');
    clearTimeout(savedTimer); savedTimer = setTimeout(() => el.classList.remove('show'), 1400);
  }
  function toast(message, kind = '') {
    const el = document.createElement('div');
    el.className = 'toast ' + kind; el.textContent = message;
    $('#toasts').append(el);
    setTimeout(() => el.remove(), kind === 'error' ? 6000 : 3500);
  }

  // ---- brand helpers ----
  const brandById = id => state.brands.find(b => b.id === id);
  const brandLabel = b => b.name + (b.status === 'paused' ? ' \u2014 Paused' : b.status === 'churned' ? ' \u2014 Churned' : '');
  function brandOptions({ selected = '', includeChurned = false, keepSelected = false, placeholder = '' } = {}) {
    const rank = { active: 0, paused: 1, churned: 2 };
    const list = state.brands.filter(b => b.status !== 'churned' || includeChurned || (keepSelected && b.id === selected))
      .sort((a, b) => rank[a.status] - rank[b.status] || a.sort_order - b.sort_order);
    return (placeholder ? `<option value="" ${selected ? '' : 'selected'} disabled>${esc(placeholder)}</option>` : '')
      + list.map(b => `<option value="${esc(b.id)}" class="${b.status === 'active' ? '' : b.status === 'paused' ? 'paused' : 'archived'}" ${b.id === selected ? 'selected' : ''}>${esc(brandLabel(b))}</option>`).join('');
  }

  // ---- sorting / grouping ----
  const byPriority = (a, b) => PRANK[a.priority] - PRANK[b.priority] || (a.due || '9999').localeCompare(b.due || '9999') || a.id - b.id;
  const byDue = (a, b) => (a.due || '9999').localeCompare(b.due || '9999') || PRANK[a.priority] - PRANK[b.priority] || a.id - b.id;
  const DUE_BUCKETS = [['overdue', 'Overdue'], ['today', 'Due today'], ['tomorrow', 'Tomorrow'], ['week', 'Next 7 days'], ['later', 'Later'], ['none', 'No due date']];
  function dueBucket(t) {
    if (!t.due) return 'none';
    const d = dayDiff(state.today, t.due);
    return d < 0 ? 'overdue' : d === 0 ? 'today' : d === 1 ? 'tomorrow' : d <= 8 ? 'week' : 'later';
  }

  function buildGroups(open) {
    const g = prefs.groupBy;
    if (g === 'status') return STATUSES.slice(0, 2).map(s => ({ key: s, title: s, items: open.filter(t => t.status === s), cmp: byPriority })).filter(x => x.items.length);
    if (g === 'due') return DUE_BUCKETS.map(([key, title]) => ({ key, title, items: open.filter(t => dueBucket(t) === key), cmp: byDue })).filter(x => x.items.length);
    const rank = { active: 0, paused: 1, churned: 2 };
    return [...state.brands].sort((a, b) => rank[a.status] - rank[b.status] || a.sort_order - b.sort_order)
      .map(b => ({ key: b.id, title: b.name, brand: b, items: open.filter(t => t.brand_id === b.id), cmp: byPriority })).filter(x => x.items.length);
  }

  // ---- row rendering ----
  function sourcePill(t) {
    let label = '';
    if (t.source_kind === 'slack') label = 'Slack ' + t.source.replace(/^slack:/i, '');
    else if (t.source_kind === 'dm') label = 'DM' + (/^(dm|slack:dm|slack:@)[:\s]*(.+)$/i.exec(t.source)?.[2] ? ' \u00b7 ' + /^(dm|slack:dm|slack:@)[:\s]*(.+)$/i.exec(t.source)[2] : '');
    else if (t.source_kind === 'other') label = t.source === 'other' ? 'Other' : t.source;
    const url = safeUrl(t.source_link);
    if (!label && !url) return '';
    if (url) return `<a class="pill" href="${esc(url)}" target="_blank" rel="noopener noreferrer" title="Open the source message">${esc(label || 'Source')} \u2197</a>`;
    return `<span class="pill" title="Source: ${esc(t.source)}">${esc(label)}</span>`;
  }

  function rowHTML(t, ctx) {
    const done = t.status === 'Complete';
    const isInit = t.type === 'initiative';
    const kids = ctx.kids.get(t.id) || [];
    const expanded = state.expanded.has(t.id);
    const collapsedKids = prefs.collapsedInit[t.id];
    const cls = ['row', 'p-' + t.priority.toLowerCase(), done ? 'is-done' : '', t.brand_status === 'paused' ? 'is-paused-brand' : ''].join(' ');

    let duePill = '';
    if (!done && t.due) {
      const d = dayDiff(state.today, t.due);
      if (d < 0) duePill = `<span class="pill late">Overdue ${-d}d</span>`;
      else if (d === 0) duePill = '<span class="pill today">Due today</span>';
    }
    const brandPill = prefs.groupBy !== 'brand' ? `<span class="pill brand">${esc(t.brand)}</span>${t.brand_status === 'paused' ? '<span class="tag paused">Paused</span>' : ''}` : '';
    const needs = t.needs_brand ? `<span class="tag warn" title="${esc(t.brand_hint ? 'Sent as \u201c' + t.brand_hint + '\u201d, which is not an active brand' : 'No brand was sent')}">needs brand</span>` : '';
    const parent = t.initiative_id && !ctx.nested ? `<span class="pill init" title="Initiative">\u21b3 ${esc(t.initiative_title)}</span>` : '';
    const progress = isInit
      ? `<span class="pill" title="${t.progress.done} of ${t.progress.total} tasks complete"><progress value="${t.progress.done}" max="${Math.max(1, t.progress.total)}"></progress> ${t.progress.done}/${t.progress.total}</span><button type="button" class="pill action" data-act="add-sub">+ task</button>` : '';
    const wait = t.status === 'Pending'
      ? `<label class="wait">Waiting on <input type="text" data-field="waiting_on" data-fk="${t.id}:waiting_on" value="${esc(t.waiting_on)}" maxlength="200" placeholder="who or what?" aria-label="Waiting on"></label>`
        + (t.age_days !== null ? `<span class="pill age ${t.age_days >= 7 ? 'old' : ''}" title="Pending since ${esc(etTime(t.pending_since))}">${t.age_days}d pending</span>` : '') : '';
    const notes = t.notes ? `<div class="notes" data-act="edit-notes" tabindex="0" role="button" title="Click to edit notes">${esc(t.notes)}</div>` : '';
    const addNote = t.notes ? '' : '<button type="button" class="add-note" data-act="edit-notes">+ note</button>';
    const meta = [brandPill, needs, parent, progress, duePill, sourcePill(t), wait].filter(Boolean).join('');

    const caret = isInit ? `<button type="button" class="caret-btn" data-act="toggle-init" aria-expanded="${!collapsedKids}" aria-label="Show or hide linked tasks" title="Show or hide linked tasks">\u25be</button>` : '';
    const typeTag = isInit ? '<span class="tag initiative">Initiative</span>' : '';
    const fk = f => `data-field="${f}" data-fk="${t.id}:${f}"`;
    let html = `<div class="item" data-id="${t.id}"><div class="${cls}" data-id="${t.id}">
      <div class="main">
        <div class="line1">${caret}${typeTag}<span class="title" data-act="edit-title" tabindex="0" role="button" title="Click to edit">${esc(t.title)}</span>${addNote}</div>
        ${notes}
        ${meta ? `<div class="meta">${meta}</div>` : ''}
      </div>
      <select ${fk('status')} class="st-${slug(t.status)}" aria-label="Status: ${esc(t.title)}">${STATUSES.map(s => `<option ${s === t.status ? 'selected' : ''}>${s}</option>`).join('')}</select>
      <select ${fk('priority')} class="pr-${slug(t.priority)}" aria-label="Priority: ${esc(t.title)}">${PRIORITIES.map(p => `<option ${p === t.priority ? 'selected' : ''}>${p}</option>`).join('')}</select>
      <input type="date" ${fk('due')} value="${esc(t.due || '')}" class="${t.overdue ? 'overdue' : t.due ? '' : 'empty'}" aria-label="Due date: ${esc(t.title)}">
      <button type="button" class="more" data-act="details" aria-expanded="${expanded}" aria-label="Details" title="Details">\u22ef</button>
      ${expanded ? detailsHTML(t) : ''}
    </div>`;
    if (state.addingTo === t.id) html += `<form class="mini-add" data-initiative="${t.id}"><input type="text" maxlength="300" placeholder="New task in \u201c${esc(t.title)}\u201d \u2014 Enter to add, Esc to close" aria-label="New task in this initiative"></form>`;
    if (kids.length && !collapsedKids) html += `<div class="children">${kids.map(k => rowHTML(k, { kids: ctx.kids, nested: true })).join('')}</div>`;
    return html + '</div>';
  }

  function detailsHTML(t) {
    const inits = state.initiatives.filter(i => i.id !== t.id);
    const initSelect = t.type === 'task'
      ? `<label>Initiative<select data-field="initiative_id" data-fk="${t.id}:initiative_id"><option value="">None</option>${inits.map(i => `<option value="${i.id}" ${i.id === t.initiative_id ? 'selected' : ''}>${esc(i.title)} (${esc(i.brand)})</option>`).join('')}</select></label>` : '<span></span>';
    const url = safeUrl(t.source_link);
    return `<div class="details">
      <label>Brand<select data-field="brand" data-fk="${t.id}:brand">${brandOptions({ selected: t.needs_brand ? '' : t.brand_id, keepSelected: true, placeholder: t.needs_brand ? '\u2014 choose a brand \u2014' : '' })}</select></label>
      ${initSelect}
      <label>Waiting on<input type="text" data-field="waiting_on" data-fk="${t.id}:waiting_on_d" value="${esc(t.waiting_on)}" maxlength="200" placeholder="${t.status === 'Pending' ? 'who or what?' : 'only shown while Pending'}"></label>
      <div class="facts">
        <span>#${t.id}</span><span>Created ${esc(etTime(t.created_at))}</span><span>Updated ${esc(etTime(t.updated_at))}</span>
        <span>Source: ${esc(t.source)}${url ? ` \u00b7 <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">open link \u2197</a>` : ''}</span>
        ${t.needs_brand ? `<span class="tag warn">Sent as \u201c${esc(t.brand_hint || 'no brand')}\u201d \u2014 pick a brand</span>` : ''}
        <span class="grow"></span>
        <button type="button" class="btn danger" data-act="delete">Delete</button>
      </div></div>`;
  }

  function itemsHTML(items, cmp) {
    const ids = new Set(items.map(t => t.id));
    const kids = new Map(), top = [];
    for (const t of items) {
      if (t.type === 'task' && t.initiative_id && ids.has(t.initiative_id)) { if (!kids.has(t.initiative_id)) kids.set(t.initiative_id, []); kids.get(t.initiative_id).push(t); }
      else top.push(t);
    }
    top.sort(cmp); for (const list of kids.values()) list.sort(cmp);
    return top.map(t => rowHTML(t, { kids, nested: false })).join('');
  }

  function groupHTML(g) {
    const k = prefs.groupBy + ':' + g.key;
    const collapsed = !!prefs.collapsed[k];
    const status = g.brand?.status;
    const tag = status === 'paused' ? '<span class="tag paused">Paused</span>' : status === 'churned' ? '<span class="tag paused">Archived</span>' : '';
    return `<section class="group ${collapsed ? 'collapsed' : ''} ${status ? 'is-' + status : ''}" data-key="${esc(k)}">
      <h2><button type="button" class="gh" data-act="toggle-group" aria-expanded="${!collapsed}"><span class="caret">\u25be</span><span class="gname">${esc(g.title)}</span>${tag}<span class="count">${g.items.length}</span></button></h2>
      <div class="rows">${itemsHTML(g.items, g.cmp)}</div></section>`;
  }

  function doneHTML(done) {
    if (!done.length) return '';
    done.sort((a, b) => (b.completed_at || b.updated_at).localeCompare(a.completed_at || a.updated_at));
    const open = prefs.doneOpen || state.filters.q.trim() || state.filters.status === 'Complete';
    const shown = state.showAllDone ? done : done.slice(0, 100);
    return `<section class="group done ${open ? '' : 'collapsed'}">
      <h2><button type="button" class="gh" data-act="toggle-done" aria-expanded="${!!open}"><span class="caret">\u25be</span><span class="gname">Done</span><span class="count">${done.length}</span></button></h2>
      <div class="rows">${shown.map(t => rowHTML(t, { kids: new Map(), nested: false })).join('')}
      ${shown.length < done.length ? `<button type="button" class="more-done" data-act="show-all-done">Show all ${done.length}</button>` : ''}</div></section>`;
  }

  // ---- full render ----
  function render() {
    const focusKey = document.activeElement?.dataset?.fk;
    renderKpis(); renderControls(); renderChips();
    const open = state.tasks.filter(t => t.status !== 'Complete');
    const done = state.tasks.filter(t => t.status === 'Complete');
    let html = buildGroups(open).map(groupHTML).join('') + doneHTML(done);
    if (!html) {
      const filtered = Object.values(state.filters).some(Boolean) || prefs.view === 'today';
      html = `<div class="empty"><strong>${prefs.view === 'today' ? 'Nothing due today, nothing overdue, nothing High priority.' : filtered ? 'No tasks match these filters.' : prefs.view === 'archived' ? 'No archived tasks.' : 'No tasks yet.'}</strong>${filtered ? 'Clear a filter or switch views.' : 'Type a title in the bar above and press Enter.'}</div>`;
    }
    $('#list').innerHTML = html;
    if (focusKey) $(`[data-fk="${CSS.escape(focusKey)}"]`)?.focus();
    if (state.addingTo) $('.mini-add input')?.focus();
    if (state.pendingFocus) { $(`[data-fk="${state.pendingFocus}"]`)?.focus(); state.pendingFocus = null; }
  }

  function renderKpis() {
    const s = state.summary; if (!s) return;
    const f = state.filters;
    const tiles = [
      ['todo', 'To-Do', 't-todo', f.status === 'To-Do'],
      ['pending', 'Pending', 't-pending', f.status === 'Pending'],
      ['completed_today', 'Completed today', 't-done', f.status === 'Complete'],
      ['overdue', 'Overdue', 't-overdue' + (s.overdue ? ' hot' : ''), f.due === 'overdue'],
      ['high_open', 'High priority open', 't-high' + (s.high_open ? ' hot' : ''), f.priority === 'High'],
    ];
    $('#kpis').innerHTML = tiles.map(([k, label, cls, on]) => `<button type="button" class="tile ${cls}" data-kpi="${k}" aria-pressed="${on}" title="Click to filter the list"><span class="n">${s[k]}</span><span class="l">${label}</span></button>`).join('');
    $('#kpi-scope').textContent = (s.include_paused ? 'Active + paused brands' : 'Active brands only') + ' \u00b7 tasks only (initiatives show progress) \u00b7 ' + s.today + ' ET';
  }

  let controlsSig = '';
  function renderControls() {
    $('#opt-paused').checked = prefs.includePaused;
    $('#opt-archived').checked = prefs.showArchived;
    $('#tab-archived').hidden = !prefs.showArchived;
    for (const b of document.querySelectorAll('#views button')) b.setAttribute('aria-selected', String(b.dataset.view === prefs.view));
    for (const b of document.querySelectorAll('#groupby button')) b.setAttribute('aria-checked', String(b.dataset.group === prefs.groupBy));

    const sources = [...state.knownSources].sort();
    if (state.filters.source && !['slack', 'dm', 'manual', 'other'].includes(state.filters.source)) sources.includes(state.filters.source) || sources.push(state.filters.source);
    const fb = brandById(state.filters.brand);
    if (state.filters.brand && (!fb || (fb.status === 'churned' && !prefs.showArchived))) state.filters.brand = '';
    const sig = JSON.stringify([state.brands.map(b => [b.id, b.name, b.status]), prefs.showArchived, sources]);
    if (sig !== controlsSig) {
      controlsSig = sig;
      const qaBrand = $('#qa-brand'), keep = qaBrand.value || prefs.lastBrand;
      const firstActive = state.brands.find(b => b.status === 'active');
      qaBrand.innerHTML = brandOptions({ selected: keep });
      if (!qaBrand.value && firstActive) qaBrand.value = firstActive.id;
      $('#f-brand').innerHTML = '<option value="">All brands</option>' + brandOptions({ selected: state.filters.brand, includeChurned: prefs.showArchived });
      $('#f-source').innerHTML = '<option value="">All sources</option><option value="slack">Slack (any channel)</option><option value="dm">DM</option><option value="manual">Manual</option><option value="other">Other</option>'
        + (sources.length ? `<optgroup label="Slack channels">${sources.map(s => `<option value="${esc(s)}">${esc(s.replace(/^slack:/i, ''))}</option>`).join('')}</optgroup>` : '');
    }
    $('#f-brand').value = state.filters.brand;
    $('#f-status').value = state.filters.status;
    $('#f-priority').value = state.filters.priority;
    $('#f-source').value = state.filters.source;
  }

  function renderChips() {
    const f = state.filters, chips = [];
    if (f.due === 'overdue') chips.push(['due', 'Overdue only']);
    if (state.summary?.needs_brand || f.needsBrand) chips.push(['needsBrand', `\u26a0 ${state.summary?.needs_brand ?? 0} need a brand`, true]);
    if (Object.values(f).some(Boolean)) chips.push(['clear', 'Clear filters']);
    $('#chips').innerHTML = chips.map(([k, label, warn]) => `<button type="button" class="chip-btn ${warn ? 'warn' : ''}" data-chip="${k}" ${k === 'needsBrand' ? `aria-pressed="${f.needsBrand}"` : ''}>${esc(label)}${k === 'due' || (k === 'needsBrand' && f.needsBrand) ? ' \u2715' : ''}</button>`).join('');
  }

  // ---- mutations ----
  const find = id => state.tasks.find(t => t.id === id) || state.initiatives.find(t => t.id === id);
  function applyLocal(t, patch) {
    Object.assign(t, patch);
    if ('status' in patch) {
      const now = new Date().toISOString();
      t.age_days = patch.status === 'Pending' ? 0 : null;
      t.pending_since = patch.status === 'Pending' ? now : null;
      t.completed_at = patch.status === 'Complete' ? now : null;
    }
    t.overdue = t.status !== 'Complete' && !!t.due && t.due < state.today;
    lastSig = '';
  }
  async function patchTask(id, patch, { optimistic = true, label = 'Saved' } = {}) {
    const t = find(id);
    if (t && optimistic) {
      const local = { ...patch };
      if ('due' in local) local.due = local.due || null;
      if ('initiative_id' in local || 'brand' in local) { /* needs server data */ } else { applyLocal(t, local); render(); }
    }
    try {
      const { task } = await api('/api/tasks/' + id, { method: 'PATCH', body: patch });
      const i = state.tasks.findIndex(x => x.id === id); if (i >= 0) state.tasks[i] = task;
      flashSaved(label);
      scheduleRefresh(0);
    } catch (err) {
      toast(err.message, 'error');
      refresh({ force: true });
    }
  }

  async function addTask(body) {
    const { id, task } = await api('/api/tasks', { method: 'POST', body });
    flashSaved('Added');
    await refresh({ force: true });
    if (id && !state.tasks.some(t => t.id === id)) toast(`Added \u201c${task.title}\u201d to ${task.brand}. It is hidden by the current view or filters.`);
    return task;
  }

  // ---- inline editing (title + notes) ----
  function startEdit(kind, row) {
    const id = Number(row.dataset.id), t = find(id);
    const target = row.querySelector(kind === 'title' ? '.title' : '.notes, .add-note');
    if (!t || !target || state.editing) return;
    const wasAddNote = target.classList.contains('add-note');
    const field = kind === 'title' ? 'title' : 'notes';
    const input = document.createElement(kind === 'title' ? 'input' : 'textarea');
    input.className = 'inline-edit'; input.value = t[field]; input.maxLength = kind === 'title' ? 300 : 20000;
    input.setAttribute('aria-label', kind === 'title' ? 'Edit title' : 'Edit notes (Ctrl+Enter to save, Esc to cancel)');
    if (wasAddNote) { target.remove(); row.querySelector('.line1').after(input); } else target.replaceWith(input);
    state.editing = true;
    const grow = () => { if (kind === 'notes') { input.style.height = 'auto'; input.style.height = Math.min(320, Math.max(54, input.scrollHeight + 2)) + 'px'; } };
    input.addEventListener('input', grow);
    input.focus(); grow(); if (kind === 'title') input.select();
    let finished = false;
    const finish = async commit => {
      if (finished) return; finished = true; state.editing = false;
      const value = input.value.trim();
      if (commit && value !== t[field] && !(kind === 'title' && !value)) await patchTask(id, { [field]: value });
      else { lastSig = ''; render(); }
      if (state.stale) { state.stale = false; refresh(); }
    };
    input.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      else if (e.key === 'Enter' && (kind === 'title' || e.ctrlKey || e.metaKey)) { e.preventDefault(); finish(true); }
    });
    input.addEventListener('blur', () => finish(true));
  }

  // ---- events: list ----
  const list = $('#list');
  list.addEventListener('click', async e => {
    const actEl = e.target.closest('[data-act]');
    if (!actEl) return;
    const row = actEl.closest('.row');
    const id = row ? Number(row.dataset.id) : null;
    switch (actEl.dataset.act) {
      case 'edit-title': startEdit('title', row); break;
      case 'edit-notes': startEdit('notes', row); break;
      case 'details': state.expanded.has(id) ? state.expanded.delete(id) : state.expanded.add(id); lastSig = ''; render(); break;
      case 'toggle-init': prefs.collapsedInit[id] = !prefs.collapsedInit[id]; savePrefs(); render(); break;
      case 'add-sub': state.addingTo = state.addingTo === id ? null : id; render(); break;
      case 'toggle-group': { const k = actEl.closest('.group').dataset.key; prefs.collapsed[k] = !prefs.collapsed[k]; savePrefs(); render(); break; }
      case 'toggle-done': prefs.doneOpen = !prefs.doneOpen; savePrefs(); render(); break;
      case 'show-all-done': state.showAllDone = true; render(); break;
      case 'delete': {
        const t = find(id);
        if (!t || !confirm(`Delete \u201c${t.title}\u201d?${t.type === 'initiative' ? ' Its tasks stay, but are unlinked.' : ''}\nA source link that is sent again will not bring it back.`)) break;
        try { await api('/api/tasks/' + id, { method: 'DELETE' }); state.expanded.delete(id); flashSaved('Deleted'); await refresh({ force: true }); }
        catch (err) { toast(err.message, 'error'); }
        break;
      }
    }
  });
  list.addEventListener('keydown', e => {
    const el = e.target.closest?.('[data-act="edit-title"], [data-act="edit-notes"]');
    if (el && (e.key === 'Enter' || e.key === 'F2')) { e.preventDefault(); startEdit(el.dataset.act === 'edit-title' ? 'title' : 'notes', el.closest('.row')); }
    if (e.key === 'Escape' && e.target.closest('.mini-add')) { state.addingTo = null; render(); }
  });
  list.addEventListener('change', e => {
    const el = e.target.closest('[data-field]');
    const row = el?.closest('.row');
    if (!el || !row) return;
    const id = Number(row.dataset.id), field = el.dataset.field;
    let value = el.value;
    if (field === 'initiative_id') value = value ? Number(value) : null;
    if (field === 'due') value = value || null;
    if (field === 'brand' && !value) return;
    const patch = { [field]: value };
    patchTask(id, patch, { optimistic: field !== 'brand' && field !== 'initiative_id' });
    if (field === 'status' && value === 'Pending' && !find(id)?.waiting_on) state.pendingFocus = id + ':waiting_on';
  });
  list.addEventListener('submit', async e => {
    const form = e.target.closest('.mini-add');
    if (!form) return;
    e.preventDefault();
    const input = form.querySelector('input'), title = input.value.trim();
    const init = find(Number(form.dataset.initiative));
    if (!title || !init) return;
    try { await addTask({ title, brand: init.brand_id, initiative_id: init.id, source: 'manual' }); state.addingTo = init.id; render(); }
    catch (err) { toast(err.message, 'error'); }
  });

  // ---- events: chrome ----
  $('#kpis').addEventListener('click', e => {
    const k = e.target.closest('[data-kpi]')?.dataset.kpi; if (!k) return;
    const f = state.filters, toggle = (key, v) => { f[key] = f[key] === v ? '' : v; };
    if (k === 'todo') toggle('status', 'To-Do'); else if (k === 'pending') toggle('status', 'Pending');
    else if (k === 'completed_today') toggle('status', 'Complete'); else if (k === 'overdue') toggle('due', 'overdue');
    else if (k === 'high_open') toggle('priority', 'High');
    scheduleRefresh(0);
  });
  $('#chips').addEventListener('click', e => {
    const k = e.target.closest('[data-chip]')?.dataset.chip; if (!k) return;
    if (k === 'due') state.filters.due = '';
    else if (k === 'needsBrand') state.filters.needsBrand = !state.filters.needsBrand;
    else { state.filters = { brand: '', status: '', priority: '', source: '', q: '', due: '', needsBrand: false }; $('#search').value = ''; }
    scheduleRefresh(0);
  });
  $('#views').addEventListener('click', e => { const v = e.target.closest('[data-view]')?.dataset.view; if (v) { prefs.view = v; savePrefs(); lastSig = ''; scheduleRefresh(0); } });
  $('#groupby').addEventListener('click', e => { const g = e.target.closest('[data-group]')?.dataset.group; if (g) { prefs.groupBy = g; savePrefs(); render(); } });
  for (const [id, key] of [['f-brand', 'brand'], ['f-status', 'status'], ['f-priority', 'priority'], ['f-source', 'source']]) {
    $('#' + id).addEventListener('change', e => { state.filters[key] = e.target.value; scheduleRefresh(0); });
  }
  let searchTimer;
  $('#search').addEventListener('input', e => { state.filters.q = e.target.value; clearTimeout(searchTimer); searchTimer = setTimeout(() => refresh(), 150); });
  $('#opt-paused').addEventListener('change', e => { prefs.includePaused = e.target.checked; savePrefs(); scheduleRefresh(0); });
  $('#opt-archived').addEventListener('change', e => {
    prefs.showArchived = e.target.checked;
    if (!prefs.showArchived && prefs.view === 'archived') prefs.view = 'all';
    savePrefs(); lastSig = ''; controlsSig = ''; scheduleRefresh(0);
  });
  $('#export-btn').addEventListener('click', () => { window.location.href = '/api/tasks.csv?' + taskParams(); });

  $('#quick-add').addEventListener('submit', async e => {
    e.preventDefault();
    const input = $('#qa-title'), title = input.value.trim(), brand = $('#qa-brand').value;
    if (!title) return;
    if (!brand) { toast('Pick a brand first.', 'error'); return; }
    try {
      prefs.lastBrand = brand; savePrefs();
      await addTask({ title, brand, type: $('#qa-type').value, source: 'manual' });
      input.value = ''; input.focus();
    } catch (err) { toast(err.message, 'error'); }
  });
  $('#qa-brand').addEventListener('change', e => { prefs.lastBrand = e.target.value; savePrefs(); });

  // ---- settings (brand status) ----
  const settings = $('#settings');
  function renderSettings() {
    const rank = { active: 0, paused: 1, churned: 2 };
    $('#brand-settings').innerHTML = [...state.brands].sort((a, b) => rank[a.status] - rank[b.status] || a.sort_order - b.sort_order).map(b => `
      <div class="brand-row is-${b.status}">
        <div><strong>${esc(b.name)}</strong>${b.is_internal ? ' <span class="tag">fallback</span>' : ''}
          <div class="sub">${[b.contacts && 'Contacts: ' + esc(b.contacts), b.slack_channels && 'Slack: ' + esc(b.slack_channels), b.notes && esc(b.notes)].filter(Boolean).join(' \u00b7 ')}</div></div>
        <select data-brand-status="${esc(b.id)}" aria-label="Status for ${esc(b.name)}" ${b.is_internal ? 'disabled title="Internal/Admin receives tasks for unknown brands, so it stays active."' : ''}>
          ${['active', 'paused', 'churned'].map(s => `<option value="${s}" ${s === b.status ? 'selected' : ''}>${s[0].toUpperCase() + s.slice(1)}</option>`).join('')}
        </select>
        <div class="num" title="Open / total tasks">${b.open_tasks} / ${b.total_tasks}</div>
      </div>`).join('');
  }
  $('#settings-btn').addEventListener('click', () => { renderSettings(); settings.showModal(); });
  $('#brand-settings').addEventListener('change', async e => {
    const el = e.target.closest('[data-brand-status]'); if (!el) return;
    try {
      const { brand } = await api('/api/brands/' + encodeURIComponent(el.dataset.brandStatus), { method: 'PATCH', body: { status: el.value } });
      flashSaved(`${brand.name}: ${brand.status}`);
      if (brand.status === 'churned' && state.filters.brand === brand.id) state.filters.brand = '';
      await refresh({ force: true }); renderSettings();
    } catch (err) { toast(err.message, 'error'); await refresh({ force: true }); renderSettings(); }
  });
  $('#help-btn').addEventListener('click', () => $('#help').showModal());
  for (const d of document.querySelectorAll('dialog')) d.addEventListener('click', e => { if (e.target === d) d.close(); });

  // ---- theme ----
  $('#theme-btn').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('tts-tracker-theme', next); } catch { /* storage blocked */ }
  });

  // ---- keyboard shortcuts ----
  document.addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = e.target.tagName, typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable;
    if (e.key === 'Escape' && typing) {
      if (e.target.id === 'search') { e.target.value = ''; state.filters.q = ''; scheduleRefresh(0); }
      if (e.target.id === 'qa-title') e.target.value = '';
      if (!e.target.classList.contains('inline-edit')) e.target.blur();
      return;
    }
    if (typing || document.querySelector('dialog[open]')) return;
    if (e.key === 'n') { e.preventDefault(); $('#qa-title').focus(); }
    else if (e.key === '/') { e.preventDefault(); $('#search').focus(); $('#search').select(); }
    else if (e.key === '?') { e.preventDefault(); $('#help').showModal(); }
  });

  // ---- go ----
  document.querySelector('#opt-paused').checked = prefs.includePaused;
  refresh({ force: true }).then(connectEvents);
})();
