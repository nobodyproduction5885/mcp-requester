import { isAbsolute, normalize, resolve, relative, sep } from 'node:path';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fail } from './errors.js';
export interface Config {
    dbPath: string;
    principalId: string;
    projectId?: string;
    token: string;
    asProject?: string;
    pollMs: number;
}
export const ROOT = fileURLToPath(new URL('../', import.meta.url));
export function checkLocalPath(input: string, requireAbsolute = true): string {
    if (!input || input.includes('\0') || (requireAbsolute && !isAbsolute(input)) || /^[/\\]{2}/.test(input) || /^[a-z]+:\/\//i.test(input))
        fail('CONFIG_ERROR', 'Use an absolute local database path, not a URI or network share.');
    const path = normalize(resolve(input));
    // Detect common sync folders; arbitrary mapped mounts cannot be reliably identified.
    if (path.split(/[/\\]/).some(p => /^(onedrive(?: - .*)?|dropbox|google drive|icloud drive)$/i.test(p)))
        fail('CONFIG_ERROR', 'A live Requester database must not be placed in a synchronized folder.');
    for (const name of ['OneDrive', 'OneDriveConsumer', 'OneDriveCommercial']) {
        const base = process.env[name];
        if (base) {
            const rel = relative(resolve(base), path);
            if (rel === '' || (!rel.startsWith('..' + sep) && rel !== '..' && !isAbsolute(rel)))
                fail('CONFIG_ERROR', 'A live Requester database must not be placed in OneDrive.');
        }
    }
    return path;
}
export function existingDatabasePath(input: string): string {
    const path = checkLocalPath(input);
    if (!existsSync(path) || !statSync(path).isFile())
        fail('CONFIG_ERROR', 'Database does not exist. Run bootstrap deliberately; startup never creates one.');
    return checkLocalPath(realpathSync(path));
}
export function readConfig(env: NodeJS.ProcessEnv = process.env): Config {
    const dbPath = existingDatabasePath(env.REQUESTER_DB_PATH ?? '');
    const principalId = env.REQUESTER_PRINCIPAL_ID ?? '';
    const token = env.REQUESTER_PROJECT_TOKEN ?? '';
    if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(principalId) || token.length < 32 || token.length > 512 || /[\r\n\0]/.test(token))
        fail('CONFIG_ERROR', 'A valid principal ID and local credential are required in the environment.');
    const pollMs = Number(env.REQUESTER_POLL_MS ?? '1000');
    if (!Number.isSafeInteger(pollMs) || pollMs < 250 || pollMs > 60000)
        fail('CONFIG_ERROR', 'REQUESTER_POLL_MS must be 250–60000 milliseconds.');
    return { dbPath, principalId, token, pollMs, ...(env.REQUESTER_PROJECT_ID ? { projectId: env.REQUESTER_PROJECT_ID } : {}), ...(env.REQUESTER_AS_PROJECT ? { asProject: env.REQUESTER_AS_PROJECT } : {}) };
}
