import { readConfig, type Config } from './config.js';
import { authenticate } from './auth.js';
import { openDatabase } from './db.js';
import { assertSchema } from './migrations.js';
import { RequesterService } from './service.js';
export function createRuntime(config: Config = readConfig()) {
    process.umask(0o077);
    const db = openDatabase(config.dbPath);
    try {
        assertSchema(db);
        const context = authenticate(db, config);
        const service = new RequesterService(db, context);
        let closed = false;
        return { config, db, context, service, close() { if (!closed) {
                closed = true;
                db.close();
            } } };
    }
    catch (error) {
        db.close();
        throw error;
    }
}
