import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import stringWidth from 'string-width';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCli } from '../src/cli.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_CLI = path.resolve(__dirname, '../dist/cli.js');
const ANSI_RE = /\x1b\[[0-9;]*m/;

let server: http.Server;
let baseUrl = '';

function captureIo(isTTY: boolean) {
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  let out = '';
  let err = '';
  stdout.on('data', (c) => { out += String(c); });
  stderr.on('data', (c) => { err += String(c); });
  return { io: { stdout, stderr, isTTY, env: { KAORI_API_URL: baseUrl } }, read: () => ({ out, err }) };
}

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (u.pathname === '/v1/search') {
      const q = u.searchParams.get('q') ?? '';
      const limit = Number(u.searchParams.get('limit') ?? '8');
      if (q === 'boom') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Upstream failure' }));
        return;
      }
      const rows = [
        { id: 'kao_1', text: '（ˆᴗˆ）#', score: 0.81, category: 'ironic', tags: ['빡침', 'smile'] },
        { id: 'kao_2', text: '(o^-^)b', score: 0.79, category: 'work', tags: ['ㅇㅇ', 'ok'] },
      ].slice(0, limit);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ query: q, mode: 'semantic', bundle_version: '2026.12.08', results: rows }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
});

describe('@byungi/kaori', () => {
  it('outputs raw kaomoji text with zero ANSI when piped or passed -1/--plain, and formats TTY output', async () => {
    const piped = captureIo(false);
    expect(await runCli(['겉으론 웃는데 속으론 빡침'], piped.io)).toBe(0);
    expect(piped.read().out).toBe('（ˆᴗˆ）#\n(o^-^)b\n');
    expect(ANSI_RE.test(piped.read().out)).toBe(false);

    const first = captureIo(true);
    expect(await runCli(['겉으론 웃는데 속으론 빡침', '-1'], first.io)).toBe(0);
    expect(first.read().out).toBe('（ˆᴗˆ）#\n');
    expect(ANSI_RE.test(first.read().out)).toBe(false);

    const tty = captureIo(true);
    expect(await runCli(['hello', '-n', '2', '-l', 'en'], tty.io)).toBe(0);
    expect(tty.read().out).toContain('[ironic]');
    expect(tty.read().out).toContain('（ˆᴗˆ）#');

    // Full-width （） and half-width () kaomoji still start their [category] column at the same cell.
    const lines = tty.read().out.replace(/\x1b\[[0-9;]*m/g, '').trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    const metaColumns = lines.map((line) => stringWidth(line.slice(0, line.indexOf('['))));
    expect(new Set(metaColumns).size).toBe(1);
  });

  it('supports --json, --version, help, validation errors, and treats removed subcommand words as normal queries', async () => {
    const asJson = captureIo(false);
    expect(await runCli(['hi', '-n', '1', '--json'], asJson.io)).toBe(0);
    expect(JSON.parse(asJson.read().out).results).toHaveLength(1);

    const ver = captureIo(false);
    expect(await runCli(['-v'], ver.io)).toBe(0);
    expect(ver.read().out.trim()).toBe('0.1.0');

    const badFlag = captureIo(false);
    expect(await runCli(['--random'], badFlag.io)).toBe(2);

    const badLimit = captureIo(false);
    expect(await runCli(['hi', '-n', '99'], badLimit.io)).toBe(2);

    const badProto = captureIo(false);
    expect(await runCli(['hi', '--url', 'file:///etc/passwd'], badProto.io)).toBe(2);

    const fail = captureIo(false);
    expect(await runCli(['boom'], fail.io)).toBe(1);
    expect(fail.read().err).toContain('Upstream failure');

    const help = captureIo(false);
    expect(await runCli([], help.io)).toBe(0);
    expect(help.read().out).toContain('Usage:');
  });

  it('runs the built dist binary over real piped stdout with zero ANSI escapes', async () => {
    const { code, out } = await new Promise<{ code: number | null; out: string }>((resolve, reject) => {
      const child = spawn(process.execPath, [DIST_CLI, 'ㅇㅇ', '-1', '--url', baseUrl], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (c) => { out += String(c); });
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, out }));
    });
    expect(code).toBe(0);
    expect(out).toBe('（ˆᴗˆ）#\n');
  });
});
