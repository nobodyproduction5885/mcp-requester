import { v, type Spec } from './validation.js';
import { ERROR_CODES } from './errors.js';
export const URGENCIES = ['normal', 'high', 'blocking'] as const;
export const DISPOSITIONS = ['needs_info', 'accepted', 'answered', 'alternative', 'declined'] as const;
export const OUTCOMES = ['helped', 'partly_helped', 'did_not_help', 'not_used', 'obsolete'] as const;
export const STATES = ['awaiting_response', 'awaiting_requester', 'provider_working', 'awaiting_report', 'declined', 'reported'] as const;
export type Urgency = typeof URGENCIES[number];
export type Disposition = typeof DISPOSITIONS[number];
export type Outcome = typeof OUTCOMES[number];
export type State = typeof STATES[number];
export type ObjectKind = 'request' | 'response' | 'report';
export interface CreateRequest {
    targetProjectId: string;
    subject: string;
    body: string;
    urgency: Urgency;
    refs: string[];
    idempotencyKey: string;
}
export interface ReviseRequest {
    requestId: string;
    expectedRevision: number;
    subject: string;
    body: string;
    urgency: Urgency;
    refs: string[];
    idempotencyKey: string;
}
export type RequestInput = CreateRequest | ReviseRequest;
export interface RespondInput {
    requestId: string;
    requestRevision: number;
    expectedRevision: number;
    disposition: Disposition;
    body: string;
    refs: string[];
    idempotencyKey: string;
}
export interface ReportInput {
    requestId: string;
    responseRevision: number;
    expectedRevision: number;
    outcome: Outcome;
    body: string;
    refs: string[];
    idempotencyKey: string;
}
export interface BriefInput {
    requestId?: string;
    sinceCursor?: string;
    pageCursor?: string;
    limit: number;
}
export interface RevisionBase {
    requestId: string;
    revision: number;
    body: string;
    refs: string[];
    recordedAt: string;
    authorPrincipalId: string;
    actingProjectId: string;
}
export interface RequestRevision extends RevisionBase {
    originProjectId: string;
    targetProjectId: string;
    subject: string;
    urgency: Urgency;
}
export interface ResponseRevision extends RevisionBase {
    requestRevision: number;
    disposition: Disposition;
}
export interface ReportRevision extends RevisionBase {
    responseRevision: number;
    outcome: Outcome;
}
export interface Exchange {
    request: RequestRevision;
    response: ResponseRevision | null;
    report: ReportRevision | null;
    state: State;
    staleResponse: boolean;
    staleReport: boolean;
}
export interface Summary {
    requestId: string;
    originProjectId: string;
    targetProjectId: string;
    subject: string;
    urgency: Urgency;
    requestRevision: number;
    responseRevision: number;
    reportRevision: number;
    disposition: Disposition | null;
    outcome: Outcome | null;
    state: State;
    staleResponse: boolean;
    staleReport: boolean;
    direction: 'incoming' | 'outgoing' | 'owner';
    nextAction: 'respond' | 'revise_request' | 'continue_provider_work' | 'report' | 'wait' | 'none';
    updatedAt: string;
}
export interface WriteResult {
    requestId: string;
    objectType: ObjectKind;
    revision: number;
    originProjectId: string;
    targetProjectId: string;
    state: State;
    recordedAt: string;
    delivery: {
        persisted: true;
        recipientBriefUpdated: true;
    };
}
export interface Change {
    requestId: string;
    kind: ObjectKind;
    objectRevision: number;
    recordedAt: string;
    exchange: Summary;
}
export type BriefResult = {
    kind: 'detail';
    projectId: string | null;
    exchange: Exchange;
} | {
    kind: 'snapshot';
    projectId: string | null;
    items: Summary[];
    nextPageCursor: string | null;
    nextCursor: string;
    hasMore: boolean;
} | {
    kind: 'changes';
    projectId: string | null;
    items: Change[];
    nextCursor: string;
    hasMore: boolean;
};
export const slugSpec = v.string(1, 63, '^[a-z0-9][a-z0-9-]*$');
export const idSpec = v.string(36, 36, '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$');
const keySpec = v.string(1, 128, '^[A-Za-z0-9][A-Za-z0-9._:/-]*$');
const refs = v.default(v.array(v.text(1024), 8), []);
const content = { subject: v.text(160), body: v.text(6000), urgency: v.default(v.enum(URGENCIES), 'normal'), refs, idempotencyKey: keySpec };
export const requestSpec = v.union(v.object({ targetProjectId: slugSpec, ...content }), v.object({ requestId: idSpec, expectedRevision: v.integer(1), ...content }));
export const respondSpec = v.object({ requestId: idSpec, requestRevision: v.integer(1), expectedRevision: v.integer(), disposition: v.enum(DISPOSITIONS), body: v.text(6000), refs, idempotencyKey: keySpec });
export const reportSpec = v.object({ requestId: idSpec, responseRevision: v.integer(1), expectedRevision: v.integer(), outcome: v.enum(OUTCOMES), body: v.text(6000), refs, idempotencyKey: keySpec });
export const briefSpec = v.object({ requestId: v.optional(idSpec), sinceCursor: v.optional(v.string(1, 2048)), pageCursor: v.optional(v.string(1, 2048)), limit: v.default(v.integer(1, 100), 25) });
const timestamp = v.string(24, 24, '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$');
const base = { requestId: idSpec, revision: v.integer(1), body: v.text(6000), refs: v.array(v.text(1024), 8), recordedAt: timestamp, authorPrincipalId: slugSpec, actingProjectId: slugSpec };
const requestRecord = v.object({ ...base, originProjectId: slugSpec, targetProjectId: slugSpec, subject: v.text(160), urgency: v.enum(URGENCIES) });
const responseRecord = v.object({ ...base, requestRevision: v.integer(1), disposition: v.enum(DISPOSITIONS) });
const reportRecord = v.object({ ...base, responseRevision: v.integer(1), outcome: v.enum(OUTCOMES) });
export const writeResultSpec = v.object({ requestId: idSpec, objectType: v.enum(['request', 'response', 'report']), revision: v.integer(1), originProjectId: slugSpec, targetProjectId: slugSpec, state: v.enum(STATES), recordedAt: timestamp, delivery: v.object({ persisted: v.literal(true), recipientBriefUpdated: v.literal(true) }) });
export const summarySpec = v.object({ requestId: idSpec, originProjectId: slugSpec, targetProjectId: slugSpec, subject: v.text(160), urgency: v.enum(URGENCIES), requestRevision: v.integer(1), responseRevision: v.integer(), reportRevision: v.integer(), disposition: v.nullable(v.enum(DISPOSITIONS)), outcome: v.nullable(v.enum(OUTCOMES)), state: v.enum(STATES), staleResponse: v.boolean(), staleReport: v.boolean(), direction: v.enum(['incoming', 'outgoing', 'owner']), nextAction: v.enum(['respond', 'revise_request', 'continue_provider_work', 'report', 'wait', 'none']), updatedAt: timestamp });
const exchangeSpec = v.object({ request: requestRecord, response: v.nullable(responseRecord), report: v.nullable(reportRecord), state: v.enum(STATES), staleResponse: v.boolean(), staleReport: v.boolean() });
const cursor = v.string(1, 2048);
export const briefResultSpec = v.union(v.object({ kind: v.literal('detail'), projectId: v.nullable(slugSpec), exchange: exchangeSpec }), v.object({ kind: v.literal('snapshot'), projectId: v.nullable(slugSpec), items: v.array(summarySpec, 100), nextPageCursor: v.nullable(cursor), nextCursor: cursor, hasMore: v.boolean() }), v.object({ kind: v.literal('changes'), projectId: v.nullable(slugSpec), items: v.array(v.object({ requestId: idSpec, kind: v.enum(['request', 'response', 'report']), objectRevision: v.integer(1), recordedAt: timestamp, exchange: summarySpec }), 100), nextCursor: cursor, hasMore: v.boolean() }));
export const errorSpec = v.object({ code: v.enum(ERROR_CODES), message: v.string(1, 500) });
export const envelopeSpec = (result: Spec): Spec => v.union(v.object({ ok: v.literal(true), result }), v.object({ ok: v.literal(false), error: errorSpec }));
export function derive(request: RequestRevision, response: ResponseRevision | null, report: ReportRevision | null): Pick<Exchange, 'state' | 'staleResponse' | 'staleReport'> {
    const staleResponse = response !== null && response.requestRevision !== request.revision;
    const staleReport = report !== null && (response === null || staleResponse || report.responseRevision !== response.revision);
    let state: State = 'awaiting_response';
    if (response && !staleResponse) {
        switch (response.disposition) {
            case 'needs_info':
                state = 'awaiting_requester';
                break;
            case 'accepted':
                state = 'provider_working';
                break;
            case 'declined':
                state = 'declined';
                break;
            default: state = report && !staleReport ? 'reported' : 'awaiting_report';
        }
    }
    return { state, staleResponse, staleReport };
}
export function summarize(e: Exchange, projectId: string | null): Summary {
    const r = e.request;
    const direction = projectId === null ? 'owner' : projectId === r.originProjectId ? 'outgoing' : 'incoming';
    let nextAction: Summary['nextAction'] = 'none';
    if (projectId !== null) {
        if (e.state === 'awaiting_response')
            nextAction = direction === 'incoming' ? 'respond' : 'wait';
        if (e.state === 'awaiting_requester')
            nextAction = direction === 'outgoing' ? 'revise_request' : 'wait';
        if (e.state === 'provider_working')
            nextAction = direction === 'incoming' ? 'continue_provider_work' : 'wait';
        if (e.state === 'awaiting_report')
            nextAction = direction === 'outgoing' ? 'report' : 'wait';
    }
    return { requestId: r.requestId, originProjectId: r.originProjectId, targetProjectId: r.targetProjectId, subject: r.subject, urgency: r.urgency, requestRevision: r.revision, responseRevision: e.response?.revision ?? 0, reportRevision: e.report?.revision ?? 0, disposition: e.response?.disposition ?? null, outcome: e.report?.outcome ?? null, state: e.state, staleResponse: e.staleResponse, staleReport: e.staleReport, direction, nextAction, updatedAt: [r.recordedAt, e.response?.recordedAt ?? '', e.report?.recordedAt ?? ''].sort().at(-1)! };
}
