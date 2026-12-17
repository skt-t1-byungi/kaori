#!/usr/bin/env node
import fs from 'node:fs';
import type { Writable } from 'node:stream';
import { parseArgs } from 'node:util';
import stringWidth from 'string-width';

export const DEFAULT_API_URL = 'https://kaori.byungi.dev';
export const CLI_VERSION: string = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_LIMIT = 40;

export interface CliItem {
  id: string;
  text: string;
  category: string;
  category_label?: string;
  tags: string[];
  score: number;
  caption?: string;
}

export interface CliIo {
  stdout: Writable;
  stderr: Writable;
  isTTY: boolean;
  env: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}

const HELP = `kaori ${CLI_VERSION} — find kaomoji by mood or situation

Usage:
  kaori <query> [options]   Also available as kao

Examples:
  kaori "trying not to laugh"
  kao "고마워" -1
  kaori "" -n 5             Browse five suggestions
  kaori -p -- "-_-"         Search for text starting with a dash

Options:
  -1, --first               Request one result and print its text
  -n, --limit <1..${MAX_LIMIT}>       Number of results (default: 8)
  -l, --lang <locale>       Result language: auto, ko, en, ja, zh-hans, zh-hant
  -p, --plain               Print one kaomoji per line (automatic when piped)
  -j, --json                Print the full JSON response, even with -1 or -p
  -u, --url <base>          Override KAORI_API_URL (default: ${DEFAULT_API_URL})
  -h, --help                Show this help
  -v, --version             Show version

Set DO_NOT_TRACK=1 to ask the API to skip search telemetry.
`;

