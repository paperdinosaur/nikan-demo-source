import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { admitCatalog } from '../approved-catalog.mjs';
import { initialState, readState, toggleDiscoverySave } from '../public/model.mjs';

const catalog = JSON.parse(readFileSync(new URL('../catalog.json', import.meta.url)));
const primary = {
  id: 'sample-article', kind: 'article', title: '测试文章',
  sourceUrl: 'https://zhuanlan.zhihu.com/p/1', body: '这是测试用正文。', bodyScope: '测试全文',
};
const discovery = {
  id: 'sample-discovery', status: 'approved', visibility: 'public',
  title: '测试发现', byline: '测试用数据', question: primary.title,
  sourceTitle: primary.title, sourceUrl: primary.sourceUrl, sourceText: primary.body,
  sourceScope: primary.bodyScope, primaryId: primary.id, readingLabel: '测试阅读',
  collectionSummary: '测试选材', recommendation: [[{ text: '测试推荐', sourceId: primary.id }]],
  sources: [primary],
};
const release = { mode: 'public-release', ordinary: [], discoveries: [discovery] };

test('the bundled catalog contains public titles and canonical links', () => {
  const { catalog: admitted, rejected } = admitCatalog(catalog);
  assert.equal(admitted.ordinary.length, 240);
  assert.equal(new Set(admitted.ordinary.map(row => row.sourceUrl)).size, 240);
  assert.ok(admitted.ordinary.every(row => row.excerpt === '' && !('body' in row)));
  assert.deepEqual(admitted.discoveries, []);
  assert.deepEqual(rejected, []);
});

test('public catalog admits an approved discovery and keeps independent discoveries available', () => {
  const broken = { ...discovery, id: 'broken', primaryId: 'unknown' };
  const pending = { ...discovery, id: 'pending', status: 'pending' };
  const privateRow = { ...discovery, id: 'private', visibility: 'contest-review' };
  const linked = { ...discovery, id: 'missing-link', recommendation: [[{ text: '测试题名', sourceId: 'missing' }]] };
  const result = admitCatalog({ ...release, discoveries: [discovery, broken, pending, privateRow, linked] });
  assert.deepEqual(result.catalog.discoveries, [discovery]);
  assert.deepEqual(result.rejected.map(row => row.reason), ['primary', 'approval', 'visibility', 'recommendation']);
  assert.deepEqual(admitCatalog({ ...release, discoveries: [discovery, discovery] }).catalog.discoveries, []);
});

test('internal catalogs and discovery cards in technical previews cannot enter standalone runtime', () => {
  assert.throws(() => admitCatalog({ ...release, mode: 'contract-review' }), /独立的公开目录/);
  assert.throws(() => admitCatalog({ ...release, mode: 'public-test' }), /公开发行目录/);
  assert.throws(() => admitCatalog({ ...release, mode: 'public-review' }), /公开发行目录/);
});

test('legacy bookmarks keep no invented time until a new bookmark action is recorded', () => {
  const state = readState({ getItem: () => JSON.stringify({ saved: ['legacy'] }) });
  assert.deepEqual(state.savedAt, {});
  const date = '2026-12-06T12:00:00.000Z';
  assert.equal(toggleDiscoverySave(state, 'new', date), true);
  assert.deepEqual(state.savedAt, { new: date });
  assert.equal(state.memoryEnabled, true);
  assert.equal(toggleDiscoverySave(state, 'new'), false);
  assert.deepEqual(state.savedAt, initialState().savedAt);
});

test('legacy conversation bookmarks join the discovery bookmarks without overriding the memory choice', () => {
  const logged = [{ text: 'hello', reply: 'hi' }];
  const state = readState({ getItem: () => JSON.stringify({
    saved: ['both'], savedThreads: ['both', 'conversation-only'],
    threads: { 'conversation-only': logged }, memoryEnabled: false,
  }) });
  assert.deepEqual(state.saved, ['both', 'conversation-only']);
  assert.deepEqual(state.threads['conversation-only'], logged);
  assert.equal(state.memoryEnabled, false);
  assert.equal('savedThreads' in state, false);
  assert.equal(toggleDiscoverySave(state, 'conversation-only'), false);
  assert.deepEqual(state.threads['conversation-only'], logged);
});
