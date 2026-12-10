/**
 * tools/factory/review-workbench.mjs
 *
 * Local-only (127.0.0.1) 4-pane keyboard review workbench for `kaori` candidates (`pnpm review`).
 * - 4 simultaneous previews: Slack Light (15px), Slack Dark (15px), Mobile Bubble (14px / 220px), Terminal (14px)
 * - Auto diagnostics bar: display cells, live measured 14px px width, line count, Wave 0A hygiene, duplicate check, nearest neighbors
 * - Binary keyboard shortcuts (IME-guarded): K keep, 1-5 reject reason, E inline edit + keep, Z undo session decision, Space copy
 * - Decisions append strictly to `taste_memory.jsonl` without silently mutating `seed_500.json`.
 */

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { int8RowCosine } from '../../packages/contract/dist/quantization.js';
import {
  checkKaomojiHygiene,
  computeLexicalFallbackScore,
  estimateDisplayCells,
  hasPictographicEmoji,
  normalizeQuery,
} from '../../packages/contract/dist/text.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const MAX_BODY_BYTES = 8 * 1024;
export const REJECT_REASONS = ['broken', 'too_long', 'cringe', 'duplicate', 'vague'];

const stripWs = (s) => s.replace(/\s+/g, '');

function writeAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, content, 'utf8');
    fs.renameSync(tmp, filePath);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

const displayPath = (p) => {
  const rel = path.relative(ROOT, p);
  return rel && !rel.startsWith('..') ? rel : p;
};

function readQueueFile(filePath) {
  if (!fs.existsSync(filePath)) return { format: filePath.endsWith('.json') ? 'json' : 'jsonl', items: [] };
  const raw = fs.readFileSync(filePath, 'utf8').trim();
  const format = filePath.endsWith('.json') ? 'json' : 'jsonl';
  if (!raw) return { format, items: [] };
  const rows = format === 'json' ? JSON.parse(raw) : raw.split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  return {
    format,
    items: rows.map((row) => ({
      uid: row.uid ?? crypto.randomUUID(),
      text: String(row.text ?? ''),
      query: String(row.query ?? ''),
      note: String(row.note ?? ''),
      source: String(row.source ?? 'inbox'),
      ts: String(row.ts ?? ''),
      raw: row,
      rawJson: JSON.stringify(row),
    })),
  };
}

function saveQueueFile(filePath, format, items) {
  const rawRows = items.map((it) => it.raw);
  const body =
    format === 'json'
      ? JSON.stringify(rawRows, null, 2) + '\n'
      : rawRows.length > 0
        ? rawRows.map((r) => JSON.stringify(r)).join('\n') + '\n'
        : '';
  writeAtomic(filePath, body);
}

function charBigrams(text) {
  const s = stripWs(text);
  const set = new Set();
  const chars = [...s];
  for (let i = 0; i < chars.length - 1; i++) set.add(chars[i] + chars[i + 1]);
  return set;
}

function jaccard(a, b) {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

function loadPublishedVectors(publishedDir, catalog) {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(publishedDir, 'manifest.json'), 'utf8'));
    const vecBuf = fs.readFileSync(path.join(publishedDir, manifest.artifacts.vectors_file ?? 'vectors_int8.bin'));
    const pubCatalog = JSON.parse(fs.readFileSync(path.join(publishedDir, 'catalog.json'), 'utf8'));
    const dims = manifest.embedding.dims;
    if (vecBuf.byteLength !== pubCatalog.length * dims) return null;
    const matrix = new Int8Array(vecBuf.buffer, vecBuf.byteOffset, vecBuf.byteLength);
    const indexById = new Map(pubCatalog.map((it, i) => [it.id, i]));
    if (catalog.every((it) => indexById.has(it.id))) return { dims, matrix, pubCatalog, indexById };
  } catch {
    // Vectors are optional for local inspection; fall back cleanly to lexical+bigram neighbors.
  }
  return null;
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) return { error: 413 };
    chunks.push(chunk);
  }
  try {
    return { data: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
  } catch {
    return { error: 400 };
  }
}

function isAllowedOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const u = new URL(origin);
    const reqHost = req.headers.host;
    return (
      Boolean(reqHost) &&
      (u.protocol === 'http:' || u.protocol === 'https:') &&
      (u.hostname === '127.0.0.1' || u.hostname === 'localhost') &&
      u.host === reqHost
    );
  } catch {
    return false;
  }
}

const sendJson = (res, status, payload) => {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
};

export function createReviewServer(opts = {}) {
  const catalogPath = path.resolve(opts.catalogPath ?? path.join(ROOT, 'data/factory/seed_500.json'));
  const queuePath = path.resolve(opts.candidatesPath ?? opts.inboxPath ?? path.join(ROOT, 'data/factory/inbox.jsonl'));
  const memoryPath = path.resolve(opts.memoryPath ?? path.join(ROOT, 'data/factory/taste_memory.jsonl'));
  const publishedDir = path.resolve(opts.publishedDir ?? path.join(ROOT, 'data/published'));

  const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
  const exactMap = new Map(catalog.map((it) => [it.text, it.id]));
  const wsMap = new Map(catalog.map((it) => [stripWs(it.text), it.id]));
  const bigrams = catalog.map((it) => charBigrams(it.text));
  const vecIndex = loadPublishedVectors(publishedDir, catalog);

  let { format: queueFormat, items: queue } = readQueueFile(queuePath);
  const stats = { kept: 0, edited: 0, rejected: 0 };
  const sessionHistory = [];

  function syncQueue() {
    const disk = readQueueFile(queuePath);
    queueFormat = disk.format;
    const pool = new Map();
    for (const prev of queue) {
      const list = pool.get(prev.rawJson) ?? [];
      list.push(prev.uid);
      pool.set(prev.rawJson, list);
    }
    queue = disk.items.map((it) => {
      const reused = pool.get(it.rawJson)?.shift();
      return reused ? { ...it, uid: reused } : it;
    });
  }

  function findNeighbors(text, query = '', selfId = null) {
    if (selfId && vecIndex?.indexById.has(selfId)) {
      const idx = vecIndex.indexById.get(selfId);
      const row = vecIndex.matrix.subarray(idx * vecIndex.dims, (idx + 1) * vecIndex.dims);
      return vecIndex.pubCatalog
        .map((it, i) => (it.id === selfId ? null : { id: it.id, text: it.text, category: it.category, metric: 'cosine', score: Number(int8RowCosine(row, vecIndex.matrix, i, vecIndex.dims).toFixed(3)) }))
        .filter(Boolean)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);
    }
    const bg = charBigrams(text);
    const nq = normalizeQuery(query);
    return catalog
      .map((it, i) => {
        const score = Number(Math.max(jaccard(bg, bigrams[i]), nq ? computeLexicalFallbackScore(nq, it) * 0.75 : 0).toFixed(3));
        return score > 0 ? { id: it.id, text: it.text, category: it.category, metric: 'lexical', score } : null;
      })
      .filter(Boolean)
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
      .slice(0, 3);
  }

  function inspectCandidate(text, query = '', selfId = null) {
    const clean = String(text ?? '');
    const lines = clean ? clean.split(/\r?\n/).length : 0;
    const exactDupId = clean ? (exactMap.get(clean) ?? null) : null;
    const wsDupId = clean ? (wsMap.get(stripWs(clean)) ?? null) : null;
    return {
      text: clean,
      lines,
      cells: clean ? estimateDisplayCells(clean) : 0,
      hasEmoji: hasPictographicEmoji(clean),
      hygiene: checkKaomojiHygiene(clean),
      exactDupId: exactDupId === selfId ? null : exactDupId,
      wsDupId: wsDupId === selfId ? null : wsDupId,
      neighbors: findNeighbors(clean, query, selfId),
    };
  }

  const statePayload = () => ({
    queue: queue.map(({ raw: _raw, rawJson: _rawJson, ...rest }) => ({ ...rest, diag: inspectCandidate(rest.text, rest.query) })),
    seedCount: catalog.length,
    stats: { ...stats, remaining: queue.length },
    canUndo: sessionHistory.length > 0,
    paths: { queue: displayPath(queuePath), memory: displayPath(memoryPath) },
  });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
      });
      res.end(HTML);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/state') {
      syncQueue();
      return sendJson(res, 200, statePayload());
    }
    if (req.method === 'GET' && url.pathname === '/api/seed') {
      const q = normalizeQuery(url.searchParams.get('q') ?? '');
      const offset = Math.max(0, Number.parseInt(url.searchParams.get('offset') ?? '0', 10) || 0);
      const limit = Math.min(50, Math.max(1, Number.parseInt(url.searchParams.get('limit') ?? '20', 10) || 20));
      const matched = q ? catalog.filter((it) => it.text.includes(q) || it.id.toLowerCase().includes(q) || computeLexicalFallbackScore(q, it) > 0) : catalog;
      const items = matched.slice(offset, offset + limit).map((it) => ({
        uid: it.id,
        text: it.text,
        query: it.caption,
        note: `${it.category} · ${it.source} · ${(it.tags.ko ?? []).slice(0, 4).join(', ')}`,
        source: it.source,
        diag: inspectCandidate(it.text, '', it.id),
      }));
      return sendJson(res, 200, { total: matched.length, offset, items });
    }
    if (req.method === 'GET' && url.pathname === '/api/inspect') {
      return sendJson(res, 200, inspectCandidate(url.searchParams.get('text') ?? '', url.searchParams.get('query') ?? ''));
    }
    if (req.method === 'POST' && !isAllowedOrigin(req)) {
      return sendJson(res, 403, { error: 'Forbidden origin' });
    }
    if (req.method === 'POST' && url.pathname === '/api/decide') {
      const body = await readJsonBody(req);
      if (body.error) return sendJson(res, body.error, { error: body.error === 413 ? 'Payload Too Large' : 'Invalid JSON' });
      const { uid, decision, reason, text, measuredPx } = body.data ?? {};
      if (!['keep', 'edited_keep', 'reject'].includes(decision)) return sendJson(res, 400, { error: 'Invalid decision' });
      if (decision === 'reject' && !REJECT_REASONS.includes(reason)) return sendJson(res, 400, { error: 'Invalid reject reason' });
      if (decision === 'edited_keep' && typeof text !== 'string') return sendJson(res, 400, { error: 'Edited text must be a string' });
      syncQueue();
      const idx = queue.findIndex((it) => it.uid === uid);
      if (idx === -1) return sendJson(res, 404, { error: 'Candidate not found in queue' });

      const item = queue[idx];
      const finalText = (decision === 'edited_keep' ? text : item.text).trim();
      if (decision !== 'reject' && !finalText) return sendJson(res, 400, { error: 'Kaomoji text is required for keep' });

      const record = {
        ts: new Date().toISOString(),
        source: item.source,
        text: finalText,
        ...(decision === 'edited_keep' && finalText !== item.text ? { original_text: item.text } : {}),
        ...(item.query ? { query: item.query } : {}),
        ...(item.note ? { note: item.note } : {}),
        decision,
        ...(decision === 'reject' ? { reason } : {}),
        cells: finalText ? estimateDisplayCells(finalText) : 0,
        ...(typeof measuredPx === 'number' && Number.isFinite(measuredPx) ? { measured_px: Math.round(measuredPx) } : {}),
      };
      const line = JSON.stringify(record);
      // Persist the decision log before removing the item from the queue so a write error never drops data.
      fs.mkdirSync(path.dirname(memoryPath), { recursive: true });
      fs.appendFileSync(memoryPath, line + '\n', 'utf8');
      queue.splice(idx, 1);
      saveQueueFile(queuePath, queueFormat, queue);

      if (decision === 'keep') stats.kept++;
      else if (decision === 'edited_keep') stats.edited++;
      else stats.rejected++;
      sessionHistory.push({ idx, item, decision, line });
      return sendJson(res, 200, statePayload());
    }
    if (req.method === 'POST' && url.pathname === '/api/undo') {
      const last = sessionHistory.pop();
      if (!last) return sendJson(res, 400, { error: 'Nothing to undo in this session' });
      syncQueue();
      if (fs.existsSync(memoryPath)) {
        const lines = fs.readFileSync(memoryPath, 'utf8').split(/\r?\n/).filter(Boolean);
        const pos = lines.lastIndexOf(last.line);
        if (pos !== -1) lines.splice(pos, 1);
        writeAtomic(memoryPath, lines.length ? lines.join('\n') + '\n' : '');
      }
      queue.splice(Math.min(last.idx, queue.length), 0, last.item);
      saveQueueFile(queuePath, queueFormat, queue);
      if (last.decision === 'keep') stats.kept--;
      else if (last.decision === 'edited_keep') stats.edited--;
      else stats.rejected--;
      return sendJson(res, 200, statePayload());
    }
    sendJson(res, 404, { error: 'Not Found' });
  });

  return server;
}

