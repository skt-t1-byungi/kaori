import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { parseEnv } from 'node:util';
import { z } from 'zod';
import { discoverAuth, embedBatch } from '../embeddings.mjs';
import { root, hash, Pause } from './state.mjs';
import { schemas, prompts } from './editor.mjs';

export const model = 'claude-opus-5-5';
const prices = (input, output) => (input * 4 + output * 20) / 1e6;

export function message(stage, data, png) {
  const content = [{ type: 'text', text: prompts[stage] + '\n' + JSON.stringify(data) }];
  if (png) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: png.toString('base64') } });
  const schema = z.toJSONSchema(schemas[stage]);
  delete schema.$schema;
  return {
    model, max_tokens: stage === 'finish' ? 9000 : 4500,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema } },
    messages: [{ role: 'user', content }],
  };
}

export function anthropic(key, book) {
  return async (stage, data, png) => {
    const body = message(stage, data, png);
    // Reserve UTF-8 bytes rather than optimistic tokens, plus protocol/schema
    // overhead and a fixed cap for a 720 × 960 contact sheet. No tools.
    const textBytes = Buffer.byteLength(JSON.stringify(message(stage, data)));
    assert(textBytes <= 64000 && (!png || png.length < 2_000_000));
    const maximum = prices(textBytes + 16384, body.max_tokens);
    const reply = await book.request(['messages', hash(body)], { maximum }, async signal => {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST', redirect: 'error', signal,
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error('Model request failed');
      const { content, usage, stop_reason, model: actual } = await res.json();
      const usd = prices(usage.input_tokens, usage.output_tokens);
      const result = { text: content.find(x => x.type === 'text')?.text, stop_reason, actual, usage };
      return { result, usd };
    });
    assert(reply.actual === model && reply.stop_reason === 'end_turn', 'Truncated or unexpected model reply');
    const parsed = schemas[stage].safeParse(JSON.parse(reply.text));
    assert(parsed.success, 'Invalid model response');
    return parsed.data;
  };
}

export async function freeCapacity(auth, remaining) {
  const query = 'query($account: String!, $date: Date!) { viewer { accounts(filter:{accountTag:$account}) { aiInferenceAdaptiveGroups(limit:1,filter:{date:$date}) { sum { totalNeurons } } } } }';
  const date = new Date().toISOString().slice(0, 10);
  const res = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST', signal: AbortSignal.timeout(Math.min(15000, remaining())), redirect: 'error',
    headers: { Authorization: 'Bearer ' + auth.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables: { account: auth.accountId, date } }),
  });
  const { data, errors } = await res.json();
  const rows = data?.viewer?.accounts?.[0]?.aiInferenceAdaptiveGroups;
  if (!res.ok || errors?.length || !Array.isArray(rows)) throw new Pause('USAGE_UNVERIFIED');
  const used = rows.length === 0 ? 0 : rows[0]?.sum?.totalNeurons;
  // Leave at least 2,000 neurons for the app. Recheck before every new batch.
  if (!Number.isFinite(used) || used < 0 || used > 7900) throw new Pause('FREE_LIMIT');
  return { date, used };
}

export function cloudflare(auth, embedding, book) {
  const { model, input_field: field, raw_dims } = embedding;
  assert.equal(model, '@cf/google/embeddinggemma-2');
  return async texts => {
    const output = [];
    for (let i = 0; i < texts.length; i += 16) {
      const chunk = texts.slice(i, i + 16);
      assert(chunk.every(t => t && Buffer.byteLength(t) <= 2048));
      const rows = await book.request(['embedding', embedding, chunk], { inputs: chunk.length }, async signal => {
        const values = await embedBatch(auth, model, field, chunk, { signal, retries: 0 });
        assert(values.every(x => Array.isArray(x) && x.length === raw_dims && x.every(Number.isFinite)));
        return { result: values, usd: 0 };
      }, () => freeCapacity(auth, book.remaining));
      output.push(...rows);
    }
    return output;
  };
}

export async function providers(run, base, book) {
  const envPath = path.join(root, '.env');
  const key = process.env.ANTHROPIC_API_KEY ?? (fs.existsSync(envPath) ? parseEnv(fs.readFileSync(envPath, 'utf8')).ANTHROPIC_API_KEY : '');
  const ask = key && run.maxUsd > 0 ? anthropic(key, book) : null;
  const services = { model: ask ? model : 'UNAVAILABLE', embedding: 'UNAVAILABLE' };
  let embed;
  if (run.freeInputs) {
    try {
      const auth = await discoverAuth();
      services.capacity = await freeCapacity(auth, book.remaining);
      embed = cloudflare(auth, base.embedding, book);
      services.embedding = base.embedding.model;
    } catch (e) {
      services.embedding = e instanceof Pause ? e.message : 'USAGE_UNVERIFIED';
    }
  }
  return { ask, embed, services };
}

