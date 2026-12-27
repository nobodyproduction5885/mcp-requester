import { args, required, run, absolute } from './common.js';
import { DatabaseSync } from 'node:sqlite';
import { assertRuntime } from '../db.js';
import { existingDatabasePath } from '../config.js';
import { restoreDatabase } from '../admin.js';
import { fail } from '../errors.js';
await run(() => {
    const options = args(['from', 'out', 'confirm']);
    if (required(options, 'confirm') !== 'restore-to-new-file')
        fail('INVALID_ARGUMENT', 'Use --confirm restore-to-new-file for this local administrative restore.');
    const source = existingDatabasePath(absolute(required(options, 'from')));
    const probe = new DatabaseSync(source, { readOnly: true });
    try {
        assertRuntime(probe);
    }
    finally {
        probe.close();
    }
    return { restored: restoreDatabase(source, absolute(required(options, 'out'))), next: 'Verify with doctor, stop all hosts, then explicitly update their database paths. Old cursors are invalid; take a fresh brief snapshot.' };
});
