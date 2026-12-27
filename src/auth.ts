import type { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { fail } from './errors.js';
export interface AuthContext {
    readonly principalId: string;
    readonly kind: 'project' | 'owner' | 'admin';
    readonly projectId: string | null;
    readonly boundProjectId: string | null;
    readonly credentialHash: string;
}
export interface Credentials {
    principalId: string;
    token: string;
    projectId?: string;
    asProject?: string;
}
export function newCredential(): {
    token: string;
    salt: string;
    hash: string;
} {
    const token = randomBytes(32).toString('base64url'), salt = randomBytes(16).toString('hex');
    return { token, salt, hash: scryptSync(token, salt, 32).toString('hex') };
}
export function authenticate(db: DatabaseSync, credentials: Credentials): AuthContext {
    const deny = (): never => fail('UNAUTHENTICATED', 'Invalid or inactive local identity.');
    if (typeof credentials.token !== 'string' || credentials.token.length < 32 || credentials.token.length > 512)
        return deny();
    const row = db.prepare('SELECT * FROM principals WHERE principal_id = ?').get(credentials.principalId);
    const salt = typeof row?.credential_salt === 'string' ? row.credential_salt : '00000000000000000000000000000000';
    const provided = scryptSync(credentials.token, salt, 32);
    const expected = Buffer.from(typeof row?.credential_hash === 'string' ? row.credential_hash : '00'.repeat(32), 'hex');
    if (expected.length !== provided.length || !timingSafeEqual(provided, expected) || !row || row.active !== 1)
        return deny();
    const kind = row.kind as AuthContext['kind'];
    const boundProjectId = row.project_id as string | null;
    let projectId: string | null = null;
    if (kind === 'project') {
        if (credentials.projectId !== boundProjectId || credentials.asProject !== undefined)
            return deny();
        projectId = boundProjectId;
    }
    else {
        if (credentials.projectId !== undefined)
            return deny();
        if (kind === 'admin' && credentials.asProject !== undefined)
            return deny();
        if (kind === 'owner' && credentials.asProject !== undefined) {
            if (!db.prepare('SELECT 1 FROM projects WHERE project_id = ?').get(credentials.asProject))
                return deny();
            projectId = credentials.asProject;
        }
    }
    return Object.freeze({ principalId: String(row.principal_id), kind, projectId, boundProjectId, credentialHash: String(row.credential_hash) });
}
/** Recheck revocation, role changes and credential rotation on every operation, in its transaction. */
export function assertContext(db: DatabaseSync, context: AuthContext, write = false): void {
    const row = db.prepare('SELECT * FROM principals WHERE principal_id = ?').get(context.principalId);
    if (!row || row.active !== 1 || row.kind !== context.kind || row.project_id !== context.boundProjectId || row.credential_hash !== context.credentialHash)
        fail('UNAUTHENTICATED', 'Identity has changed or been revoked. Reauthenticate.');
    if (context.kind === 'admin')
        fail('FORBIDDEN', 'Administrative authority does not include semantic Requester operations.');
    if (write && context.projectId === null)
        fail('FORBIDDEN', 'Owner writes require explicit project representation at session setup.');
    if (context.projectId !== null) {
        const project = db.prepare('SELECT active FROM projects WHERE project_id = ?').get(context.projectId);
        if (!project)
            fail('FORBIDDEN', 'Represented project is unavailable.');
        if (write && project.active !== 1)
            fail('PROJECT_INACTIVE', 'An inactive project may read history but cannot write.');
    }
}
export function assertAdmin(db: DatabaseSync, context: AuthContext): void {
    const row = db.prepare('SELECT * FROM principals WHERE principal_id = ?').get(context.principalId);
    if (!row || row.active !== 1 || row.kind !== 'admin' || row.credential_hash !== context.credentialHash || context.kind !== 'admin')
        fail('FORBIDDEN', 'An active admin principal is required.');
}
export function canRead(context: AuthContext, origin: string, target: string): boolean {
    return context.kind === 'owner' && context.projectId === null || context.projectId === origin || context.projectId === target;
}
