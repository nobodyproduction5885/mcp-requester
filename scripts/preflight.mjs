#!/usr/bin/env node
// No dist, npm dependency, configuration credentials, or file-backed database required.
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);
export function meetsRuntime(node, sqlite, policy) {
    const parts = value => typeof value === 'string' && /^\d+\.\d+\.\d+$/u.test(value)
        ? value.split('.').map(Number) : null;
    const n = parts(node), s = parts(sqlite), floor = parts(policy.minimumSqlite);
    if (!n || !s || !floor || !Number.isSafeInteger(policy.nodeMajor)) return false;
    if (n[0] !== policy.nodeMajor) return false;
    for (let i = 0; i < 3; i++) {
        if (s[i] !== floor[i]) return s[i] > floor[i];
    }
    return true;
}
export async function preflight() {
    const policy = JSON.parse(readFileSync(new URL('runtime-policy.json', root), 'utf8'));
    const pkg = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
    let sqlite = null;
    try {
        const { DatabaseSync } = await import('node:sqlite');
        const db = new DatabaseSync(':memory:');
        try { sqlite = String(db.prepare('SELECT sqlite_version() AS version').get().version); }
        finally { db.close(); }
    } catch { /* Report an unavailable SQLite runtime without an arbitrary exception. */ }
    const lock = new URL('package-lock.json', root);
    const dependencies = { ...pkg.dependencies, ...pkg.devDependencies };
    const exact = Object.values(dependencies).every(v => typeof v === 'string' && /^\d+\.\d+\.\d+$/u.test(v));
    const runtime = meetsRuntime(process.versions.node, sqlite, policy);
    return {
        ok: runtime && exact,
        stage: 'source-preflight',
        repository: fileURLToPath(root),
        node: process.versions.node, sqlite,
        required: policy,
        runtimeSupported: runtime,
        directDependenciesExact: exact,
        dependencies,
        lockfilePresent: existsSync(lock),
        lockfileSha256: existsSync(lock) ? createHash('sha256').update(readFileSync(lock)).digest('hex') : null,
        databaseOpened: sqlite === null ? 'none' : 'memory-only',
        dependencyInstall: 'not-run',
        sdkAcceptance: 'not-run',
    };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        if (process.argv.length !== 2) throw new Error('Unexpected argument');
        const result = await preflight();
        process.stdout.write(JSON.stringify(result, null, 2) + '\n');
        process.exitCode = result.ok ? 0 : 1;
    } catch {
        process.stderr.write(JSON.stringify({ ok: false, error: 'PREFLIGHT_CONFIGURATION_ERROR' }) + '\n');
        process.exitCode = 1;
    }
}
