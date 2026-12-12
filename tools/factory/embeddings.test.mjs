import assert from 'node:assert/strict';
import { test } from 'node:test';
import { discoverAuth, embedBatch } from './embeddings.mjs';

test('factory uses explicit credentials and rejects ambiguous Cloudflare accounts', async (t) => {
  const previous = process.env;
  process.env = { ...previous, CLOUDFLARE_API_TOKEN: 'test', CLOUDFLARE_ACCOUNT_ID: 'chosen' };
  t.after(() => { process.env = previous; });
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ result: [{ id: 'only' }] }));
  assert.deepEqual(await discoverAuth(), { token: 'test', accountId: 'chosen' });
  assert.equal(request.mock.callCount(), 0);
  process.env.CLOUDFLARE_ACCOUNT_ID = '';
  assert.equal((await discoverAuth()).accountId, 'only');
  for (const result of [[], [{ id: 'one' }, { id: 'two' }]]) {
    request.mock.mockImplementation(async () => Response.json({ result }));
    await assert.rejects(discoverAuth, /CLOUDFLARE_ACCOUNT_ID/);
  }
});

test('both embedding formats preserve order and incomplete batches fail before caching', async (t) => {
  const auth = { token: 'test', accountId: 'chosen' };
  const request = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ result: { data: [[1], { embedding: [2] }] } }));
  assert.deepEqual(await embedBatch(auth, 'model', 'input', ['a', 'b']), [[1], [2]]);
  assert.deepEqual(JSON.parse(request.mock.calls[0].arguments[1].body), { input: ['a', 'b'] });
  await assert.rejects(embedBatch(auth, 'model', 'text', ['a']), /response length/);
});
