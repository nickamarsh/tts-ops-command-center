import Workspace from './workspace';
import { store } from '../lib/db';
import { syncConfiguration } from '../lib/sync';

export const dynamic = 'force-dynamic';

export default function Page() {
  return <Workspace initial={store().state()} syncConfig={syncConfiguration()}/>;
}
