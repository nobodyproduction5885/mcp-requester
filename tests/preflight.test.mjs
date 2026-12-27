import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, mkdirSync, cpSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { meetsRuntime } from '../scripts/preflight.mjs';
const root = new URL('../', import.meta.url);
const policy = JSON.parse(readFileSync(new URL('runtime-policy.json', root), 'utf8'));
test('source preflight retains Node24 and SQLite3.51.3 production floors', () => {
    assert.deepEqual(policy, { nodeMajor: 24, minimumSqlite: '3.51.3' });
    for (const version of ['3.51.3', '3.52.0', '4.0.0']) assert.equal(meetsRuntime('24.0.0', version, policy), true);
    for (const [node, sqlite] of [['22.16.0', '3.52.0'], ['25.0.0', '3.52.0'], ['24.0.0', '3.51.2'], ['24.0.0', null], ['24.0.0', 'garbage']])
        assert.equal(meetsRuntime(node, sqlite, policy), false);
});
test('fresh source preflight needs neither dist nor npm packages and ignores database credentials', t => {
    const dir = mkdtempSync(join(tmpdir(), 'requester-source-preflight-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    mkdirSync(join(dir, 'scripts'));
    for (const file of ['package.json', 'runtime-policy.json', 'scripts/preflight.mjs']) cpSync(new URL(file, root), join(dir, file));
    const result = spawnSync(process.execPath, [join(dir, 'scripts/preflight.mjs')], {
        encoding: 'utf8', timeout: 10000,
        env: { ...process.env, REQUESTER_DB_PATH: join(dir, 'must-not-be-opened.sqlite'), REQUESTER_PROJECT_TOKEN: 'synthetic-sentinel-not-a-real-token' },
    });
    const output = JSON.parse(result.stdout);
    assert.equal(result.status, output.ok ? 0 : 1);
    assert.equal(output.databaseOpened, 'memory-only');
    assert.equal(existsSync(join(dir, 'must-not-be-opened.sqlite')), false);
    assert.equal(output.lockfilePresent, false);
    assert.equal(output.directDependenciesExact, true);
    assert.equal(result.stdout.includes('synthetic-sentinel'), false);
    assert.equal(result.stderr.includes('synthetic-sentinel'), false);
});
test('source preflight rejects runtime-bypass arguments', () => {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('scripts/preflight.mjs', root)), '--skip-runtime'], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.equal(JSON.parse(result.stderr).error, 'PREFLIGHT_CONFIGURATION_ERROR');
});
test('Git enforces LF bytes for migrations across operating systems', () => {
    assert.match(readFileSync(new URL('.gitattributes', root), 'utf8'), /^\* text=auto eol=lf$/m);
});
