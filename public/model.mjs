// The feed only consumes the stock. It never starts an exploration or calls a model.
export const storageKey = 'zhihu-s3-formal-guest-v1';
export const batchSize = 12;
export const demoPolicy = Object.freeze({ refreshGap: 1, maxRefreshGap: 5, minRefreshMs: 0, cycleDiscoveries: true });
// This natural-time configuration is pending product trials.
export const naturalPolicy = Object.freeze({ refreshGap: 1, minRefreshMs: 1800000 });

export function initialState() {
  return {
    seen: [], saved: [], savedAt: {}, threads: {}, memories: [], memoryEnabled: true, votes: [],
    followed: [], savedAnswers: [], hiddenOrdinary: [],
    feed: {
      rows: [], cursor: 0, version: 0, refreshes: 0, lastShownAt: 0, nextDiscoveryGap: null, ordinaryOrder: null,
      discoveryQueue: [], lastRevisitId: null,
      scroll: 0, anchor: null, panelScroll: 0,
    },
    ui: { theme: 'light', notes: null, tourSeen: 0, dismissedNotes: [], views: {} },
  };
}

export function readState(storage) {
  const base = initialState();
  try {
    const value = JSON.parse(storage.getItem(storageKey));
    if (!value || typeof value !== 'object') return base;
    const { saved, savedThreads, ...existing } = value;
    const bookmarks = [saved, savedThreads].filter(Array.isArray).flat();
    const ui = { ...base.ui, ...value.ui };
    if (!Array.isArray(ui.dismissedNotes)) ui.dismissedNotes = [];
    return { ...base, ...existing, saved: [...new Set(bookmarks)], feed: { ...base.feed, ...value.feed }, ui };
  } catch {
    return base;
  }
}

export function writeState(storage, state) {
  storage.setItem(storageKey, JSON.stringify(state));
}

export function chooseDiscovery(catalog, state) {
  const ready = catalog.discoveries.filter(item => !state.seen.includes(item.id));
  if (state.memoryEnabled) {
    for (const memory of [...state.memories].reverse()) {
      const match = memory.matches.find(entry => ready.some(item => item.id === entry.id));
      if (match) return { id: match.id, reason: { kind: 'memory', memoryId: memory.id, reason: match.reason } };
    }
  }
  return ready[0] ? { id: ready[0].id, reason: { kind: 'history' } } : null;
}

function randomGap(policy, random, revisiting) {
  const roll = random();
  // A modest bias toward longer gaps still leaves every interval possible.
  const draw = revisiting ? Math.sqrt(roll) : roll;
  return policy.refreshGap + Math.floor(draw * (policy.maxRefreshGap - policy.refreshGap + 1));
}

function shuffledOrder(size, random) {
  const order = Array.from({ length: size }, (_, i) => i);
  for (let i = size - 1; i > 0; i--) {
    const swap = Math.floor(random() * (i + 1));
    [order[i], order[swap]] = [order[swap], order[i]];
  }
  return order;
}

function chooseRevisit(catalog, state, random) {
  const feed = state.feed;
  const cards = catalog.discoveries;
  feed.discoveryQueue = feed.discoveryQueue.filter(id => cards.some(card => card.id === id));
  if (!feed.discoveryQueue.length) {
    const queue = shuffledOrder(cards.length, random).map(index => cards[index].id);
    const previous = feed.lastRevisitId ?? state.seen.at(-1);
    if (queue.length > 1 && queue[0] === previous) queue.push(queue.shift());
    feed.discoveryQueue = queue;
  }
  const id = feed.discoveryQueue.shift();
  feed.lastRevisitId = id;
  return { id, reason: { kind: 'revisit' } };
}

function isOpportunity(kind, state, now, policy, random, revisiting) {
  const feed = state.feed;
  if (kind !== 'refresh') return false;
  if (!state.seen.length && policy.minRefreshMs === 0) return true;
  const elapsed = now - (feed.lastShownAt || feed.startedAt);
  const gap = policy.maxRefreshGap
    ? (feed.nextDiscoveryGap ??= randomGap(policy, random, revisiting))
    : policy.refreshGap;
  return feed.refreshes >= gap && elapsed >= policy.minRefreshMs;
}

export function applyBatch(catalog, state, kind, now, policy = demoPolicy, random = Math.random) {
  const feed = state.feed;
  const ordinary = catalog.ordinary;
  const revisiting = policy.cycleDiscoveries && catalog.discoveries.length > 0 &&
    catalog.discoveries.every(item => state.seen.includes(item.id));
  const hasOrder = Array.isArray(feed.ordinaryOrder) && feed.ordinaryOrder.length === ordinary.length;
  if (kind === 'load' && feed.cursor >= ordinary.length) return null;
  if (kind === 'refresh') {
    const exhausted = feed.cursor >= ordinary.length;
    if (exhausted || (revisiting && !hasOrder)) {
      feed.cursor = 0;
      if (revisiting) feed.ordinaryOrder = shuffledOrder(ordinary.length, random);
    }
    feed.refreshes += 1;
  }
  feed.startedAt ??= now;

  let chosen = null;
  if (isOpportunity(kind, state, now, policy, random, revisiting)) {
    chosen = revisiting ? chooseRevisit(catalog, state, random) : chooseDiscovery(catalog, state);
  }
  const order = revisiting && feed.ordinaryOrder?.length === ordinary.length ? feed.ordinaryOrder : null;
  const count = chosen ? batchSize - 1 : batchSize;
  const rows = [];
  const hidden = new Set(state.hiddenOrdinary);
  while (rows.length < count && feed.cursor < ordinary.length) {
    const position = feed.cursor++;
    const { id } = ordinary[order?.[position] ?? position];
    if (!hidden.has(id)) rows.push({ id, kind: 'ordinary' });
  }
  if (chosen) {
    rows.unshift({ ...chosen, kind: 'discovery' });
    if (!revisiting) state.seen.push(chosen.id);
    feed.refreshes = 0;
    feed.lastShownAt = now;
    if (policy.maxRefreshGap) feed.nextDiscoveryGap = randomGap(policy, random, revisiting);
  }
  feed.rows = kind === 'load' ? [...feed.rows, ...rows] : rows;
  feed.version += 1;
  return { count: rows.length, chosen };
}

export function recordTurn(state, itemId, text, result, keepMemory, now = Date.now()) {
  const thread = state.threads[itemId] ??= [];
  const turn = { text, reply: result.reply, trace: result.trace, time: now };
  thread.push(turn);
  if (state.memoryEnabled && keepMemory && result.memory) {
    const memory = { ...result.memory, id: [itemId, thread.length, now].join(':'), sourceId: itemId, time: now };
    state.memories.push(memory);
    state.memories = state.memories.slice(-18);
  }
  return turn;
}

export function toggleItem(list, id) {
  const index = list.indexOf(id);
  if (index >= 0) list.splice(index, 1);
  else list.push(id);
  return index < 0;
}

export function toggleDiscoverySave(state, id, now = new Date().toISOString()) {
  const saved = toggleItem(state.saved, id);
  if (saved) state.savedAt[id] = now;
  else delete state.savedAt[id];
  return saved;
}
