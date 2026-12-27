import type { ErrorCode } from './errors.js';
export type Diagnostic = {
    event: 'startup' | 'operation' | 'notification_deferred' | 'shutdown' | 'error';
    code?: ErrorCode;
    operation?: string;
    durationMs?: number;
};
/** Deliberately whitelist fields instead of attempting to redact arbitrary objects. */
export function log(diagnostic: Diagnostic): void {
    const safe = { timestamp: new Date().toISOString(), event: diagnostic.event, ...(diagnostic.code ? { code: diagnostic.code } : {}), ...(diagnostic.operation ? { operation: diagnostic.operation } : {}), ...(diagnostic.durationMs !== undefined ? { durationMs: diagnostic.durationMs } : {}) };
    process.stderr.write(JSON.stringify(safe) + '\n');
}
