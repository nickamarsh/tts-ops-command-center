import Workspace from './workspace';
import { store } from '../lib/db';

export const dynamic = 'force-dynamic';

export default function Page() {
  return <Workspace initial={store().state()}/>;
}
