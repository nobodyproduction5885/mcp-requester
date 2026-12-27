import type { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { transaction } from './db.js';
import { fail } from './errors.js';
export const SCHEMA_VERSION = 1;
const SQL_PATH = new URL('../sql/001_init.sql', import.meta.url);
export function migrationSql(): string { return readFileSync(SQL_PATH, 'utf8'); }
export function migrationHash(): string { return createHash('sha256').update(migrationSql()).digest('hex'); }
export function schemaVersion(db: DatabaseSync): number {
    const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='schema_migrations'").get();
    return exists ? Number(db.prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations').get()!.v) : 0;
}
export function assertSchema(db: DatabaseSync): void {
    if (schemaVersion(db) !== SCHEMA_VERSION)
        fail('SCHEMA_MISMATCH', 'Unsupported database schema. Use the administrative migration command; participant startup never migrates.');
    const row = db.prepare('SELECT checksum FROM schema_migrations WHERE version = ?').get(SCHEMA_VERSION);
    if (row?.checksum !== migrationHash())
        fail('SCHEMA_MISMATCH', 'Migration checksum mismatch; do not change an applied migration.');
}
export function initializeSchema(db: DatabaseSync): void {
    transaction(db, true, () => {
        if (schemaVersion(db) !== 0)
            fail('ALREADY_EXISTS', 'Database schema is already initialized.');
        if (Number(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").get()!.n) !== 0)
            fail('SCHEMA_MISMATCH', 'Refusing to initialize a nonempty, unrecognized database.');
        db.exec(migrationSql());
        db.prepare('INSERT INTO schema_migrations VALUES (?, ?, ?)').run(SCHEMA_VERSION, migrationHash(), new Date().toISOString());
        const stmt = db.prepare('INSERT INTO settings VALUES (?, ?)');
        stmt.run('database_id', randomUUID());
        stmt.run('cursor_key', randomBytes(32).toString('hex'));
    });
}
