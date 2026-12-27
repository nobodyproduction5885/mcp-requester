import { DatabaseSync } from 'node:sqlite';
import { existingDatabasePath, checkLocalPath } from './config.js';
import { fail, publicError, RequesterError } from './errors.js';
import { existsSync, openSync, closeSync, unlinkSync, readFileSync } from 'node:fs';
// Shared with the source-only preflight; no environment override is supported.
const runtimePolicy = JSON.parse(readFileSync(new URL('../runtime-policy.json', import.meta.url), 'utf8')) as { nodeMajor: number; minimumSqlite: string };
if (!Number.isSafeInteger(runtimePolicy.nodeMajor) || typeof runtimePolicy.minimumSqlite !== 'string' || !/^\d+\.\d+\.\d+$/u.test(runtimePolicy.minimumSqlite))
    fail('CONFIG_ERROR', 'Invalid runtime policy.');
export const NODE_MAJOR = runtimePolicy.nodeMajor;
export const MIN_SQLITE = runtimePolicy.minimumSqlite;
export function atLeast(actual: string, minimum: string): boolean {
    const a = actual.split('.').map(Number), b = minimum.split('.').map(Number);
    if (a.length !== 3 || b.length !== 3 || [...a, ...b].some(x => !Number.isInteger(x) || x < 0))
        return false;
    for (let i = 0; i < 3; i++) {
        if (a[i]! > b[i]!)
            return true;
        if (a[i]! < b[i]!)
            return false;
    }
    return true;
}
export function sqliteVersion(db: DatabaseSync): string { return String(db.prepare('SELECT sqlite_version() AS version').get()!.version); }
export function assertRuntime(db: DatabaseSync, nodeVersion = process.versions.node): void {
    if (Number(nodeVersion.split('.')[0]) !== NODE_MAJOR)
        fail('UNSUPPORTED_RUNTIME', `Requester requires a maintained, patched Node ${NODE_MAJOR} release.`);
    if (!atLeast(sqliteVersion(db), MIN_SQLITE))
        fail('UNSUPPORTED_RUNTIME', `Embedded SQLite must be ${MIN_SQLITE} or newer; upgrade Node before using shared WAL storage.`);
}
export function configureConnection(db: DatabaseSync, busyMs = 2500): void {
    if (!Number.isInteger(busyMs) || busyMs < 1 || busyMs > 10000)
        fail('CONFIG_ERROR', 'Invalid storage timeout.');
    db.exec(`PRAGMA busy_timeout = ${busyMs}; PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;`);
    const foreign = Number(db.prepare('PRAGMA foreign_keys').get()!.foreign_keys);
    const sync = Number(db.prepare('PRAGMA synchronous').get()!.synchronous);
    const mode = String(db.prepare('PRAGMA journal_mode').get()!.journal_mode);
    if (foreign !== 1 || sync !== 2 || !['wal', 'memory'].includes(mode))
        fail('STORAGE_ERROR', 'Required SQLite settings could not be enabled.');
}
/** Production entry point. There is deliberately no environment flag to bypass its floor. */
export function openDatabase(path: string, options: {
    create?: boolean;
} = {}): DatabaseSync {
    const checked = options.create ? checkLocalPath(path) : existingDatabasePath(path);
    let created = false;
    if (options.create) {
        if (existsSync(checked))
            fail('ALREADY_EXISTS', 'Database already exists; it will not be overwritten.');
        closeSync(openSync(checked, 'wx', 0o600));
        created = true;
    }
    let db: DatabaseSync | undefined;
    try {
        db = new DatabaseSync(checked);
        assertRuntime(db);
        configureConnection(db);
        return db;
    }
    catch (error) {
        try {
            db?.close();
        }
        catch { /* Preserve the first failure. */ }
        if (created) {
            try {
                unlinkSync(checked);
            }
            catch { /* No existing database was modified. */ }
        }
        throw error;
    }
}
export function transaction<T>(db: DatabaseSync, write: boolean, work: () => T): T {
    let began = false;
    try {
        db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
        began = true;
        const result = work();
        if (result instanceof Promise)
            fail('INTERNAL_ERROR', 'Asynchronous work is prohibited inside storage transactions.');
        db.exec('COMMIT');
        began = false;
        return result;
    }
    catch (error) {
        if (began) {
            try {
                db.exec('ROLLBACK');
            }
            catch { /* Preserve original error. */ }
        }
        if (error instanceof RequesterError)
            throw error;
        const safe = publicError(error);
        throw new RequesterError(safe.code, safe.message);
    }
}
