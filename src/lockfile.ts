import { fail } from './errors.js';

type JsonObject = Record<string, unknown>;
function object(value: unknown): JsonObject {
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        fail('CONFIG_ERROR', 'Invalid dependency lockfile structure.');
    return value as JsonObject;
}
function sameMap(left: unknown, right: unknown): boolean {
    const a = object(left ?? {}), b = object(right ?? {});
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && a[key] === b[key]);
}
/** Structural consistency only. npm ci must separately verify downloaded package integrity. */
export function validateLockfile(packageValue: unknown, lockValue: unknown): void {
    const pkg = object(packageValue), lock = object(lockValue), packages = object(lock.packages);
    const root = object(packages['']);
    if (lock.lockfileVersion !== 3 || lock.name !== pkg.name || lock.version !== pkg.version ||
        root.name !== pkg.name || root.version !== pkg.version ||
        !sameMap(pkg.dependencies, root.dependencies) || !sameMap(pkg.devDependencies, root.devDependencies))
        fail('CONFIG_ERROR', 'Lockfile does not match package.json. Resolve dependencies deliberately, then rerun verification.');
    for (const [name, version] of Object.entries({ ...object(pkg.dependencies ?? {}), ...object(pkg.devDependencies ?? {}) })) {
        const entry = object(packages[`node_modules/${name}`]);
        if (entry.version !== version)
            fail('CONFIG_ERROR', 'A locked direct dependency differs from the exact requested version.');
    }
    for (const [path, value] of Object.entries(packages)) {
        if (path === '') continue;
        const entry = object(value);
        if (!path.startsWith('node_modules/') || typeof entry.version !== 'string' ||
            typeof entry.resolved !== 'string' || !entry.resolved.startsWith('https://') ||
            typeof entry.integrity !== 'string' || !/^sha(?:1|256|384|512)-[A-Za-z0-9+/]+={0,2}$/u.test(entry.integrity))
            fail('CONFIG_ERROR', 'This registry-only package requires versioned HTTPS lockfile entries with integrity hashes.');
    }
}
