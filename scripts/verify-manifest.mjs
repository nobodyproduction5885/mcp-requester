#!/usr/bin/env node
// The archived checksum list belongs only to the original, unmodified ZIP.
import { readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { createHash } from 'node:crypto';
const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== '--root') {
    process.stderr.write('Use --root <original-unmodified-ZIP-folder>. This is not a Git checkout verifier.\n');
    process.exitCode = 1;
} else {
    const root = resolve(args[1]);
    let count = 0;
    for (const line of readFileSync(resolve(root, 'MANIFEST.sha256'), 'utf8').trim().split(/\r?\n/u)) {
        const match = /^([a-f0-9]{64})  (.+)$/u.exec(line);
        if (!match) throw new Error('Malformed manifest.');
        const path = resolve(root, match[2]);
        if (!path.startsWith(root.endsWith(sep) ? root : root + sep)) throw new Error('Unsafe manifest path.');
        const hash = createHash('sha256').update(readFileSync(path)).digest('hex');
        if (hash !== match[1]) throw new Error(`Hash mismatch: ${match[2]}`);
        count++;
    }
    console.log(JSON.stringify({ ok: true, verifiedFiles: count, scope: 'original-zip' }));
}
