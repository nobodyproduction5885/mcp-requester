#!/usr/bin/env node
import {readdirSync} from 'node:fs';import {spawnSync} from 'node:child_process';import {DatabaseSync} from 'node:sqlite';import {assertRuntime} from '../dist/db.js';
const core=process.argv.includes('--core');
if(process.argv.slice(2).some(arg=>arg!=='--core'))throw new Error('Only --core is supported.');
if(!core){const db=new DatabaseSync(':memory:');try{assertRuntime(db);}finally{db.close();}}
else process.stderr.write('CORE-ONLY: disposable SQLite fixtures; excludes SDK/host integration and does not certify the production runtime.\n');
const files=readdirSync(new URL('../tests/',import.meta.url)).filter(f=>f.endsWith('.test.mjs')&&(!core||!f.startsWith('mcp.'))).sort().map(f=>`tests/${f}`);
const child=spawnSync(process.execPath,['--test','--test-concurrency=1',...files],{stdio:'inherit',cwd:new URL('../',import.meta.url),env:process.env});
process.exitCode=child.status??1;
