import { createHash } from 'node:crypto';
export function canonicalJson(value: unknown): string {
    if (value === null || typeof value !== 'object')
        return JSON.stringify(value);
    if (Array.isArray(value))
        return `[${value.map(canonicalJson).join(',')}]`;
    return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(',')}}`;
}
export function payloadHash(projectId: string | null, input: unknown): string {
    // Effective project is significant for a single owner using multiple adapter sessions.
    return createHash('sha256').update(canonicalJson({ actingProjectId: projectId, input })).digest('hex');
}
