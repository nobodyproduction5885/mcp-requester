import { parseArgs } from 'node:util';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../db.js';
import { assertSchema } from '../migrations.js';
import { readConfig } from '../config.js';
import { authenticate, assertAdmin } from '../auth.js';
import { publicError, fail } from '../errors.js';
export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export function args(names: string[], argv = process.argv.slice(2)): Record<string, string> {
    const options = Object.fromEntries(names.map(name => [name, { type: 'string' as const }]));
    try {
        const parsed = parseArgs({ args: argv, options, strict: true, allowPositionals: false });
        return parsed.values as Record<string, string>;
    }
    catch {
        return fail('INVALID_ARGUMENT', `Expected named options only: ${names.map(x => '--' + x).join(', ')}.`);
    }
}
export function required(options: Record<string, string>, name: string): string {
    const value = options[name];
    if (!value)
        return fail('INVALID_ARGUMENT', `--${name} is required.`);
    return value;
}
export function readJson(path: string): unknown {
    if (!statSync(path).isFile() || statSync(path).size > 131072)
        fail('INVALID_ARGUMENT', 'Configuration must be a regular JSON file under 128 KiB.');
    try {
        return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/u, ''));
    }
    catch {
        return fail('INVALID_ARGUMENT', 'Invalid configuration JSON.');
    }
}
export function adminRuntime() {
    const config = readConfig();
    const db = openDatabase(config.dbPath);
    try {
        assertSchema(db);
        const context = authenticate(db, { principalId: config.principalId, token: config.token, ...(config.projectId ? { projectId: config.projectId } : {}), ...(config.asProject ? { asProject: config.asProject } : {}) });
        assertAdmin(db, context);
        return { config, db, context, close: () => db.close() };
    }
    catch (error) {
        db.close();
        throw error;
    }
}
export async function run(action: () => unknown | Promise<unknown>): Promise<void> {
    process.umask(0o077);
    try {
        process.stdout.write(JSON.stringify({ ok: true, result: await action() }, null, 2) + '\n');
    }
    catch (error) {
        process.stderr.write(JSON.stringify({ ok: false, error: publicError(error) }) + '\n');
        process.exitCode = 1;
    }
}
export const absolute = (path: string): string => resolve(path);
