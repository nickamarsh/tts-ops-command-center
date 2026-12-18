import { InputError, store } from '../../../lib/db';
import { isProvider, syncProvider, SyncError, testProvider } from '../../../lib/sync';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json(store().state(),{headers:{'Cache-Control':'no-store'}});
}
export async function POST(request: Request) {
  const origin = request.headers.get('origin');
  const host = request.headers.get('host');
  if (request.headers.get('sec-fetch-site') === 'cross-site' || (origin && new URL(origin).host !== host && origin !== process.env.TTS_OPS_ORIGIN)) {
    return Response.json({error:'Use the application origin.'},{status:403});
  }
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return Response.json({error:'Expected a JSON request.'},{status:415});
  }
  try {
    const reader = request.body?.getReader();
    const decoder = new TextDecoder();
    let body = '', received = 0;
    if (reader) {
      for (;;) {
        const {done,value} = await reader.read();
        if (done) break;
        received += value.byteLength;
        if (received > 2_000_000) {
          await reader.cancel();
          return Response.json({error:'Import exceeds 2 MB.'},{status:413});
        }
        body += decoder.decode(value,{stream:true});
      }
      body += decoder.decode();
    }
    const input = JSON.parse(body);
    const db = store();
    let result;
    switch (input?.action) {
      case 'save': result = db.saveManual(input.entry); break;
      case 'import': result = db.importBatch(input.source,input.entries); break;
      case 'retry': result = db.retry(input.id); break;
      case 'sync':
      case 'test-connection': {
        if (!isProvider(input.source)) throw new InputError('Choose a supported sync source.');
        result = input.action === 'sync'
          ? await syncProvider(db,input.source)
          : { records: await testProvider(input.source) };
        break;
      }
      case 'convert': result = db.convert(input.id); break;
      default: throw new InputError('Unknown operation.');
    }
    return Response.json({result,...db.state()});
  } catch (error) {
    if (error instanceof SyncError) return Response.json({error:error.message},{status:502});
    if (error instanceof InputError || error instanceof SyntaxError) return Response.json({error:error instanceof InputError ? error.message : 'Invalid JSON.'},{status:400});
    console.error('Local database operation failed:',error instanceof Error ? error.name : 'Unknown error');
    return Response.json({error:'The local operation failed.'},{status:500});
  }
}