const HTML = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>kaori · 4-pane review workbench</title>
<style>
  :root { color-scheme: light dark; --bg: light-dark(#f6f5f2, #121316); --card: light-dark(#ffffff, #1b1d22); --line: light-dark(#e3e0d8, #2d313a); --ink: light-dark(#1a1a1a, #eceef2); --muted: light-dark(#66635b, #9aa0ad); --ok: #1f7a4c; --warn: #b45309; --bad: #b91c1c; --accent: light-dark(#1f2937, #e5e7eb); }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Segoe UI", sans-serif; background: var(--bg); color: var(--ink); }
  main { max-width: 980px; margin: 0 auto; padding: 24px 18px 48px; }
  header, .tabs, .diag, .actions, .neighbors { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  header { justify-content: space-between; margin-bottom: 18px; }
  h1 { margin: 0; font-size: 18px; font-weight: 700; letter-spacing: -0.02em; }
  .sub { color: var(--muted); font-size: 12px; }
  button { font: inherit; color: var(--ink); background: var(--card); border: 1px solid var(--line); border-radius: 8px; padding: 7px 12px; cursor: pointer; }
  button:hover:not(:disabled) { border-color: var(--ink); }
  button:disabled { opacity: 0.4; cursor: not-allowed; }
  button.active { background: var(--accent); color: var(--bg); border-color: var(--accent); }
  button.keep { background: var(--ok); color: #fff; border-color: var(--ok); font-weight: 600; }
  button.rej:hover:not(:disabled) { border-color: var(--bad); color: var(--bad); }
  kbd { font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; padding: 1px 5px; border-radius: 4px; border: 1px solid currentColor; opacity: 0.72; margin-right: 4px; }
  .hero { background: var(--card); border: 1px solid var(--line); border-radius: 14px; padding: 22px; margin: 14px 0; text-align: center; }
  .glyph { font-size: 32px; line-height: 1.3; letter-spacing: 0.01em; min-height: 44px; word-break: break-word; }
  .meta { margin-top: 8px; color: var(--muted); font-size: 13px; }
  .edit-row { display: none; gap: 8px; justify-content: center; margin-top: 12px; }
  .edit-row.open { display: flex; }
  input[type="text"] { font-size: 15px; font-family: inherit; padding: 8px 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); color: var(--ink); min-width: 260px; }
  .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin: 14px 0; }
  @media (max-width: 680px) { .grid { grid-template-columns: 1fr; } }
  .pane { border: 1px solid var(--line); border-radius: 12px; padding: 14px; }
  .pane-title { font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; opacity: 0.65; margin-bottom: 10px; display: flex; justify-content: space-between; }
  .slack-l { background: #ffffff; color: #1d1c1d; font-size: 15px; }
  .slack-d { background: #1a1d21; color: #d1d2d3; font-size: 15px; }
  .slack-row { display: flex; gap: 10px; align-items: flex-start; }
  .avatar { width: 32px; height: 32px; border-radius: 6px; background: #4a5568; color: #fff; font-weight: 700; display: grid; place-items: center; flex: none; font-size: 13px; }
  .who { font-weight: 700; font-size: 13px; } .who span { font-weight: 400; font-size: 11px; opacity: 0.6; margin-left: 4px; }
  .mobile { background: light-dark(#e8eef5, #171d24); }
  .track { width: 220px; border-right: 1.5px dashed #ef4444; padding-right: 4px; }
  .bubble { display: inline-block; max-width: 220px; background: #fee500; color: #191919; font-size: 14px; line-height: 1.35; padding: 7px 11px; border-radius: 12px; overflow-wrap: anywhere; }
  .term { background: #0d1117; color: #e6edf3; font: 14px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; }
  .term .ps { color: #7ee787; }
  .pill { font-size: 12px; padding: 3px 9px; border-radius: 999px; border: 1px solid var(--line); background: var(--card); }
  .pill.ok { color: var(--ok); border-color: color-mix(in srgb, var(--ok) 45%, transparent); }
  .pill.bad { color: var(--bad); border-color: color-mix(in srgb, var(--bad) 45%, transparent); }
  .pill.warn { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 45%, transparent); }
  .neighbors { margin: 10px 0 16px; }
  .nb { font-size: 12px; padding: 4px 10px; border-radius: 8px; background: var(--card); border: 1px solid var(--line); }
  .probe { position: fixed; left: -9999px; top: 0; font: 14px -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Segoe UI", sans-serif; white-space: nowrap; }
  .toast { position: fixed; bottom: 18px; right: 18px; background: var(--accent); color: var(--bg); padding: 8px 14px; border-radius: 8px; font-size: 13px; opacity: 0; transition: opacity 0.15s; pointer-events: none; }
  .toast.show { opacity: 1; }
  .empty { background: var(--card); border: 1px dashed var(--line); border-radius: 14px; padding: 36px; text-align: center; margin-top: 16px; }
  .seed-bar { display: none; gap: 8px; margin-top: 10px; align-items: center; }
  .seed-bar.open { display: flex; }
</style>
</head>
<body>
<main>
  <header>
    <div>
      <h1>kaori · review workbench</h1>
      <div class="sub" id="subtitle">로컬 4화면 검수 · 판정은 taste_memory.jsonl에만 기록 (seed_500.json 미변경)</div>
    </div>
    <div class="tabs">
      <button id="tab-queue" class="active" type="button">검수 큐 (0)</button>
      <button id="tab-seed" type="button">Seed 500 미리보기</button>
    </div>
  </header>

  <div class="diag" id="stats-bar"></div>
  <div class="seed-bar" id="seed-bar">
    <input id="seed-filter" type="text" placeholder="Seed 500 검색 (태그 · ID · 글리프)" />
    <button id="seed-prev" type="button">← 이전</button>
    <button id="seed-next" type="button">다음 →</button>
    <span class="sub" id="seed-pos"></span>
  </div>

  <section id="stage">
    <div class="hero">
      <div class="glyph" id="hero-glyph"></div>
      <div class="meta" id="hero-meta"></div>
      <div class="edit-row" id="edit-row">
        <input id="edit-input" type="text" aria-label="카모지 수정" />
        <button id="edit-save" class="keep" type="button">수정 채택 (Enter)</button>
        <button id="edit-cancel" type="button">취소 (Esc)</button>
      </div>
    </div>

    <div class="diag" id="diag-bar"></div>
    <div class="neighbors" id="neighbors-bar"></div>

    <div class="grid">
      <div class="pane slack-l">
        <div class="pane-title"><span>1. Slack Light</span><span>15px</span></div>
        <div class="slack-row"><div class="avatar">K</div><div><div class="who">kaori <span>14:42</span></div><div><span class="preview"></span> LGTM!</div></div></div>
      </div>
      <div class="pane slack-d">
        <div class="pane-title"><span>2. Slack Dark</span><span>15px</span></div>
        <div class="slack-row"><div class="avatar">K</div><div><div class="who">kaori <span>14:42</span></div><div><span class="preview"></span> deploy done</div></div></div>
      </div>
      <div class="pane mobile">
        <div class="pane-title"><span>3. Mobile Chat Bubble</span><span id="mobile-px">14px / 220px</span></div>
        <div class="track"><span class="bubble"><span class="preview"></span></span></div>
      </div>
      <div class="pane term">
        <div class="pane-title"><span>4. Monospace Terminal</span><span>14px</span></div>
        <div><span class="ps">$</span> kaori -1</div>
        <div class="preview"></div>
      </div>
    </div>

    <div class="actions" id="actions-bar">
      <button id="btn-keep" class="keep" type="button"><kbd>K</kbd>채택</button>
      <button class="rej" data-reason="broken" type="button"><kbd>1</kbd>깨짐</button>
      <button class="rej" data-reason="too_long" type="button"><kbd>2</kbd>너무 김</button>
      <button class="rej" data-reason="cringe" type="button"><kbd>3</kbd>유치</button>
      <button class="rej" data-reason="duplicate" type="button"><kbd>4</kbd>겹침</button>
      <button class="rej" data-reason="vague" type="button"><kbd>5</kbd>애매</button>
      <button id="btn-edit" type="button"><kbd>E</kbd>수정 채택</button>
      <button id="btn-undo" type="button"><kbd>Z</kbd>되돌리기</button>
      <button id="btn-copy" type="button"><kbd>Space</kbd>복사</button>
    </div>
  </section>

  <section id="empty" class="empty" hidden>
    <p id="empty-msg">검수할 후보가 없습니다.</p>
    <button id="empty-seed" type="button">Seed 500 미리보기 열기</button>
  </section>
</main>
<span id="width-probe" class="probe" aria-hidden="true"></span>
<div id="toast" class="toast" role="status" aria-live="polite"></div>
<script>
  const $ = (id) => document.getElementById(id);
  const REASONS = ['broken', 'too_long', 'cringe', 'duplicate', 'vague'];
  let mode = 'queue', state = null, seedData = { total: 0, offset: 0, items: [] }, seedIdx = 0, editing = false, draftDiag = null, busy = false, toastTimer, inspectSeq = 0, seedSeq = 0;

  function pill(text, cls = '') {
    const s = document.createElement('span');
    s.className = 'pill' + (cls ? ' ' + cls : '');
    s.textContent = text;
    return s;
  }
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 1400);
  }
  function measurePx(text) {
    const p = $('width-probe');
    p.textContent = text || '';
    return Math.round(p.getBoundingClientRect().width);
  }
  const currentItem = () => mode === 'queue' ? state?.queue?.[0] ?? null : seedData.items[seedIdx] ?? null;

  function render() {
    $('tab-queue').textContent = '검수 큐 (' + (state?.stats.remaining ?? 0) + ')';
    $('tab-queue').classList.toggle('active', mode === 'queue');
    $('tab-seed').classList.toggle('active', mode === 'seed');
    $('seed-bar').classList.toggle('open', mode === 'seed');
    $('stats-bar').replaceChildren(
      pill('남음 ' + (state?.stats.remaining ?? 0)),
      pill('채택 ' + (state?.stats.kept ?? 0), 'ok'),
      pill('수정 ' + (state?.stats.edited ?? 0), 'warn'),
      pill('탈락 ' + (state?.stats.rejected ?? 0), 'bad'),
      pill(mode === 'seed' ? '미리보기 전용 (저장 안 함)' : (state?.paths.queue ?? 'inbox.jsonl'))
    );
    const item = currentItem();
    $('stage').hidden = !item;
    $('empty').hidden = Boolean(item);
    $('btn-undo').disabled = mode !== 'queue' || !state?.canUndo || busy;
    if (!item) {
      $('empty-msg').textContent = mode === 'queue' ? '검수 대기 후보가 모두 비었습니다. (Raycast ⌘I로 inbox.jsonl 수집 가능)' : '일치하는 Seed 항목이 없습니다.';
      return;
    }
    const text = editing ? $('edit-input').value : item.text;
    const diag = editing && draftDiag ? draftDiag : item.diag;
    const px = measurePx(text);
    $('hero-glyph').textContent = text || '(카모지 미입력 — E로 직접 입력 가능)';
    $('hero-meta').textContent = [item.query, item.note, item.source ? '[' + item.source + ']' : ''].filter(Boolean).join(' · ');
    for (const el of document.querySelectorAll('.preview')) el.textContent = text;
    $('mobile-px').textContent = '14px · ' + px + ' / 220px';

    const pills = [
      pill(diag.cells + ' cells'),
      pill(px + 'px ' + (px <= 220 ? 'PASS' : 'OVER >220'), px <= 220 ? 'ok' : 'bad'),
      pill(diag.lines + '줄', diag.lines === 1 ? 'ok' : 'bad'),
      pill(diag.hasEmoji ? 'emoji 포함' : '텍스트 전용'),
      ...(diag.hygiene.length ? diag.hygiene.map((h) => pill('위생: ' + h, 'bad')) : [pill('위생 PASS', 'ok')]),
      ...(diag.exactDupId ? [pill('완전 중복 ' + diag.exactDupId, 'bad')] : diag.wsDupId ? [pill('공백 중복 ' + diag.wsDupId, 'warn')] : [pill('고유', 'ok')]),
    ];
    $('diag-bar').replaceChildren(...pills);

    const nbEls = [];
    if (diag.neighbors.length) {
      nbEls.push(pill('최인접 (' + diag.neighbors[0].metric + ')'));
      for (const n of diag.neighbors) {
        const d = document.createElement('span');
        d.className = 'nb';
        d.textContent = n.text + '  ' + n.id + ' (' + n.score.toFixed(3) + ')';
        nbEls.push(d);
      }
    }
    $('neighbors-bar').replaceChildren(...nbEls);

    const readOnly = mode !== 'queue' || busy;
    $('btn-keep').disabled = readOnly || !text.trim();
    $('btn-edit').disabled = readOnly;
    for (const b of document.querySelectorAll('button.rej')) b.disabled = readOnly;
    if (mode === 'seed') $('seed-pos').textContent = (seedData.offset + seedIdx + 1) + ' / ' + seedData.total;
  }

  async function loadState() {
    state = await (await fetch('/api/state')).json();
    $('subtitle').textContent = '큐: ' + state.paths.queue + ' → 기록: ' + state.paths.memory + ' (seed_500.json 미변경)';
    editing = false; draftDiag = null; $('edit-row').classList.remove('open');
    render();
  }
  async function loadSeed(offset = 0, selectLast = false) {
    const seq = ++seedSeq;
    const q = $('seed-filter').value.trim();
    const next = await (await fetch('/api/seed?limit=20&offset=' + offset + '&q=' + encodeURIComponent(q))).json();
    if (seq !== seedSeq) return;
    seedData = next;
    seedIdx = selectLast ? Math.max(0, seedData.items.length - 1) : 0;
    render();
  }
  async function decide(decision, reason) {
    const item = currentItem();
    if (!item || mode !== 'queue' || busy) return;
    const text = decision === 'edited_keep' ? $('edit-input').value.trim() : item.text;
    busy = true; render();
    try {
      const res = await fetch('/api/decide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: item.uid, decision, reason, text, measuredPx: measurePx(text) }),
      });
      const body = await res.json();
      if (!res.ok) return toast(body.error || '저장 실패');
      state = body; editing = false; draftDiag = null; $('edit-row').classList.remove('open');
      toast(decision === 'reject' ? '탈락: ' + reason : decision === 'edited_keep' ? '수정 채택 완료' : '채택 완료');
    } finally { busy = false; render(); }
  }
  async function undo() {
    if (mode !== 'queue' || !state?.canUndo || busy) return;
    busy = true; render();
    try {
      const res = await fetch('/api/undo', { method: 'POST' });
      if (res.ok) { state = await res.json(); toast('되돌림 완료'); }
    } finally { busy = false; render(); }
  }
  function openEdit() {
    const item = currentItem();
    if (!item || mode !== 'queue') return;
    editing = true; draftDiag = item.diag;
    $('edit-input').value = item.text;
    $('edit-row').classList.add('open');
    $('edit-input').focus();
    render();
  }

  $('tab-queue').onclick = () => { mode = 'queue'; render(); };
  $('tab-seed').onclick = $('empty-seed').onclick = () => { mode = 'seed'; void loadSeed(0); };
  $('btn-keep').onclick = () => void decide('keep');
  for (const b of document.querySelectorAll('button.rej')) b.onclick = () => void decide('reject', b.dataset.reason);
  $('btn-edit').onclick = openEdit;
  $('edit-save').onclick = () => void decide('edited_keep');
  $('edit-cancel').onclick = () => { editing = false; draftDiag = null; $('edit-row').classList.remove('open'); render(); };
  $('edit-input').oninput = async () => {
    const seq = ++inspectSeq;
    const val = $('edit-input').value;
    const query = currentItem()?.query ?? '';
    const next = await (await fetch('/api/inspect?text=' + encodeURIComponent(val) + '&query=' + encodeURIComponent(query))).json();
    if (seq !== inspectSeq || !editing) return;
    draftDiag = next;
    render();
  };
  $('btn-undo').onclick = () => void undo();
  $('btn-copy').onclick = () => { const it = currentItem(); if (it?.text) void navigator.clipboard?.writeText(it.text).then(() => toast('복사됨')); };
  $('seed-filter').oninput = () => void loadSeed(0);
  $('seed-prev').onclick = () => { if (seedIdx > 0) { seedIdx--; render(); } else if (seedData.offset > 0) void loadSeed(Math.max(0, seedData.offset - 20), true); };
  $('seed-next').onclick = () => { if (seedIdx + 1 < seedData.items.length) { seedIdx++; render(); } else if (seedData.offset + 20 < seedData.total) void loadSeed(seedData.offset + 20); };

  window.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey) return;
    if (editing) {
      if (e.key === 'Enter') { e.preventDefault(); void decide('edited_keep'); }
      if (e.key === 'Escape') { e.preventDefault(); $('edit-cancel').click(); }
      return;
    }
    if (document.activeElement?.tagName === 'INPUT') return;
    const k = e.key.toLowerCase();
    if (mode === 'seed') {
      if (e.key === 'ArrowLeft') $('seed-prev').click();
      if (e.key === 'ArrowRight') $('seed-next').click();
      if (e.code === 'Space') { e.preventDefault(); $('btn-copy').click(); }
      return;
    }
    if (k === 'k') void decide('keep');
    else if (k >= '1' && k <= '5') void decide('reject', REASONS[Number(k) - 1]);
    else if (k === 'e') { e.preventDefault(); openEdit(); }
    else if (k === 'z') void undo();
    else if (e.code === 'Space') { e.preventDefault(); $('btn-copy').click(); }
  });
  void loadState();
</script>
</body>
</html>`;

const isEntry =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href;

if (isEntry) {
  const { values } = parseArgs({
    options: {
      port: { type: 'string', default: '4174' },
      catalog: { type: 'string' },
      inbox: { type: 'string' },
      candidates: { type: 'string' },
      memory: { type: 'string' },
      open: { type: 'boolean', default: false },
    },
  });
  const port = values.port !== undefined && /^\d+$/.test(values.port) ? Number.parseInt(values.port, 10) : 4174;
  const server = createReviewServer({
    catalogPath: values.catalog,
    inboxPath: values.inbox,
    candidatesPath: values.candidates,
    memoryPath: values.memory,
  });
  server.listen(port, '127.0.0.1', () => {
    const addr = server.address();
    const url = `http://127.0.0.1:${addr.port}`;
    console.log(`[review] kaori 4-pane workbench listening on ${url}`);
    if (values.open && process.platform === 'darwin') spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
  });
}
