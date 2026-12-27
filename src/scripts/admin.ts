import { existsSync, unlinkSync } from 'node:fs';
import { args, required, run, adminRuntime, absolute } from './common.js';
import { setActive, registerProject, registerPrincipal, credentialFile } from '../admin.js';
import { assertAdmin, newCredential } from '../auth.js';
import { transaction } from '../db.js';
import { parse } from '../validation.js';
import { slugSpec } from '../domain.js';
import { fail } from '../errors.js';
await run(() => {
    const options = args(['action', 'project', 'name', 'principal', 'kind', 'active', 'env-out']);
    const action = required(options, 'action'), runtime = adminRuntime();
    try {
        if (action === 'set-project-active' || action === 'set-principal-active') {
            const flag = required(options, 'active');
            if (!['true', 'false'].includes(flag))
                fail('INVALID_ARGUMENT', '--active must be true or false.');
            const entity = action === 'set-project-active' ? 'project' : 'principal';
            const id = required(options, entity);
            setActive(runtime.db, runtime.context, entity, id, flag === 'true');
            return { action, id, active: flag === 'true' };
        }
        if (action === 'add-project') {
            const projectId = required(options, 'project'), displayName = required(options, 'name');
            transaction(runtime.db, true, () => { assertAdmin(runtime.db, runtime.context); registerProject(runtime.db, { projectId, displayName }); });
            return { action, projectId };
        }
        if (action === 'add-principal' || action === 'rotate-token') {
            const principalId = required(options, 'principal');
            parse(slugSpec, principalId);
            const envPath = absolute(required(options, 'env-out'));
            if (existsSync(envPath))
                fail('ALREADY_EXISTS', 'Credential output exists; no overwrite is permitted.');
            let createdFile = false;
            try {
                transaction(runtime.db, true, () => {
                    assertAdmin(runtime.db, runtime.context);
                    let token: string, projectId: string | undefined;
                    if (action === 'add-principal') {
                        const kind = required(options, 'kind');
                        if (!['project', 'owner', 'admin'].includes(kind))
                            fail('INVALID_ARGUMENT', 'Invalid principal kind.');
                        projectId = kind === 'project' ? required(options, 'project') : undefined;
                        token = registerPrincipal(runtime.db, principalId, kind as 'project' | 'owner' | 'admin', projectId ?? null);
                    }
                    else {
                        const row = runtime.db.prepare('SELECT * FROM principals WHERE principal_id=?').get(principalId);
                        if (!row)
                            fail('NOT_FOUND', 'Principal not registered.');
                        const secret = newCredential();
                        token = secret.token;
                        projectId = typeof row.project_id === 'string' ? row.project_id : undefined;
                        runtime.db.prepare('UPDATE principals SET credential_hash=?,credential_salt=? WHERE principal_id=?').run(secret.hash, secret.salt, principalId);
                    }
                    // Administrative issuance includes one local credential-file write. Unlike
                    // semantic writes this must roll back if the file cannot be delivered.
                    credentialFile(envPath, runtime.config.dbPath, principalId, token, projectId);
                    createdFile = true;
                });
            }
            catch (error) {
                if (createdFile) {
                    try {
                        unlinkSync(envPath);
                    }
                    catch { /* Preserve original failure. */ }
                }
                throw error;
            }
            return { action, principalId, credentialFile: envPath };
        }
        return fail('INVALID_ARGUMENT', 'Unknown admin action.');
    }
    finally {
        runtime.close();
    }
});
