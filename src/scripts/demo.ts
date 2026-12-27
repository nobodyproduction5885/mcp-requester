import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { run, ROOT, args } from './common.js';
import { fail } from '../errors.js';
await run(() => {
    args([]);
    const runId = randomUUID();
    function call(project: string, operation: string, payload: unknown): Record<string, unknown> {
        const env = { ...process.env };
        for (const key of Object.keys(env))
            if (key.startsWith('REQUESTER_'))
                delete env[key];
        const proc = spawnSync(process.execPath, [`--env-file=${join(ROOT, '.local', project + '.env')}`, join(ROOT, 'dist/cli.js'), operation, '--input', '-'], { input: JSON.stringify(payload), encoding: 'utf8', env, timeout: 15000, maxBuffer: 512 * 1024 });
        if (proc.status !== 0)
            fail('INTERNAL_ERROR', 'Demo CLI step failed. Check sample setup, Node/SQLite floors, and run the CLI step directly for its structured error.');
        let value: {
            ok: boolean;
            result: Record<string, unknown>;
        };
        try {
            value = JSON.parse(proc.stdout);
        }
        catch {
            return fail('INTERNAL_ERROR', 'CLI did not return JSON.');
        }
        if (!value.ok)
            fail('INTERNAL_ERROR', 'Demo operation failed.');
        return value.result;
    }
    const request = call('repo-a', 'request', { targetProjectId: 'repo-b', subject: 'Synthetic sample: preserve identifiers', body: 'Please describe how a sample exporter retains stable identifiers.', idempotencyKey: `demo:${runId}:request` });
    const requestId = request.requestId;
    const response = call('repo-b', 'respond', { requestId, requestRevision: 1, expectedRevision: 0, disposition: 'answered', body: 'Synthetic guidance: use source-id mode in the sample export fixture.', idempotencyKey: `demo:${runId}:response` });
    const report = call('repo-a', 'report', { requestId, responseRevision: 1, expectedRevision: 0, outcome: 'not_used', body: 'Synthetic protocol demonstration only. No real repository integration or export was executed.', idempotencyKey: `demo:${runId}:report` });
    const brief = call('repo-b', 'brief', { requestId });
    return { synthetic: true, request, response, report, providerBrief: brief };
});