export function normalizeBaseUrl(raw = DEFAULT_API_URL): string {
  const value = raw.trim();
  const url = URL.canParse(value) ? new URL(value) : null;
  if (!url || !/^https?:\/\/[^/]/i.test(value) || url.username || url.password || /[?#\\\s]/.test(value)) {
    throw new Error('Use an HTTP(S) base URL without credentials, a query or a fragment.');
  }
  return url.href.replace(/\/+$/, '');
}

function terminalLocale(env: NodeJS.ProcessEnv): string | undefined {
  const locale = (env.LC_ALL || env.LC_MESSAGES || env.LANG)?.trim().split(/[.@]/)[0];
  if (!locale || /^(C|POSIX)$/i.test(locale)) return;
  try {
    return new Intl.Locale(locale.replaceAll('_', '-')).baseName;
  } catch {
    return;
  }
}

// Keep terminal escapes and extra lines out of both terminal and piped output.
const isLine = (s: unknown): s is string => typeof s === 'string' && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(s);

function isItem(row: Partial<CliItem> | null): row is CliItem {
  return !!row
    && isLine(row.id) && !!row.id.trim() && row.id.trim().length <= 64
    && isLine(row.text) && !!row.text.trim()
    && isLine(row.category) && !!row.category.trim() && row.category.trim().length <= 32
    && (row.category_label === undefined || isLine(row.category_label))
    && Array.isArray(row.tags) && row.tags.every(isLine) && Number.isFinite(row.score)
    && (row.caption === undefined || isLine(row.caption));
}

function formatItems(items: readonly CliItem[], io: CliIo): string {
  const dim = (s: string) => io.env.NO_COLOR || io.env.TERM === 'dumb' ? s : `\x1b[2m${s}\x1b[0m`;
  // Measure terminal cells so mixed full-width and half-width results line up.
  const widths = items.map((it) => stringWidth(it.text));
  const column = Math.max(...widths);
  return items.map((it, i) => {
    const idx = dim(`${String(i + 1).padStart(2)}.`);
    const category = it.category_label?.trim() || it.category;
    const meta = dim(`[${category}] ${it.tags.slice(0, 3).join(' · ')}`.trim());
    return `${idx} ${it.text}${' '.repeat(column - widths[i]!)}  ${meta}`;
  }).join('\n');
}

export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  let parsed;
  let baseUrl: string;
  let limit: number;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      options: {
        first: { type: 'boolean', short: '1' },
        limit: { type: 'string', short: 'n', default: '8' },
        lang: { type: 'string', short: 'l' },
        plain: { type: 'boolean', short: 'p' },
        json: { type: 'boolean', short: 'j' },
        url: { type: 'string', short: 'u' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
    const { values, positionals } = parsed;
    if (values.help || values.version || positionals.length === 0) {
      io.stdout.write(values.version && !values.help ? `${CLI_VERSION}\n` : HELP);
      return 0;
    }
    baseUrl = normalizeBaseUrl(values.url ?? io.env.KAORI_API_URL);
    limit = Number(values.limit);
    if (!/^\d+$/.test(values.limit) || limit < 1 || limit > MAX_LIMIT) {
      throw new Error(`--limit must be an integer between 1 and ${MAX_LIMIT}`);
    }
    if (values.first) limit = 1;
  } catch (err) {
    io.stderr.write(`kaori: ${err instanceof Error ? err.message : 'Invalid arguments'}\n`);
    return 2;
  }

  const { values, positionals } = parsed;
  const params = new URLSearchParams({
    q: positionals.join(' '), limit: String(limit), display: 'localized', lang: values.lang?.trim() || 'auto',
  });
  const locale = terminalLocale(io.env);
  if (locale) params.set('locale', locale);

  const signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const fetchFn = io.fetchImpl ?? fetch;
  try {
    const headers = io.env.DO_NOT_TRACK === '1' ? { DNT: '1' } : undefined;
    const res = await fetchFn(`${baseUrl}/v1/search?${params}`, { signal, headers, redirect: 'error' });
    // On Node 22 fetch can stop forwarding aborts after the headers arrive.
    const body = res.body?.pipeThrough(new TransformStream(), { signal });
    const data = await new Response(body).json().catch((err: unknown) => {
      if (err instanceof SyntaxError) return null;
      throw err;
    }) as { error?: unknown; query?: unknown; bundle_version?: unknown; results?: unknown; mode?: unknown } | null;
    if (!res.ok) {
      const reason = isLine(data?.error) && data.error ? `: ${data.error}` : '';
      throw new Error(`HTTP ${res.status}${reason}`);
    }
    if (!Array.isArray(data?.results) || !data.results.every(isItem)
        || !isLine(data.query) || !isLine(data.bundle_version) || !data.bundle_version.trim()
        || !['semantic', 'default', 'lexical-fallback'].some(mode => mode === data.mode)) {
      throw new Error('Invalid search response. Check the API base URL.');
    }
    if (values.json) {
      io.stdout.write(JSON.stringify(data, null, io.isTTY ? 2 : 0) + '\n');
    } else if (data.results.length === 0) {
      if (io.isTTY) io.stderr.write('No matching kaomoji.\n');
    } else {
      const items = data.results.slice(0, limit);
      const plain = !io.isTTY || values.first || values.plain;
      if (!plain && data.mode === 'lexical-fallback') io.stderr.write('Showing keyword matches only.\n');
      io.stdout.write((plain ? items.map((it) => it.text).join('\n') : formatItems(items, io)) + '\n');
    }
    return 0;
  } catch (err) {
    const message = signal.aborted ? `Search timed out after ${REQUEST_TIMEOUT_MS / 1000}s`
      : err instanceof TypeError ? `Cannot reach ${new URL(baseUrl).origin}. Check the API URL and your connection.`
      : err instanceof Error ? err.message : 'Request failed';
    io.stderr.write(`kaori: ${message}\n`);
    return 1;
  }
}

if (process.argv[1] && import.meta.filename === fs.realpathSync(process.argv[1])) {
  process.stdout.on('error', (err) => {
    if (err.code !== 'EPIPE') throw err;
  });
  runCli(process.argv.slice(2), {
    stdout: process.stdout,
    stderr: process.stderr,
    isTTY: Boolean(process.stdout.isTTY),
    env: process.env,
  }).then((code) => {
    process.exitCode = code;
  });
}
