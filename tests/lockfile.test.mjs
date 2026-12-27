import test from 'node:test';
import assert from 'node:assert/strict';
import { validateLockfile } from '../dist/lockfile.js';
import { MIN_SQLITE, NODE_MAJOR } from '../dist/db.js';
import { readFileSync } from 'node:fs';
const pkg = { name: 'synthetic-fixture', version: '0.1.0', dependencies: { example: '1.2.3' }, devDependencies: { helper: '2.0.0' } };
// Test-only structural fixtures; not a resolved npm lockfile or downloaded-package proof.
function lock() {
    const entry = version => ({ version, resolved: 'https://registry.npmjs.org/synthetic.tgz', integrity: 'sha512-dGVzdA==' });
    return { name: pkg.name, version: pkg.version, lockfileVersion: 3, packages: {
        '': structuredClone(pkg), 'node_modules/example': entry('1.2.3'), 'node_modules/helper': entry('2.0.0'),
    } };
}
test('release lock structural validation accepts matching exact direct dependency records', () => assert.doesNotThrow(() => validateLockfile(pkg, lock())));
for (const [label, mutate] of [
    ['stale root dependencies', l => { l.packages[''].dependencies.example = '1.0.0'; }],
    ['wrong package identity', l => { l.name = 'other'; }],
    ['missing direct dependency', l => { delete l.packages['node_modules/helper']; }],
    ['wrong resolved version', l => { l.packages['node_modules/example'].version = '1.0.0'; }],
    ['missing integrity', l => { delete l.packages['node_modules/helper'].integrity; }],
    ['local package reference', l => { l.packages['node_modules/example'].resolved = 'file:../unsafe'; }],
]) test(`release gate rejects ${label}`, () => { const value = lock(); mutate(value); assert.throws(() => validateLockfile(pkg, value), { code: 'CONFIG_ERROR' }); });
test('compiled database gates use the same policy as source preflight', () => {
    const policy = JSON.parse(readFileSync(new URL('../runtime-policy.json', import.meta.url), 'utf8'));
    assert.equal(MIN_SQLITE, policy.minimumSqlite); assert.equal(NODE_MAJOR, policy.nodeMajor);
});
