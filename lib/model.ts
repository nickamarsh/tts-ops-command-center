export const brands = [
  { id: 'ritual', name: 'Ritual', initials: 'R', color: '#fbdf82' },
  { id: 'every-man-jack', name: 'Every Man Jack', initials: 'E', color: '#e2cfb5' },
  { id: '1st-phorm', name: '1st Phorm', initials: '1', color: '#c7deeb' },
  { id: 'alpha-lion', name: 'Alpha Lion', initials: 'A', color: '#e0d5f3' },
  { id: 'hint-water', name: 'Hint Water', initials: 'h', color: '#f4c8cb' },
  { id: 'internal', name: 'CTC / TBAR', initials: 'C', color: '#d6e4cb' },
] as const;

export const statuses = ['Open', 'In progress', 'Waiting', 'Blocked', 'Done'] as const;
export const priorities = ['Critical', 'High', 'Normal', 'Low'] as const;
export const modes = ['Manual', 'Imported', 'Live', 'Estimated'] as const;

type Field = { key: string; label: string; type?: 'number' | 'url' | 'date' | 'textarea' };
const field = (key: string, label: string, type?: Field['type']): Field => ({ key, label, type });

export const sections = {
  tasks: { label: 'Tasks', singular: 'task', fields: [field('assignee','Assignee'),field('responsibility','Responsibility'),field('recurrence','Repeat (daily, weekly, monthly)'),field('dependency','Dependency task ID'),field('approval','Approval requirement')] },
  strategy: { label: 'Strategy & initiatives', singular: 'initiative', fields: [field('category','Plan, hypothesis, or experiment'),field('outcome','Success criteria / result','textarea')] },
  documents: { label: 'Document library', singular: 'document', fields: [field('category','Category')] },
  inbox: { label: 'Priority inbox', singular: 'alert', fields: [field('category','Severity / topic'),field('snooze','Snoozed until','date'),field('resolution','Resolution')] },
  performance: { label: 'Performance snapshots', singular: 'snapshot', fields: [
    field('currency','Currency (USD)'),field('gmv','Shop GMV ($)','number'),field('affiliateGmv','Affiliate GMV ($)','number'),field('spend','GMV Max spend ($)','number'),field('totalAdSpend','Total ad spend ($)','number'),field('attributed','GMV Max attributed GMV ($)','number'),field('incremental','Incremental paid GMV ($)','number'),field('approved','Samples approved','number'),field('shipped','Samples shipped','number'),field('videos','Affiliate videos','number'),field('totalVideos','All videos posted','number'),field('creators','Active creators (daily)','number'),field('basis','Reporting basis / data gaps')
  ] },
  advertising: { label: 'GMV Max', singular: 'campaign', fields: [field('campaignId','Campaign ID'),field('budget','Configured budget ($)','number'),field('roi','ROI target','number'),field('funding','Funding status'),field('capping','Capping status'),field('promotion','Promotion Days'),field('creative','Creative notes','textarea')] },
  affiliate: { label: 'Affiliate & sampling', singular: 'affiliate record', fields: [field('category','Record type'),field('creator','Creator'),field('tier','Creator tier'),field('allocation','Allocation','number'),field('posted','Posting rate (%)','number'),field('sequence','Outreach / follow-up')] },
  retainers: { label: 'Retainers', singular: 'retainer', fields: [field('creator','Creator'),field('contracted','Contracted videos','number'),field('posted','Videos posted','number'),field('accepted','Videos accepted','number'),field('payment','Payment ($)','number'),field('payout','Payment status'),field('extension','Approved extension','date')] },
  contests: { label: 'Creator contests', singular: 'contest', fields: [field('rules','Rules / eligibility','textarea'),field('prizes','Prize structure'),field('budget','Budget ($)','number'),field('entries','Participating creators','number'),field('videos','Videos','number'),field('gmv','Contest GMV ($)','number'),field('payout','Payout status')] },
  financials: { label: 'Financials', singular: 'financial record', fields: [field('category','Cost / revenue category'),field('month','Month (YYYY-MM)'),field('planned','Planned ($)','number'),field('committed','Committed ($)','number'),field('actual','Actual ($)','number'),field('forecast','Forecast ($)','number')] },
  economics: { label: 'Product economics', singular: 'SKU economics record', fields: [field('sku','SKU'),field('price','Selling price ($)','number'),field('discount','Discount ($)','number'),field('cogs','COGS ($)','number'),field('shipping','Fulfillment & shipping ($)','number'),field('fees','Platform fees ($)','number'),field('commission','Affiliate commissions ($)','number')] },
  research: { label: 'Research', singular: 'finding', fields: [field('category','Research category'),field('evidence','Evidence and proposed test','textarea')] },
  communications: { label: 'Communications', singular: 'communication', fields: [field('category','Client request, decision, or message'),field('confirmation','Confirmed / proposed'),field('channel','Channel or sender')] },
  meetings: { label: 'Meetings', singular: 'meeting', fields: [field('time','Start time (ET)'),field('recap','Brief / recap','textarea'),field('transcript','Transcript URL','url')] },
  goals: { label: 'Goals & brand rules', singular: 'goal', fields: [field('shipped','Monthly shipped target','number'),field('videos','Monthly video target','number'),field('dailyVideos','Daily video target','number'),field('budget','Monthly ad budget ($)','number'),field('basis','Approved, provisional, or cap'),field('rules','Creator and product rules','textarea')] },
  products: { label: 'Products & SKUs', singular: 'product', fields: [field('sku','SKU'),field('pid','TikTok product ID')] },
  team: { label: 'Team', singular: 'team member', fields: [field('role','Role'),field('email','Email')] },
} satisfies Record<string, {label:string; singular:string; fields:Field[]}>;

