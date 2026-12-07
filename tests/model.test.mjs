import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyBatch, chooseDiscovery, demoPolicy, initialState, naturalPolicy, readState, recordTurn, storageKey } from '../public/model.mjs';

const make = () => ({ ordinary: Array.from({ length: 240 }, (_, index) => ({ id: 'item-' + index })),
  discoveries: ['first', 'baseline', 'lectures', 'rehearsals'].map(id => ({ id })) });
const first = (catalog, visitor) => {
  assert.equal(applyBatch(catalog, visitor, 'initial', 1000).chosen, null);
  assert.equal(applyBatch(catalog, visitor, 'refresh', 1100).chosen.id, 'first');
};

test('the demo draws and persists a new gap from one to five refreshes for each discovery', () => {
  const catalog = make();
  const rolls = [0, .4, .999, 0];
  const random = () => rolls.shift();
  let visitor = initialState();
  const refresh = now => applyBatch(catalog, visitor, 'refresh', now, demoPolicy, random).chosen;
  applyBatch(catalog, visitor, 'initial', 1000);
  assert.equal(refresh(1100).id, 'first');
  assert.equal(visitor.feed.nextDiscoveryGap, 1);
  assert.equal(refresh(1500).id, 'baseline');
  assert.equal(visitor.feed.nextDiscoveryGap, 3);

  visitor = readState({ getItem: () => JSON.stringify(visitor) });
  assert.equal(refresh(1700), null);
  assert.equal(refresh(2000), null);
  assert.equal(refresh(2300).id, 'lectures');
  assert.equal(visitor.feed.nextDiscoveryGap, 5);
  for (const now of [2400, 2500, 2600, 2700]) assert.equal(refresh(now), null);
  assert.equal(refresh(2800).id, 'rehearsals');
  assert.deepEqual(rolls, []);
});

test('after all discoveries have appeared, ordinary recommendations still shuffle and cycle', () => {
  const catalog = make();
  const seen = catalog.discoveries.map(item => item.id);
  const visitor = readState({ getItem: () => JSON.stringify({ seen, saved: ['first'],
    feed: { cursor: 12, nextDiscoveryGap: 5 } }) });
  assert.equal(applyBatch(catalog, visitor, 'refresh', 2000, demoPolicy, () => 0).chosen, null);
  while (visitor.feed.cursor < catalog.ordinary.length) applyBatch(catalog, visitor, 'load', 2500);
  const firstCycle = visitor.feed.rows.map(row => row.id);
  assert.equal(firstCycle.length, 240);
  assert.deepEqual(firstCycle.slice().sort(), catalog.ordinary.map(row => row.id).sort());
  assert.equal(applyBatch(catalog, visitor, 'refresh', 3000, demoPolicy, () => .999).chosen, null);
  assert.notDeepEqual(visitor.feed.rows.map(row => row.id), firstCycle.slice(0, 12));
  assert.ok(visitor.feed.rows.every(row => row.kind === 'ordinary'));
  assert.deepEqual(visitor.seen, seen);
  assert.deepEqual(visitor.saved, ['first']);
});

test('the demo keeps showing discoveries without repeating one within a round or losing its place on reload', () => {
  const catalog = make();
  const seen = catalog.discoveries.map(item => item.id);
  const reload = value => readState({ getItem: () => JSON.stringify(value) });
  let visitor = reload({ seen, saved: ['first'], feed: { refreshes: 4, nextDiscoveryGap: 5 } });
  let now = 2000;
  const refresh = () => applyBatch(catalog, visitor, 'refresh', now++, demoPolicy, () => .998).chosen;
  const revisit = () => {
    const remaining = visitor.feed.nextDiscoveryGap - visitor.feed.refreshes;
    for (let step = 1; step < remaining; step++) assert.equal(refresh(), null);
    const shown = refresh();
    assert.equal(shown.reason.kind, 'revisit');
    assert.equal(visitor.feed.rows[0].id, shown.id);
    assert.equal(visitor.feed.nextDiscoveryGap, 5);
    return shown.id;
  };

  const firstCard = revisit();
  visitor = reload(visitor);
  const firstRound = [firstCard, revisit(), revisit(), revisit()];
  const secondRound = [revisit(), revisit(), revisit(), revisit()];
  assert.deepEqual(firstRound.slice().sort(), seen.slice().sort());
  assert.deepEqual(secondRound.slice().sort(), seen.slice().sort());
  assert.notEqual(firstRound.at(-1), secondRound[0]);
  assert.deepEqual(visitor.seen, seen);
  assert.deepEqual(visitor.saved, ['first']);
});

