import { fail } from './errors.js';
/** Small declarative contract vocabulary. It is shared by service validation,
 * JSON Schema publication, and the Zod MCP bridge; it is not a second API. */
export interface Spec {
    kind: 'string' | 'integer' | 'boolean' | 'literal' | 'array' | 'object' | 'union' | 'nullable';
    min?: number;
    max?: number;
    pattern?: string;
    values?: readonly string[];
    value?: string | number | boolean;
    props?: Record<string, Spec>;
    item?: Spec;
    variants?: readonly Spec[];
    optional?: boolean;
    defaultValue?: unknown;
    nonblank?: boolean;
}
export const v = {
    string: (min = 0, max = 6000, pattern?: string): Spec => ({ kind: 'string', min, max, ...(pattern ? { pattern } : {}) }),
    text: (max: number): Spec => ({ kind: 'string', min: 1, max, nonblank: true }),
    enum: (values: readonly string[]): Spec => ({ kind: 'string', values }),
    integer: (min = 0, max = Number.MAX_SAFE_INTEGER): Spec => ({ kind: 'integer', min, max }),
    boolean: (): Spec => ({ kind: 'boolean' }),
    literal: (value: string | number | boolean): Spec => ({ kind: 'literal', value }),
    array: (item: Spec, max: number): Spec => ({ kind: 'array', item, max }),
    object: (props: Record<string, Spec>): Spec => ({ kind: 'object', props }),
    union: (...variants: Spec[]): Spec => ({ kind: 'union', variants }),
    nullable: (item: Spec): Spec => ({ kind: 'nullable', item }),
    optional: (spec: Spec): Spec => ({ ...spec, optional: true }),
    default: (spec: Spec, defaultValue: unknown): Spec => ({ ...spec, optional: true, defaultValue }),
};
function invalid(path: string): never { return fail('INVALID_ARGUMENT', `Invalid value at ${path}. See the published contract.`); }
export function parse<T>(spec: Spec, input: unknown, path = 'input'): T {
    if (input === undefined) {
        if ('defaultValue' in spec)
            return structuredClone(spec.defaultValue) as T;
        if (spec.optional)
            return undefined as T;
        return invalid(path);
    }
    let value: unknown = input;
    switch (spec.kind) {
        case 'string':
            if (typeof input !== 'string' || input.includes('\0') ||
                (spec.min !== undefined && input.length < spec.min) ||
                (spec.max !== undefined && input.length > spec.max) ||
                (spec.pattern && !new RegExp(spec.pattern).test(input)) ||
                (spec.values && !spec.values.includes(input)) || (spec.nonblank && !input.trim()))
                invalid(path);
            break;
        case 'integer':
            if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < (spec.min ?? 0) || input > (spec.max ?? Number.MAX_SAFE_INTEGER))
                invalid(path);
            break;
        case 'boolean':
            if (typeof input !== 'boolean')
                invalid(path);
            break;
        case 'literal':
            if (input !== spec.value)
                invalid(path);
            break;
        case 'nullable':
            if (input !== null)
                value = parse(spec.item!, input, path);
            break;
        case 'array':
            if (!Array.isArray(input) || input.length > (spec.max ?? 100))
                invalid(path);
            value = input.map((item, index) => parse(spec.item!, item, `${path}[${index}]`));
            break;
        case 'object': {
            if (typeof input !== 'object' || input === null || Array.isArray(input))
                invalid(path);
            const proto = Object.getPrototypeOf(input);
            if (proto !== Object.prototype && proto !== null)
                invalid(path);
            const props = spec.props!;
            if (Object.keys(input).some(key => !Object.hasOwn(props, key)))
                invalid(path);
            const result: Record<string, unknown> = {};
            for (const [key, child] of Object.entries(props)) {
                const parsed = parse(child, Object.hasOwn(input, key) ? (input as Record<string, unknown>)[key] : undefined, `${path}.${key}`);
                if (parsed !== undefined)
                    result[key] = parsed;
            }
            value = result;
            break;
        }
        case 'union': {
            for (const variant of spec.variants!) {
                try {
                    return parse<T>(variant, input, path);
                }
                catch (error) {
                    if (!(error instanceof Error) || !('code' in error) || error.code !== 'INVALID_ARGUMENT')
                        throw error;
                }
            }
            return invalid(path);
        }
    }
    return value as T;
}
export function jsonSchema(spec: Spec): Record<string, unknown> {
    let schema: Record<string, unknown>;
    switch (spec.kind) {
        case 'string':
            schema = { type: 'string', ...(spec.min !== undefined ? { minLength: spec.min } : {}), ...(spec.max !== undefined ? { maxLength: spec.max } : {}), ...(spec.pattern ? { pattern: spec.pattern } : {}), ...(spec.values ? { enum: spec.values } : {}) };
            break;
        case 'integer':
            schema = { type: 'integer', minimum: spec.min ?? 0, maximum: spec.max ?? Number.MAX_SAFE_INTEGER };
            break;
        case 'boolean':
            schema = { type: 'boolean' };
            break;
        case 'literal':
            schema = { type: typeof spec.value, const: spec.value };
            break;
        case 'array':
            schema = { type: 'array', items: jsonSchema(spec.item!), maxItems: spec.max };
            break;
        case 'object':
            schema = { type: 'object', properties: Object.fromEntries(Object.entries(spec.props!).map(([k, s]) => [k, jsonSchema(s)])), required: Object.entries(spec.props!).filter(([, s]) => !s.optional).map(([k]) => k), additionalProperties: false };
            break;
        case 'union':
            schema = { anyOf: spec.variants!.map(jsonSchema) };
            break;
        case 'nullable':
            schema = { anyOf: [jsonSchema(spec.item!), { type: 'null' }] };
            break;
    }
    if ('defaultValue' in spec)
        schema.default = spec.defaultValue;
    return schema;
}
