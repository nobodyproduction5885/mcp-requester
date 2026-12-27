import * as z from 'zod/v4';
import type { StandardSchemaWithJSON } from '@modelcontextprotocol/server';
import { parse, jsonSchema, type Spec } from './validation.js';
import { publicError } from './errors.js';
/** One contract: Zod invokes the same parser used by CLI and service calls.
 * Supply its explicit JSON representation because a transform cannot be inferred.
 * Root unions retain type:object for MCP while their branches stay strict.
 */
export function schemaFor(spec: Spec): StandardSchemaWithJSON<Record<string, unknown>, Record<string, unknown>> {
    const validator = z.unknown().transform((input, context) => {
        try {
            return parse<Record<string, unknown>>(spec, input);
        }
        catch (error) {
            context.addIssue({ code: 'custom', message: publicError(error).message });
            return z.NEVER;
        }
    });
    const convert = (options: {
        target: string;
    }): Record<string, unknown> => {
        if (!['draft-07', 'draft-2020-12'].includes(options.target))
            throw new Error('Unsupported JSON Schema dialect.');
        return { type: 'object', ...jsonSchema(spec) };
    };
    return { '~standard': {
            version: 1, vendor: 'requester-zod',
            validate(input) {
                const result = validator.safeParse(input);
                return result.success ? { value: result.data } : { issues: result.error.issues.map(issue => ({ message: issue.message })) };
            },
            jsonSchema: { input: convert, output: convert },
        } };
}
