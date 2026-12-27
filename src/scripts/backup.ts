import { args, required, run, adminRuntime, absolute } from './common.js';
import { backupDatabase } from '../admin.js';
await run(() => { const options = args(['out']); const runtime = adminRuntime(); try {
    return { backup: backupDatabase(runtime.db, absolute(required(options, 'out'))) };
}
finally {
    runtime.close();
} });
