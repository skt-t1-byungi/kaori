import {
  MAX_QUERY_LENGTH,
  type RandomResponse,
  type SearchResponse,
} from '@kaori/contract';
import { z, type ZodIssue } from 'zod';
import type { KaoriBundle, SearchLang } from './search.js';

export const MCP_PROTOCOL_VERSION = '2025-03-26' as const;
export const MAX_MCP_BODY_BYTES = 64 * 1024;
export const MAX_MCP_BATCH_SIZE = 20;

type JsonRpcId = string | number | null;
type JsonRpcResponse =
  | { jsonrpc: '2.0'; id: JsonRpcId; result: unknown }
  | { jsonrpc: '2.0'; id: JsonRpcId; error: { code: number; message: string; data?: unknown } };

export interface McpDependencies {
  bundle: KaoriBundle;
  categories: readonly string[];
  categorySet: ReadonlySet<string>;
  executeSearch: (params: {
    rawQuery: string;
    limit: number;
    lang: SearchLang;
  }) => Promise<{ payload: SearchResponse; cacheHit: boolean }>;
  executeRandom: (params: {
    category: string | null;
    limit: number;
    lang: SearchLang;
  }) => RandomResponse;
}

/** Stream-read a request body as UTF-8, returning `null` if byte length exceeds `maxBytes`. */
export async function readBodyLimit(request: Request, maxBytes: number): Promise<string | null> {
  if (Number(request.headers.get('content-length')) > maxBytes) return null;
  if (!request.body) return '';
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let out = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return out + decoder.decode();
      if ((total += value.byteLength) > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      out += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

const LangArg = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z]{2,8}$/, 'lang must be "auto" or an ISO language code')
  .optional()
  .default('auto');

const SearchToolArgsSchema = z
  .object({
    query: z
      .string()
      .refine((v) => v.trim().length > 0, { message: 'query must be a non-empty string' })
      .refine((v) => [...v.trim()].length <= MAX_QUERY_LENGTH, {
        message: `query must be at most ${MAX_QUERY_LENGTH} characters`,
      }),
    limit: z.number().int().min(1).max(10).optional().default(5),
    lang: LangArg,
  })
  .strict();

const RandomToolArgsSchema = z
  .object({
    category: z.string().trim().min(1).max(32).optional(),
    limit: z.number().int().min(1).max(5).optional().default(3),
    lang: LangArg,
  })
  .strict();

const LANG_PROP = {
  type: 'string',
  description: 'Preferred language for returned tags ("auto" or locale code such as en, ko, ja).',
  default: 'auto',
} as const;

const buildMcpTools = (categories: readonly string[]) => [
  {
    name: 'search_kaomoji',
    description:
      'Search kaomoji semantically in any language by mood, irony, situation, or chat slang (e.g. ㄱㅅ, ㅈㅅ, 월루, lgtm, tysm, ぴえん).',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Natural-language mood, situation, or slang query (max 64 characters).',
          minLength: 1,
          maxLength: 64,
        },
        limit: { type: 'integer', description: 'Maximum results (1-10).', minimum: 1, maximum: 10, default: 5 },
        lang: LANG_PROP,
      },
      required: ['query'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'random_kaomoji',
    description: 'Return random kaomoji recommendations, optionally filtered by a catalog category.',
    inputSchema: {
      type: 'object',
      properties: {
        category: { type: 'string', description: 'Optional category filter.', enum: [...categories] },
        limit: { type: 'integer', description: 'Number of random kaomoji (1-5).', minimum: 1, maximum: 5, default: 3 },
        lang: LANG_PROP,
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
];

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isRpcId = (v: unknown): v is JsonRpcId =>
  v === null || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v));
const rpcOk = (id: JsonRpcId, result: unknown): JsonRpcResponse => ({ jsonrpc: '2.0', id, result });
const rpcErr = (id: JsonRpcId, code: number, message: string): JsonRpcResponse => ({
  jsonrpc: '2.0',
  id,
  error: { code, message },
});
const toolErrorText = (id: JsonRpcId, text: string): JsonRpcResponse =>
  rpcOk(id, { isError: true, content: [{ type: 'text', text }] });
const toolError = (id: JsonRpcId, name: string, issues: ZodIssue[], suffix = ''): JsonRpcResponse =>
  toolErrorText(
    id,
    `Invalid ${name} arguments: ${issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; ')}${suffix}`,
  );

const formatSearchText = (res: SearchResponse): string =>
  res.results.length === 0
    ? `No kaomoji matched "${res.query}" (mode: ${res.mode}).`
    : [
        `Kaomoji results for "${res.query}" (${res.mode}):`,
        ...res.results.map(
          (it, i) => `${i + 1}. ${it.text} [${it.category}] (${it.tags.join(', ')}) — score ${it.score.toFixed(3)}`,
        ),
      ].join('\n');

const formatRandomText = (res: RandomResponse): string =>
  res.results.length === 0
    ? res.category
      ? `No kaomoji found in category "${res.category}".`
      : 'No kaomoji available.'
    : [
        res.category ? `Random kaomoji (${res.category}):` : 'Random kaomoji:',
        ...res.results.map((it, i) => `${i + 1}. ${it.text} [${it.category}] (${it.tags.join(', ')})`),
      ].join('\n');

