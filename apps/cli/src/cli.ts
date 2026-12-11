#!/usr/bin/env node
import fs from 'node:fs';
import type { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import stringWidth from 'string-width';

export const DEFAULT_API_URL = 'https://kaori.byungi.dev';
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
  stdout: Writable;
  stderr: Writable;
  isTTY: boolean;
  env: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}

const HELP = `kaori ${CLI_VERSION} — multilingual semantic kaomoji search

Usage:
  kaori <query> [options]   Search kaomoji by nuance (alias: kao)

Options:
  -1, --first               Print only the top result (raw text, no ANSI)
  -n, --limit <1..20>       Number of results (default: 8)
  -l, --lang <locale>       Preferred tag locale: ko, en, ja, zh-hans, zh-hant (default: auto)
  -p, --plain               Print raw kaomoji text only (automatic when piped)
  -j, --json                Print raw JSON API response
  -u, --url <base>          Override API base URL (env: KAORI_API_URL)
  -h, --help                Show this help
  -v, --version             Show version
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
  // Pad by terminal display width (CJK/emoji = 2 cells) so the meta column lines up.
  const widths = items.map((it) => stringWidth(it.text));
  const column = Math.max(...widths);
  return (
    items
      .map((it, i) => {
        const idx = dim(`${String(i + 1).padStart(2)}.`);
        const meta = dim(`[${it.category}] ${it.tags.slice(0, 3).join(' · ')}`.trim());
        return `${idx} ${it.text}${' '.repeat(column - widths[i]!)}  ${meta}`;
      })
      .join('\n') + '\n'
  );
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
  if (positionals.length === 0) {
    io.stdout.write(HELP);
    return 0;
  }

  let baseUrl: string;
  try {
    baseUrl = normalizeBaseUrl(typeof values.url === 'string' ? values.url : io.env.KAORI_API_URL);
  } catch (err) {
    io.stderr.write(`kaori: ${err instanceof Error ? err.message : 'Invalid URL'}\n`);
    return 2;
  }

  let limit = values.first ? 1 : 8;
  if (typeof values.limit === 'string') {
    if (!/^\d+$/.test(values.limit)) {
      io.stderr.write('kaori: --limit must be an integer between 1 and 20\n');
      return 2;
    }
    const n = Number.parseInt(values.limit, 10);
    if (n < 1 || n > 20) {
      io.stderr.write('kaori: --limit must be an integer between 1 and 20\n');
      return 2;
    }
    limit = values.first ? 1 : n;
  }

  const params = new URLSearchParams({ q: positionals.join(' '), limit: String(limit) });
  if (typeof values.lang === 'string' && values.lang.trim()) params.set('lang', values.lang.trim());

  const fetchFn = io.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(`${baseUrl}/v1/search?${params}`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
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
    stdout: process.stdout,
    stderr: process.stderr,
    isTTY: Boolean(process.stdout.isTTY),
    env: process.env,
  }).then((code) => {
    process.exitCode = code;
  });
}
