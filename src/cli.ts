#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { open, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import type { RequesterService } from './service.js';
import { createRuntime } from './runtime.js';
import { fail, publicError } from './errors.js';
import { log } from './logging.js';
const MAX_INPUT = 128 * 1024;
export const HELP = `Requester — four project communication operations\n\nrequester <request|respond|report|brief> [--input file.json|- | --json '{...}'] [--pretty]\n\nIdentity and the shared database path come from REQUESTER_* environment variables.\nBrief without input reads a compact snapshot. Other commands require input.\nExample: node --env-file=.local/repo-a.env dist/cli.js request --input samples/request.json\nNo command runs code, follows references, creates issues, or launches another agent.\n`;
async function readBoundedInput(file: string): Promise<string> {
    if (file !== '-') {
        const handle = await open(file, 'r');
        try {
            const stat = await handle.stat();
            if (!stat.isFile() || stat.size > MAX_INPUT)
                fail('INVALID_ARGUMENT', 'Input must be a regular JSON file no larger than 128 KiB.');
            const bytes = Buffer.alloc(MAX_INPUT + 1);
            let total = 0;
            while (total <= MAX_INPUT) {
                const { bytesRead } = await handle.read(bytes, total, bytes.length - total, null);
                if (bytesRead === 0)
                    break;
                total += bytesRead;
            }
            if (total > MAX_INPUT)
                fail('INVALID_ARGUMENT', 'Input exceeds 128 KiB.');
            return bytes.subarray(0, total).toString('utf8');
        }
        finally {
            await handle.close();
        }
    }
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += bytes.length;
        if (size > MAX_INPUT)
            fail('INVALID_ARGUMENT', 'Input exceeds 128 KiB.');
        chunks.push(bytes);
    }
    return Buffer.concat(chunks).toString('utf8');
}
export interface Invocation {
    command: 'request' | 'respond' | 'report' | 'brief';
    input: unknown;
    pretty: boolean;
}
export async function parseCli(args: string[]): Promise<Invocation | null> {
    let parsed: ReturnType<typeof parseArgs>;
    try {
        parsed = parseArgs({ args, strict: true, allowPositionals: true, options: { input: { type: 'string' }, json: { type: 'string' }, pretty: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } });
    }
    catch {
        fail('INVALID_ARGUMENT', 'Unknown or malformed CLI option. Use --help.');
    }
    if (parsed.values.help === true)
        return null;
    const [command] = parsed.positionals;
    if (parsed.positionals.length !== 1 || !['request', 'respond', 'report', 'brief'].includes(command ?? ''))
        fail('INVALID_ARGUMENT', 'Use exactly one of request, respond, report, or brief.');
    if (parsed.values.input !== undefined && parsed.values.json !== undefined)
        fail('INVALID_ARGUMENT', '--input and --json are mutually exclusive.');
    let text = typeof parsed.values.json === 'string' ? parsed.values.json : typeof parsed.values.input === 'string' ? await readBoundedInput(parsed.values.input) : command === 'brief' ? '{}' : '';
    if (!text || Buffer.byteLength(text) > MAX_INPUT)
        fail('INVALID_ARGUMENT', 'Provide bounded JSON through --input or --json.');
    if (text.charCodeAt(0) === 0xfeff)
        text = text.slice(1);
    let input: unknown;
    try {
        input = JSON.parse(text);
    }
    catch {
        fail('INVALID_ARGUMENT', 'Input is not valid JSON.');
    }
    return { command: command as Invocation['command'], input, pretty: parsed.values.pretty === true };
}
export function executeCli(service: RequesterService, invocation: Invocation): unknown { return service[invocation.command](invocation.input); }
export async function main(): Promise<void> {
    let runtime: ReturnType<typeof createRuntime> | undefined;
    let pretty = false;
    try {
        const invocation = await parseCli(process.argv.slice(2));
        if (!invocation) {
            process.stdout.write(HELP);
            return;
        }
        pretty = invocation.pretty;
        runtime = createRuntime();
        const start = performance.now();
        const result = executeCli(runtime.service, invocation);
        process.stdout.write(JSON.stringify({ ok: true, result }, null, pretty ? 2 : undefined) + '\n');
        log({ event: 'operation', operation: invocation.command, durationMs: Math.round(performance.now() - start) });
    }
    catch (error) {
        const safe = publicError(error);
        process.stdout.write(JSON.stringify({ ok: false, error: safe }, null, pretty ? 2 : undefined) + '\n');
        log({ event: 'error', code: safe.code });
        process.exitCode = 1;
    }
    finally {
        runtime?.close();
    }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
    await main();
