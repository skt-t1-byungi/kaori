import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createReviewServer } from './review-workbench.mjs';

test('neighbor scores are rounded only for display and exact ties use numeric IDs', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kaori-neighbors-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const catalog = ['0001', '0002', '10000', '9999'].map(id => ({ id: 'kao_' + id, text: id, tags: {} }));
  fs.writeFileSync(path.join(dir, 'catalog.json'), JSON.stringify(catalog));
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ embedding: { dims: 2 }, artifacts: {} }));
  fs.writeFileSync(path.join(dir, 'vectors_int8.bin'), Buffer.from([127, 1, 127, 0, 127, 1, 127, 1]));
  const server = createReviewServer({ inboxPath: path.join(dir, 'inbox.jsonl'), publishedDir: dir });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/seed?limit=1');
  const { neighbors } = (await response.json()).items[0].diag;
  assert.deepEqual(neighbors.map(n => n.id), ['kao_9999', 'kao_10000', 'kao_0002']);
  assert.equal(neighbors[0].score.toFixed(3), neighbors[2].score.toFixed(3));
});

test('review-workbench handles keep, edited_keep, reject, undo, hygiene, duplicates, CSRF origin, and 413 cap in isolation', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kaori-review-test-'));
  const inboxPath = path.join(tmp, 'inbox.jsonl');
  const memoryPath = path.join(tmp, 'taste_memory.jsonl');
  fs.writeFileSync(
    inboxPath,
    [
      JSON.stringify({ ts: '2026-12-10T00:00:00Z', source: 'raycast', query: 'warm cat', text: '(=´ω`*=)♥' }),
      JSON.stringify({ ts: '2026-12-10T00:01:00Z', source: 'raycast', query: 'broken mark', text: '( ´͈ ᵕ `͈ )◞♡' }),
      JSON.stringify({ ts: '2026-12-10T00:02:00Z', source: 'raycast', query: 'custom smirk', text: '(￣ω￣)✧' }),
    ].join('\n') + '\n',
  );
  fs.writeFileSync(memoryPath, JSON.stringify({ seed: 'historical-wave0a' }) + '\n');

  const server = createReviewServer({ inboxPath, memoryPath });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const html = await (await fetch(base)).text();
    assert.match(html, /Slack Light/);
    assert.match(html, /Mobile Chat Bubble/);

    const s0 = await (await fetch(`${base}/api/state`)).json();
    assert.equal(s0.queue.length, 3);
    assert.equal(s0.queue[0].diag.exactDupId !== null, true, 'existing catalog item flagged as duplicate');
    assert.equal(s0.queue[1].diag.hygiene.length > 0, true, 'U+0348 item flagged by hygiene');

    // Cross-origin POST blocked
    const csrf = await fetch(`${base}/api/undo`, { method: 'POST', headers: { Origin: 'https://evil.example' } });
    assert.equal(csrf.status, 403);

    // Body limit 413
    const big = await fetch(`${base}/api/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: s0.queue[0].uid, decision: 'keep', text: 'x'.repeat(10000) }),
    });
    assert.equal(big.status, 413);

    // Reject duplicate (item 0)
    const s1 = await (
      await fetch(`${base}/api/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: s0.queue[0].uid, decision: 'reject', reason: 'duplicate', measuredPx: 90 }),
      })
    ).json();
    assert.equal(s1.stats.rejected, 1);
    assert.equal(s1.queue.length, 2);

    // Reject non-string edited_keep and whitespace-only keep
    const badEdit = await fetch(`${base}/api/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: s1.queue[0].uid, decision: 'edited_keep', text: { bad: true } }),
    });
    assert.equal(badEdit.status, 400);

    // Concurrent external append (e.g. Raycast Cmd+I) must survive a decide/save cycle
    fs.appendFileSync(inboxPath, JSON.stringify({ ts: '2026-12-10T00:03:00Z', source: 'raycast', query: 'concurrent', text: '   ' }) + '\n');

    // Edited keep (item 1)
    const s2 = await (
      await fetch(`${base}/api/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: s1.queue[0].uid, decision: 'edited_keep', text: '( ´ ᵕ ` )♡', measuredPx: 88 }),
      })
    ).json();
    assert.equal(s2.stats.edited, 1);
    assert.equal(s2.queue.length, 2, 'concurrent Raycast entry preserved');
    const wsKeep = await fetch(`${base}/api/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uid: s2.queue[1].uid, decision: 'keep' }),
    });
    assert.equal(wsKeep.status, 400);

    // Keep (item 2)
    const s3 = await (
      await fetch(`${base}/api/decide`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: s2.queue[0].uid, decision: 'keep', measuredPx: 82 }),
      })
    ).json();
    assert.equal(s3.stats.kept, 1);
    assert.equal(s3.queue.length, 1);

    // Undo restores item 2 ahead of concurrent entry and leaves historical Wave 0A row untouched
    const s4 = await (await fetch(`${base}/api/undo`, { method: 'POST' })).json();
    assert.equal(s4.stats.kept, 0);
    assert.equal(s4.queue.length, 2);
    assert.equal(s4.queue[0].text, '(￣ω￣)✧');

    const memLines = fs.readFileSync(memoryPath, 'utf8').trim().split('\n').map(JSON.parse);
    assert.equal(memLines.length, 3);
    assert.equal(memLines[0].seed, 'historical-wave0a');
    assert.equal(memLines[1].reason, 'duplicate');
    assert.equal(memLines[2].decision, 'edited_keep');
    assert.equal(memLines[2].text, '( ´ ᵕ ` )♡');

    // Seed preview endpoint uses real int8 cosine neighbors
    const seed = await (await fetch(`${base}/api/seed?limit=2`)).json();
    const manifest = JSON.parse(fs.readFileSync(new URL('../../data/published/manifest.json', import.meta.url)));
    assert.equal(seed.total, manifest.count);
    const last = await (await fetch(base + '/api/seed?offset=' + (manifest.count - 1))).json();
    assert.equal(last.items.length, 1);
    assert.equal(last.items[0].diag.neighbors[0].metric, 'cosine');
    assert.equal(seed.items[0].diag.neighbors[0].metric, 'cosine');
  } finally {
    await new Promise((r) => server.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
