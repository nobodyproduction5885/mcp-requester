import { readFileSync, existsSync, readdirSync, lstatSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ROOT, run, args } from './common.js';
import { fail } from '../errors.js';
import { validateLockfile } from '../lockfile.js';

await run(() => {
    const options = args(['mode']);
    const mode = options.mode ?? 'release';
    if (!['release', 'bundle', 'artifact'].includes(mode))
        fail('INVALID_ARGUMENT', 'mode must be release, bundle or artifact.');

    const required = [
        'package.json',
        'runtime-policy.json',
        'scripts/preflight.mjs',
        'tsconfig.json',
        'tsconfig.adapters.json',
        'START-HERE.md',
        'README.md',
        'AGENTS.md',
        'src/service.ts',
        'src/mcp.ts',
        'src/cli.ts',
        'dist/service.js',
        'dist/mcp.js',
        'dist/mcp-schemas.js',
        'dist/cli.js',
        'sql/001_init.sql',
        'scripts/run-tests.mjs',
        'samples/projects.json',
        'docs/CONTRACT.md',
        'docs/SECURITY.md',
        'docs/ACCEPTANCE.md',
        'docs/BUILD-STATUS.md',
        'skills/submit-request/SKILL.md',
        'skills/handle-request/SKILL.md',
        'skills/return-report/SKILL.md'
    ];

    for (const file of required)
        if (!existsSync(join(ROOT, file)))
            fail('NOT_FOUND', `Required build file missing: ${file}`);

    const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    for (const version of Object.values({ ...manifest.dependencies, ...manifest.devDependencies }))
        if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/u.test(version))
            fail('CONFIG_ERROR', 'Direct dependency versions must be exact.');

    const lock = join(ROOT, 'package-lock.json');
    if (mode !== 'bundle') {
        if (!existsSync(lock))
            fail('CONFIG_ERROR', 'No resolved npm lockfile exists. A release/source artifact must retain the genuine package-lock.json from the accepted source tree.');
        const data = JSON.parse(readFileSync(lock, 'utf8'));
        validateLockfile(manifest, data);
    }

    if (mode === 'artifact') {
        if (!existsSync(join(ROOT, 'REPO-CAPABILITIES.json')))
            fail('NOT_FOUND', 'Source artifact is missing its repository capability declaration.');
        const forbidden = [
            'evidence',
            '.codex',
            '.local',
            'node_modules',
            'samples/dogfood'
        ];
        for (const path of forbidden)
            if (existsSync(join(ROOT, path)))
                fail('CONFIG_ERROR', `Release artifact contains forbidden private or task-owned path: ${path}`);
    }

    const violations: string[] = [];
    const excludedSourceDirs = new Set(['node_modules', '.local', '.git']);
    const forbiddenArtifactDirs = new Set(['node_modules', '.local', '.git', '.codex', 'evidence']);
    const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
            const path = join(dir, name);
            const stat = lstatSync(path);
            if (stat.isSymbolicLink())
                violations.push(relative(ROOT, path));
            else if (stat.isDirectory()) {
                // In artifact mode, a nested private/runtime directory is as
                // unsafe as a forbidden top-level directory: never skip it.
                if (mode === 'artifact' && forbiddenArtifactDirs.has(name))
                    violations.push(relative(ROOT, path));
                else if (!excludedSourceDirs.has(name))
                    walk(path);
            }
            else if (/\.(sqlite|db)(-wal|-shm)?$|\.env$/u.test(name))
                violations.push(relative(ROOT, path));
        }
    };
    walk(ROOT);

    if (violations.length)
        fail('CONFIG_ERROR', 'Private runtime data or symbolic links were found in bundle paths.');

    return {
        mode,
        requiredFiles: required.length,
        directVersionsPinned: true,
        resolvedLockfile: existsSync(lock),
        runtimeDataExcluded: true,
        artifactPrivacyChecked: mode === 'artifact',
        notice: mode === 'bundle'
            ? 'Bundle structure only; does not certify dependency install, SDK or real-host acceptance.'
            : mode === 'artifact'
                ? 'Curated source artifact checks passed; consult separate build, host and release evidence.'
                : 'Source-tree package checks passed; consult separate test and real-host evidence.'
    };
});
