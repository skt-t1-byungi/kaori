#!/usr/bin/env node
import fs from 'node:fs';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

export const DEFAULT_API_URL = 'https://kaori.spanby.workers.dev';
export const CLI_VERSION = '0.1.0';
const REQUEST_TIMEOUT_MS = 15_000;

export interface CliItem {
  id: string;
  text: string;
  category: string;
  tags: string[];
  score?: number;
}

export interface CliIo {
  stdin: Readable;
  stdout: Writable;
  stderr: Writable;
  isTTY: boolean;
  env: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}

const HELP = `kaori ${CLI_VERSION} — multilingual semantic kaomoji search

Usage:
  kaori <query> [options]        Search kaomoji by nuance (alias: kao)
  kaori --random [category]      Pick random kaomoji (0 AI calls)
  kaori mcp [--url <base>]       Stateless stdio <-> Streamable HTTP MCP bridge

Options:
  -1, --first           Print only the top result (raw text, no ANSI)
  -n, --limit <1..20>   Number of results (default: 8 search, 5 random)
  -l, --lang <locale>   Preferred tag locale (default: auto)
  -r, --random          Fetch random kaomoji (optional category argument)
  -p, --plain           Print raw kaomoji text only (automatic when piped)
  -j, --json            Print raw JSON API response
  -u, --url <base>      Override API base URL (env: KAORI_API_URL)
  -h, --help            Show this help
  -v, --version         Show version
`;

