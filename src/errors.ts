export const ERROR_CODES = [
    'INVALID_ARGUMENT', 'UNAUTHENTICATED', 'FORBIDDEN', 'NOT_FOUND',
    'TARGET_NOT_FOUND', 'TARGET_INACTIVE', 'PROJECT_INACTIVE',
    'REVISION_CONFLICT', 'IDEMPOTENCY_CONFLICT', 'STALE_REQUEST',
    'STALE_RESPONSE', 'REPORT_NOT_READY', 'INVALID_CURSOR', 'STORAGE_BUSY',
    'STORAGE_ERROR', 'CONFIG_ERROR', 'UNSUPPORTED_RUNTIME', 'SCHEMA_MISMATCH',
    'ALREADY_EXISTS', 'INTERNAL_ERROR',
] as const;
export type ErrorCode = typeof ERROR_CODES[number];
export class RequesterError extends Error {
    constructor(public readonly code: ErrorCode, message: string) { super(message); this.name = 'RequesterError'; }
}
export function fail(code: ErrorCode, message: string): never { throw new RequesterError(code, message); }
export function publicError(error: unknown): {
    code: ErrorCode;
    message: string;
} {
    if (error instanceof RequesterError)
        return { code: error.code, message: error.message };
    if (typeof error === 'object' && error !== null && 'errcode' in error) {
        const code = Number(error.errcode) & 0xff;
        if (code === 5 || code === 6)
            return { code: 'STORAGE_BUSY', message: 'Storage is busy. Retry the same idempotent operation.' };
        return { code: 'STORAGE_ERROR', message: 'The storage operation failed; no raw database details are disclosed.' };
    }
    return { code: 'INTERNAL_ERROR', message: 'Operation failed. See redacted diagnostics; do not assume an unconfirmed write failed.' };
}
