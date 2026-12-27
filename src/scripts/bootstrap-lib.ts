import { mkdirSync, existsSync, renameSync, rmSync, realpathSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openDatabase, transaction } from '../db.js';
import { initializeSchema } from '../migrations.js';
import { checkLocalPath } from '../config.js';
import { parse } from '../validation.js';
import { projectConfigSpec, registerProject, registerPrincipal, credentialFile, type ProjectConfig } from '../admin.js';
import { fail } from '../errors.js';
export function bootstrap(outDir: string, input: unknown) {
    const projects = parse<ProjectConfig[]>(projectConfigSpec, input);
    if (!projects.length || new Set(projects.map(p => p.projectId)).size !== projects.length)
        fail('INVALID_ARGUMENT', 'Provide at least one unique project.');
    if (projects.some(p => ['owner', 'admin'].includes(p.projectId)))
        fail('INVALID_ARGUMENT', 'Project IDs owner and admin are reserved for bootstrap files.');
    const destination = checkLocalPath(resolve(outDir));
    if (existsSync(destination))
        fail('ALREADY_EXISTS', 'Setup directory already exists; it will not be replaced.');
    const parent = realpathSync(dirname(destination));
    checkLocalPath(parent);
    const stage = join(parent, `.requester-setup-${randomUUID()}`);
    mkdirSync(stage, { mode: 0o700 });
    const finalDb = join(destination, 'requester.sqlite');
    try {
        const db = openDatabase(join(stage, 'requester.sqlite'), { create: true });
        try {
            initializeSchema(db);
            const issued = transaction(db, true, () => {
                const rows: {
                    file: string;
                    id: string;
                    token: string;
                    projectId?: string;
                }[] = [];
                for (const project of projects) {
                    registerProject(db, project);
                    const id = project.projectId.length <= 57 ? `${project.projectId}-agent` : project.projectId;
                    rows.push({ file: `${project.projectId}.env`, id, token: registerPrincipal(db, id, 'project', project.projectId), projectId: project.projectId });
                }
                rows.push({ file: 'owner.env', id: 'requester-owner', token: registerPrincipal(db, 'requester-owner', 'owner', null) });
                rows.push({ file: 'admin.env', id: 'requester-admin', token: registerPrincipal(db, 'requester-admin', 'admin', null) });
                return rows;
            });
            for (const row of issued)
                credentialFile(join(stage, row.file), finalDb, row.id, row.token, row.projectId);
            db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        }
        finally {
            db.close();
        }
        // The unique staging directory is renamed only after all files are complete.
        if (existsSync(destination))
            fail('ALREADY_EXISTS', 'Setup destination appeared during initialization.');
        renameSync(stage, destination);
        return { directory: destination, database: finalDb, projects: projects.map(p => p.projectId), credentials: 'Local .env files created; values are not printed.' };
    }
    catch (error) {
        rmSync(stage, { recursive: true, force: true });
        throw error;
    }
}
