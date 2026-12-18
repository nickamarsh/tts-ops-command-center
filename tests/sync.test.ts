import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createStore } from '../lib/db.ts';
import { brandRuleEntries, cruvaEntries } from '../lib/sync.ts';

const day = '2026-12-16';
const initial = '2026-12-17T14:00:00Z';
const headers = [null, 'Brand', 'Monthly shipped target', 'Monthly video target', 'Videos / sample',
  'Daily video target', 'Priority products', 'Creator qualifications', 'Other rules / constraints', 'Basis / status', 'Last reviewed'];

function shopReport(gmv: number) {
  return { data: { stats: Object.entries({
    total_gmv: gmv, affiliate_gmv: 0, ad_spend: 55, videos_posted: null,
  }).map(([key, count]) => ({key, daily_counts: [{date:day,count}]})) } };
}

test('Cruva preserves native dates, zeroes and unknowns without inferring attribution', () => {
  const [record] = cruvaEntries(shopReport(100), day, day, initial);
  assert.equal(record.externalId, `ritual:${day}:shop`);
  assert.equal(record.reportDate, day);
  assert.equal(record.extra?.affiliateGmv, 0);
  assert.equal(record.extra?.totalAdSpend, 55);
  for (const key of ['spend', 'attributed', 'incremental', 'totalVideos', 'videos']) {
    assert.equal(Object.hasOwn(record.extra!,key), false);
  }
  assert.throws(() => cruvaEntries(shopReport(100), '2026-12-17', '2026-12-18', initial), /reporting date/);
});

test('Brand Rules preserves provisional status, skips unrelated brands and rejects duplicate sources', () => {
  const ritual = [null, 'Ritual', null, null, 2.5, 75, 'Priority SKU', '', '', 'Interim', '2026-12-17'];
  const outOfScope = [null, 'Unrelated brand', 700];
  const [record, ...others] = brandRuleEntries({values:[headers,ritual,outOfScope]},initial);
  assert.equal(others.length, 0);
  assert.equal(record.externalId, 'brand-rules:ritual');
  assert.equal(record.extra?.basis, 'Interim');
  assert.equal(record.extra?.dailyVideos, 75);
  assert.equal(record.extra?.shipped, undefined);
  assert.equal(record.reportDate, undefined);
  assert.match(record.notes!, /2026-12-17/);
  assert.match(record.sourceUrl!, /gid=1323235943/);
  assert.throws(() => brandRuleEntries({values:[headers,ritual,ritual]},initial), /more than one row/);
});

test('repeat syncs report zero and still reject stale responses while retaining local overrides', () => {
  const db = createStore(':memory:');
  try {
    const sync = (gmv: number, asOf: string) =>
      db.importBatch('Cruva',cruvaEntries(shopReport(gmv),day,day,asOf),{startedAt:asOf});
    assert.equal(sync(100,initial),1);
    const [original] = db.state().entries;
    assert.equal(sync(100,'2026-12-17T16:00:00Z'),0);
    assert.equal(sync(95,'2026-12-17T15:00:00Z'),0);
    assert.deepEqual(db.state().entries,[original]);
    db.saveManual({...original,title:'Reviewed locally'});
    assert.equal(sync(125,'2026-12-17T17:00:00Z'),1);
    assert.equal(db.state().entries[0].title,'Reviewed locally');
    assert.equal(db.state().entries[0].extra.gmv,100);
    assert.ok(db.state().runs.every(run=>run.method==='Sync'));
  } finally {
    db.close();
  }
});
