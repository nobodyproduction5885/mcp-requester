import { DatabaseSync } from 'node:sqlite';
import { args, run } from './common.js';
import { readConfig } from '../config.js';
import { assertRuntime, sqliteVersion, MIN_SQLITE, openDatabase } from '../db.js';
import { assertSchema, SCHEMA_VERSION } from '../migrations.js';
import { authenticate } from '../auth.js';
import { integrity } from '../admin.js';
await run(() => {
    args([]);
    const probe = new DatabaseSync(':memory:');
    let sqlite: string;
    try {
        sqlite = sqliteVersion(probe);
        assertRuntime(probe);
    }
    finally {
        probe.close();
    }
    if (!process.env.REQUESTER_DB_PATH)
        return { node: process.versions.node, sqlite, minimumSqlite: MIN_SQLITE, runtime: 'pass', database: 'not-configured' };
    const config = readConfig(), db = openDatabase(config.dbPath);
    try {
        assertSchema(db);
        integrity(db);
        const principal = authenticate(db, { principalId: config.principalId, token: config.token, ...(config.projectId ? { projectId: config.projectId } : {}), ...(config.asProject ? { asProject: config.asProject } : {}) });
        return { node: process.versions.node, sqlite, schemaVersion: SCHEMA_VERSION, database: config.dbPath, principalId: principal.principalId, kind: principal.kind, projectId: principal.projectId, integrity: 'ok', foreignKeys: db.prepare('PRAGMA foreign_keys').get(), journalMode: db.prepare('PRAGMA journal_mode').get(), synchronous: db.prepare('PRAGMA synchronous').get() };
    }
    finally {
        db.close();
    }
});
