import {
  consumeAiQuota,
  describeError,
  recordAiSpend,
  releaseAiReservation,
  type QuotaResult,
} from './auth.ts';
import { jsonResponse, preflightResponse } from './cors.ts';
import { createOpenAIResponse, getTextModel, parseJsonOutput } from './openai.ts';
import { estimateResponseCost } from './pricing.ts';

/**
 * The request lifecycle every paid text function shares, written once for the
 * tutor functions: approval + budget reservation, body parsing, one or more
 * OpenAI calls each recorded at its real cost, and a refund whenever the
 * request ends without having reached OpenAI (bad input, missing key).
 *
 * The rules are the same ones the older functions spell out inline: commit as
 * soon as a call is dispatched, refund only what was certainly never billed.
 */

export type JsonSchema = Record<string, unknown>;

export type AiCaller = {
  /** One structured-output call; returns the parsed JSON. */
  structured<T>(options: {
    name: string;
    schema: JsonSchema;
    system: string;
    user: unknown;
    timeoutMs?: number;
  }): Promise<T>;
};

export class BadRequest extends Error {}

export function serveAiFunction(
  handle: (
    body: Record<string, unknown>,
    ai: AiCaller,
    request: Request,
  ) => Promise<Response>,
) {
  Deno.serve(async (request) => {
    if (request.method === 'OPTIONS') return preflightResponse(request);
    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed.' }, 405, request);
    }

    let quota: QuotaResult | null = null;
    let settled = false;
    const markDispatched = () => {
      settled = true;
    };

    try {
      quota = await consumeAiQuota(request);

      let body: unknown;
      try {
        body = await request.json();
      } catch {
        throw new BadRequest('Invalid JSON body.');
      }
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw new BadRequest('Expected a JSON object.');
      }

      const ai: AiCaller = {
        async structured<T>({
          name,
          schema,
          system,
          user,
          timeoutMs,
        }: {
          name: string;
          schema: JsonSchema;
          system: string;
          user: unknown;
          timeoutMs?: number;
        }) {
          const response = await createOpenAIResponse(
            {
              model: getTextModel(),
              input: [
                { role: 'system', content: system },
                {
                  role: 'user',
                  content: [
                    {
                      type: 'input_text',
                      text: typeof user === 'string' ? user : JSON.stringify(user),
                    },
                  ],
                },
              ],
              text: {
                format: { type: 'json_schema', name, strict: true, schema },
              },
            },
            markDispatched,
            timeoutMs,
          );
          await recordAiSpend(quota!, estimateResponseCost(response));
          settled = true;
          return parseJsonOutput<T>(response);
        },
      };

      const response = await handle(body as Record<string, unknown>, ai, request);

      // The handler returned without calling OpenAI: nothing was billed.
      if (!settled) {
        await releaseAiReservation(quota);
        settled = true;
      }
      return response;
    } catch (error) {
      if (quota && !settled) {
        await releaseAiReservation(quota);
      }
      if (error instanceof BadRequest) {
        return jsonResponse({ error: error.message }, 400, request);
      }
      const { message, status } = describeError(error);
      return jsonResponse({ error: message }, status, request);
    }
  });
}

export function clean(value: unknown, maxLength = 300) {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}

export function cleanList(value: unknown, maxItems: number, maxLength = 200) {
  return (Array.isArray(value) ? value : [])
    .map((item) => clean(item, maxLength))
    .filter(Boolean)
    .slice(0, maxItems);
}

export function requireFields(fields: Record<string, string>) {
  const missing = Object.entries(fields)
    .filter(([, value]) => !value)
    .map(([key]) => key);
  if (missing.length) {
    throw new BadRequest(`Missing required fields: ${missing.join(', ')}.`);
  }
}

export const CEFR = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];

export function cleanLevel(value: unknown) {
  const level = clean(value, 2).toUpperCase();
  return CEFR.includes(level) ? level : 'A1';
}

/** Strict-schema shorthands: every property required, nothing extra. */
export function objectSchema(properties: Record<string, JsonSchema>): JsonSchema {
  return {
    type: 'object',
    additionalProperties: false,
    properties,
    required: Object.keys(properties),
  };
}

export const STRING: JsonSchema = { type: 'string' };
export const BOOLEAN: JsonSchema = { type: 'boolean' };
export const STRINGS: JsonSchema = { type: 'array', items: STRING };

export function arrayOf(items: JsonSchema): JsonSchema {
  return { type: 'array', items };
}

export function oneOf(values: string[]): JsonSchema {
  return { type: 'string', enum: values };
}

export { jsonResponse };
