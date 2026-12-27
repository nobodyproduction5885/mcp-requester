import { args, run, adminRuntime } from './common.js';
import { SCHEMA_VERSION, assertSchema } from '../migrations.js';
await run(() => { args([]); const runtime = adminRuntime(); try {
    assertSchema(runtime.db);
    return { schemaVersion: SCHEMA_VERSION, changed: false, message: 'Schema is current. v0.1 contains one initial migration; bootstrap initializes new databases. Unknown versions are refused.' };
}
finally {
    runtime.close();
} });
