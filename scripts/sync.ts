import { createStore } from '../lib/db.ts';
import { isProvider, syncProvider } from '../lib/sync.ts';

const [source] = process.argv.slice(2);
if (!isProvider(source)) {
  console.error('Usage: npm run sync -- Cruva or npm run sync -- "Operations Hub"');
  process.exitCode = 1;
} else {
  const db = createStore();
  try {
    const count = await syncProvider(db, source);
    console.log(`${source}: ${count} source records updated.`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Sync failed.');
    process.exitCode = 1;
  } finally {
    db.close();
  }
}
