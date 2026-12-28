import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import {
  CATEGORY_LABELS, TOPIC_LABELS, type BrowseResponse, type BrowseTopic,
  type CatalogItem, type Manifest,
} from '@kaori/contract';
import { it } from 'vitest';
import { createBrowse } from '../src/browse.js';

const file = (name: string) => JSON.parse(readFileSync(new URL('../../../data/published/' + name, import.meta.url), 'utf8'));

it('uses distinct examples from the corresponding options in every language', async () => {
  const catalog: CatalogItem[] = file('catalog.json');
  const browse = createBrowse({ catalog, manifest: file('manifest.json'), vectors: new Int8Array() });
  const examples = new Set<string>();
  const original = new Map<string, string>();
  for (const lang of Object.keys(CATEGORY_LABELS)) {
    const response = await browse(new URLSearchParams({ lang }), true, async () => assert.fail('Unexpected lookup'));
    assert.equal(response.status, 200);
    const { categories, topics, styles, display_lang } = response.payload;
    assert.equal(display_lang, lang);
    for (const option of [...categories, ...topics, ...styles]) {
      const item = catalog.find(row => row.text === option.example);
      assert.ok(item, option.key);
      const keys: string[] = [item.category, ...item.topics!, ...item.styles!, item.traits.has_emoji ? 'emoji' : 'plain'];
      if (item.traits.display_cells <= 12) keys.push('short');
      assert.ok(keys.includes(option.key), option.key);
      if (original.has(option.key)) assert.equal(option.example, original.get(option.key));
      original.set(option.key, item.text);
      examples.add(item.text);
    }
  }
  assert.equal(examples.size, 41);
});

// A separate oracle works directly on the published rows. It uses no index, masks or ranking code.
it('matches every ID and option count across all 7,800 no-query combinations and pages', async () => {
  const catalog: CatalogItem[] = file('catalog.json');
  const manifest: Manifest = file('manifest.json');
  const browse = createBrowse({ catalog, manifest, vectors: new Int8Array() });
  const categories = ['', ...Object.keys(CATEGORY_LABELS.ko)];
  const topics = ['', ...Object.keys(TOPIC_LABELS.ko)] as (BrowseTopic | '')[];
  const styles = ['', 'emoji', 'plain'].flatMap(emoji =>
    [false, true].flatMap(short => [false, true].flatMap(multi => [false, true].map(decorated =>
      [emoji, short && 'short', multi && 'multi', decorated && 'decorated'].filter(Boolean) as string[],
    ))),
  );
  const key = (category: string, topic: string, style: string[]) => [category, topic, ...new Set(style)].sort().join('|');
  const totals = new Map<string, number>();
  const checks: Array<[string, number]> = [];
  const noAI = async () => assert.fail('No-query browsing must not look up a vector');
  const visited = new Set<string>();
  for (const category of categories) for (const topic of topics) for (const selected of styles) {
    const params = new URLSearchParams();
    if (category) params.set('category', category);
    if (topic) params.set('topic', topic);
    for (const value of selected) params.append('style', value);

    const expected = new Set<string>();
    for (const item of catalog) {
      if (category && category !== item.category) continue;
      if (topic && !item.topics?.includes(topic)) continue;
      if (selected.includes('emoji') && !item.traits.has_emoji) continue;
      if (selected.includes('plain') && item.traits.has_emoji) continue;
      if (selected.includes('short') && item.traits.display_cells > 12) continue;
      if (selected.includes('multi') && !item.styles?.includes('multi')) continue;
      if (selected.includes('decorated') && !item.styles?.includes('decorated')) continue;
      expected.add(item.id);
    }
    const total = expected.size;
    totals.set(key(category, topic, selected), total);
    const query = params.toString();
    for (let page = 1; ; page++) {
      const response = await browse(params, false, noAI);
      assert.equal(response.status, 200, query);
      const data = response.payload as BrowseResponse;
      assert.equal(data.total, total, query);
      assert.equal(data.page, page, query);
      assert.equal(data.page_size, 12);
      assert.equal(data.results.length, Math.min(12, expected.size), query);
      if (page === 1) {
        checks.push([key('', topic, selected), data.category_total], [key(category, '', selected), data.topic_total],
          [key(category, topic, []), data.style_total]);
        for (const option of data.categories) checks.push([key(option.key, topic, selected), option.count]);
        for (const option of data.topics) checks.push([key(category, option.key, selected), option.count]);
        for (const option of data.styles) {
          const rest = ['plain', 'emoji'].includes(option.key)
            ? selected.filter(s => !['plain', 'emoji'].includes(s)) : selected;
          checks.push([key(category, topic, [...rest, option.key]), option.count]);
        }
      }
      for (const { id } of data.results) {
        assert.ok(expected.delete(id), 'Repeated or out-of-filter ID ' + id + ' for ' + query);
        visited.add(id);
      }
      assert.equal(!!data.next, expected.size > 0, query);
      if (!data.next) break;
      params.set('cursor', data.next);
    }
  }
  assert.equal(visited.size, manifest.count);
  assert.equal(totals.size, 7800);
  assert.equal(checks.length, 7800 * 44);
  for (const [combination, count] of checks) assert.equal(count, totals.get(combination), combination);
}, 90_000);
