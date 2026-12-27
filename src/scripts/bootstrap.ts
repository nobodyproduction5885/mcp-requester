import { args, required, readJson, run } from './common.js';
import { bootstrap } from './bootstrap-lib.js';
await run(() => { const options = args(['projects', 'directory']); return bootstrap(required(options, 'directory'), readJson(required(options, 'projects'))); });