async function handleToolCall(id: JsonRpcId, params: unknown, deps: McpDependencies): Promise<JsonRpcResponse> {
  if (!isRecord(params) || typeof params.name !== 'string') {
    return rpcErr(id, -32602, 'Invalid params: expected object with string "name"');
  }
  const rawArgs = params.arguments ?? {};
  if (!isRecord(rawArgs)) return rpcErr(id, -32602, 'Invalid params: "arguments" must be an object');

  if (params.name === 'search_kaomoji') {
    const parsed = SearchToolArgsSchema.safeParse(rawArgs);
    if (!parsed.success) return toolError(id, 'search_kaomoji', parsed.error.issues);
    const { payload } = await deps.executeSearch({
      rawQuery: parsed.data.query,
      limit: parsed.data.limit,
      lang: parsed.data.lang,
    });
    return rpcOk(id, { content: [{ type: 'text', text: formatSearchText(payload) }], structuredContent: payload });
  }

  if (params.name === 'random_kaomoji') {
    const parsed = RandomToolArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      return toolError(id, 'random_kaomoji', parsed.error.issues, `. Allowed categories: ${deps.categories.join(', ')}`);
    }
    const normalizedCat = parsed.data.category?.toLowerCase() ?? null;
    if (normalizedCat && !deps.categorySet.has(normalizedCat)) {
      return toolErrorText(
        id,
        `Invalid random_kaomoji arguments: unknown category "${parsed.data.category}". Allowed categories: ${deps.categories.join(', ')}`,
      );
    }
    const payload = deps.executeRandom({
      category: normalizedCat,
      limit: parsed.data.limit,
      lang: parsed.data.lang,
    });
    return rpcOk(id, { content: [{ type: 'text', text: formatRandomText(payload) }], structuredContent: payload });
  }

  return rpcErr(id, -32602, `Unknown tool: ${params.name}`);
}

async function processRpcMessage(raw: unknown, deps: McpDependencies): Promise<JsonRpcResponse | null> {
  if (!isRecord(raw)) return rpcErr(null, -32600, 'Invalid Request: expected JSON-RPC object');

  const hasId = Object.hasOwn(raw, 'id') && raw.id !== undefined;
  const id: JsonRpcId = hasId && isRpcId(raw.id) ? raw.id : null;
  if (raw.jsonrpc !== '2.0' || typeof raw.method !== 'string' || !raw.method) {
    return rpcErr(id, -32600, 'Invalid Request: expected jsonrpc "2.0" and string method');
  }
  if (hasId && !isRpcId(raw.id)) return rpcErr(null, -32600, 'Invalid Request: invalid "id" type');
  if (!hasId || (raw.method === 'notifications/initialized' && raw.id === null)) return null;

  switch (raw.method) {
    case 'initialize':
      return rpcOk(id, {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: 'kaori', version: deps.bundle.manifest.bundle_version },
      });
    case 'ping':
      return rpcOk(id, {});
    case 'tools/list':
      return rpcOk(id, { tools: buildMcpTools(deps.categories) });
    case 'tools/call':
      return handleToolCall(id, raw.params, deps);
    default:
      return rpcErr(id, -32601, `Method not found: ${raw.method}`);
  }
}

const baseHeaders = (bundleVersion: string, extra?: Record<string, string>) => ({
  'X-Content-Type-Options': 'nosniff',
  'X-Kaori-Bundle': bundleVersion,
  ...extra,
});

const jsonRes = (body: unknown, status: number, version: string, extra?: Record<string, string>) =>
  new Response(JSON.stringify(body), {
    status,
    headers: baseHeaders(version, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extra,
    }),
  });

const emptyRes = (status: number, version: string) =>
  new Response(null, { status, headers: baseHeaders(version) });

/** Stateless Streamable HTTP MCP (JSON-RPC 2.0) handler for `/mcp`. */
export async function handleMcpRequest(request: Request, deps: McpDependencies): Promise<Response> {
  const method = request.method.toUpperCase();
  const version = deps.bundle.manifest.bundle_version;

  if (method === 'DELETE') return emptyRes(204, version);
  if (method !== 'POST') {
    return jsonRes(
      { error: 'Method Not Allowed. Stateless MCP server accepts POST /mcp.' },
      405,
      version,
      { Allow: 'POST, DELETE, OPTIONS' },
    );
  }

  let parsed: unknown;
  try {
    const text = await readBodyLimit(request, MAX_MCP_BODY_BYTES);
    if (text === null) {
      return jsonRes(rpcErr(null, -32600, `Payload Too Large: request body exceeds ${MAX_MCP_BODY_BYTES} bytes`), 413, version);
    }
    parsed = JSON.parse(text);
  } catch {
    return jsonRes(rpcErr(null, -32700, 'Parse error: invalid JSON'), 400, version);
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return jsonRes(rpcErr(null, -32600, 'Invalid Request: empty batch array'), 400, version);
    if (parsed.length > MAX_MCP_BATCH_SIZE) {
      return jsonRes(
        rpcErr(null, -32600, `Invalid Request: batch size ${parsed.length} exceeds limit of ${MAX_MCP_BATCH_SIZE}`),
        400,
        version,
      );
    }
    const responses = (await Promise.all(parsed.map((item) => processRpcMessage(item, deps)))).filter(
      (r): r is JsonRpcResponse => r !== null,
    );
    return responses.length === 0 ? emptyRes(202, version) : jsonRes(responses, 200, version);
  }

  const single = await processRpcMessage(parsed, deps);
  return single === null ? emptyRes(202, version) : jsonRes(single, 200, version);
}
