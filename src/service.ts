import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { assertContext, type AuthContext } from './auth.js';
import { transaction } from './db.js';
import { assertSchema } from './migrations.js';
import { Store } from './store.js';
import { CursorCodec } from './cursors.js';
import { payloadHash } from './idempotency.js';
import { parse, type Spec } from './validation.js';
import { fail } from './errors.js';
import { requestSpec, respondSpec, reportSpec, briefSpec, writeResultSpec, briefResultSpec, summarize, type RequestInput, type RespondInput, type ReportInput, type BriefInput, type WriteResult, type BriefResult, type ObjectKind, type Exchange } from './domain.js';
/** Owns all four operations. Adapters only translate transport framing. */
export class RequesterService {
    readonly store: Store;
    private readonly cursors: CursorCodec;
    constructor(readonly db: DatabaseSync, readonly context: AuthContext) {
        assertSchema(db);
        this.store = new Store(db);
        this.cursors = new CursorCodec(db);
    }
    private scope(): string { return `${this.context.principalId}:${this.context.projectId ?? '*'}`; }
    private result(e: Exchange, objectType: ObjectKind, revision: number, recordedAt: string): WriteResult {
        return parse<WriteResult>(writeResultSpec, { requestId: e.request.requestId, objectType, revision, originProjectId: e.request.originProjectId, targetProjectId: e.request.targetProjectId, state: e.state, recordedAt, delivery: { persisted: true, recipientBriefUpdated: true } });
    }
    private write<T extends {
        idempotencyKey: string;
    }>(operation: 'request' | 'respond' | 'report', spec: Spec, input: unknown, work: (input: T, now: string, actor: string) => WriteResult): WriteResult {
        const value = parse<T>(spec, input);
        const hash = payloadHash(this.context.projectId, value);
        return transaction(this.db, true, () => {
            // Authorization precedes replay: a revoked identity cannot retrieve old private receipts.
            assertContext(this.db, this.context, true);
            const receipt = this.store.one('SELECT payload_sha256, result_json FROM idempotency_receipts WHERE principal_id = ? AND operation = ? AND idempotency_key = ?', this.context.principalId, operation, value.idempotencyKey);
            if (receipt) {
                if (receipt.payload_sha256 !== hash)
                    fail('IDEMPOTENCY_CONFLICT', 'This idempotency key was already used for a different payload or represented project.');
                return parse<WriteResult>(writeResultSpec, JSON.parse(String(receipt.result_json)));
            }
            const now = new Date().toISOString();
            const result = work(value, now, this.context.projectId!);
            this.store.run('INSERT INTO idempotency_receipts VALUES (?, ?, ?, ?, ?, ?, ?, ?)', this.context.principalId, operation, value.idempotencyKey, hash, result.requestId, result.revision, JSON.stringify(result), now);
            return result;
        });
    }
    request(input: unknown): WriteResult {
        return this.write<RequestInput>('request', requestSpec, input, (value, now, actor) => {
            let requestId: string, target: string, revision: number;
            if ('requestId' in value) {
                const current = this.store.exchange(value.requestId, this.context);
                if (current.request.originProjectId !== actor)
                    fail('FORBIDDEN', 'Only the originating project may revise a request.');
                if (current.request.revision !== value.expectedRevision)
                    fail('REVISION_CONFLICT', 'Request revision changed. Read the current brief before deciding how to retry.');
                requestId = value.requestId;
                target = current.request.targetProjectId;
                revision = current.request.revision + 1;
            }
            else {
                requestId = randomUUID();
                target = value.targetProjectId;
                revision = 1;
                if (target === actor)
                    fail('INVALID_ARGUMENT', 'A cross-project request must target a different project.');
            }
            const targetRow = this.store.one('SELECT active FROM projects WHERE project_id = ?', target);
            if (!targetRow)
                fail('TARGET_NOT_FOUND', 'Target project is not registered.');
            if (targetRow.active !== 1)
                fail('TARGET_INACTIVE', 'Target project is inactive.');
            if (revision === 1)
                this.store.run('INSERT INTO requests VALUES (?, ?, ?, ?)', requestId, actor, target, now);
            this.store.run('INSERT INTO request_revisions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', requestId, revision, value.subject, value.body, value.urgency, JSON.stringify(value.refs), now, this.context.principalId, actor);
            this.store.addEvent(target, requestId, 'request', revision, now);
            return this.result(this.store.exchange(requestId, this.context), 'request', revision, now);
        });
    }
    respond(input: unknown): WriteResult {
        return this.write<RespondInput>('respond', respondSpec, input, (value, now, actor) => {
            const e = this.store.exchange(value.requestId, this.context);
            if (actor !== e.request.targetProjectId)
                fail('FORBIDDEN', 'Only the target project may respond.');
            if (value.requestRevision !== e.request.revision)
                fail('STALE_REQUEST', 'Read the current request revision before responding.');
            if (value.expectedRevision !== (e.response?.revision ?? 0))
                fail('REVISION_CONFLICT', 'Response revision changed. Read the brief before retrying.');
            const revision = value.expectedRevision + 1;
            this.store.run('INSERT INTO response_revisions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', value.requestId, revision, value.requestRevision, value.disposition, value.body, JSON.stringify(value.refs), now, this.context.principalId, actor);
            this.store.addEvent(e.request.originProjectId, value.requestId, 'response', revision, now);
            return this.result(this.store.exchange(value.requestId, this.context), 'response', revision, now);
        });
    }
    report(input: unknown): WriteResult {
        return this.write<ReportInput>('report', reportSpec, input, (value, now, actor) => {
            const e = this.store.exchange(value.requestId, this.context);
            if (actor !== e.request.originProjectId)
                fail('FORBIDDEN', 'Only the originating project may report consumer use.');
            if (!e.response)
                fail('REPORT_NOT_READY', 'A usable provider response must exist before a report.');
            if (e.staleResponse || value.responseRevision !== e.response.revision)
                fail('STALE_RESPONSE', 'The response is no longer current. Read the brief and evaluate the current response.');
            if (!['answered', 'alternative'].includes(e.response.disposition))
                fail('REPORT_NOT_READY', 'Only an answered or alternative response is ready for a report.');
            if (value.expectedRevision !== (e.report?.revision ?? 0))
                fail('REVISION_CONFLICT', 'Report revision changed. Read the brief before retrying.');
            const revision = value.expectedRevision + 1;
            this.store.run('INSERT INTO report_revisions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', value.requestId, revision, value.responseRevision, value.outcome, value.body, JSON.stringify(value.refs), now, this.context.principalId, actor);
            this.store.addEvent(e.request.targetProjectId, value.requestId, 'report', revision, now);
            return this.result(this.store.exchange(value.requestId, this.context), 'report', revision, now);
        });
    }
    brief(input: unknown = {}): BriefResult {
        const value = parse<BriefInput>(briefSpec, input);
        if ([value.requestId, value.sinceCursor, value.pageCursor].filter(x => x !== undefined).length > 1)
            fail('INVALID_ARGUMENT', 'requestId, sinceCursor, and pageCursor are mutually exclusive.');
        return transaction(this.db, false, () => {
            assertContext(this.db, this.context);
            const projectId = this.context.projectId;
            if (value.requestId)
                return parse<BriefResult>(briefResultSpec, { kind: 'detail', projectId, exchange: this.store.exchange(value.requestId, this.context) });
            const high = this.store.highWatermark();
            if (value.sinceCursor) {
                const cursor = this.cursors.decode(value.sinceCursor, this.scope(), 'changes', high);
                const events = this.store.events(projectId, cursor.watermark, high, value.limit + 1);
                const hasMore = events.length > value.limit;
                const page = events.slice(0, value.limit);
                // Advance only through actually returned rows when a page is truncated.
                const through = hasMore ? page.at(-1)!.seq : high;
                const items = page.map(event => ({ requestId: event.requestId, kind: event.kind, objectRevision: event.objectRevision, recordedAt: event.recordedAt, exchange: summarize(this.store.exchange(event.requestId, this.context, event.seq), projectId) }));
                return parse<BriefResult>(briefResultSpec, { kind: 'changes', projectId, items, nextCursor: this.cursors.encode(this.scope(), 'changes', through), hasMore });
            }
            const cursor = value.pageCursor ? this.cursors.decode(value.pageCursor, this.scope(), 'snapshot', high) : null;
            const watermark = cursor?.watermark ?? high;
            const ids = this.store.snapshotIds(this.context, watermark, cursor?.lastId ?? '', value.limit + 1);
            const hasMore = ids.length > value.limit;
            const page = ids.slice(0, value.limit);
            const items = page.map(id => summarize(this.store.exchange(id, this.context, watermark), projectId));
            return parse<BriefResult>(briefResultSpec, { kind: 'snapshot', projectId, items, nextPageCursor: hasMore ? this.cursors.encode(this.scope(), 'snapshot', watermark, page.at(-1)!) : null, nextCursor: this.cursors.encode(this.scope(), 'changes', watermark), hasMore });
        });
    }
    /** Connected-client attention only. No persistent seen/ack/read mutation. */
    attentionHighWatermark(): number {
        return transaction(this.db, false, () => {
            assertContext(this.db, this.context);
            const project = this.context.projectId;
            const row = project === null ? this.store.one('SELECT COALESCE(MAX(seq), 0) AS n FROM change_events') : this.store.one('SELECT COALESCE(MAX(seq), 0) AS n FROM change_events WHERE project_id = ?', project);
            return Number(row!.n);
        });
    }
}
