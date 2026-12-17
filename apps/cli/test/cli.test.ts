import { execFile } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { promisify, stripVTControlCharacters } from 'node:util';
import stringWidth from 'string-width';
import { describe, expect, it, vi } from 'vitest';
import pkg from '../package.json' with { type: 'json' };
import { DEFAULT_API_URL, runCli } from '../src/cli.js';

const results = [
  { id: 'kao_1', text: '（ˆᴗˆ）#', score: 0.81, category: 'ironic', tags: ['빡침', 'smile'] },
  { id: 'kao_2', text: '(o^-^)b', score: 0.79, category: 'work', tags: ['ㅇㅇ', 'ok'] },
];
const payload = { query: 'hi', mode: 'semantic', bundle_version: '2026.12.08', results };
const plain = '（ˆᴗˆ）#\n(o^-^)b\n';

async function run(args: string[], { isTTY = false, env = {}, fetchImpl = async () => Response.json(payload) }: {
  isTTY?: boolean;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
} = {}) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const code = await runCli(args, { stdout, stderr, isTTY, env, fetchImpl });
  return { code, out: stdout.read()?.toString() ?? '', err: stderr.read()?.toString() ?? '' };
}

describe('@byungi/kaori', () => {
  it('prints help and the package version without resolving an endpoint or making a request', async () => {
    const options = { env: { KAORI_API_URL: 'invalid' }, fetchImpl: vi.fn() };
    expect((await run([], options)).out).toContain('Usage:');
    expect((await run(['--help'], options)).out).toContain(DEFAULT_API_URL);
    expect(await run(['-v'], options)).toEqual({ code: 0, out: pkg.version + '\n', err: '' });
    expect(options.fetchImpl).not.toHaveBeenCalled();
  });

  it('prints only faces when piped or plain, and enforces -1 even when the server ignores the limit', async () => {
    expect(await run(['안녕'])).toEqual({ code: 0, out: plain, err: '' });
    expect((await run(['hi', '-p'], { isTTY: true })).out).toBe(plain);
    expect((await run(['hi', '-1'], { isTTY: true })).out).toBe('（ˆᴗˆ）#\n');
  });

  it('aligns full- and half-width results with tags, including in terminals without styling', async () => {
    const { out } = await run(['hi'], { isTTY: true });
    const unstyled = stripVTControlCharacters(out);
    expect(out).not.toBe(unstyled);
    expect(unstyled).toContain('[ironic] 빡침 · smile');
    const lines = unstyled.trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    expect(new Set(lines.map(line => stringWidth(line.slice(0, line.indexOf('['))))).size).toBe(1);
    for (const env of [{ NO_COLOR: '1' }, { TERM: 'dumb' }]) {
      expect((await run(['hi'], { isTTY: true, env })).out).toBe(unstyled);
    }
  });

  it('uses localized labels and tags in the terminal while keeping plain output and JSON intact', async () => {
    const data = {
      ...payload, display_lang: 'ja',
      results: [
        { ...results[0], category_label: '皮肉', tags: ['笑顔', '無言'], caption: 'にっこり。' },
        { ...results[1], tags: ['了解'] },
      ],
    };
    const fetchImpl = async () => Response.json(data);
    const { out } = await run(['hi'], { isTTY: true, env: { NO_COLOR: '1' }, fetchImpl });
    expect(out).toContain('[皮肉] 笑顔 · 無言');
    expect(out).toContain('[work] 了解');
    expect((await run(['hi'], { fetchImpl })).out).toBe(plain);
    expect((await run(['hi', '-p'], { isTTY: true, fetchImpl })).out).toBe(plain);
    expect((await run(['hi', '-j'], { fetchImpl })).out).toBe(JSON.stringify(data) + '\n');
  });

  it.each([
    [{ LANG: 'ja_JP.UTF-8' }, 'ja-JP'],
    [{ LANG: 'en_US', LC_MESSAGES: 'zh_Hant_TW.UTF-8@custom' }, 'zh-Hant-TW'],
    [{ LANG: 'en_US', LC_MESSAGES: 'ja_JP', LC_ALL: 'ko_KR.utf8' }, 'ko-KR'],
    [{ LANG: 'en_US', LC_ALL: 'C.UTF-8' }, null],
    [{ LANG: 'POSIX' }, null],
    [{ LANG: 'invalid locale!' }, null],
  ] as const)('sends a locale hint from %j and leaves language detection to the API', async (env, expected) => {
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json(payload));
    expect((await run(['고마워'], { env, fetchImpl })).code).toBe(0);
    const params = new URL(String(fetchImpl.mock.calls[0]![0])).searchParams;
    expect(params.get('display')).toBe('localized');
    expect(params.get('lang')).toBe('auto');
    expect(params.get('locale')).toBe(expected);
  });

  it('encodes multiword queries, aliases and path prefixes, with flags taking priority over the environment', async () => {
    let requested = '';
    const result = await run(['-u', 'https://example.test/proxy///', '-l', 'zh-TW', '-n', '40', '--', '-_-', '好&+ #?'], {
      env: { KAORI_API_URL: 'https://unused.test', LANG: 'ja_JP.UTF-8' },
      fetchImpl: async (input) => { requested = String(input); return Response.json(payload); },
    });
    expect(result.code).toBe(0);
    const url = new URL(requested);
    expect(url.origin + url.pathname).toBe('https://example.test/proxy/v1/search');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: '-_- 好&+ #?', limit: '40', display: 'localized', lang: 'zh-TW', locale: 'ja-JP',
    });
  });

  it('sends an explicit empty query for suggestions, with the default count and endpoint', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ ...payload, mode: 'default' }));
    expect((await run([''], { fetchImpl })).code).toBe(0);
    expect(fetchImpl).toHaveBeenCalledWith(`${DEFAULT_API_URL}/v1/search?q=&limit=8&display=localized&lang=auto`,
      expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it('passes the telemetry preference only when requested', async () => {
    const headers: (string | null)[] = [];
    const fetchImpl: typeof fetch = async (_, init) => {
      headers.push(new Headers(init?.headers).get('DNT'));
      return Response.json(payload);
    };
    await run(['hi'], { fetchImpl });
    await run(['hi'], { fetchImpl, env: { DO_NOT_TRACK: '1' } });
    expect(headers).toEqual([null, '1']);
  });

  it('keeps the full JSON structure and sends -1 as a limit of one', async () => {
    const data = { ...payload, results: [{ ...results[0], caption: 'A smile.' }] };
    const fetchImpl = vi.fn(async () => Response.json(data));
    const { out } = await run(['hi', '-n', '10', '-1pj'], { fetchImpl });
    expect(out).toBe(JSON.stringify(data) + '\n');
    expect(fetchImpl).toHaveBeenCalledWith(expect.stringContaining('limit=1'), expect.anything());
  });

  it('sends keyword fallback notices only to the interactive diagnostic stream', async () => {
    const fetchImpl = async () => Response.json({ ...payload, mode: 'lexical-fallback' });
    expect((await run(['hi'], { isTTY: true, fetchImpl })).err).toContain('keyword');
    expect((await run(['hi', '-1'], { isTTY: true, fetchImpl })).err).toBe('');
    expect(await run(['hi'], { fetchImpl })).toEqual({ code: 0, out: plain, err: '' });
    expect((await run(['hi', '-j'], { isTTY: true, fetchImpl })).err).toBe('');
  });

  it('treats no matches as a successful empty result', async () => {
    const fetchImpl = async () => Response.json({ ...payload, results: [] });
    expect(await run(['hi'], { fetchImpl })).toEqual({ code: 0, out: '', err: '' });
    expect((await run(['hi'], { isTTY: true, fetchImpl })).err).toContain('No matching');
    expect(JSON.parse((await run(['hi', '-j'], { fetchImpl })).out).results).toEqual([]);
  });

  it.each(['--random', '-n0', '-n41', '-n1.5', '-n1e1', '--limit=', '--url=', '--url=file:///tmp',
    '--url=https://user:secret@example.test', '--url=https://example.test/?key=secret', '--url=https://example.test/#x',
    '--url=http:/private.test', '--url=https://private.test/?', '--url=http:///private.test',
  ])('rejects %s before sending a query', async (flag) => {
    const fetchImpl = vi.fn();
    const { code, out, err } = await run(['hi', flag], { fetchImpl });
    expect(code).toBe(2);
    expect(out).toBe('');
    expect(err).not.toContain('secret');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects malformed responses, terminal escapes and embedded line breaks before writing anything', async () => {
    for (const data of [null, {}, { ...payload, results: [null] }, ...[
      { text: '' }, { text: 'hello\nworld' }, { text: '\x1b[31m' }, { category: '\x9b1m' }, { tags: [7] },
      { category_label: '\x1b[31m' }, { category_label: 'two\nlines' }, { category_label: 123 },
      { category: ' ' }, { caption: 42 }, { score: undefined }, { id: 'x'.repeat(65) }, { category: 'x'.repeat(33) },
    ].map(change => ({ ...payload, results: [results[0], { ...results[1], ...change }] }))]) {
      const result = await run(['hi'], { fetchImpl: async () => Response.json(data) });
      expect(result).toMatchObject({ code: 1, out: '', err: expect.stringContaining('Invalid search response') });
    }
  });

  it('rejects invalid JSON envelopes even for empty results', async () => {
    for (const change of [{ mode: 'oops' }, { query: 42 }, { bundle_version: '' }]) {
      const data = { ...payload, ...change, results: [] };
      const result = await run(['hi', '--json'], { fetchImpl: async () => Response.json(data) });
      expect(result).toMatchObject({ code: 1, out: '', err: expect.stringContaining('Invalid search response') });
    }
  });

  it('cancels a stalled response body when the request deadline expires', async () => {
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(controller.signal);
    const cancel = vi.fn();
    try {
      const body = new ReadableStream({
        start(stream) { stream.enqueue(new TextEncoder().encode('{')); },
        cancel,
      });
      const result = run(['hi'], { fetchImpl: async () => new Response(body) });
      setImmediate(() => controller.abort());
      expect(await result).toEqual({ code: 1, out: '', err: 'kaori: Search timed out after 15s\n' });
      expect(timeout).toHaveBeenCalledWith(15_000);
      expect(cancel).toHaveBeenCalledOnce();
    } finally {
      timeout.mockRestore();
    }
  });

  it('reports HTTP, non-JSON and connection errors without polluting stdout', async () => {
    for (const [fetchImpl, message] of [
      [async () => Response.json({ error: 'Upstream failure' }, { status: 500 }), 'HTTP 500: Upstream failure'],
      [async () => Response.json({ error: '\x1b[31m' }, { status: 429 }), 'HTTP 429'],
      [async () => new Response('<html>', { status: 502 }), 'HTTP 502'],
      [async () => new Response('<html>'), 'Invalid search response'],
      [async () => { throw new TypeError('fetch failed'); }, 'Cannot reach'],
    ] as const) {
      const { code, out, err } = await run(['hi', '-j'], { fetchImpl });
      expect(code).toBe(1);
      expect(out).toBe('');
      expect(err).toContain(message);
      expect(err).not.toContain('\x1b');
    }
  });

  it('runs the built executable against a local API using KAORI_API_URL', async () => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url!, 'http://127.0.0.1');
      if (url.pathname !== '/v1/search' || url.searchParams.get('q') !== 'ㅇㅇ') res.statusCode = 400;
      res.end(JSON.stringify(payload));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = server.address() as { port: number };
      const cli = path.resolve(import.meta.dirname, '../dist/cli.js');
      const env = { ...process.env, KAORI_API_URL: `http://127.0.0.1:${port}` };
      const { stdout, stderr } = await promisify(execFile)(process.execPath, [cli, 'ㅇㅇ'], { env });
      expect(stdout).toBe(plain);
      expect(stderr).toBe('');
    } finally {
      server.close();
    }
  });
});
