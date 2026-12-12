import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

export const root = path.resolve(import.meta.dirname, '../../..');
export const fixtures = path.join(import.meta.dirname, 'fixtures');
export const sha = bytes => createHash('sha256').update(bytes).digest('hex');
export const hash = value => sha(JSON.stringify(value));
export const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
export const initial = json(path.join(fixtures, 'initial.json'));
export const langs = ['ko', 'en', 'ja', 'zh-hans', 'zh-hant'];

export function write(file, value) {
  const tmp = file + '.' + randomUUID();
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function directory(where = path.join(os.homedir(), '.kaori/factory')) {
  // Resolve the nearest existing ancestor first. macOS /var and /tmp are aliases.
  assert(where && !where.split(path.sep).includes('..'), 'Invalid work path');
  const target = path.resolve(where);
  let parent = target;
  while (!fs.existsSync(parent)) parent = path.dirname(parent);
  const real = fs.realpathSync(parent);
  assert(real === parent || real === '/private' + parent, 'Symlink in work directory');
  const dir = path.join(real, path.relative(parent, target));
  assert(dir !== path.parse(dir).root && dir !== root && !dir.startsWith(root + '/') && !root.startsWith(dir + '/'), 'Work area must be outside the checkout');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  assert.equal(fs.realpathSync(dir), dir);
  return dir;
}

export function child(dir, name) {
  assert(/^[a-z0-9][a-z0-9_.-]*$/i.test(name), 'Invalid path component');
  const file = path.join(dir, name);
  assert(!fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink(), 'Symlink in work area');
  return file;
}

export async function locked(dir, fn) {
  const lock = child(dir, 'lock');
  if (fs.existsSync(lock)) {
    const { pid } = json(lock);
    assert(Number.isSafeInteger(pid) && pid > 0);
    try {
      process.kill(pid, 0);
      throw new Error('Factory already running');
    } catch (e) {
      if (e.code !== 'ESRCH') throw e;
      fs.unlinkSync(lock);
    }
  }
  fs.writeFileSync(lock, JSON.stringify({ pid: process.pid }), { flag: 'wx', mode: 0o600 });
  try { return await fn(); }
  finally { fs.unlinkSync(lock); }
}

export function saveRecord(file, data) {
  write(file, { sha256: hash(data), data });
}

export function readRecord(file) {
  const { sha256, data } = json(file);
  assert.equal(hash(data), sha256, 'Changed run record');
  return data;
}

export class Pause extends Error {}

// The shared journal outlives the process and the run. A started request without
// a receipt must never be replayed, including under a different run ID.
export function journal(dir, run, now = Date.now) {
  const file = child(dir, 'requests.json');
  const records = fs.existsSync(file) ? readRecord(file) : {};
  const usage = () => {
    const own = Object.values(records).filter(r => r.run === run.id);
    return {
      requests: own.length,
      usd: own.reduce((sum, r) => sum + (r.usd ?? 0), 0),
      reserved: own.reduce((sum, r) => sum + (r.pending ? r.maximum : 0), 0),
      inputs: own.reduce((sum, r) => sum + r.inputs, 0),
      unknown: own.filter(r => r.pending).length,
    };
  };
  function remaining() {
    const ms = run.deadline - now();
    if (ms <= 0) throw new Pause('TIME_LIMIT');
    return ms;
  }
  async function request(key, { maximum = 0, inputs = 0 }, send, preflight) {
    const id = hash(key);
    const cache = child(dir, id + '.json');
    const saved = records[id];
    if (saved) {
      if (saved.pending) throw new Pause('UNKNOWN');
      const result = readRecord(cache);
      assert.equal(hash(result), saved.hash, 'Cached response changed');
      return result;
    }
    assert(Number.isFinite(maximum) && maximum >= 0 && Number.isSafeInteger(inputs) && inputs >= 0);
    const totals = usage();
    if (totals.unknown) throw new Pause('UNKNOWN');
    if (totals.usd + totals.reserved + maximum > run.maxUsd) throw new Pause('BUDGET');
    if (totals.inputs + inputs > run.freeInputs) throw new Pause('FREE_LIMIT');
    if (preflight) await preflight();
    const signal = AbortSignal.timeout(Math.min(inputs ? 45000 : 120000, remaining()));
    records[id] = { pending: true, maximum, inputs, run: run.id };
    saveRecord(file, records);
    let res;
    try {
      res = await send(signal);
      assert(Number.isFinite(res.usd) && res.usd >= 0 && res.usd <= maximum);
      saveRecord(cache, res.result);
      records[id] = { run: run.id, inputs, hash: hash(res.result), usd: res.usd };
      saveRecord(file, records);
    } catch {
      throw new Pause('UNKNOWN');
    }
    return res.result;
  }
  return { request, usage, remaining };
}

