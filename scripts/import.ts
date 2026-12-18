import { readFileSync } from 'node:fs';
import { createStore } from '../lib/db.ts';

const [source,file]=process.argv.slice(2);
if (!source || !file) {
  console.error('Usage: npm run import -- "Source name" /path/to/records.json');
  process.exitCode=1;
} else {
  const db=createStore();
  try {
    const raw=readFileSync(file);
    if(raw.byteLength>2_000_000) throw new Error('Import exceeds 2 MB.');
    console.log(`${db.importBatch(source,JSON.parse(raw.toString('utf8')))} source records updated.`);
  } catch (error) {
    console.error(error instanceof Error?error.message:'Import failed.');
    process.exitCode=1;
  } finally {db.close();}
}
