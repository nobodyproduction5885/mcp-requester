import type { DatabaseSync } from 'node:sqlite';
import { DatabaseSync as Sqlite } from 'node:sqlite';
import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, openSync, closeSync, unlinkSync, writeFileSync, chmodSync, realpathSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { assertAdmin, newCredential, type AuthContext } from './auth.js';
import { transaction } from './db.js';
import { assertSchema } from './migrations.js';
import { checkLocalPath } from './config.js';
import { parse, v } from './validation.js';
import { slugSpec } from './domain.js';
import { fail } from './errors.js';
export const projectConfigSpec = v.array(v.object({ projectId: slugSpec, displayName: v.text(160) }), 200);
export interface ProjectConfig {
    projectId: string;
    displayName: string;
}
export function registerProject(db: DatabaseSync, project: ProjectConfig): void {
    parse(v.object({ projectId: slugSpec, displayName: v.text(160) }), project);
    if (db.prepare('SELECT 1 FROM projects WHERE project_id=?').get(project.projectId))
        fail('ALREADY_EXISTS', 'Project already registered.');
    db.prepare('INSERT INTO projects(project_id,display_name,active,created_at) VALUES (?,?,1,?)').run(project.projectId, project.displayName, new Date().toISOString());
}
export function registerPrincipal(db: DatabaseSync, principalId: string, kind: 'project' | 'owner' | 'admin', projectId: string | null) {
    parse(slugSpec, principalId);
    if (!['project', 'owner', 'admin'].includes(kind) || (kind === 'project') !== (projectId !== null))
        fail('INVALID_ARGUMENT', 'Invalid principal binding.');
    if (projectId && !db.prepare('SELECT 1 FROM projects WHERE project_id=?').get(projectId))
        fail('NOT_FOUND', 'Project is not registered.');
    if (db.prepare('SELECT 1 FROM principals WHERE principal_id=?').get(principalId))
        fail('ALREADY_EXISTS', 'Principal already registered.');
    const secret = newCredential();
    db.prepare('INSERT INTO principals(principal_id,kind,project_id,active,credential_salt,credential_hash,created_at) VALUES (?,?,?,1,?,?,?)').run(principalId, kind, projectId, secret.salt, secret.hash, new Date().toISOString());
    return secret.token;
}
/** Environment files are explicit local secrets, never MCP content or stdout. */
export function credentialFile(path: string, dbPath: string, principalId: string, token: string, projectId?: string): void {
    if (/[\r\n\u0000"']/u.test(dbPath))
        fail('CONFIG_ERROR', 'Database path cannot be represented safely in an environment file.');
    const lines = [`REQUESTER_DB_PATH='${dbPath}'`, `REQUESTER_PRINCIPAL_ID=${principalId}`, `REQUESTER_PROJECT_TOKEN=${token}`];
    if (projectId)
        lines.push(`REQUESTER_PROJECT_ID=${projectId}`);
    writeFileSync(path, lines.join('\n') + '\n', { flag: 'wx', mode: 0o600 });
}
export function setActive(db: DatabaseSync, context: AuthContext, entity: 'project' | 'principal', id: string, active: boolean): void {
    parse(slugSpec, id);
    transaction(db, true, () => {
        assertAdmin(db, context);
        if (entity === 'principal' && id === context.principalId && !active)
            fail('FORBIDDEN', 'An admin cannot deactivate its own active credential.');
        const table = entity === 'project' ? 'projects' : 'principals', column = entity === 'project' ? 'project_id' : 'principal_id';
        const result = db.prepare(`UPDATE ${table} SET active=? WHERE ${column}=?`).run(active ? 1 : 0, id);
        if (result.changes !== 1)
            fail('NOT_FOUND', 'Registration not found.');
    });
}
export function integrity(db: DatabaseSync): void {
    const result = db.prepare('PRAGMA integrity_check').all();
    if (result.length !== 1 || result[0]?.integrity_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').all().length !== 0)
        fail('STORAGE_ERROR', 'Database integrity validation failed.');
    assertSchema(db);
}
/** Produces a consistent SQLite snapshot. Destination must be a new, local file. */
export function backupDatabase(db: DatabaseSync, destination: string): string {
    const path = checkLocalPath(destination);
    checkLocalPath(realpathSync(dirname(path)));
    if (existsSync(path))
        fail('ALREADY_EXISTS', 'Backup destination already exists; no overwrite is permitted.');
    // Exclusive reservation protects against accidental overwrites. SQLite VACUUM INTO
    // accepts an existing zero-length file; SQLite manages snapshot consistency.
    closeSync(openSync(path, 'wx', 0o600));
    try {
        db.prepare('VACUUM INTO ?').run(path);
        const snapshot = new Sqlite(path, { readOnly: true });
        try {
            integrity(snapshot);
        }
        finally {
            snapshot.close();
        }
        chmodSync(path, 0o600);
        return path;
    }
    catch (error) {
        try {
            unlinkSync(path);
        }
        catch { /* Only our newly reserved file. */ }
        throw error;
    }
}
/** Restore is deliberately new-file only. Stop hosts and switch their path after verification. */
export function restoreDatabase(sourcePath: string, destination: string): string {
    const source = checkLocalPath(sourcePath), target = checkLocalPath(destination);
    if (resolve(source) === resolve(target) || existsSync(target))
        fail('ALREADY_EXISTS', 'Restore requires a new destination, never an in-place overwrite.');
    const db = new Sqlite(source, { readOnly: true });
    try {
        integrity(db);
        backupDatabase(db, target);
    }
    finally {
        db.close();
    }
    const restored = new Sqlite(target);
    try {
        restored.exec('PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;');
        transaction(restored, true, () => {
            // A restored timeline may have fewer events. Old cursors must not silently
            // skip new events that later reuse a sequence number.
            restored.prepare("UPDATE settings SET value=? WHERE key='database_id'").run(randomUUID());
            restored.prepare("UPDATE settings SET value=? WHERE key='cursor_key'").run(randomBytes(32).toString('hex'));
        });
        integrity(restored);
    }
    finally {
        restored.close();
    }
    return target;
}