export function normalizeBaseUrl(raw: string | undefined): string {
  const url = new URL((raw?.trim() || DEFAULT_API_URL).replace(/\/+$/, ''));
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Unsupported protocol "${url.protocol}" (expected http or https)`);
  }
  return url.toString().replace(/\/+$/, '');
}

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;

function formatItems(items: readonly CliItem[], raw: boolean): string {
  if (items.length === 0) return '';
  if (raw) return items.map((it) => it.text).join('\n') + '\n';
  return (
    items
      .map((it, i) => {
        const idx = dim(`${String(i + 1).padStart(2)}.`);
        const meta = dim(`[${it.category}] ${it.tags.slice(0, 3).join(' · ')}`.trim());
        return `${idx} ${it.text}  ${meta}`;
      })
      .join('\n') + '\n'
  );
}

function jsonRpcError(id: string | number | null, code: number, message: string): string {
  return JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }) + '\n';
}

function extractId(msg: unknown): { hasId: boolean; id: string | number | null } {
  if (typeof msg !== 'object' || msg === null || Array.isArray(msg) || !Object.hasOwn(msg, 'id')) {
    return { hasId: false, id: null };
  }
  const id = (msg as { id: unknown }).id;
  return { hasId: true, id: typeof id === 'string' || typeof id === 'number' ? id : null };
}

const isJsonRpcEnvelope = (v: unknown): boolean =>
  (typeof v === 'object' && v !== null && !Array.isArray(v) && (v as { jsonrpc?: unknown }).jsonrpc === '2.0') ||
  (Array.isArray(v) && v.length > 0 && v.every((item) => typeof item === 'object' && item !== null && (item as { jsonrpc?: unknown }).jsonrpc === '2.0'));

/** Stateless newline-delimited JSON-RPC 2.0 stdio bridge forwarding to `POST <baseUrl>/mcp`. */
export async function runMcpBridge(baseUrl: string, io: CliIo): Promise<number> {
  const fetchFn = io.fetchImpl ?? fetch;
  const endpoint = `${baseUrl}/mcp`;
  const rl = createInterface({ input: io.stdin, crlfDelay: Infinity });
  let chain = Promise.resolve();

  const forwardLine = async (rawLine: string): Promise<void> => {
    const line = rawLine.trim();
    if (!line) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      io.stdout.write(jsonRpcError(null, -32700, 'Parse error'));
      return;
    }

    const { hasId, id } = extractId(parsed);
    try {
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: line,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (res.status === 202 || res.status === 204) return;
      const text = (await res.text()).trim();
      if (!text) return;
      try {
        const reply: unknown = JSON.parse(text);
        if (!isJsonRpcEnvelope(reply)) throw new Error('Non-JSON-RPC payload');
        io.stdout.write(JSON.stringify(reply) + '\n');
      } catch {
        if (hasId) io.stdout.write(jsonRpcError(id, -32603, `Upstream HTTP ${res.status}`));
        else io.stderr.write(`kaori mcp: upstream HTTP ${res.status}\n`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Upstream request failed';
      if (hasId) io.stdout.write(jsonRpcError(id, -32603, message));
      else io.stderr.write(`kaori mcp: ${message}\n`);
    }
  };

  rl.on('line', (line) => {
    chain = chain.then(() => forwardLine(line));
  });
  await new Promise<void>((resolve) => rl.once('close', resolve));
  await chain;
  return 0;
}

export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: [...argv],
      strict: true,
      allowPositionals: true,
      options: {
        first: { type: 'boolean', short: '1', default: false },
        limit: { type: 'string', short: 'n' },
        lang: { type: 'string', short: 'l' },
        random: { type: 'boolean', short: 'r', default: false },
        plain: { type: 'boolean', short: 'p', default: false },
        json: { type: 'boolean', short: 'j', default: false },
        url: { type: 'string', short: 'u' },
        help: { type: 'boolean', short: 'h', default: false },
        version: { type: 'boolean', short: 'v', default: false },
      },
    });
  } catch (err) {
    io.stderr.write(`kaori: ${err instanceof Error ? err.message : 'Invalid arguments'}\n`);
    return 2;
  }

  const { values, positionals } = parsed;
  if (values.help) {
    io.stdout.write(HELP);
    return 0;
  }
  if (values.version) {
    io.stdout.write(`${CLI_VERSION}\n`);
    return 0;
  }

  let baseUrl: string;
  try {
    baseUrl = normalizeBaseUrl(typeof values.url === 'string' ? values.url : io.env.KAORI_API_URL);
  } catch (err) {
    io.stderr.write(`kaori: ${err instanceof Error ? err.message : 'Invalid URL'}\n`);
    return 2;
  }

  if (!values.random && positionals.length === 1 && positionals[0] === 'mcp') {
    return runMcpBridge(baseUrl, io);
  }
  if (!values.random && positionals.length === 0) {
    io.stdout.write(HELP);
    return 0;
  }

  let limit = values.first ? 1 : values.random ? 5 : 8;
  if (typeof values.limit === 'string') {
    if (!/^\d+$/.test(values.limit)) {
      io.stderr.write(`kaori: --limit must be an integer between 1 and 20\n`);
      return 2;
    }
    const n = Number.parseInt(values.limit, 10);
    if (n < 1 || n > 20) {
      io.stderr.write(`kaori: --limit must be an integer between 1 and 20\n`);
      return 2;
    }
    limit = values.first ? 1 : n;
  }

  const params = new URLSearchParams({ limit: String(limit) });
  if (typeof values.lang === 'string' && values.lang.trim()) params.set('lang', values.lang.trim());

  let path = '/v1/search';
  if (values.random) {
    path = '/v1/random';
    const category = positionals.join(' ').trim();
    if (category) params.set('category', category);
  } else {
    params.set('q', positionals.join(' '));
  }

  const fetchFn = io.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(`${baseUrl}${path}?${params}`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    const data = (await res.json().catch(() => null)) as { error?: string; results?: CliItem[] } | null;
    if (!res.ok || !data || !Array.isArray(data.results)) {
      io.stderr.write(`kaori: ${data?.error ?? `HTTP ${res.status}`}\n`);
      return 1;
    }
    if (values.json) {
      io.stdout.write(JSON.stringify(data, null, io.isTTY ? 2 : 0) + '\n');
      return 0;
    }
    if (data.results.length === 0) {
      if (io.isTTY) io.stderr.write('No matching kaomoji.\n');
      return 0;
    }
    io.stdout.write(formatItems(data.results, !io.isTTY || Boolean(values.first) || Boolean(values.plain)));
    return 0;
  } catch (err) {
    io.stderr.write(`kaori: ${err instanceof Error ? err.message : 'Request failed'}\n`);
    return 1;
  }
}

const isEntry =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href;

if (isEntry) {
  runCli(process.argv.slice(2), {
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
    isTTY: Boolean(process.stdout.isTTY),
    env: process.env,
  }).then((code) => {
    process.exitCode = code;
  });
}