export type Kind = keyof typeof sections;
export type Extra = Record<string, string | number>;
export type Entry = {
  id: string; kind: Kind; brand: string; title: string; notes: string; owner: string;
  product: string; initiativeId: string; priority: string; status: string; dueDate: string;
  reportDate: string; sourceUrl: string; sourceName: string; mode: string; asOf: string;
  createdAt: string; updatedAt: string; overridden: boolean; extra: Extra;
};
export type EntryInput = Partial<Omit<Entry,'createdAt'|'updatedAt'|'overridden'>> & Pick<Entry,'kind'|'brand'|'title'> & {externalId?:string};
export type Sync = { id: string; source: string; status: string; startedAt: string; finishedAt: string; count: number; error: string; method: 'Import'|'Sync' };
export const platforms = [
  ['Operations Hub','Google Sheets'],['Google Drive','Documents'],['Cruva','Ritual'],['Euka','Affiliate & creator programs'],
  ['TikTok Shop','Shop actuals'],['TikTok Ads Manager','Campaign actuals'],['TikTok Business Center','Account access'],
  ['Slack','Communications'],['Gmail','Client requests'],['Zoom','Meeting intelligence'],['Google Calendar','Calls'],
  ['Airtable','Existing trackers'],['Kalodata','Research'],['Ezra','Daily brief']
] as const;

export const resources = [
  ['Operating playbook','https://docs.google.com/document/d/1DMo0t65ZnwdHtthpXT8LhCvzOSAK94v_fOvNetCOjXE/edit'],
  ['Operations Hub','https://docs.google.com/spreadsheets/d/1DyAFV47QpEpAWJqiQ_5__ZPV-YESx1fM58Gk-MzRyrc/edit'],
  ['Operating System folder','https://drive.google.com/drive/folders/1sFoNHM9iiPT4hys9xOefj91HyDF4rZkZ'],
  ['Euka','https://app.euka.ai/'],['Cruva','https://app.cruva.com/'],
  ['TikTok Shop Seller Center','https://seller-us.tiktok.com/'],['TikTok Business Center','https://business.tiktok.com/'],
  ['TikTok Ads Manager','https://ads.tiktok.com/'],['Kalodata','https://www.kalodata.com/'],
] as const;
export function easternDate(value = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(value);
  const part = (name: string) => parts.find(p => p.type === name)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
export function shiftDate(date: string, days: number) {
  const value = new Date(date + 'T12:00:00Z');
  value.setUTCDate(value.getUTCDate()+days);
  return value.toISOString().slice(0,10);
}
export function sum(entries: Entry[], key: string) {
  const values = entries.map(entry => entry.extra[key]).filter((value): value is number => typeof value === 'number');
  return values.length ? values.reduce((a,b)=>a+b,0) : null;
}
