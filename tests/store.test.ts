import test from 'node:test';
import assert from 'node:assert/strict';
import {createStore, InputError} from '../lib/db.ts';
import {easternDate,shiftDate,type EntryInput} from '../lib/model.ts';

const snapshot:EntryInput={
  kind:'performance',brand:'ritual',title:'Daily performance',reportDate:'2026-12-16',
  sourceUrl:'https://example.com/snapshot',asOf:'2026-12-17T16:00:00Z',externalId:'ritual-2026-12-16',
  extra:{gmv:101,approved:0},
};

test('imports are idempotent, reject older snapshots, and retain local overrides',()=>{
  const db=createStore(':memory:');
  try{
    assert.equal(db.importBatch('Test source',[snapshot]),1);
    assert.equal(db.importBatch('Test source',[snapshot]),0);
    const imported=db.state().entries[0];
    assert.equal(imported.extra.approved,0);
    assert.equal(imported.extra.spend,undefined);
    const update={...snapshot,asOf:'2026-12-18T16:00:00Z',extra:{gmv:150}};
    db.importBatch('Test source',[update]);
    assert.equal(db.state().entries[0].extra.gmv,150);
    assert.equal(db.importBatch('Test source',[snapshot]),0);
    db.saveManual({...db.state().entries[0],extra:{gmv:200}});
    db.importBatch('Test source',[{...update,asOf:'2026-12-19T16:00:00Z',extra:{gmv:175}}]);
    assert.equal(db.state().entries.length,1);
    assert.equal(db.state().entries[0].extra.gmv,200);
    assert.equal(db.state().entries[0].overridden,true);
  }finally{db.close();}
});
test('failed batches roll back entries and remain visible in sync history',()=>{
  const db=createStore(':memory:');
  try{
    assert.throws(()=>db.importBatch('Fixture',[snapshot,{...snapshot,externalId:'invalid',brand:'unknown'}]),InputError);
    assert.equal(db.state().entries.length,0);
    assert.equal(db.state().runs[0].status,'Failed');
    assert.equal(Object.getPrototypeOf(db.state().runs[0]),Object.prototype);
    assert.throws(()=>db.retry(db.state().runs[0].id),InputError);
    assert.equal(db.state().runs.length,2);
  }finally{db.close();}
});
test('converting an alert and completing a recurring task are idempotent',()=>{
  const db=createStore(':memory:');
  try{
    const alert=db.saveManual({kind:'inbox',brand:'ritual',title:'Review discrepancy'});
    const converted=db.convert(alert.id);
    assert.equal(db.convert(alert.id)?.id,converted?.id);
    assert.equal(db.state().entries.find(e=>e.id===alert.id)?.status,'Done');
    const dueDate=easternDate();
    const task=db.saveManual({kind:'tasks',brand:'internal',title:'Review queue',dueDate,extra:{recurrence:'weekly'}});
    const done=db.saveManual({...task,status:'Done'});
    db.saveManual({...done,status:'Done'});
    const occurrences=db.state().entries.filter(e=>e.title===task.title);
    assert.equal(occurrences.length,2);
    assert.equal(occurrences.find(e=>e.status==='Open')?.dueDate,shiftDate(dueDate,7));
  }finally{db.close();}
});
