import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseEnv } from 'node:util';

const root = path.resolve(import.meta.dirname, '../..');

function wranglerToken() {
  try {
    // Let Wrangler locate and refresh its credentials on the current platform.
    const stdout = execSync('pnpm --filter @kaori/api exec wrangler auth token --json', {
      cwd: root, encoding: 'utf8', stdio: 'pipe',
    });
    return JSON.parse(stdout).token;
  } catch {
    // A subprocess error may contain credentials in stdout.
    return undefined;
  }
}

export async function discoverAuth() {
  const file = path.join(root, '.env');
  const env = fs.existsSync(file) ? parseEnv(fs.readFileSync(file, 'utf8')) : {};
  const token = (process.env.CLOUDFLARE_API_TOKEN ?? env.CLOUDFLARE_API_TOKEN) || wranglerToken();
  if (!token) throw new Error('Set CLOUDFLARE_API_TOKEN or run `pnpm --filter @kaori/api exec wrangler login`.');
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? env.CLOUDFLARE_ACCOUNT_ID;
  if (accountId) return { token, accountId };

  const res = await fetch('https://api.cloudflare.com/client/v4/accounts', {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Cloudflare accounts HTTP ${res.status}. Set CLOUDFLARE_ACCOUNT_ID.`);
  const { result, result_info } = await res.json();
  if (result?.length !== 1 || !result[0]?.id || result_info?.total_count > 1) {
    throw new Error('Could not identify a single Cloudflare account. Set CLOUDFLARE_ACCOUNT_ID.');
  }
  return { token, accountId: result[0].id };
}

export async function embedBatch({ accountId, token }, model, field, texts, { retries = 4, signal } = {}) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${model}`;
  const body = JSON.stringify({ [field]: texts });
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body,
      signal: signal ?? AbortSignal.timeout(45000),
    });
    if ((res.status === 429 || res.status >= 500) && attempt < retries) {
      await res.body?.cancel();
      await delay(800 * 2 ** attempt);
      continue;
    }
    if (!res.ok) throw new Error(`Workers AI HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const json = await res.json();
    const rows = json?.result?.data ?? json?.data;
    if (!Array.isArray(rows) || rows.length !== texts.length) {
      throw new Error(`Unexpected batch response length: got ${rows?.length}, expected ${texts.length}`);
    }
    return rows.map((row) => (Array.isArray(row) ? row : row.embedding));
  }
}
