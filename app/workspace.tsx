'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Activity, ArrowLeft, ArrowRight, ArrowUpRight, Bell, BookOpen, CalendarDays, ChartNoAxesCombined,
  Check, CheckSquare, ChevronDown, CircleHelp, Database, FileText, LayoutDashboard, ListChecks, Menu, Moon,
  Plus, RefreshCw, Search, Settings2, Sparkles, Sun, Target, Users, Wallet, X, type LucideIcon,
} from 'lucide-react';
import { brands, easternDate, platforms, priorities, resources, sections, shiftDate, statuses, sum, type Entry, type EntryInput, type Kind, type Sync } from '../lib/model';

import type { syncConfiguration } from '../lib/sync';

type Data = {entries:Entry[]; runs:Sync[]};
type SyncConfig = ReturnType<typeof syncConfiguration>;
type View = 'overview'|'integrations'|'resources'|Kind;
type Filters = {scope:string; days:string; product:string; priority:string; status:string};
const navigation: [View,string,LucideIcon][] = [
  ['overview','Portfolio',LayoutDashboard],['inbox','Priority inbox',Bell],['tasks','Tasks',CheckSquare],
  ['strategy','Strategy',Target],['documents','Documents',FileText],
];
const operations: [Kind,string,LucideIcon][] = [
  ['performance','Performance',ChartNoAxesCombined],['advertising','GMV Max',Activity],['affiliate','Affiliate & sampling',Users],
  ['retainers','Retainers',ListChecks],['contests','Creator contests',Target],['financials','Financials',Wallet],
  ['economics','Product economics',Database],['research','Research',Search],['meetings','Meetings',CalendarDays],
  ['communications','Communications',Bell],['goals','Goals & brand rules',Target],['products','Products & SKUs',Database],['team','Team',Users],
];
const name = (id:string) => brands.find(brand=>brand.id===id)?.name ?? 'All workspaces';
const amount = (n:number|null) => n===null ? '—' : new Intl.NumberFormat('en-US',{style:'currency',currency:'USD',maximumFractionDigits:0}).format(n);
const count = (n:number|null) => n===null ? '—' : new Intl.NumberFormat('en-US').format(n);
const shortDate = (date:string) => new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'UTC'}).format(new Date(date+'T12:00:00Z'));
const time = (date:string) => date ? new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'America/New_York'}).format(new Date(date))+' ET' : '—';
const active = (entry:Entry) => entry.status!=='Done';
const urgent = (entry:Entry) => priorities.indexOf(entry.priority as typeof priorities[number]);
const sortPriority = (a:Entry,b:Entry) => urgent(a)-urgent(b) || (a.dueDate||'9999').localeCompare(b.dueDate||'9999');

function Brand({id}:{id:string}) {
  const brand=brands.find(item=>item.id===id);
  return brand && <span className="brand-icon" style={{background:brand.color}}>{brand.initials}</span>;
}

function resolveSnapshots(entries:Entry[]) {
  const groups=new Map<string,Entry[]>();
  for (const e of entries.filter(e=>e.kind==='performance')) {
    const key=[e.brand,e.reportDate,e.product].join('|');
    groups.set(key,[...(groups.get(key)??[]),e]);
  }
  const usable:Entry[]=[];
  let conflicts=0;
  for (const group of groups.values()) {
    const preferred=group.filter(e=>e.overridden || e.mode==='Manual');
    const trusted=group.filter(e=>e.mode!=='Estimated');
    const candidates=preferred.length ? preferred.filter(e=>e.mode!=='Estimated') : trusted;
    if (!candidates.length) continue;
    if (candidates.length===1) usable.push(candidates[0]);
    else conflicts++;
  }
  return {usable,conflicts};
}

