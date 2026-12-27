import { createHmac, timingSafeEqual } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { fail } from './errors.js';
import { parse, v } from './validation.js';
export interface Cursor {
    version: 1;
    databaseId: string;
    scope: string;
    kind: 'changes' | 'snapshot';
    watermark: number;
    lastId?: string;
}
const spec = v.object({ version: v.literal(1), databaseId: v.string(36, 36), scope: v.string(1, 180), kind: v.enum(['changes', 'snapshot']), watermark: v.integer(), lastId: v.optional(v.string(36, 36)) });
export class CursorCodec {
    private readonly key: Buffer;
    readonly databaseId: string;
    constructor(db: DatabaseSync) {
        const values = Object.fromEntries(db.prepare("SELECT key, value FROM settings WHERE key IN ('database_id','cursor_key')").all().map(r => [String(r.key), String(r.value)]));
        if (!values.cursor_key || !/^[a-f0-9]{64}$/.test(values.cursor_key) || !values.database_id)
            fail('SCHEMA_MISMATCH', 'Database cursor metadata is missing.');
        this.key = Buffer.from(values.cursor_key, 'hex');
        this.databaseId = values.database_id;
    }
    encode(scope: string, kind: Cursor['kind'], watermark: number, lastId?: string): string {
        const data: Cursor = { version: 1, databaseId: this.databaseId, scope, kind, watermark, ...(lastId ? { lastId } : {}) };
        const encoded = Buffer.from(JSON.stringify(data)).toString('base64url');
        return `${encoded}.${createHmac('sha256', this.key).update(encoded).digest('base64url')}`;
    }
    decode(token: string, scope: string, kind: Cursor['kind'], currentHigh: number): Cursor {
        const bad = (): never => fail('INVALID_CURSOR', 'Invalid, foreign, or obsolete cursor. Start a new brief snapshot.');
        try {
            if (token.length > 2048 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token))
                return bad();
            const [encoded, signature] = token.split('.');
            const expected = createHmac('sha256', this.key).update(encoded!).digest();
            const actual = Buffer.from(signature!, 'base64url');
            if (actual.length !== expected.length || !timingSafeEqual(actual, expected) || actual.toString('base64url') !== signature)
                return bad();
            const decoded = Buffer.from(encoded!, 'base64url');
            if (decoded.toString('base64url') !== encoded)
                return bad();
            const payload = parse<Cursor>(spec, JSON.parse(decoded.toString('utf8')));
            if (payload.databaseId !== this.databaseId || payload.scope !== scope || payload.kind !== kind || payload.watermark > currentHigh || (kind === 'changes' && payload.lastId !== undefined) || (kind === 'snapshot' && payload.lastId === undefined))
                return bad();
            return payload;
        }
        catch {
            return bad();
        }
    }
}
