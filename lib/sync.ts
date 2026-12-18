import { createSign } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { type createStore } from './db.ts';
import { brands, easternDate, resources, shiftDate, type EntryInput, type Extra } from './model.ts';

export const providerNames = ['Cruva', 'Operations Hub'] as const;
type Provider = typeof providerNames[number];

const rulesTab = 'Brand Rules';
const workbook = new URL(resources.find(([label]) => label === 'Operations Hub')![1]);
const workbookId = workbook.pathname.split('/')[3];
const rulesUrl = new URL('#gid=1323235943', workbook).href;
const cruvaUrl = resources.find(([label]) => label === 'Cruva')![1];
const googleTokenUrl = 'https://oauth2.googleapis.com/token';

const cruvaFields = {
  total_gmv: 'gmv',
  affiliate_gmv: 'affiliateGmv',
  ad_spend: 'totalAdSpend',
  videos_posted: 'totalVideos',
} as const;

export class SyncError extends Error {}

export function isProvider(value: unknown): value is Provider {
  return providerNames.some(provider => provider === value);
}

export function syncConfiguration() {
  return {
    Cruva: Boolean(process.env.TTS_OPS_CRUVA_API_KEY?.trim() && process.env.TTS_OPS_CRUVA_RITUAL_SHOP_ID?.trim()),
    'Operations Hub': Boolean(process.env.TTS_OPS_GOOGLE_SERVICE_ACCOUNT_FILE?.trim()),
  };
}

async function requestJson(url: string, init: RequestInit, provider: Provider) {
  let response: Response;
  try {
    response = await fetch(url, { ...init, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20_000) });
  } catch {
    throw new SyncError(`${provider} could not be reached. Check network access and try again.`);
  }
  if (response.status === 401 || response.status === 403) {
    throw new SyncError(`${provider} denied access. Check the credential and its source permissions.`);
  }
  if (response.status === 429) throw new SyncError(`${provider} rate limited the request. Try again later.`);
  if (!response.ok) throw new SyncError(`${provider} returned HTTP ${response.status}. Try again or check the source configuration.`);
  try {
    return await response.json();
  } catch {
    throw new SyncError(`${provider} returned an unreadable response.`);
  }
}

function dateCell(value: unknown) {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 3_000_000) {
    return shiftDate('1899-12-30', value);
  }
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value ? value : '';
}

export function cruvaEntries(payload: unknown, from: string, to: string, asOf: string): EntryInput[] {
  const stats = (payload as { data?: { stats?: unknown } } | null)?.data?.stats;
  if (!Array.isArray(stats) || !stats.length) throw new SyncError('Cruva did not return shop stats.');
  const days = new Map<string, Extra>();
  const keys = new Set<string>();
  for (const stat of stats) {
    if (!stat || !Object.hasOwn(cruvaFields, stat.key)) continue;
    if (!Array.isArray(stat.daily_counts) || keys.has(stat.key)) throw new SyncError('Cruva returned an invalid daily series.');
    const field = cruvaFields[stat.key as keyof typeof cruvaFields];
    keys.add(stat.key);
    const dates = new Set<string>();
    for (const point of stat.daily_counts) {
      const date = point?.date;
      if (typeof date !== 'string' || dateCell(date) !== date || date < from || date > to || dates.has(date)) {
        throw new SyncError('Cruva returned an invalid or duplicate reporting date.');
      }
      dates.add(date);
      if (point.count == null) continue;
      if (!Number.isFinite(point.count) || (field === 'totalVideos' && (!Number.isInteger(point.count) || point.count < 0))) {
        throw new SyncError('Cruva returned an invalid metric value.');
      }
      const extra = days.get(date) ?? {};
      extra[field] = point.count;
      days.set(date, extra);
    }
  }
  if (keys.size !== Object.keys(cruvaFields).length) throw new SyncError('Cruva omitted one or more requested metrics.');
  return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, extra]) => ({
    externalId: `ritual:${date}:shop`, kind: 'performance', brand: 'ritual', title: `Ritual shop report · ${date}`,
    reportDate: date, sourceUrl: cruvaUrl, asOf, mode: 'Live',
    extra: {
      currency: 'USD', basis: 'Cruva daily shop stats using native reporting dates. Total ad spend includes all ads. Videos include brand and affiliate posts.',
      ...Object.fromEntries(Object.values(cruvaFields).filter(field => Object.hasOwn(extra, field)).map(field => [field, extra[field]])),
    },
  }));
}