export default function Workspace({initial,syncConfig}:{initial:Data;syncConfig:SyncConfig}) {
  const [data,setData]=useState(initial);
  const [view,setView]=useState<View>('overview');
  const [filters,setFilters]=useState<Filters>({scope:'all',days:'7',product:'',priority:'',status:''});
  const [operationsOpen,setOperationsOpen]=useState(false);
  const [filterOpen,setFilterOpen]=useState(false);
  const [mobile,setMobile]=useState(false);
  const [dark,setDark]=useState(false);
  const [search,setSearch]=useState('');
  const [searchOpen,setSearchOpen]=useState(false);
  const [editor,setEditor]=useState<EntryInput|null>(null);
  const [importOpen,setImportOpen]=useState(false);
  const [mode,setMode]=useState<'Table'|'Board'|'Calendar'>('Table');
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [pending,setPending]=useState(false);
  const [today]=useState(easternDate);
  const [calendar,setCalendar]=useState(today.slice(0,7));
  const [showClosed,setShowClosed]=useState(false);
  const dialogOpen=Boolean(editor||searchOpen||importOpen);
  const start=filters.days==='month' ? today.slice(0,8)+'01' : shiftDate(today,1-Number(filters.days));
  const period=filters.days==='month' ? 'Month to date' : filters.days==='1' ? 'Today' : `Last ${filters.days} days`;
  const isSection=Object.hasOwn(sections,view);
  const kind=view as Kind;
  const change=(key:keyof Filters,value:string)=>setFilters(current=>({...current,[key]:value}));
  const scoped=data.entries.filter(e=>filters.scope==='all'||e.brand===filters.scope);
  const filtered=scoped.filter(e=>(!filters.product||e.product===filters.product)&&(!filters.priority||e.priority===filters.priority)&&(!filters.status||e.status===filters.status));
  const products=[...new Set(scoped.map(e=>e.product).filter(Boolean))].sort();
  const within=filtered.filter(e=>e.reportDate>=start&&e.reportDate<=today);
  const {usable,conflicts}=resolveSnapshots(within.filter(e=>filters.product||!e.product));
  const working=filtered.filter(e=>e.kind==='tasks'&&active(e));
  const inbox=filtered.filter(e=>e.kind==='inbox'&&(showClosed||active(e))&&(showClosed||!e.extra.snooze||String(e.extra.snooze)<=today)).sort(sortPriority);
  const priorityList=[...working,...inbox.filter(active)].sort(sortPriority).slice(0,5);
  const results=useMemo(()=>search.trim()?data.entries.filter(e=>[e.title,e.notes,e.owner,e.product,e.sourceName,name(e.brand),sections[e.kind].label,...Object.values(e.extra)].join(' ').toLowerCase().includes(search.trim().toLowerCase())).slice(0,12):[],[data.entries,search]);

  useEffect(()=>{
    setDark(localStorage.getItem('tts-theme')==='dark');
    const listener=(event:KeyboardEvent)=>{
      if ((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='k') {event.preventDefault();setSearchOpen(true);}
      if (event.key==='Escape') {setSearchOpen(false);setEditor(null);setImportOpen(false);}
    };
    window.addEventListener('keydown',listener);
    return ()=>window.removeEventListener('keydown',listener);
  },[]);

  function navigate(next:View,scope?:string) {
    setView(next);setMode('Table');setShowClosed(false);setMobile(false);setMessage('');setError('');
    if (scope) setFilters({...filters,scope,product:'',status:'',priority:''});
    window.scrollTo(0,0);
  }
  function create(selected:Kind='tasks') {
    const brand=selected==='performance'&&['all','internal'].includes(filters.scope)?'ritual':filters.scope==='all'?'internal':filters.scope;
    setError('');setEditor({kind:selected,brand,title:'',extra:{},reportDate:selected==='performance'?today:''});
  }
  function edit(entry:Entry) {setError('');setEditor(entry);}
  async function mutate(input:Record<string,unknown>,success:string) {
    setPending(true);setError('');setMessage('');
    try {
      const response=await fetch('/api/store',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
      const payload=await response.json();
      if (!response.ok) throw new Error(payload.error||'The operation failed.');
      setData(payload);
      if (input.action==='test-connection') {
        setMessage(`${input.source} connection verified. ${payload.result.records} records available.`);
      } else {
        setMessage(typeof payload.result==='number'?`${payload.result} source records updated.`:success);
      }
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The operation failed.');
      if (input.action==='import'||input.action==='retry'||input.action==='sync') {
        try {const response=await fetch('/api/store',{cache:'no-store'});if(response.ok)setData(await response.json());} catch {}
      }
      return false;
    } finally {setPending(false);}
  }
  async function reload() {
    setPending(true);setError('');setMessage('');
    try {
      const response=await fetch('/api/store',{cache:'no-store'});
      if (!response.ok) throw new Error('Could not refresh the local database.');
      setData(await response.json());setMessage('Local data refreshed.');
    } catch (cause) {setError(cause instanceof Error?cause.message:'Refresh failed.');}
    finally {setPending(false);}
  }
  const title=view==='overview' ? filters.scope==='all'?'Portfolio overview':name(filters.scope) : view==='integrations'?'Integrations':view==='resources'?'Resources':sections[kind].label;
  const lastSync=data.runs.find(r=>r.status==='Completed');
  const rows=(kind==='inbox'?inbox:filtered.filter(e=>e.kind===kind&&(!['performance','meetings','communications'].includes(kind)||!e.reportDate||e.reportDate>=start&&e.reportDate<=today)));
  const go=(kind:Kind,scope?:string)=>navigate(kind,scope);
  const navButton=([id,label,Icon]:[View,string,LucideIcon])=><button key={id} className={'nav-item '+(view===id&&(id!=='overview'||filters.scope==='all')?'selected':'')} onClick={()=>navigate(id,id==='overview'?'all':undefined)}><Icon size={17}/>{label}</button>;

  return <div className={'app '+(dark?'dark':'')}>
    <aside className={'sidebar '+(mobile?'mobile-open':'')} aria-label="Main navigation" inert={dialogOpen}>
      <button className="wordmark" onClick={()=>navigate('overview','all')}><span className="mark"><Activity size={23} strokeWidth={2.5}/></span><span><strong>TTS Ops</strong><small>Command Center</small></span></button>
      <div className="side-body">
        <div className="side-label">WORKSPACE</div>
        <nav>{navigation.map(navButton)}</nav>
        <div className="side-label brands-label">BRANDS</div>
        <nav>{brands.map(brand=><button key={brand.id} className={'nav-item brand-nav '+(view==='overview'&&filters.scope===brand.id?'selected':'')} onClick={()=>navigate('overview',brand.id)}><Brand id={brand.id}/>{brand.name}</button>)}</nav>
        <button className="nav-item side-more" onClick={()=>setOperationsOpen(!operationsOpen)} aria-expanded={operationsOpen}><Settings2 size={17}/> Operations <ChevronDown size={14} className={operationsOpen?'flipped':''}/></button>
        {operationsOpen&&<nav className="subnav">{operations.map(navButton)}</nav>}
      </div>
      <div className="side-footer">
        {navButton(['integrations','Integrations',Database])}{navButton(['resources','Resources',BookOpen])}
        <div className="environment"><span/><div><strong>Local workspace</strong><small>Private operations</small></div></div>
      </div>
    </aside>
    {mobile&&<button className="mobile-shade" aria-label="Close navigation" onClick={()=>setMobile(false)}/>}
    <div className="main" inert={dialogOpen}>
      <header className="topbar">
        <div className="crumb"><button className="icon mobile-toggle" aria-label="Open navigation" onClick={()=>setMobile(!mobile)}><Menu size={20}/></button><span>{filters.scope==='all'?'Workspace':name(filters.scope)}</span><span className="crumb-slash">/</span><strong>{view==='overview'?'Overview':title}</strong></div>
        <div className="top-actions">
          <button className="search-button" onClick={()=>setSearchOpen(true)}><Search size={16}/><span>Search workspace</span><kbd>⌘ K</kbd></button>
          <button className="icon" aria-label={dark?'Use light theme':'Use dark theme'} onClick={()=>{setDark(!dark);localStorage.setItem('tts-theme',!dark?'dark':'light');}}>{dark?<Sun size={18}/>:<Moon size={18}/>}</button>
          <button className="icon notification" aria-label="Open priority inbox" onClick={()=>navigate('inbox')}><Bell size={18}/>{inbox.length>0&&<i/>}</button>
          <span className="avatar" title="Local operator">N</span>
        </div>
      </header>
      <main className="content">
        <div className="heading">
          <div><div className="eyebrow">{view==='overview'?<><span/> {shortDate(today)} · EASTERN TIME</>:filters.scope==='all'?'WORKSPACE':name(filters.scope)}</div><h1>{title}</h1>
          <p>{view==='overview'?'Monitor shop performance and keep your operations on track.':view==='integrations'?'Review source coverage, imports, and refresh history.':view==='resources'?'Open the operating playbook, original trackers, and specialist workflows.':`Review and update ${sections[kind].label.toLowerCase()} across your workspaces.`}</p></div>
          <div className="heading-actions">
            {view==='integrations'?<button className="primary" onClick={()=>{setError('');setImportOpen(true);}}><Plus size={17}/> Import records</button>:view!=='resources'&&<><button className="secondary" aria-label="Refresh local data" title="Refresh local data" disabled={pending} onClick={reload}><RefreshCw size={16}/><span className="refresh-label">Refresh</span></button><button className="primary" onClick={()=>create(isSection?kind:'tasks')}><Plus size={17}/> {isSection?`New ${sections[kind].singular}`:'New task'}</button></>}
          </div>
        </div>
        {!editor&&!importOpen&&message&&<div className="notice" role="status"><Check size={16}/>{message}<button className="icon" aria-label="Dismiss message" onClick={()=>setMessage('')}><X size={16}/></button></div>}
        {!editor&&!importOpen&&error&&<div className="error" role="alert">{error}</div>}
        {view!=='integrations'&&view!=='resources'&&<div className="filterbar">
          <label className="select"><LayoutDashboard size={15}/><select aria-label="Workspace" value={filters.scope} onChange={e=>setFilters({...filters,scope:e.target.value,product:''})}><option value="all">All workspaces</option>{brands.map(b=><option key={b.id} value={b.id}>{b.name}</option>)}</select><ChevronDown size={13}/></label>
          <label className="select"><CalendarDays size={16}/><select aria-label="Date range" value={filters.days} onChange={e=>change('days',e.target.value)}><option value="1">Today</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="month">Month to date</option><option value="90">Last 90 days</option></select><ChevronDown size={13}/></label>
          <button className="secondary filters-button" aria-expanded={filterOpen} onClick={()=>setFilterOpen(!filterOpen)}><Settings2 size={16}/> Filters{[filters.product,filters.priority,filters.status].some(Boolean)&&<i/>}</button>
          <span className="freshness"><span className={lastSync?'ready':''}/>{lastSync?`Last import ${time(lastSync.finishedAt)}`:'Awaiting first import'}</span>
        </div>}
        {filterOpen&&view!=='integrations'&&view!=='resources'&&<div className="filter-options">
          <label>Product<select value={filters.product} onChange={e=>change('product',e.target.value)}><option value="">All products</option>{products.map(p=><option key={p}>{p}</option>)}</select></label>
          <label>Priority<select value={filters.priority} onChange={e=>change('priority',e.target.value)}><option value="">Any</option>{priorities.map(p=><option key={p}>{p}</option>)}</select></label>
          <label>Status<select value={filters.status} onChange={e=>change('status',e.target.value)}><option value="">Any</option>{statuses.map(p=><option key={p}>{p}</option>)}</select></label>
          <button className="text-action" onClick={()=>setFilters({...filters,product:'',priority:'',status:''})}>Clear filters</button>
        </div>}

        {view==='overview'&&<>
          {filters.scope!=='internal'&&<div className="metrics">
            <Metric icon={ChartNoAxesCombined} title="Shop GMV" value={amount(sum(usable,'gmv'))} note={period} theme="olive"/>
            <Metric icon={Wallet} title="GMV Max spend" value={amount(sum(usable,'spend'))} note={period} theme="sand"/>
            <Metric icon={Target} title="GMV Max ROI" value={roi(usable)} note="Attributed GMV / spend" theme="lavender"/>
            <Metric icon={Users} title="Affiliate videos" value={count(sum(usable,'videos'))} note={period} theme="rose"/>
          </div>}
          <div className="dashboard-grid">
            {filters.scope!=='internal'&&<div className="panel chart-panel">
              <div className="panel-header"><div><h2>Shop performance</h2><p>Daily GMV in USD · {shortDate(start)}–{shortDate(today)}</p></div><button className="secondary compact" onClick={()=>go('performance')}>View data <ArrowUpRight size={15}/></button></div>
              <Chart snapshots={usable} start={start} today={today}/>
              <div className="chart-foot"><span><i/> Shop GMV</span><span>{conflicts?`${conflicts} conflicting daily scopes excluded`:usable.length?`${usable.length} daily records · available coverage only`:'No reporting data for this period'}</span></div>
            </div>}
            <div className="panel priority-panel">
              <div className="panel-header"><div><h2><Sparkles size={18}/> Daily priorities</h2><p>Ranked by urgency and due date</p></div><button className="icon" aria-label="Open priority inbox" onClick={()=>go('inbox')}><ArrowUpRight size={18}/></button></div>
              {priorityList.length?<ul className="priorities">{priorityList.map(e=><li key={e.id}><button onClick={()=>edit(e)}><span className={`flag ${e.priority.toLowerCase()}`}/><span><strong>{e.title}</strong><small>{name(e.brand)}{e.dueDate?` · Due ${shortDate(e.dueDate)}`:''}</small></span><ArrowRight size={15}/></button></li>)}</ul>:<div className="priority-empty"><span className="empty-icon"><Bell size={21}/></span><strong>No open priorities</strong><p>Add a task or record an alert to start your list.</p></div>}
              <button className="priority-link" onClick={()=>go('inbox')}>Open priority inbox <ArrowRight size={16}/></button>
            </div>
          </div>
          <div className="panel portfolio-panel">
            <div className="panel-header"><div><h2>{filters.scope==='all'?'Brand workspaces':'Workspace activity'}</h2><p>{filters.scope==='all'?'Performance coverage and work in progress':'Open work and reporting coverage'}</p></div><button className="secondary compact" onClick={()=>go('tasks')}>View tasks <ArrowRight size={15}/></button></div>
            <div className="table-scroll"><table><thead><tr><th>Workspace</th><th>Shop GMV</th><th>Samples shipped</th><th>Open tasks</th><th>Data coverage</th><th aria-label="Open workspace"/></tr></thead><tbody>
              {brands.filter(b=>filters.scope==='all'||b.id===filters.scope).map(b=>{
                const snapshots=usable.filter(e=>e.brand===b.id);
                const tasks=working.filter(e=>e.brand===b.id);
                return <tr key={b.id}><td><button className="brand-cell" onClick={()=>navigate('overview',b.id)}><Brand id={b.id}/>{b.name}</button></td><td>{amount(sum(snapshots,'gmv'))}</td><td>{count(sum(snapshots,'shipped'))}</td><td>{tasks.length}{tasks.some(e=>e.dueDate&&e.dueDate<today)&&<span className="overdue"> overdue</span>}</td><td><span className={'pill '+(snapshots.length?'good':'')}>{b.id==='internal'?'Internal':snapshots.length?`${snapshots.length} daily records`:'No records'}</span></td><td><button className="icon" aria-label={`Open ${b.name} workspace`} onClick={()=>navigate('overview',b.id)}><ArrowUpRight size={16}/></button></td></tr>;
              })}
            </tbody></table></div>
          </div>
          {filters.scope!=='all'&&<div className="section-links">{operations.map(([id,label,Icon])=><button className="secondary" key={id} onClick={()=>go(id)}><Icon size={16}/>{label}<ArrowUpRight size={14}/></button>)}</div>}
          <div className="overview-details">
            <OverviewList title="Open initiatives" icon={Target} items={filtered.filter(e=>e.kind==='strategy'&&active(e))} open={edit} all={()=>go('strategy')}/>
            <OverviewList title="Upcoming calls" icon={CalendarDays} items={filtered.filter(e=>e.kind==='meetings'&&active(e)&&(e.dueDate||e.reportDate)>=today).sort((a,b)=>(a.dueDate||a.reportDate).localeCompare(b.dueDate||b.reportDate))} open={edit} all={()=>go('meetings')}/>
            <OverviewList title="Client requests & decisions" icon={Bell} items={filtered.filter(e=>e.kind==='communications'&&active(e))} open={edit} all={()=>go('communications')}/>
          </div>
          {filters.scope!=='internal'&&<ProgressCard entries={filtered} snapshots={usable} start={start} today={today}/>}
        </>}

        {view==='financials'&&<FinancialSummary entries={filtered} today={today}/>}
        {isSection&&<div className="panel entries-panel">
          <div className="panel-header"><div><h2>{sections[kind].label}</h2><p>{rows.length} {rows.length===1?'record':'records'}</p></div>
          {kind==='tasks'&&<div className="segmented">{(['Table','Board','Calendar'] as const).map(value=><button key={value} className={mode===value?'current':''} onClick={()=>setMode(value)}>{value}</button>)}</div>}
          {kind==='inbox'&&<button className="secondary compact" onClick={()=>setShowClosed(!showClosed)}>{showClosed?'Show active':'Include closed & snoozed'}</button>}
          </div>
          {!rows.length&&mode!=='Calendar'?<div className="empty-state"><span className="empty-icon"><FileText size={23}/></span><h3>No matching records</h3><p>Create a {sections[kind].singular} or change the filters.</p><button className="secondary" onClick={()=>create(kind)}><Plus size={16}/> New {sections[kind].singular}</button></div>:
            mode==='Board'?<div className="board">{statuses.map(status=><section key={status}><h3>{status} <small>{rows.filter(e=>e.status===status).length}</small></h3>{rows.filter(e=>e.status===status).map(e=><div className="board-card" key={e.id}><button onClick={()=>edit(e)}><strong>{e.title}</strong><span>{name(e.brand)} · {e.priority}</span></button><select aria-label={`Status for ${e.title}`} value={e.status} disabled={pending} onChange={event=>mutate({action:'save',entry:{...e,status:event.target.value}},'Task updated.').catch(()=>{})}>{statuses.map(s=><option key={s}>{s}</option>)}</select></div>)}</section>)}</div>:
            mode==='Calendar'?<Calendar month={calendar} setMonth={setCalendar} rows={rows} onEdit={edit}/>:
            <div className="table-scroll"><table className="records"><thead><tr><th>Title</th><th>Workspace</th><th>{kind==='performance'?'Report date':'Owner'}</th><th>{kind==='performance'?'Shop GMV':'Due date'}</th><th>Status</th><th>Source</th></tr></thead><tbody>{rows.map(e=><tr key={e.id}><td><button className="text-action record-name" onClick={()=>edit(e)}>{e.title}</button><small>{e.product||e.priority}</small></td><td><span className="brand-cell"><Brand id={e.brand}/>{name(e.brand)}</span></td><td>{kind==='performance'?(e.reportDate?shortDate(e.reportDate):'—'):(String(e.extra.assignee||e.owner)||'—')}</td><td>{kind==='performance'?amount(sum([e],'gmv')):e.dueDate?shortDate(e.dueDate):'—'}</td><td><span className={'pill '+(e.status==='Done'?'good':e.status==='Blocked'?'bad':'')}>{e.status}</span></td><td>{e.sourceUrl?<a className="source" href={e.sourceUrl} target="_blank" rel="noreferrer">{e.sourceName}<ArrowUpRight size={13}/></a>:e.sourceName}<small>{e.mode}{e.overridden?' · local override':''} · {time(e.asOf)}</small></td></tr>)}</tbody></table></div>}
        </div>}

        {view==='integrations'&&<IntegrationPanels
          runs={data.runs} config={syncConfig} pending={pending} refresh={reload}
          onProviderAction={(source,action)=>mutate({action,source},'')}
          onRetry={id=>mutate({action:'retry',id},'Import retried.')}
        />}

        {view==='resources'&&<div className="resource-grid">{resources.map(([label,url])=><a className="panel resource" key={label} href={url} target="_blank" rel="noreferrer"><span className="empty-icon"><BookOpen size={19}/></span><strong>{label}</strong><ArrowUpRight size={17}/></a>)}<Specialists scope={filters.scope}/></div>}
        <footer className="footer"><span>TTS Ops Command Center</span><button className="text-action" onClick={()=>navigate('resources')}><CircleHelp size={14}/> Resources</button></footer>
      </main>
    </div>
    {searchOpen&&<div className="overlay" onMouseDown={e=>{if(e.target===e.currentTarget)setSearchOpen(false);}}><section role="dialog" aria-modal="true" aria-label="Search workspace" className="dialog search-dialog"><div className="search-input"><Search size={20}/><input autoFocus placeholder="Search records, people, and workspaces…" value={search} onChange={e=>setSearch(e.target.value)}/><button className="icon" aria-label="Close search" onClick={()=>setSearchOpen(false)}><X size={20}/></button></div>
      {results.length?results.map(e=><button className="search-result" key={e.id} onClick={()=>{setSearchOpen(false);edit(e);}}><Brand id={e.brand}/><span><strong>{e.title}</strong><small>{name(e.brand)} · {sections[e.kind].label}</small></span><ArrowRight size={16}/></button>):<p className="search-empty">{search.trim()?'No matching records.':'Search across all local workspaces.'}</p>}</section></div>}
    {editor&&<Editor entry={editor} setEntry={setEditor} close={()=>{setEditor(null);setError('');}} entries={data.entries} error={error} pending={pending} onSave={async e=>{if(await mutate({action:'save',entry:e},'Record saved.'))setEditor(null);}} convert={async id=>{if(await mutate({action:'convert',id},'Task created from alert.'))setEditor(null);}}/>}
    {importOpen&&<ImportDialog close={()=>{setImportOpen(false);setError('');}} error={error} pending={pending} onImport={async (source,entries)=>{if(await mutate({action:'import',source,entries},'Import complete.'))setImportOpen(false);}}/>}
  </div>;
}

function roi(entries:Entry[]) {
  const matched=entries.filter(e=>typeof e.extra.spend==='number'&&typeof e.extra.attributed==='number');
  const spend=sum(matched,'spend'), gmv=sum(matched,'attributed');
  return spend!==null&&spend>0&&gmv!==null?`${(gmv/spend).toFixed(2)}×`:'—';
}

function Metric({title,value,note,icon:Icon,theme}:{title:string;value:string;note:string;icon:LucideIcon;theme:string}) {
  return <section className="panel metric"><div><span className={'metric-icon '+theme}><Icon size={17}/></span><span>{title}</span></div><strong>{value}</strong><small>{value==='—'?'Awaiting data':note}</small></section>;
}

function Chart({snapshots,start,today}:{snapshots:Entry[];start:string;today:string}) {
  const bars=snapshots.filter(e=>typeof e.extra.gmv==='number');
  const days=Math.round((Date.parse(today)-Date.parse(start))/86400000)+1;
  const values=Array.from({length:days},(_,i)=>sum(bars.filter(e=>e.reportDate===shiftDate(start,i)),'gmv'));
  const max=Math.max(0,...values.map(v=>v??0));
  const min=Math.min(0,...values.map(v=>v??0));
  const range=max-min||1;
  return <div className="chart">
    <div className="chart-plot" role="img" aria-label={bars.length?`Daily shop GMV. ${bars.length} reported records.`:'No shop GMV records in this period.'}>
      <div className="chart-grid">{[0,1,2,3,4].map(i=><div key={i}/>)}</div>
      {bars.length? <div className="bars">{values.map((value,i)=><div className="bar-slot" key={i}>{value!==null&&<span style={{height:`max(2px, ${Math.abs(value)/range*100}%)`,bottom:`${((value<0?value:0)-min)/range*100}%`}} title={`${shortDate(shiftDate(start,i))}: ${amount(value)}`}/>}</div>)}</div>:<div className="chart-empty"><ChartNoAxesCombined size={19}/><strong>No GMV records</strong><span>Add a dated performance snapshot to view trends.</span></div>}
    </div>
    <div className="chart-dates">{[...new Set([0,Math.floor((days-1)/4),Math.floor((days-1)/2),Math.floor((days-1)*3/4),days-1])].map(i=><span key={i}>{shortDate(shiftDate(start,i))}</span>)}</div>
  </div>;
}

function IntegrationPanels({runs,config,pending,refresh,onProviderAction,onRetry}:{
  runs:Sync[];
  config:SyncConfig;
  pending:boolean;
  refresh:()=>void;
  onProviderAction:(source:keyof SyncConfig,action:'sync'|'test-connection')=>void;
  onRetry:(id:string)=>void;
}) {
  return <>
    <div className="panel">
      <div className="panel-header">
        <div><h2>Data sources</h2><p>Pull from configured providers or import a source-linked JSON batch.</p></div>
        <button className="secondary compact" disabled={pending} onClick={refresh}><RefreshCw size={15}/> Refresh history</button>
      </div>
      <div className="table-scroll"><table>
        <thead><tr><th>Source</th><th>Coverage</th><th>Last successful run</th><th>State</th><th>Actions</th></tr></thead>
        <tbody>{platforms.map(([source,label])=>{
          const supported=source==='Cruva'||source==='Operations Hub';
          const configured=supported&&config[source];
          const last=runs.find(run=>run.source===source&&run.status==='Completed');
          const providerRun=runs.find(run=>run.source===source&&run.method==='Sync');
          let state=last?'Manual import':'Awaiting data';
          let style=last?'good':'';
          if (supported) {
            state=configured?'Ready to test':'Not configured';
            style='';
            if (configured&&providerRun) {
              state=providerRun.status==='Completed'?'Synced':'Sync failed';
              style=providerRun.status==='Completed'?'good':'bad';
            }
          }
          return <tr key={source}>
            <td><strong>{source}</strong></td>
            <td>{source==='Operations Hub'?'Google Sheets · Brand Rules':label}</td>
            <td>{last?time(last.finishedAt):'—'}</td>
            <td><span className={'pill '+style}>{state}</span></td>
            <td>{supported&&<div className="provider-actions">
              <button className="secondary compact" disabled={pending||!configured} onClick={()=>onProviderAction(source,'test-connection')}>Test connection</button>
              <button className="secondary compact" disabled={pending||!configured} onClick={()=>onProviderAction(source,'sync')}>Sync now</button>
            </div>}</td>
          </tr>;
        })}</tbody>
      </table></div>
    </div>
    <div className="panel history">
      <div className="panel-header"><div><h2>Sync history</h2><p>Completed and failed provider syncs and local imports</p></div></div>
      {runs.length?<div className="table-scroll"><table>
        <thead><tr><th>Source</th><th>Method</th><th>Time</th><th>Result</th><th>Records updated</th><th>Details</th></tr></thead>
        <tbody>{runs.map(run=><tr key={run.id}>
          <td>{run.source}</td><td>{run.method==='Sync'?'Provider sync':'Import'}</td><td>{time(run.startedAt)}</td>
          <td><span className={'pill '+(run.status==='Completed'?'good':'bad')}>{run.status}</span></td><td>{run.count}</td>
          <td>{run.error}{run.error&&run.method==='Import'&&<> <button className="text-action" disabled={pending} onClick={()=>onRetry(run.id)}>Retry</button></>}</td>
        </tr>)}</tbody>
      </table></div>:<div className="empty-state"><p>No syncs or imports have run.</p></div>}
    </div>
  </>;
}

function OverviewList({title,items,icon:Icon,open,all}:{title:string;items:Entry[];icon:LucideIcon;open:(e:Entry)=>void;all:()=>void}) {
  return <section className="panel overview-list"><div className="panel-header"><h2><Icon size={17}/>{title}</h2><button className="icon" aria-label={`Open ${title.toLowerCase()}`} onClick={all}><ArrowUpRight size={16}/></button></div>{items.length?<ul>{items.slice(0,4).map(e=><li key={e.id}><button className="text-action" onClick={()=>open(e)}>{e.title}</button></li>)}</ul>:<p>No open records.</p>}</section>;
}
function ProgressCard({entries,snapshots,start,today}:{entries:Entry[];snapshots:Entry[];start:string;today:string}) {
  const activeCreators=snapshots.filter(e=>typeof e.extra.creators==='number').sort((a,b)=>b.reportDate.localeCompare(a.reportDate));
  const month=today.slice(0,7);
  const isMtd=start===month+'-01';
  const approved=entries.filter(e=>e.kind==='goals'&&e.reportDate.slice(0,7)===month&&String(e.extra.basis).trim().toLowerCase()==='approved');
  const goalGroups = [...new Set(approved.map(e=>e.brand+'|'+e.product))].map(scope=>approved.filter(e=>e.brand+'|'+e.product===scope));
  const goals=goalGroups.filter(group=>group.length===1).map(group=>group[0]);
  const budget=sum(goals,'budget');
  const spend=sum(snapshots,'spend');
  const scopedBudgets=goals.filter(e=>typeof e.extra.budget==='number').map(e=>e.brand+'|'+e.product);
  const budgetSpend=sum(snapshots.filter(e=>scopedBudgets.includes(e.brand+'|'+e.product)),'spend');
  return <section className="panel overview-list progress"><div className="panel-header"><div><h2>Affiliate activity & budget</h2><p>{isMtd?'Available MTD activity and approved monthly targets.':'Available counts for the selected period. Choose month to date to compare against monthly targets.'}</p></div></div><div className="progress-grid">
    <div><small>Samples approved</small><strong>{count(sum(snapshots,'approved'))}</strong></div>
    <div><small>{isMtd?'Samples shipped / target':'Samples shipped'}</small><strong>{count(sum(snapshots,'shipped'))}{isMtd?' / '+count(sum(goals,'shipped')):''}</strong></div>
    <div><small>{isMtd?'Affiliate videos / target':'Affiliate videos'}</small><strong>{count(sum(snapshots,'videos'))}{isMtd?' / '+count(sum(goals,'videos')):''}</strong></div>
    <div><small>Active creators · latest reported day</small><strong>{count(sum(activeCreators.filter(e=>e.reportDate===activeCreators[0]?.reportDate),'creators'))}</strong></div>
    <div><small>{isMtd?'Reported spend / approved monthly budget':'GMV Max spend'}</small><strong>{!isMtd?amount(spend):budget!==null&&budget>0&&budgetSpend!==null?`${(budgetSpend/budget*100).toFixed(1)}% · ${amount(budget)} budget`:amount(budget)}</strong></div>
  </div></section>;
}

function FinancialSummary({entries,today}:{entries:Entry[];today:string}) {
  const [month,setMonth]=useState(today.slice(0,7));
  const rows=entries.filter(e=>e.kind==='financials'&&e.extra.month===month);
  return <section className="panel finance-summary"><div className="panel-header"><div><h2>Monthly financials</h2><p>Totals include only recorded values. Coverage is shown for each measure.</p></div><label>Reporting month<input type="month" value={month} onChange={e=>setMonth(e.target.value)}/></label></div>
  <div className="progress-grid">{[['planned','Planned'],['committed','Committed'],['actual','Actual'],['forecast','Forecast']].map(([key,label])=><div key={key}><small>{label}</small><strong>{amount(sum(rows,key))}</strong><small>{rows.filter(e=>typeof e.extra[key]==='number').length} of {rows.length} rows</small></div>)}</div></section>;
}

function Calendar({month,setMonth,rows,onEdit}:{month:string;setMonth:(v:string)=>void;rows:Entry[];onEdit:(e:Entry)=>void}) {
  const first=new Date(month+'-01T12:00:00Z');
  const move=(step:number)=>{const date=new Date(first);date.setUTCMonth(date.getUTCMonth()+step);setMonth(date.toISOString().slice(0,7));};
  const end=new Date(Date.UTC(first.getUTCFullYear(),first.getUTCMonth()+1,0)).getUTCDate();
  return <div className="calendar"><header><button className="icon" aria-label="Previous month" onClick={()=>move(-1)}><ArrowLeft size={17}/></button><strong>{new Intl.DateTimeFormat('en',{month:'long',year:'numeric',timeZone:'UTC'}).format(first)}</strong><button className="icon" aria-label="Next month" onClick={()=>move(1)}><ArrowRight size={17}/></button></header>
    <div className="calendar-grid">{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(day=><b key={day}>{day}</b>)}{Array.from({length:first.getUTCDay()+end},(_,i)=>{const d=i-first.getUTCDay()+1;const iso=`${month}-${String(d).padStart(2,'0')}`;return <div className="day" key={i}>{d>0&&<><small>{d}</small>{rows.filter(e=>e.dueDate===iso).map(e=><button key={e.id} onClick={()=>onEdit(e)}>{e.title}</button>)}</>}</div>;})}</div>
  </div>;
}

type Draft = EntryInput;
function Editor({entry,setEntry,close,entries,error,pending,onSave,convert}:{entry:Draft;setEntry:(e:Draft)=>void;close:()=>void;entries:Entry[];error:string;pending:boolean;onSave:(e:Draft)=>Promise<void>;convert:(id:string)=>Promise<void>}) {
  const definition=sections[entry.kind];
  const update=(key:keyof Draft,value:string)=>setEntry({...entry,[key]:value});
  const extra=(key:string,value:string|number)=>setEntry({...entry,extra:{...entry.extra,[key]:value}});
  function submit(event:FormEvent) {event.preventDefault();void onSave(entry);}
  return <div className="overlay" onMouseDown={e=>{if(e.currentTarget===e.target&&!pending)close();}}><section className="dialog editor" role="dialog" aria-modal="true" aria-label={entry.id?`Edit ${definition.singular}`:`New ${definition.singular}`}>
    <div className="dialog-header"><div><h2>{entry.id?'Edit':'New'} {definition.singular}</h2>{entry.id&&<p>{entry.sourceName} · {entry.mode} · {time(entry.asOf??'')}</p>}</div><button className="icon" aria-label="Close editor" onClick={close}><X size={20}/></button></div>
    <form onSubmit={submit}>
      <div className="form-body">
        {error&&<div className="error" role="alert">{error}</div>}
        <label>Title<input autoFocus required maxLength={300} value={entry.title} onChange={e=>update('title',e.target.value)}/></label>
        <div className="form-grid">
          <label>Workspace<select disabled={Boolean(entry.id)} value={entry.brand} onChange={e=>setEntry({...entry,brand:e.target.value,initiativeId:''})}>{brands.map(b=><option key={b.id} value={b.id} disabled={entry.kind==='performance'&&b.id==='internal'}>{b.name}</option>)}</select></label>
          <label>Status<select value={entry.status??'Open'} onChange={e=>update('status',e.target.value)}>{statuses.map(v=><option key={v}>{v}</option>)}</select></label>
          <label>Priority<select value={entry.priority??'Normal'} onChange={e=>update('priority',e.target.value)}>{priorities.map(v=><option key={v}>{v}</option>)}</select></label>
          <label>Owner<input value={entry.owner??''} onChange={e=>update('owner',e.target.value)}/></label>
          <label>Product<input value={entry.product??''} onChange={e=>update('product',e.target.value)}/></label>
          <label>Initiative<select value={entry.initiativeId??''} onChange={e=>update('initiativeId',e.target.value)}><option value="">No linked initiative</option>{entries.filter(e=>e.kind==='strategy'&&e.brand===entry.brand&&e.id!==entry.id).map(e=><option key={e.id} value={e.id}>{e.title}</option>)}</select></label>
          <label>Due date<input type="date" value={entry.dueDate??''} onChange={e=>update('dueDate',e.target.value)}/></label>
          <label>{entry.kind==='economics'?'Effective date':'Report / event date'}<input type="date" required={entry.kind==='performance'} value={entry.reportDate??''} onChange={e=>update('reportDate',e.target.value)}/></label>
          <label>Source name<input value={entry.sourceName??''} onChange={e=>update('sourceName',e.target.value)}/></label>
          <label>Source URL<input type="url" required={entry.kind==='documents'} value={entry.sourceUrl??''} onChange={e=>update('sourceUrl',e.target.value)}/></label>
          {!entry.id&&<label>Data status<select value={entry.mode??'Manual'} onChange={e=>update('mode',e.target.value)}><option>Manual</option><option>Estimated</option></select></label>}
          {definition.fields.map(f=><label key={f.key}>{f.label}{
            f.key==='dependency'?<select value={entry.extra?.dependency??''} onChange={e=>extra(f.key,e.target.value)}><option value="">No dependency</option>{entries.filter(e=>e.kind==='tasks'&&e.id!==entry.id).map(e=><option key={e.id} value={e.id}>{e.title}</option>)}</select>:
            f.key==='recurrence'?<select value={entry.extra?.recurrence??''} onChange={e=>extra(f.key,e.target.value)}><option value="">Does not repeat</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select>:
            f.key==='responsibility'?<select value={entry.extra?.responsibility??''} onChange={e=>extra(f.key,e.target.value)}><option value="">Choose responsibility</option>{['Mine','Delegated internal','Brand-side','CTC / TBAR','Recurring operations','Waiting on another person'].map(value=><option key={value}>{value}</option>)}</select>:
            f.type==='textarea'?<textarea value={entry.extra?.[f.key]??''} onChange={e=>extra(f.key,e.target.value)}/>:
            <input type={f.type??'text'} step={f.type==='number'?'any':undefined} value={entry.extra?.[f.key]??''} onChange={e=>extra(f.key,f.type==='number'&&e.target.value!==''?Number(e.target.value):e.target.value)}/>
          }</label>)}
        </div>
        <label>Notes<textarea rows={3} value={entry.notes??''} onChange={e=>update('notes',e.target.value)}/></label>
        {entry.kind==='retainers'&&typeof entry.extra?.contracted==='number'&&typeof entry.extra.accepted==='number'&&<p>Outstanding deliverables: {Math.max(0,entry.extra.contracted-entry.extra.accepted)}</p>}
        {entry.kind==='economics'&&<Economics entry={entry}/>}
      </div>
      <div className="dialog-footer">
        {entry.kind==='inbox'&&entry.id&&entry.status!=='Done'&&<>
          <button type="button" className="secondary" disabled={pending} onClick={()=>convert(entry.id!)}>Convert to task</button>
          <button type="button" className="secondary" disabled={pending} onClick={()=>onSave({...entry,status:'Done',extra:{...entry.extra,resolution:'Dismissed'}})}>Dismiss alert</button>
          <button type="button" className="secondary" disabled={pending} onClick={()=>onSave({...entry,status:'Done',extra:{...entry.extra,resolution:'Resolved'}})}>Resolve</button>
        </>}
        <button type="button" className="secondary cancel" onClick={close}>Cancel</button><button className="primary" disabled={pending} type="submit">{pending?'Saving…':'Save record'}</button>
      </div>
    </form>
  </section></div>;
}

function Economics({entry}:{entry:Draft}) {
  const e=entry.extra??{};
  const keys=['price','discount','cogs','shipping','fees','commission'];
  if (!keys.every(k=>typeof e[k]==='number')) return <p className="muted">Enter all SKU inputs to calculate contribution and break-even ROAS.</p>;
  const n=(key:string)=>Number(e[key]);
  const net=n('price')-n('discount');
  const contribution=net-n('cogs')-n('shipping')-n('fees')-n('commission');
  return <p>Contribution before advertising: <strong>{amount(contribution)}</strong> · Break-even ROAS: <strong>{net>0&&contribution>0?`${(net/contribution).toFixed(2)}×`:'Unavailable'}</strong></p>;
}

function ImportDialog({close,error,pending,onImport}:{close:()=>void;error:string;pending:boolean;onImport:(s:string,v:unknown[])=>Promise<void>}) {
  const [source,setSource]=useState('Operations Hub');
  const [json,setJson]=useState('');
  const [parseError,setParseError]=useState('');
  function submit(event:FormEvent) {
    event.preventDefault();setParseError('');
    try {
      const value=JSON.parse(json);
      if(!Array.isArray(value)) throw new Error();
      void onImport(source,value);
    } catch {setParseError('Paste a valid JSON array of records.');}
  }
  return <div className="overlay"><section className="dialog editor" role="dialog" aria-modal="true" aria-label="Import records"><div className="dialog-header"><div><h2>Import records</h2><p>Repeated source IDs update the same record. Local overrides are preserved.</p></div><button className="icon" aria-label="Close import" onClick={close}><X size={20}/></button></div>
    <form onSubmit={submit}><div className="form-body">
      {(error||parseError)&&<div className="error" role="alert">{error||parseError}</div>}
      <label>Source<select value={source} onChange={e=>setSource(e.target.value)}>{platforms.map(([p])=><option key={p}>{p}</option>)}</select></label>
      <label>JSON file<input type="file" accept="application/json,.json" onChange={async e=>{const file=e.target.files?.[0];if(!file)return;if(file.size>2_000_000){setParseError('Choose a file under 2 MB.');return;}try {setJson(await file.text());setParseError('');} catch {setParseError('Could not read the file.');}}}/></label>
      <label>Records<textarea rows={10} required value={json} onChange={e=>setJson(e.target.value)} placeholder={'[{"externalId":"source-row-key","kind":"tasks","brand":"ritual","title":"Review source","sourceUrl":"https://example.com/record","asOf":"2026-01-01T15:00:00Z"}]'}/></label>
    </div><div className="dialog-footer"><button type="button" className="secondary cancel" onClick={close}>Cancel</button><button className="primary" disabled={pending}>Import batch</button></div></form>
  </section></div>;
}

const specialists=[
  ['Performance Analyst','Review finalized shop GMV, ad spend and attributed revenue. Evaluate funding, capping, ROI and budget alongside approved targets. Explicitly distinguish attribution from incremental paid revenue.'],
  ['Affiliate Growth Manager','Review sample approvals and shipments, creator sourcing, outreach response, posting rate and videos per mature sample cohort. Account for SKU allocation, stock and creator qualifications.'],
  ['Creator Program Manager','Compare accepted deliverables, contract deadlines and approved extensions against posted videos. Review contest evidence against published rules and flag payout exceptions.'],
  ['Account Operations Manager','Extract evidenced decisions and possible actions from authorized messages and meetings. Check duplicates and keep proposed owners, dates and actions in review.'],
  ['Strategy and Research Analyst','Research products, creatives, competitors and category signals. Cite observations and design tests with a success metric, decision date and owner.'],
  ['Financial Analyst','Reconcile actual and committed expenses against the approved budget. Use effective-date SKU inputs. Surface missing costs before asserting contribution margin or break-even efficiency.'],
  ['Ezra daily brief','Rank the five evidenced priorities across the scoped brands and internal work. Include owners, deadlines, dependencies and decisions. Escalate critical or due-today items in the authorized workspace.'],
];
function Specialists({scope}:{scope:string}) {
  const [selected,setSelected]=useState(0);
  const [copy,setCopy]=useState('');
  const prompt=`Act as the ${specialists[selected][0]} for ${scope==='all'?'the five TikTok Shop brands and CTC / TBAR':name(scope)}. Read the authorized operating playbook (${resources[0][1]}) and current approved brand rules in the Operations Hub (${resources[1][1]}). ${specialists[selected][1]} Include source links, exact period, as-of timestamp, evidence, recommended action, owner and approval requirement. Mark missing data and provisional settings. Keep operational changes and outbound communications pending human approval.`;
  return <section className="panel specialists"><div className="panel-header"><div><h2>Specialist workflows</h2><p>Run these prompts in an authorized ChatGPT or Codex session.</p></div></div><div className="specialist-body">
    <label>Workflow<select value={selected} onChange={e=>{setSelected(Number(e.target.value));setCopy('');}}>{specialists.map(([label],i)=><option key={label} value={i}>{label}</option>)}</select></label>
    <textarea readOnly rows={6} value={prompt} aria-label="Specialist workflow prompt"/>
    <button className="secondary" onClick={async()=>{try{await navigator.clipboard.writeText(prompt);setCopy('Copied.');}catch{setCopy('Select the prompt to copy it.');}}}>Copy prompt</button><span role="status">{copy}</span></div></section>;
}
