import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { derive, type Exchange, type RequestRevision, type ResponseRevision, type ReportRevision, type ObjectKind } from './domain.js';
import type { AuthContext } from './auth.js';
import { canRead } from './auth.js';
import { fail } from './errors.js';
type Row = Record<string, unknown>;
export interface EventRow {
    seq: number;
    projectId: string;
    requestId: string;
    kind: ObjectKind;
    objectRevision: number;
    recordedAt: string;
}
/** SQL identifiers below come only from fixed internal enums, never caller strings. */
export class Store {
    private readonly prepared = new Map<string, ReturnType<DatabaseSync['prepare']>>();
    constructor(readonly db: DatabaseSync) { }
    statement(sql: string) { let statement = this.prepared.get(sql); if (!statement) {
        statement = this.db.prepare(sql);
        this.prepared.set(sql, statement);
    } return statement; }
    one(sql: string, ...args: SQLInputValue[]): Row | undefined { return this.statement(sql).get(...args); }
    all(sql: string, ...args: SQLInputValue[]): Row[] { return this.statement(sql).all(...args); }
    run(sql: string, ...args: SQLInputValue[]): void { this.statement(sql).run(...args); }
    highWatermark(): number { return Number(this.one('SELECT COALESCE(MAX(seq), 0) AS n FROM change_events')!.n); }
    header(requestId: string, context: AuthContext): Row {
        const row = this.one('SELECT * FROM requests WHERE request_id = ?', requestId);
        if (!row || !canRead(context, String(row.origin_project_id), String(row.target_project_id)))
            fail('NOT_FOUND', 'Request not found.');
        return row;
    }
    latest(kind: ObjectKind, requestId: string, watermark?: number): Row | undefined {
        const table = kind === 'request' ? 'request_revisions' : kind === 'response' ? 'response_revisions' : 'report_revisions';
        if (watermark === undefined)
            return this.one(`SELECT * FROM ${table} WHERE request_id = ? ORDER BY revision DESC LIMIT 1`, requestId);
        return this.one(`SELECT r.* FROM ${table} r JOIN change_events e ON e.request_id = r.request_id AND e.object_revision = r.revision AND e.kind = ? WHERE r.request_id = ? AND e.seq <= ? ORDER BY r.revision DESC LIMIT 1`, kind, requestId, watermark);
    }
    exchange(requestId: string, context: AuthContext, watermark?: number): Exchange {
        const header = this.header(requestId, context);
        const requestRow = this.latest('request', requestId, watermark);
        if (!requestRow)
            fail('NOT_FOUND', 'Request not found in this snapshot.');
        const request: RequestRevision = {
            ...base(requestRow), originProjectId: String(header.origin_project_id), targetProjectId: String(header.target_project_id),
            subject: String(requestRow.subject), urgency: requestRow.urgency as RequestRevision['urgency'],
        };
        const responseRow = this.latest('response', requestId, watermark);
        const reportRow = this.latest('report', requestId, watermark);
        const response: ResponseRevision | null = responseRow ? { ...base(responseRow), requestRevision: Number(responseRow.request_revision), disposition: responseRow.disposition as ResponseRevision['disposition'] } : null;
        const report: ReportRevision | null = reportRow ? { ...base(reportRow), responseRevision: Number(reportRow.response_revision), outcome: reportRow.outcome as ReportRevision['outcome'] } : null;
        return { request, response, report, ...derive(request, response, report) };
    }
    snapshotIds(context: AuthContext, watermark: number, after: string, count: number): string[] {
        const project = context.projectId;
        const acl = project === null ? '' : 'AND (h.origin_project_id = ? OR h.target_project_id = ?)';
        const args: SQLInputValue[] = [watermark, after, ...(project === null ? [] : [project, project]), count];
        return this.all(`SELECT h.request_id FROM requests h JOIN change_events e ON e.request_id = h.request_id AND e.kind = 'request' AND e.object_revision = 1 WHERE e.seq <= ? AND h.request_id > ? ${acl} ORDER BY h.request_id ASC LIMIT ?`, ...args).map(r => String(r.request_id));
    }
    events(projectId: string | null, after: number, through: number, count: number): EventRow[] {
        const acl = projectId === null ? '' : 'AND project_id = ?';
        const args: SQLInputValue[] = [after, through, ...(projectId === null ? [] : [projectId]), count];
        return this.all(`SELECT * FROM change_events WHERE seq > ? AND seq <= ? ${acl} ORDER BY seq ASC LIMIT ?`, ...args).map(row => ({ seq: Number(row.seq), projectId: String(row.project_id), requestId: String(row.request_id), kind: row.kind as ObjectKind, objectRevision: Number(row.object_revision), recordedAt: String(row.recorded_at) }));
    }
    addEvent(projectId: string, requestId: string, kind: ObjectKind, revision: number, now: string): void {
        this.run('INSERT INTO change_events (project_id, request_id, kind, object_revision, recorded_at) VALUES (?, ?, ?, ?, ?)', projectId, requestId, kind, revision, now);
    }
}
function base(row: Row) {
    return { requestId: String(row.request_id), revision: Number(row.revision), body: String(row.body), refs: JSON.parse(String(row.refs_json)) as string[], recordedAt: String(row.recorded_at), authorPrincipalId: String(row.author_principal_id), actingProjectId: String(row.acting_project_id) };
}