export function brandRuleEntries(payload: unknown, asOf: string): EntryInput[] {
  const values = (payload as { values?: unknown } | null)?.values;
  if (!Array.isArray(values) || !Array.isArray(values[0])) throw new SyncError('Brand Rules did not return a header row.');
  const [headers, ...rows] = values as unknown[][];
  const required = ['Brand', 'Monthly shipped target', 'Monthly video target', 'Videos / sample', 'Daily video target',
    'Priority products', 'Creator qualifications', 'Other rules / constraints', 'Basis / status', 'Last reviewed'];
  const columns = new Map(required.map(header => [header, headers.indexOf(header)]));
  if (required.some(header => columns.get(header) === -1 || headers.indexOf(header) !== headers.lastIndexOf(header))) {
    throw new SyncError('The Brand Rules headers changed. Check the expected columns before syncing.');
  }

  const entries: EntryInput[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!Array.isArray(row)) throw new SyncError('Brand Rules returned an invalid row.');
    const cell = (header: string) => row[columns.get(header)!];
    const text = (header: string) => String(cell(header) ?? '').trim();
    const brand = brands.find(item => item.id !== 'internal' && item.name.toLowerCase() === text('Brand').toLowerCase());
    if (!brand) continue;
    if (seen.has(brand.id)) throw new SyncError('Brand Rules has more than one row for the same brand.');
    seen.add(brand.id);
    const extra: Extra = {};
    for (const [header, field] of [
      ['Monthly shipped target', 'shipped'], ['Monthly video target', 'videos'], ['Daily video target', 'dailyVideos'],
    ]) {
      const value = cell(header);
      if (value == null || value === '') continue;
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
        throw new SyncError(`Brand Rules has an invalid count in ${header} for ${brand.name}.`);
      }
      extra[field] = value;
    }
    // The tab's review date isn't a target period. Keep it out of the dashboard's monthly goal calculation.
    const reviewed = dateCell(cell('Last reviewed'));
    const ruleColumns = ['Videos / sample', 'Priority products', 'Creator qualifications', 'Other rules / constraints'];
    const rules = ruleColumns.flatMap(header => text(header) ? [`${header}: ${text(header)}`] : []);
    if (rules.length) extra.rules = rules.join('\n');
    extra.basis = text('Basis / status') || 'Unverified';
    entries.push({
      externalId: `brand-rules:${brand.id}`, kind: 'goals', brand: brand.id, title: `${brand.name} brand rules`,
      sourceUrl: rulesUrl, asOf, mode: 'Live', extra,
      ...(reviewed ? { notes: `Last reviewed in Operations Hub: ${reviewed}` } : {}),
    });
  }
  if (!entries.length) throw new SyncError('Brand Rules has no rows for the Command Center brands.');
  return entries;
}

async function getGoogleToken() {
  let assertion: string;
  try {
    const credential = JSON.parse(await readFile(process.env.TTS_OPS_GOOGLE_SERVICE_ACCOUNT_FILE!.trim(), 'utf8'));
    if (credential.type !== 'service_account' || typeof credential.client_email !== 'string' || typeof credential.private_key !== 'string') {
      throw new Error();
    }
    const now = Math.floor(Date.now() / 1000);
    const base64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const jwt = [
      base64({ alg: 'RS256', typ: 'JWT' }),
      base64({ iss: credential.client_email, scope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
        aud: googleTokenUrl, iat: now, exp: now + 3600 }),
    ].join('.');
    assertion = jwt + '.' + createSign('RSA-SHA256').update(jwt).sign(credential.private_key, 'base64url');
  } catch {
    throw new SyncError('Operations Hub could not load its Google service account credential file.');
  }
  const response = await requestJson(googleTokenUrl, {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  }, 'Operations Hub');
  if (typeof response?.access_token !== 'string' || !response.access_token) {
    throw new SyncError('Google did not return an Operations Hub access token.');
  }
  return response.access_token as string;
}

async function collect(provider: Provider, observedAt: Date) {
  if (!syncConfiguration()[provider]) throw new SyncError(`${provider} is not configured. See the read-only sync setup in the README.`);
  const asOf = observedAt.toISOString();
  if (provider === 'Cruva') {
    const today = easternDate(observedAt);
    const from = shiftDate(today, -7);
    const to = shiftDate(today, -1);
    const payload = await requestJson('https://api.cruva.com/shop/stats', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.TTS_OPS_CRUVA_API_KEY!.trim(),
        'x-shop-id': process.env.TTS_OPS_CRUVA_RITUAL_SHOP_ID!.trim(),
      },
      body: JSON.stringify({ date_range: { from, to }, grain: 'day', include_charts: true, stats: Object.keys(cruvaFields) }),
    }, provider);
    return cruvaEntries(payload, from, to, asOf);
  }

  const token = await getGoogleToken();
  const range = encodeURIComponent(`'${rulesTab}'!A5:K1000`);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${workbookId}/values/${range}?valueRenderOption=UNFORMATTED_VALUE`;
  const payload = await requestJson(url, { headers: { Authorization: `Bearer ${token}` } }, provider);
  return brandRuleEntries(payload, asOf);
}

export async function testProvider(provider: Provider) {
  return (await collect(provider, new Date())).length;
}

export async function syncProvider(db: ReturnType<typeof createStore>, provider: Provider) {
  const observedAt = new Date();
  const startedAt = observedAt.toISOString();
  let entries: EntryInput[];
  try {
    entries = await collect(provider, observedAt);
  } catch (error) {
    const message = error instanceof SyncError ? error.message : 'Unable to read the provider.';
    db.recordSyncFailure(provider, startedAt, message);
    throw new SyncError(message);
  }
  return db.importBatch(provider, entries, { startedAt });
}
