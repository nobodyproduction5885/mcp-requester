import { join } from 'node:path';
import { run, ROOT, readJson, args } from './common.js';
import { bootstrap } from './bootstrap-lib.js';
await run(() => { args([]); return bootstrap(join(ROOT, '.local'), readJson(join(ROOT, 'samples/projects.json'))); });
