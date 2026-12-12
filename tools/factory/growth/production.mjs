import fs from 'node:fs';
import { child, saveRecord, readRecord, hash, Pause } from './state.mjs';
import { arrange, queue, screen } from './selection.mjs';
import { editPage } from './label.mjs';

export async function preparePage(base, sources, dir, page, ask) {
  const file = child(dir, 'page-' + page + '.json');
  const signature = hash([base.id, sources.map((x) => x.key)]);
  let plan;
  if (fs.existsSync(file)) {
    plan = readRecord(file);
    if (plan.signature !== signature) throw new Pause('STALE');
  } else {
    const selected = await screen(sources, ask);
    const rows = queue(sources, selected);
    plan = { signature, selected: selected.map((x) => x.key), queue: rows.map((x) => x.key), jobs: [] };
    for (let start = 0; start < rows.length; start += 10) {
      if (plan.jobs.length % 5 === 4) plan.jobs.push(sources.slice(start, start + 10));
      plan.jobs.push(rows.slice(start, start + 10));
    }
    saveRecord(file, plan);
  }
  return plan;
}

// Do not let a slow creative sheet stall other workers. Preserve the source
// order for ID allocation and drain in-flight requests before releasing the lock.
export async function mapSheets(rows, jobs, edit) {
  const parts = [];
  let next = 0;
  async function worker() {
    while (next < rows.length) {
      const i = next++;
      try {
        parts[i] = await edit(rows[i], i);
      } catch (error) {
        next = rows.length;
        throw error;
      }
    }
  }
  const done = await Promise.allSettled(Array.from({ length: jobs }, worker));
  const failure = done.find((r) => r.status === 'rejected');
  if (failure) throw failure.reason;
  return parts;
}

export async function producePage(base, sources, dir, page, ask, jobs = 2) {
  const plan = await preparePage(base, sources, dir, page, ask);
  const parts = await mapSheets(plan.jobs, jobs, async (rows, group) => {
    const key = 'sheet-' + page + '-' + group;
    const receipt = child(dir, key + '.json');
    if (fs.existsSync(receipt)) return readRecord(receipt);
    const { png, ...data } = await editPage(page, group, rows, base.catalog, ask);
    if (png) fs.writeFileSync(child(dir, key + '.png'), png, { mode: 0o600 });
    saveRecord(receipt, data);
    console.log(key, data.candidates.length, 'eligible,', data.held.length, 'held');
    return data;
  });
  return { parts, selected: plan.selected.length, queued: plan.queue.length };
}

export function pages(entries) {
  const sorted = arrange(entries);
  return Array.from({ length: Math.ceil(sorted.length / 144) }, (_, i) => sorted.slice(i * 144, (i + 1) * 144));
}

export async function prepareAll(base, groups, dir, ask, jobs, start, report) {
  for (let i = start; i < groups.length; i += jobs) {
    const pages = groups.slice(i, i + jobs);
    const done = await Promise.allSettled(pages.map((sources, j) => preparePage(base, sources, dir, i + j, ask)));
    const failure = done.find((r) => r.status === 'rejected');
    if (failure) throw failure.reason;
    report(i + pages.length);
  }
}