test('scroll appends only ordinary material and reserves the first slot of the next eligible refresh', () => {
  const visitor = initialState();
  const catalog = make();
  applyBatch(catalog, visitor, 'initial', 1000);
  for (const now of [2000, 12000, 30000]) assert.equal(applyBatch(catalog, visitor, 'load', now).chosen, null);
  assert.deepEqual(visitor.seen, []);
  assert.deepEqual(visitor.feed.rows.map(row => row.id), catalog.ordinary.slice(0, 48).map(row => row.id));
  assert.equal(applyBatch(catalog, visitor, 'refresh', 31000).chosen.id, 'first');
  assert.equal(visitor.feed.rows[0].id, 'first');
  assert.equal(visitor.feed.rows[1].id, catalog.ordinary[48].id);
  assert.equal(visitor.feed.rows.length, 12);
  assert.equal(applyBatch(catalog, visitor, 'load', 40000).chosen, null);
  assert.deepEqual(visitor.seen, ['first']);
});

test('structured selection influences the next pick only with authorization and a valid eligible match', () => {
  const catalog = make();
  const visitor = initialState();
  const input = { reply: 'Test transport reply', trace: { test: true },
    memory: { note: 'Rehearsal notes', matches: [{ id: 'rehearsals', reason: 'specific case' }] } };
  first(catalog, visitor);
  recordTurn(visitor, 'first', 'test text', input, false, 1200);
  assert.deepEqual(visitor.memories, []);
  visitor.memoryEnabled = true;
  recordTurn(visitor, 'first', 'test text', input, true, 1201);
  assert.equal(chooseDiscovery(catalog, visitor).id, 'rehearsals');
  assert.equal(chooseDiscovery(catalog, initialState()).id, 'first');
  visitor.memoryEnabled = false;
  assert.equal(chooseDiscovery(catalog, visitor).id, 'baseline');
});

test('natural-time policy does not turn demo refresh counting into an appearance', () => {
  const catalog = make();
  const visitor = initialState();
  applyBatch(catalog, visitor, 'initial', 1000, naturalPolicy);
  assert.equal(applyBatch(catalog, visitor, 'refresh', 1100, naturalPolicy).chosen, null);
  assert.equal(applyBatch(catalog, visitor, 'refresh', 1200, naturalPolicy).chosen, null);
  assert.equal(applyBatch(catalog, visitor, 'load', 1900000, naturalPolicy).chosen, null);
  assert.equal(applyBatch(catalog, visitor, 'refresh', 1901000, naturalPolicy).chosen.id, 'first');
});

test('ordinary feed continues when no qualifying discovery exists', () => {
  const visitor = initialState();
  const catalog = { ...make(), discoveries: [] };
  applyBatch(catalog, visitor, 'initial', 1000);
  assert.deepEqual(applyBatch(catalog, visitor, 'refresh', 2000), { count: 12, chosen: null });
  assert.equal(visitor.seen.length, 0);
});

test('dismissal is local and skips ordinary items without spending discoveries', () => {
  const catalog = make();
  const visitor = initialState();
  visitor.hiddenOrdinary = ['item-0', 'item-12'];
  applyBatch(catalog, visitor, 'initial', 1000);
  assert.deepEqual(visitor.feed.rows.map(row => row.id),
    catalog.ordinary.slice(1, 14).map(row => row.id).filter(id => id !== 'item-12'));
  assert.deepEqual(visitor.seen, []);
  assert.equal(applyBatch(catalog, visitor, 'refresh', 2000).chosen.id, 'first');
  assert.equal(visitor.feed.rows[1].id, 'item-14');
  const fresh = initialState();
  applyBatch(catalog, fresh, 'initial', 1000);
  assert.equal(fresh.feed.rows[0].id, 'item-0');
});

test('first use is light and an explicitly saved dark theme is migrated', () => {
  assert.equal(readState(new Map()).ui.theme, 'light');
  const legacy = new Map([[storageKey, '{"ui":{"theme":"dark"},"feed":{"scroll":320}}']]);
  const storage = { getItem: key => legacy.get(key) };
  const visitor = readState(storage);
  assert.equal(visitor.ui.theme, 'dark');
  assert.equal(visitor.feed.scroll, 320);
  assert.deepEqual(visitor.hiddenOrdinary, []);
});
