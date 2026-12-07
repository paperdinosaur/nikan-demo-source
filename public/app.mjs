import { drawIcons, iconButton } from './icons.mjs';
import { batchSize, initialState, readState, writeState, storageKey, applyBatch, recordTurn, toggleItem, toggleDiscoverySave } from './model.mjs';
import { bindOnboarding, tourVersion } from './entry.mjs';

const screen = document.querySelector('#screen');
const guide = document.querySelector('#guide');
const drawer = document.querySelector('#kanshan-menu');
const resetDialog = document.querySelector('#reset-records');
const notice = document.querySelector('#notice');
const channels = ['关注', '推荐', '热榜', '故事', '专栏', '圈子', '知识', '听'];
const pullThreshold = 62;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const desktopLayout = matchMedia('(min-width: 830px)');
const loadingBand = 66;
const feedbackBand = 32;
const loadingBeat = 1080;
const gestureBeat = 1320;
const feedbackBeat = 1650;
const discoveryMark = '<img class="discovery-mark" src="/brand/exclamation.png" width="30" height="30" alt="">';
const discoveryPath = "M26 65 C64 68 94 30 132 25 Q167 19 196 38";
const defaultAuthorAvatar = '/brand/zhihu-default-avatar.webp';
const ordinaryRefreshCopy = [
  '不容错过，12 条精选内容为你推荐',
  '12 条有趣内容，不来一起探索吗',
  '12 条精选内容已送达，请注意查收',
];
const catalog = await fetch('/api/catalog', { cache: 'no-store' }).then(result => {
  if (!result.ok) throw new Error('catalog');
  return result.json();
}).catch(() => ({ ordinary: [], discoveries: [], chatAvailable: false, unavailable: true }));
let refreshTotal = catalog.refreshTotal;
const articles = new Map(catalog.ordinary.map(row => [row.id, row]));
const discoveries = new Map(catalog.discoveries.map(row => [row.id, row]));
let visitor = readState(localStorage);
visitor.savedAnswers = [...new Set(visitor.savedAnswers.map(id => materialKey(discoveries.get(id)?.sourceUrl) || id))];
visitor.followed = [...new Set(visitor.followed.map(id => materialKey(discoveries.get(id)?.questionUrl) || id))];
let inBatch = false;
let touch;
let pressedFeedLink;
let observer;
let toastTimer;
let refreshCycle = 0;
let discoveryArrival;
let saveTimer;
let chatRequest = null;
let consentVersion = 0;
let visibleRoute;
const chatStatus = new Map();

const escape = value => String(value ?? '').replace(/[&<>"']/g, character =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const chineseTitleMarks = { ',': '，', ':': '：', ';': '；', '?': '？', '!': '！' };
const fullwidthMarks = marks => Array.from(marks, mark => chineseTitleMarks[mark]).join('');
const tightenPunctuation = text => text.replace(/[ \t]+(?=[，。！？、；：])/g, '');

function displayTitle(value) {
  const title = String(value ?? '');
  if (!/\p{Script=Han}/u.test(title)) return escape(title);
  return escape(tightenPunctuation(title
    .replace(/"([^"\r\n]+)"/g, '“$1”')
    .replace(/(?<![A-Za-z0-9])'([^'\r\n]+)'(?![A-Za-z0-9])/g, '‘$1’')
    .replace(/(?<=[\p{Script=Han}”’）】》])[,;:!?](?=[ \t]*[\p{Script=Han}A-Za-z\d“‘])/gu, fullwidthMarks)
    .replace(/[?!]+(?=[ \t]*(?:[”’）】》]|$))/g, fullwidthMarks)));
}

document.addEventListener('error', ({ target }) => {
  if (!(target instanceof HTMLImageElement) || !target.hasAttribute('data-author-avatar')) return;
  if (target.getAttribute('src') === defaultAuthorAvatar) target.remove();
  else target.src = defaultAuthorAvatar;
}, true);

const localReader = catalog.mode === 'contract-review' ? await fetch('/local-reader/profile.json', { cache: 'no-store' })
  .then(response => response.ok ? response.json() : null)
  .then(profile => {
    const url = sourceUrl(profile?.url);
    return typeof profile?.name === 'string' && profile.name.trim() &&
      /^https:\/\/www\.zhihu\.com\/people\/[\w-]+$/.test(url) &&
      /^\/local-reader\/[\w-]+\.jpg$/.test(profile.avatar) ? { name: profile.name, url, avatar: profile.avatar } : null;
  })
  .catch(() => null) : null;
if (localReader) {
  const mark = document.createElement('img');
  mark.className = 'profile-avatar';
  mark.src = localReader.avatar;
  mark.width = mark.height = 26;
  mark.alt = '';
  document.querySelector('[data-profile-mark]').replaceWith(mark);
}
if (catalog.mode === 'public-review') {
  document.querySelector('[data-tour-context]').textContent = '在推荐流里试读这批公开材料。';
}
const persist = () => writeState(localStorage, visitor);
const route = () => location.hash.slice(1) || 'feed';
const onboarding = bindOnboarding({
  drawPreview: drawTourPreview,
  enterFeed: () => navigate('feed'),
  finish: () => { visitor.ui.tourSeen = tourVersion; persist(); },
});

function toast(message) {
  clearTimeout(toastTimer);
  notice.textContent = message;
  toastTimer = setTimeout(() => { notice.textContent = ''; }, 2900);
}

function actualMemory(slot) {
  if (!visitor.memoryEnabled || slot?.reason?.kind !== 'memory') return null;
  return visitor.memories.find(memory => memory.id === slot.reason.memoryId);
}

function experienceNote(key, copy, evidence = '') {
  if (visitor.ui.tourSeen !== tourVersion || visitor.ui.dismissedNotes.includes(key)) return '';
  return `<aside class="experience-note" data-note="${escape(key)}" role="note" ${evidence}>
    <p>${escape(copy)}</p>${iconButton('收起这条提示', 'close', `data-dismiss-note="${escape(key)}"`)}
  </aside>`;
}

function firstCollectionHint(key) {
  if (visitor.ui.tourSeen !== tourVersion || visitor.ui.dismissedNotes.includes(key)) return false;
  visitor.ui.dismissedNotes.push(key);
  persist();
  return true;
}

function discoveryNote(slot) {
  const memory = actualMemory(slot);
  if (memory) {
    const copy = `这次选中时用了你同意保留的线索「${memory.note}」。${slot.reason.reason}`;
    return experienceNote(`discovery:${slot.id}`, copy, `data-memory-id="${escape(memory.id)}"`);
  }
  return '';
}

function ordinaryCard(row) {
  const body = row.body || '';
  const excerpt = row.excerpt || (body.length > 220 ? body.slice(0, 220) + '…' : body);
  const byline = row.author || row.topic;
  return `<article class="story" data-ordinary="${escape(row.id)}">
    <h2><a href="#article/${escape(row.id)}" data-from-feed draggable="false">${displayTitle(row.title)}</a></h2>
    ${byline ? `<p class="story-topic">${avatar(row)}<span>${escape(byline)}</span></p>` : ''}
    ${excerpt ? `<p class="excerpt">${escape(tightenPunctuation(excerpt))}</p>` : ''}
    <div class="story-actions">
      ${voteButton(row)}${saveAnswerButton(row)}${commentButton(row)}
      ${iconButton('减少此条推荐', 'close', `data-dismiss="${escape(row.id)}"`)}
    </div>
  </article>`;
}

function discoveryCard(row, fresh) {
  const reading = '#read/' + escape(row.id);
  const headline = `<h2><a class="discovery-open" href="${reading}"><span>${escape(row.title)}</span>
    <span class="discovery-cue" aria-hidden="true">›</span></a></h2>`;
  if (row.recommendation) {
    const { primary } = sourcesFor(row);
    return `<article class="discovery approved-discovery" data-discovery="${escape(row.id)}" data-new="${fresh}">
      <p class="discovery-author"><span class="role-head" aria-hidden="true"></span>${escape(row.byline)}${discoveryMark}</p>
      ${headline}
      ${recommendation(row)}
      <p class="discovery-credit">${avatar(primary)}<span>${escape(row.readingLabel)}</span></p>
    </article>`;
  }
  return `<article class="discovery" data-discovery="${escape(row.id)}" data-new="${fresh}">
    <p class="source-tag">看山 · AI 发现 ${discoveryMark}</p>
    ${headline}
    <p>${escape(row.summary)}</p>
    <p class="source-prompt">${escape(row.question)}</p>
  </article>`;
}

function listFeed(fresh, appendFrom = 0) {
  const list = screen.querySelector('#feed-list');
  if (!list) return;
  const content = document.createElement('template');
  content.innerHTML = visitor.feed.rows.slice(appendFrom).map(slot => {
    const item = slot.kind === 'discovery' ? discoveries.get(slot.id) : articles.get(slot.id);
    if (!item) return '';
    return slot.kind === 'discovery' ? discoveryCard(item, fresh === item.id) + discoveryNote(slot) : ordinaryCard(item);
  }).join('');
  drawIcons(content.content);
  if (appendFrom) list.append(content.content);
  else list.replaceChildren(content.content);
  if (!list.firstElementChild) list.innerHTML = `<p class="empty">${catalog.unavailable ? '推荐资料暂未加载成功，请重开此页。' : '暂时没有可读的内容。'}</p>`;
  observer?.disconnect();
  const more = screen.querySelector('[data-more]');
  more.hidden = visitor.feed.cursor >= catalog.ordinary.length;
  if (!more.hidden && 'IntersectionObserver' in window) {
    observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting) && window.scrollY > 24) loadWave('load');
    });
    observer.observe(more);
  }
}

function feedChrome() {
  return `<header class="feed-chrome">
      <div class="mobile-search-row">
        <button class="icon-button mobile-menu" type="button" aria-label="作品导览" data-icon="menu" data-guide aria-controls="guide"></button>
        <div class="search mobile-search" role="search" aria-label="知乎搜索">
          <input type="search" placeholder="搜索知乎内容" aria-label="搜索知乎内容" disabled><button type="button" disabled>搜索</button></div>
      </div>
      <div class="channel-bar"><nav class="channels" aria-label="频道">${channels.map(channel =>
        channel === '推荐' ? `<span class="desktop-recommendation" aria-current="page">推荐</span>
          <button type="button" class="mobile-recommendation" data-refresh aria-pressed="true">推荐</button>` :
          channel === '听' ? '<button type="button" class="channel-listen" aria-label="听" disabled><span aria-hidden="true"></span></button>' :
            `<button type="button"${channel === '专栏' ? ' class="desktop-channel"' : ''} disabled>${channel}${channel === '故事' ? '<span class="channel-vip" aria-hidden="true"></span>' : ''}</button>`).join('')}</nav>
        <button type="button" class="icon-button feed-refresh-button" data-icon="refresh" data-refresh aria-label="刷新推荐">刷新</button>
      </div>
    </header>`;
}

function drawTourPreview(preview) {
  const sample = visitor.feed.rows.find(row => row.kind === 'ordinary' && articles.has(row.id));
  const item = sample ? articles.get(sample.id) : catalog.ordinary[0];
  preview.innerHTML = feedChrome() + (item ? ordinaryCard(item) : '');
  drawIcons(preview);
}

function renderFeed() {
  const hasVisibleRows = visitor.feed.rows.some(row =>
    (row.kind === 'discovery' ? discoveries : articles).has(row.id));
  if (!hasVisibleRows && catalog.ordinary.length) {
    visitor.feed.cursor = 0;
    visitor.feed.scroll = 0;
    applyBatch(catalog, visitor, 'initial', Date.now());
    persist();
  }
  screen.innerHTML = `<section class="feed-page" aria-label="内容流">
    ${feedChrome()}
    <div class="feed-main">
      <div class="feed-refresh" id="feed-refresh" data-phase="idle">
        <span class="refresh-figure" aria-hidden="true"></span>
        <p class="refresh-feedback" id="feed-feedback" role="status"></p>
      </div>
      <section id="feed-list" aria-label="推荐内容"></section>
      <button class="more" type="button" data-more><span class="load-spinner" aria-hidden="true"></span>加载更多</button>
    </div>
  </section>`;
  listFeed();
}

function feedPhase(phase, text = '', extent = 0, gesture = false) {
  const indicator = screen.querySelector('#feed-refresh');
  const feedback = screen.querySelector('#feed-feedback');
  if (!feedback || !indicator) return;
  indicator.dataset.phase = phase;
  indicator.toggleAttribute('data-gesture', gesture);
  feedback.dataset.phase = phase;
  indicator.style.setProperty('--pull-reveal', `${extent}px`);
  if (feedback.textContent !== text) feedback.textContent = text;
  screen.querySelector('#feed-list').setAttribute('aria-busy', String(phase === 'loading'));
}

const waitForBeat = ms => new Promise(resolve => setTimeout(resolve, ms));
const isCurrentRefresh = (cycle, indicator) => cycle === refreshCycle && indicator.isConnected && route() === 'feed';

function stopDiscoveryArrival() {
  if (!discoveryArrival) return;
  const { observer, effect, card } = discoveryArrival;
  discoveryArrival = null;
  observer?.disconnect();
  effect?.remove();
  card.removeAttribute('data-arrival');
}

function watchDiscoveryArrival(card) {
  if (!card?.matches('[data-discovery][data-new="true"]') || reducedMotion.matches || document.hidden) return;
  const bounds = card.getBoundingClientRect();
  const visibleHeight = Math.min(bounds.bottom, window.innerHeight) - Math.max(bounds.top, 0);
  if (!bounds.height || visibleHeight < bounds.height * .15) return;

  const effect = document.createElement('span');
  effect.className = 'discovery-arrival';
  effect.setAttribute('aria-hidden', 'true');
  effect.innerHTML = "<svg viewBox='0 0 224 96' width='224' height='96' fill='none'>" +
    '<path class="discovery-arc" d="' + discoveryPath + '"/>' +
    '<path class="discovery-tail discovery-tail-glow" pathLength="100" d="' + discoveryPath + '"/>' +
    '<path class="discovery-tail" pathLength="100" d="' + discoveryPath + '"/>' +
    '</svg><span class="discovery-flight"></span>';
  const star = effect.lastElementChild;
  star.style.offsetPath = 'path("' + discoveryPath + '")';
  const arrival = discoveryArrival = { card, effect };
  const finish = () => {
    if (discoveryArrival === arrival) stopDiscoveryArrival();
  };
  card.dataset.arrival = 'active';
  card.append(effect);
  const flight = star.getAnimations()[0];
  const shake = card.querySelector('.discovery-mark')?.getAnimations()[0];
  if (!flight || !shake) {
    finish();
    return;
  }
  flight.finished.then(() => effect.remove(), finish);
  shake.finished.then(finish, finish);

  if ('IntersectionObserver' in window) {
    arrival.observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || entry.intersectionRatio < .15) finish();
    }, { threshold: [0, .15] });
    arrival.observer.observe(card);
  }
}

async function settleRefresh(cycle, indicator, phase, text, animateMark) {
  if (animateMark) {
    await waitForBeat(gestureBeat);
    if (!isCurrentRefresh(cycle, indicator)) return;
    feedPhase(phase, text, feedbackBand);
  }
  await waitForBeat(feedbackBeat);
  if (isCurrentRefresh(cycle, indicator)) feedPhase('idle');
}

function countRefresh() {
  if (!Number.isSafeInteger(refreshTotal) || !globalThis.crypto?.randomUUID) return;
  fetch('/api/refresh-count', {
    method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: crypto.randomUUID() }),
  }).then(response => response.ok ? response.json() : {}).then(({ total }) => {
    if (!Number.isSafeInteger(total) || total < refreshTotal) return;
    refreshTotal = total;
    const output = guide.querySelector('[data-refresh-total]');
    if (output) output.textContent = tallyFormat.format(total);
    const comparison = guide.querySelector('[data-refresh-comparison]');
    if (comparison) comparison.textContent = refreshComparison(total);
  }).catch(() => {});
}

async function loadWave(kind) {
  if (inBatch || route() !== 'feed') return;
  const refresh = kind === 'refresh';
  if (!refresh && visitor.feed.cursor >= catalog.ordinary.length) return;
  const snapshot = visitor.feed.version;
  const indicator = screen.querySelector('#feed-refresh');
  const more = refresh ? null : screen.querySelector('[data-more]');
  const cycle = refresh ? ++refreshCycle : refreshCycle;
  inBatch = true;
  try {
    if (refresh) {
      stopDiscoveryArrival();
      if (window.scrollY > 2) window.scrollTo(0, 0);
      feedPhase('loading', '正在刷新推荐', loadingBand);
      await waitForBeat(reducedMotion.matches ? 180 : loadingBeat);
    } else {
      more?.setAttribute('aria-busy', 'true');
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }
    if (!isCurrentRefresh(cycle, indicator) || snapshot !== visitor.feed.version) return;
    if (refresh && catalog.unavailable) {
      const message = '推荐暂未载入，请稍后再试';
      feedPhase('error', message, feedbackBand);
      void settleRefresh(cycle, indicator, 'error', message, false);
      return;
    }
    const appendFrom = refresh ? 0 : visitor.feed.rows.length;
    const batch = applyBatch(catalog, visitor, kind, Date.now());
    const fresh = batch?.chosen?.reason.kind === 'revisit' ? null : batch?.chosen;
    if (batch) {
      if (refresh) {
        visitor.feed.scroll = 0;
        visitor.feed.anchor = null;
      }
      persist();
      listFeed(fresh?.id, appendFrom);
      if (refresh && batch.count) countRefresh();
      updateGuide();
    }
    if (refresh) {
      const phase = batch?.chosen ? 'discovery' : 'success';
      const animateMark = Boolean(batch?.chosen) && !reducedMotion.matches;
      let message = batch?.count ? `已更新 ${batch.count} 条推荐` : '暂时没有新的推荐';
      if (fresh) message = '这次有一条新发现';
      else if (batch?.chosen) message = '这次有一条发现';
      else if (batch?.count === batchSize) message = ordinaryRefreshCopy[(visitor.feed.refreshes - 1) % ordinaryRefreshCopy.length];
      feedPhase(phase, message, animateMark ? loadingBand : feedbackBand, animateMark);
      if (fresh) watchDiscoveryArrival(screen.querySelector('[data-discovery][data-new="true"]'));
      void settleRefresh(cycle, indicator, phase, message, animateMark);
    }
  } finally {
    more?.removeAttribute('aria-busy');
    inBatch = false;
  }
}

function sourceUrl(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

function materialKey(url) {
  const match = typeof url === 'string' && /\/(answer|question|p)\/(\d+)(?=[\/?#]|$)/.exec(url);
  if (!match) return '';
  const answer = /\/answer\/(\d+)(?=[\/?#]|$)/.exec(url);
  return answer ? `answer-${answer[1]}` : `${match[1]}-${match[2]}`;
}

function metadata(item) {
  return catalog.readingMeta?.[materialKey(item?.sourceUrl)] ?? {};
}

const tallyFormat = new Intl.NumberFormat('zh-CN');

function refreshComparison(total) {
  if (!total) return '';
  if (total < 34) return '像合读了一本小书的开头。';
  if (total < 50) return '像合读了百页小书的前三分之一。';
  if (total < 100) return '像一起翻过了半本百页小书。';
  return `够把 ${tallyFormat.format(Math.floor(total / 100))} 本百页小书从头翻到尾。`;
}

const compactCount = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 });
const countLabel = count => Number.isSafeInteger(count) && count >= 0 ? compactCount.format(count) : '';

function avatar(item, large = false) {
  const image = metadata(item).avatar;
  const size = large ? 38 : 20;
  const src = typeof image === 'string' && /^\/reading-avatars\/[a-f0-9]{20}\.webp$/.test(image) ? image : defaultAuthorAvatar;
  return `<span class="author-avatar${large ? ' answer-avatar' : ''}" aria-hidden="true"><span data-icon="person"></span>
    <img data-author-avatar src="${src}" width="${size}" height="${size}" alt="" loading="lazy" decoding="async" draggable="false"></span>`;
}

function voteCaption(count, lead) {
  return lead ? (count ? `${count} 人赞同了该回答` : '赞同') : count;
}

function voteButton(item, lead = false) {
  const key = materialKey(item.sourceUrl) || item.id;
  const on = visitor.votes.includes(key);
  const snapshot = metadata(item).votes;
  const value = Number.isSafeInteger(snapshot) ? countLabel(snapshot + Number(on)) : '';
  return `<button type="button" data-vote="${escape(key)}" ${Number.isSafeInteger(snapshot) ? `data-vote-count="${snapshot}"` : ''}
    ${lead ? 'data-action-lead' : ''} aria-label="赞同" aria-pressed="${on}" data-icon="agree"><span data-action-label>${voteCaption(value, lead)}</span></button>`;
}

function saveAnswerButton(item, verbose = false) {
  const key = materialKey(item.sourceUrl) || item.id;
  const on = visitor.savedAnswers.includes(key);
  const label = item.kind === 'Article' || item.kind === 'article' || item.kind === '文章' ? '收藏文章' : '收藏原回答';
  return `<button type="button" data-save-answer="${escape(key)}" data-save-label="${label}" ${verbose ? 'data-action-text' : ''}
    aria-label="${on ? '已' : ''}${label}" aria-pressed="${on}" data-icon="star"><span data-action-label>${verbose ? (on ? '已收藏' : '收藏') : ''}</span></button>`;
}

function commentButton(item) {
  const comments = countLabel(metadata(item).comments);
  return `<button type="button" aria-label="评论${comments ? ` ${comments}` : ''}" data-icon="comment" disabled><span data-action-label>${comments}</span></button>`;
}

function sourcesFor(row) {
  const records = new Map();
  const answerUrl = sourceUrl(row.sourceUrl);
  const questionUrl = sourceUrl(row.questionUrl);
  const candidates = [
    ...(Array.isArray(row.sources) ? row.sources : []),
    ...(Array.isArray(row.evidence) ? row.evidence : []),
    { kind: 'answer', title: row.sourceTitle || row.question, sourceUrl: answerUrl, bodyScope: row.sourceScope },
    ...(questionUrl !== answerUrl ? [{ kind: 'question', title: row.question, sourceUrl: questionUrl }] : []),
  ];
  for (const item of candidates) {
    const title = item?.title || item?.label;
    if (!title) continue;
    const url = sourceUrl(item.sourceUrl || item.url);
    const body = typeof item.body === 'string' && item.body.trim() ? item.body : '';
    if (!url && !body) continue;
    const key = url || item.id || `${item.kind}:${title}`;
    const entry = { ...item, title, body, sourceUrl: url, routeKey: encodeURIComponent(key) };
    if (!records.has(key) || (!records.get(key).body && body)) records.set(key, entry);
  }
  const sources = [...records.values()];
  const primary = (answerUrl && records.get(answerUrl)) || sources.find(item => item.kind === 'answer');
  return { primary, sources };
}

function sourceTime(label, value) {
  if (!value) return '';
  const raw = String(value);
  const utc = Date.parse(raw);
  const local = raw.endsWith('Z') && Number.isFinite(utc)
    ? new Date(utc + 8 * 3600000).toISOString() : raw;
  const display = local.replace(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}):.+$/, '$1 $2');
  return `<span>${label} <time datetime="${escape(raw)}" title="${escape(raw)}">${escape(display)}</time></span>`;
}

function internalSource(row, item) {
  return '#read/' + escape(row.id) + '/source/' + escape(item.routeKey);
}

function recommendation(row, sources = []) {
  const byId = new Map(sources.map(source => [source.id, source]));
  return `<div class="recommendation" data-recommendation>${row.recommendation.map(paragraph => '<p>' +
    paragraph.map(part => {
      const destination = byId.get(part.sourceId);
      return destination ? `<a href="${internalSource(row, destination)}">${escape(part.text)}</a>` : escape(part.text);
    }).join('') + '</p>').join('')}</div>`;
}

function backLink(fallback, extra = '') {
  const parent = history.state?.s3From;
  return `<a href="#${escape(parent || fallback)}" data-back data-icon="back" aria-label="返回" ${extra}><span>返回</span></a>`;
}

function byline(item, isAnswer = false) {
  const parts = [
    sourceTime('', item.publishedAt),
    sourceTime('更新于', item.updatedAt),
  ].filter(Boolean);
  if (!item.author && !parts.length) return '';
  return `<div class="source-byline reading-attribution" data-author>
    ${item.author ? avatar(item, true) : ''}
    <div class="author-text">${item.author ? `<strong>${escape(item.author)}</strong>` : ''}${parts.length ? `<small>${parts.join(' · ')}</small>` : ''}</div>
    ${item.author && isAnswer ? '<button type="button" class="author-follow" aria-label="关注答主" disabled>＋ 关注</button>' : ''}
  </div>`;
}

function readingBody(body, language, links = new Map()) {
  if (typeof body !== 'string' || !body.trim()) return '';
  const paragraphs = body.split(/\r?\n[ \t]*\r?\n+/).filter(part => part.trim());
  const content = paragraphs.map(part => part.split(/\r?\n/).map(line => {
    const href = links.get(line);
    return href ? `<a class="body-source-link" href="${href}">${escape(line)}</a>` : escape(line);
  }).join('\n'));
  return `<div class="source-body"${language ? ` lang="${escape(language)}"` : ''}>${content.map(part => `<p>${part}</p>`).join('')}</div>`;
}

function sourceReading(row, item, sources) {
  const links = new Map((item.bodyLinks || []).map(link => {
    const target = sources.find(source => source.id === link.sourceId);
    return [link.text, target ? internalSource(row, target) : ''];
  }));
  return `${readingBody(item.body, item.language, links)}
    ${item.auxiliaryTranslation ? `<p class="scope">中文辅助译文</p><p class="source-translation" lang="zh-CN">${escape(item.auxiliaryTranslation)}</p>` : ''}`;
}

function sourceCopy(item) {
  const url = sourceUrl(item?.sourceUrl);
  return url ? `<div class="source-copy">
    <button type="button" data-copy-source>复制链接</button>
    <input class="source-url" type="url" readonly hidden aria-label="可复制的链接" value="${escape(url)}">
  </div>` : '';
}

function readingHeader(fallback, isAnswer, actions = '') {
  return `<header class="page-toolbar reading-toolbar">${backLink(fallback)}
    ${isAnswer ? `<div class="answer-header-actions">
      <button type="button" data-icon="invite" disabled>邀请回答</button><button type="button" data-icon="write" disabled>写回答</button>
      ${iconButton('搜索', 'search', 'disabled')}</div>` : ''}${actions}</header>`;
}

function readingMaterial(item, body, isAnswer) {
  const questionStats = metadata({ sourceUrl: item.questionUrl });
  const stats = [[questionStats.answers, '个回答'], [questionStats.followers, '人关注']]
    .filter(([number]) => Number.isSafeInteger(number)).map(([number, unit]) => `${countLabel(number)} ${unit}`);
  return `<header class="reading-title"><h1>${displayTitle(item.title)}</h1>
    ${isAnswer && stats.length ? `<p class="question-stats">${stats.join(' · ')}</p>` : ''}</header>
    ${byline(item, isAnswer)}
    ${isAnswer ? `<div class="answer-lead-actions">${voteButton(item, true)}<button type="button" data-icon="headphones" disabled>听内容</button></div>` : ''}
    ${body}`;
}

function answerToolbar(item, saveOriginal = true) {
  return `<nav class="answer-toolbar" aria-label="回答操作">
    ${item.author ? `<div class="answer-author-tools">
      <button type="button" class="answer-author-link" data-show-author aria-label="查看答主">${avatar(item)}<span data-icon="authorMore" aria-hidden="true"></span></button>
      <button type="button" class="toolbar-follow" aria-label="关注答主" disabled>＋ 关注</button>
    </div>` : ''}
    <div class="answer-tools">
      ${voteButton(item)}${iconButton('反对', 'disagree', 'disabled')}${saveOriginal ? saveAnswerButton(item) : ''}${commentButton(item)}
    </div>
  </nav>`;
}

function renderArticle(row) {
  const hasBody = typeof row.body === 'string' && row.body.trim();
  const body = hasBody ? row.body : (row.excerpt || '');
  const isAnswer = row.kind === '回答' || row.kind === 'answer';
  const source = { ...row, body };
  screen.innerHTML = `<article class="subpage reading ordinary-reading ${isAnswer ? 'answer-page' : 'article-page'}">
    ${readingHeader('feed', isAnswer)}
    <div class="reading-body">
      ${readingMaterial(source, readingBody(tightenPunctuation(body)), isAnswer)}
      <div class="reading-references">
        ${isAnswer ? '' : `<div class="actions">${saveAnswerButton(source, true)}</div>`}
        ${sourceCopy(source)}
      </div>
    </div>
    ${isAnswer ? answerToolbar(source) : ''}
  </article>`;
}

function renderSource(row, key) {
  const { sources } = sourcesFor(row);
  const item = sources.find(source => source.routeKey === key ||
    (source.alternateSourceUrl && encodeURIComponent(source.alternateSourceUrl) === key));
  const children = item?.answers?.map(id => sources.find(source => source.id === id)).filter(Boolean);
  const question = sources.find(source => source.answers?.includes(item?.id));
  const fallback = question ? internalSource(row, question).slice(1) : 'read/' + row.id;
  const followId = materialKey(item?.sourceUrl);
  const follow = item?.id === row.discussionId && followId ? `<div class="actions"><button type="button" data-follow="${escape(followId)}"
    aria-pressed="${visitor.followed.includes(followId)}">${visitor.followed.includes(followId) ? '已关注此问题' : '关注此问题'}</button></div>` : '';
  const isAnswer = item?.kind === 'answer';
  const material = item ? { ...item, questionUrl: question?.sourceUrl || item.questionUrl } : null;
  screen.innerHTML = `<article class="subpage reading ${isAnswer ? 'answer-page' : 'article-page'}">
    ${readingHeader(fallback, isAnswer, discoveryBookmark(row))}
    <div class="reading-body">
      ${material ? `${readingMaterial(material, sourceReading(row, item, sources), isAnswer)}
      ${children?.length ? `<section class="related-answers" aria-label="同题回答">
        ${children.map(answer => `<a class="answer-preview" data-answer="${escape(answer.id)}" href="${internalSource(row, answer)}">
          <strong class="source-author-label">${answer.author ? avatar(answer) : ''}${escape(answer.author || '同题回答')}</strong>
          <p>${escape(answer.body.length > 100 ? answer.body.slice(0, 100) + '…' : answer.body)}</p>
        </a>`).join('')}
      </section>` : ''}
      <div class="reading-references">${follow}${sourceCopy(item)}</div>` : '<p class="scope">这篇内容暂时无法打开。</p>'}
    </div>
    ${isAnswer ? answerToolbar(material, false) : ''}
  </article>`;
}

function discoverySources(row, sources) {
  if (!sources.length) return '';
  return `<section class="source-links" data-sources aria-label="原题、原答与相关材料">
    ${sources.map(item => {
      const sameQuestion = item.kind === 'answer'
        ? sources.filter(source => source.kind === 'answer' && source.title === item.title)
        : [];
      const byAuthor = sameQuestion.length > 1 && item.author;
      const label = byAuthor ? `${avatar(item)}${escape(item.author)}`
        : sameQuestion.length > 1 ? escape('原答 ' + (sameQuestion.indexOf(item) + 1)) : displayTitle(item.title);
      return `<div class="source-entry">
        ${item.body
          ? `<a class="answer-link" href="#read/${escape(row.id)}/source/${escape(item.routeKey)}"><span${byAuthor ? ' class="source-author-label"' : ''}>${label}</span><span aria-hidden="true">›</span></a>`
          : `<p class="source-entry-title">${label}</p>`}
      </div>`;
    }).join('')}
  </section>`;
}

function threadContent(id) {
  const turns = visitor.threads[id];
  if (!turns?.length) return '';
  return turns.map(turn => `<div class="turn">
    <div class="utterance utterance-user"><small>你</small><p>${escape(turn.text)}</p></div>
    <div class="utterance utterance-kanshan"><small>看山</small><p>${escape(turn.reply)}</p></div>
  </div>`).join('');
}

function discoveryBookmark(row) {
  const saved = visitor.saved.includes(row.id);
  return `<div class="actions"><button type="button" data-save="${escape(row.id)}" aria-pressed="${saved}"
    data-icon="saved">${saved ? '已收藏发现' : '收藏发现'}</button></div>`;
}

function renderDiscovery(row, resumed) {
  const { primary, sources } = sourcesFor(row);
  const isAnswer = primary?.kind === 'answer';
  const hasConversation = Boolean(visitor.threads[row.id]?.length);
  screen.innerHTML = `<article class="subpage reading ${isAnswer ? 'answer-page' : 'article-page'}" data-reading="${row.id}">
    ${readingHeader('feed', isAnswer, discoveryBookmark(row))}
    <div class="reading-body">
      ${row.recommendation ? approvedReading(row, primary, sources, resumed) : `
      <p class="story-topic">刘看山的发现</p>
      <h1>${escape(row.title)}</h1>
      <p class="main-context" data-context>${escape(row.context)}</p>
      ${primary?.body ? `<section class="original-reading">
        ${primary.title === row.title ? '' : `<h2>${escape(primary.title)}</h2>`}
        ${byline(primary)}${readingBody(primary.body)}
      </section>` : row.sourceText ? `<section class="original-reading">
        <h2>阅读资料说明</h2><p class="stored-text">${escape(row.sourceText)}</p>
      </section>` : ''}
      ${discoverySources(row, sources)}
      <div class="reading-references">${sourceCopy(primary || row)}</div>`}
      <section class="inline-chat" aria-label="和看山交流">
        <details class="conversation-history" data-conversation-history ${hasConversation ? '' : 'hidden'} ${resumed?.chatOpen === false ? '' : 'open'}>
          <summary>这段对话</summary>
          <div class="messages" data-messages>${threadContent(row.id)}</div>
          <small class="direct-answer-credit">由知乎直答提供</small>
        </details>
        <form class="compose-inline" data-chat="${row.id}" data-phase="idle">
          <div class="compose-field">
            <textarea name="message" aria-label="和看山聊聊这次发现" placeholder="和看山聊聊这次发现……" rows="1" maxlength="800" required>${escape(resumed?.draft || '')}</textarea>
            <div class="compose-figure" aria-hidden="true">
              <img data-role-image="laptop" src="/role/kanshan-compose-idle.png" width="238" height="233" alt="">
              <img data-role-image="input" src="/role/kanshan-compose-input.png" width="238" height="233" alt="">
              <span class="compose-typing" data-role-image="working"></span>
            </div>
          </div>
          <div class="compose-row">
            <div class="memory-controls"${catalog.chatAvailable ? '' : ' hidden'}>
              <label><input type="checkbox" data-memory ${visitor.memoryEnabled ? 'checked' : ''}>允许记住新线索</label>
              <details class="memory-info"><summary aria-label="了解记忆授权">ⓘ</summary>
                <p>允许看山从交流中提取有价值的新线索，用于之后的发现。不影响正常聊天与收藏，可随时撤回授权。</p>
                <p>发送时，本条消息、相关公开材料与当前对话的近期内容由知乎直答处理。</p>
              </details>
            </div>
            <button type="submit" class="icon-button compose-send" data-icon="up" aria-label="发送" title="发送消息"></button>
          </div>
        </form>
        <p class="response-status" data-chat-status role="status">${escape(chatStatus.get(row.id) ?? (catalog.chatAvailable ? '' : '当前可阅读和收藏。'))}</p>
      </section>
    </div>
    ${isAnswer ? answerToolbar(primary, false) : ''}
  </article>`;
  updateComposer(screen.querySelector('[data-chat]'));
}

function approvedReading(row, primary, sources, resumed) {
  const discussion = sources.find(item => item.id === row.discussionId);
  const isAnswer = primary.kind === 'answer';
  return `<details class="discovery-intro" data-context ${resumed?.introOpen ? 'open' : ''}>
    <summary><span class="story-topic">刘看山的发现</span><strong>${escape(row.title)}</strong></summary>
    ${recommendation(row, sources)}
  </details>
  <section class="original-reading">
    ${readingMaterial({ ...primary, questionUrl: discussion?.sourceUrl }, sourceReading(row, primary, sources), isAnswer)}
    <div class="reading-references">
      ${discussion ? `<a class="discussion-entry" href="${internalSource(row, discussion)}">${discussion.answers.some(id => id !== primary.id)
        ? '看看这个问题下的其他回答' : '查看原问题'}</a>` : ''}
      ${sourceCopy(primary)}
    </div>
  </section>`;
}

function updateComposer(form) {
  const field = form.elements.message;
  const working = chatRequest?.item === form.dataset.chat;
  const controls = form.querySelector('.memory-controls');
  const active = catalog.chatAvailable && (document.activeElement === field || field.value.length > 0 ||
    controls.contains(document.activeElement));
  form.dataset.phase = working ? 'working' : active ? 'input' : 'idle';
  field.readOnly = working || !catalog.chatAvailable;
  field.disabled = !catalog.chatAvailable;
  form.querySelector('button[type="submit"]').disabled = !catalog.chatAvailable || Boolean(chatRequest) || !field.value.trim();
}

function renderKanshan() {
  const lastRead = typeof visitor.ui.lastRead === 'string' && visitor.ui.lastRead;
  const next = lastRead
    ? `<a href="#${escape(lastRead)}">继续刚才的阅读 <span aria-hidden="true">›</span></a>`
    : '<a href="#feed">去逛逛推荐 <span aria-hidden="true">›</span></a>';
  screen.innerHTML = `<section class="kanshan-page">
    <header class="page-toolbar"><div class="toolbar-group">
      ${iconButton('展开看山侧边栏', 'menu', 'data-drawer aria-haspopup="dialog"')}<h1>看山 <span aria-hidden="true">›</span></h1>
    </div><div class="toolbar-group">${iconButton('作品导览', 'book', 'data-mobile-guide data-guide aria-controls="guide"')}
      ${iconButton('新建对话', 'newChat', 'disabled')}</div></header>
    <div class="kanshan-main">
      <span class="kanshan-portrait" aria-hidden="true"></span>
      <p class="kanshan-welcome">你来了，真好。</p>
      <div class="kanshan-starters">${next}</div>
    </div>
  </section>`;
}

function openDrawer() {
  const historyRows = Object.entries(visitor.threads).filter(([id, turns]) => discoveries.has(id) && turns.length)
    .sort((a, b) => Number(b[1].at(-1).time) - Number(a[1].at(-1).time));
  const hint = firstCollectionHint('drawer-collections')
    ? '<p class="collection-hint">收藏发现后，阅读和对话一起从这里找回。</p>' : '';
  drawer.innerHTML = `<div class="drawer-body">
    <header class="page-toolbar">${iconButton('关闭看山侧边栏', 'close', 'data-close-drawer')}<h2 id="menu-title" class="visually-hidden">看山侧边栏</h2>
      ${iconButton('帮助', 'support', 'disabled')}</header>
    <div class="drawer-person"><span class="drawer-avatar" aria-hidden="true"></span><strong>看山</strong><span aria-hidden="true">›</span></div>
    <div class="drawer-links"><button type="button" class="new-chat" data-icon="newChat" disabled>新建对话</button>
      <div class="drawer-shortcuts"><button type="button" data-icon="time" disabled>任务中心<span aria-hidden="true">›</span></button>
      <a href="#collections" data-icon="saved">收藏列表<span aria-hidden="true">›</span></a></div>${hint}</div>
    <section class="drawer-history"><h3>历史记录</h3>${historyRows.length ? `<ul>${historyRows.map(([id]) =>
      `<li><a href="#read/${escape(id)}" data-resume-conversation>${escape(discoveries.get(id).title)}</a></li>`).join('')}</ul>` : '<p>暂无对话</p>'}</section>
  </div>`;
  drawIcons(drawer);
  if (!drawer.open) drawer.showModal();
}

function renderCollectionEntries() {
  const entries = visitor.saved.map(id => discoveries.get(id)).filter(Boolean);
  const query = (visitor.ui.collectionQuery || '').trim().normalize('NFKC').toLocaleLowerCase();
  const matched = entries.filter(row => !query || [row.title, row.readingLabel, row.collectionSummary]
    .some(text => text && text.normalize('NFKC').toLocaleLowerCase().includes(query)));
  screen.querySelector('[data-collection-list]').innerHTML = matched.length ? matched.map(row => {
      const hasConversation = Boolean(visitor.threads[row.id]?.length);
      const summary = row.collectionSummary ? `<span class="saved-summary">${escape(row.collectionSummary)}</span>` : '';
      const time = visitor.savedAt[row.id] ? ' · ' + sourceTime('收藏于', visitor.savedAt[row.id]) : '';
      return `<a href="#read/${escape(row.id)}" data-collection-entry="${escape(row.id)}" ${hasConversation ? 'data-resume-conversation' : ''}>
        <span><strong>${escape(row.title)}</strong>${summary}
          <span class="saved-meta">${escape(row.readingLabel)}${hasConversation ? ' · 含对话' : ''}${time}</span>
        </span><span aria-hidden="true">›</span></a>`;
    }).join('') : `<div class="collection-empty"><p class="empty">${query ? '没有匹配的收藏' : '暂无收藏的发现'}</p>
      ${query ? '' : '<p class="collection-hint">阅读时点「收藏发现」，之后可以在这里接着读和聊。</p>'}</div>`;
}

function renderCollections() {
  const isSearching = Boolean(visitor.ui.collectionSearchOpen);
  screen.innerHTML = `<section class="collection-page">
    <header class="page-toolbar collection-toolbar">${backLink('kanshan')}<h1>收藏列表</h1>
      ${iconButton('搜索收藏', 'search', `data-search-collections aria-controls="collection-search" aria-expanded="${isSearching}"`)}</header>
    <div class="collection-search" id="collection-search" ${isSearching ? '' : 'hidden'}>
      <input type="search" data-collection-query autocomplete="off" aria-label="搜索已收藏的发现" placeholder="搜索已收藏的发现" value="${escape(visitor.ui.collectionQuery || '')}">
    </div>
    <div class="saved-line" id="collection-list" data-collection-list></div>
  </section>`;
  renderCollectionEntries();
}

function renderProfile() {
  screen.innerHTML = `<section class="subpage profile-page"><header class="page-toolbar"><h1>我的</h1></header>
    ${localReader ? `<div class="profile-reader">
      <a class="profile-public-link" href="${escape(localReader.url)}" target="_blank" rel="noopener noreferrer">
        <img src="${escape(localReader.avatar)}" width="64" height="64" alt="">
        <span><strong>${escape(localReader.name)}</strong><span class="profile-bio">《你看》创作者 · 知乎用户</span><span class="profile-link-label">查看知乎主页</span></span>
        <span class="profile-external" aria-hidden="true">›</span>
      </a>
    </div>` : ''}
    <div class="profile-actions" aria-label="本次体验设置">
      <button type="button" data-theme-toggle data-icon="sun"></button>
      <button type="button" data-mobile-guide data-guide data-icon="book" aria-controls="guide">作品导览</button>
      <button type="button" data-open-tour data-icon="book">重新查看新手导览</button>
      <button type="button" data-reset data-icon="close">清除本机体验记录</button>
    </div></section>`;
}

const guideAnchors = {
  discovery: '[data-discovery]', 'inline-chat': '.inline-chat', 'source-body': '.source-body',
  collections: '[data-collection-list]',
};

const guideOpen = () => desktopLayout.matches || visitor.ui.notes === true;

function guidePin(anchor, label) {
  return screen.querySelector(guideAnchors[anchor])
    ? `<button type="button" class="guide-link" data-pin-anchor="${anchor}">${label}</button>`
    : '';
}

function updateGuide() {
  const open = guideOpen();
  guide.hidden = !open;
  for (const button of document.querySelectorAll('[data-guide]')) button.setAttribute('aria-expanded', String(open));
  if (!open) return;

  const path = route();
  const [view, id, part] = path.split('/');
  const mode = view === 'read' && part === 'source' ? 'source' : view;
  const recent = visitor.feed.rows.find(row => row.kind === 'discovery' &&
    (mode === 'feed' || view === 'read' && row.id === id));
  const remembered = actualMemory(recent);
  const reading = mode === 'collections' || ((view === 'read' || view === 'article') &&
    screen.querySelector('.reading-body h1'));
  const current = reading ? 'reading' : 'discover';
  const inFeed = mode === 'feed';
  const feedLink = '<a class="guide-link" href="#feed">回到推荐</a>';
  const refresh = desktopLayout.matches ? '点推荐栏右侧的「刷新」' : '下拉推荐，再松手';
  const card = guidePin('discovery', '定位浅蓝卡片');
  const discoverCopy = inFeed
    ? card ? `点整张带红叹号的浅蓝卡片，就能接着读。 ${card}`
      : `${refresh}。${discoveries.size ? '留意带红叹号的浅蓝卡片。' : '接着浏览推荐。'}`
    : `${feedLink}后，${refresh}。`;
  const readingCopy = {
    read: `这页可以接着读卡片里的回答。 ${guidePin('source-body', '定位正文')}`,
    source: `在这里读这条回答或问题。 ${guidePin('source-body', '定位正文')}`,
    article: `继续读这条推荐。 ${guidePin('source-body', '定位正文')}`,
    collections: `从同一条收藏找回卡片和对话。 ${guidePin('collections', '定位收藏列表')}`,
  }[mode] || (discoveries.size ? '看到浅蓝卡片，点整张卡片打开阅读。'
    : '点推荐标题，打开阅读页。');
  const conversation = mode === 'read' && catalog.chatAvailable ? guidePin('inline-chat', '去文末聊聊') : '';
  const shelf = '<a class="guide-link" href="#collections">打开收藏列表</a>';
  const savedHere = view === 'read' && visitor.saved.includes(id);
  let readMore = conversation ? `<p>${conversation}</p>` : '';
  if (savedHere || (inFeed && visitor.saved.some(key => discoveries.has(key)))) {
    const intro = savedHere ? '这张卡片已收藏。' : '';
    readMore += `<p>${intro}到「看山 → 侧栏 → 收藏列表」可以接着读卡片和对话。 ${shelf}</p>`;
  } else if (view === 'read') {
    readMore += '<p>想留住卡片和对话，点「收藏发现」。</p>';
  }
  const tally = Number.isSafeInteger(refreshTotal)
    ? `<p class="guide-tally-label"><span>大家一起刷了</span><strong data-refresh-total>${tallyFormat.format(refreshTotal)}</strong><span>次</span></p>` : '';
  const author = desktopLayout.matches && localReader ? `<a href="${escape(localReader.url)}"
    target="_blank" rel="noopener noreferrer" aria-label="关注作者，打开知乎主页">关注作者 <span aria-hidden="true">↗</span></a>` : '';
  const matching = remembered ? `<p class="guide-match" data-memory-explanation>
    ${sourceTime('线索提取于', new Date(remembered.time).toISOString())}。你提到「${escape(remembered.note)}」。本次选中这篇内容的依据是${escape(recent.reason.reason)}</p>` : '';
  const stage = (key, title, copy, followup = '') => `<li${current === key ? ' aria-current="step"' : ''}>
    <h3>${title}</h3><p>${copy}</p>${followup}${current === key ? matching : ''}</li>`;

  guide.innerHTML = `<header class="guide-header">
      <div class="guide-heading">
        <span class="guide-heading-figure" aria-hidden="true"></span>
        <h2 id="guide-title">作品导览</h2>
      </div>
      ${desktopLayout.matches ? '' : iconButton('收起作品导览', 'close', 'data-guide aria-controls="guide" aria-expanded="true"')}
    </header>
    <ol class="guide-stages">
      ${stage('discover', '刷推荐', discoverCopy)}
      ${stage('reading', '读卡片', readingCopy, readMore)}
    </ol>`;
  if (desktopLayout.matches) {
    const phone = document.querySelector('#guide-phone').content.cloneNode(true);
    if (catalog.phoneQrAvailable) {
      const placeholder = phone.querySelector('.guide-phone-unavailable');
      const qr = new Image(120, 120);
      qr.alt = '《你看》手机端体验二维码';
      qr.src = '/brand/demo-phone-qr.svg';
      placeholder.replaceWith(qr);
    }
    guide.append(phone);
  }
  if (tally || author) {
    guide.insertAdjacentHTML('beforeend', `<footer class="guide-footer">
      <div class="guide-tally-line">${tally}${author}</div>
      ${tally ? `<p class="guide-tally-comparison" data-refresh-comparison>${refreshComparison(refreshTotal)}</p>` : ''}
    </footer>`);
  }
  drawIcons(guide);
}

function toggleGuide() {
  if (desktopLayout.matches) return;
  const closeControlFocused = guide.contains(document.activeElement);
  visitor.ui.notes = !guideOpen();
  persist();
  updateGuide();
  if (guide.hidden && closeControlFocused) {
    const control = [...document.querySelectorAll('[data-guide]')].find(button => button.offsetWidth);
    (control || screen).focus({ preventScroll: true });
  }
}

function rememberPage() {
  if (!visibleRoute) return;
  if (visibleRoute === 'feed') rememberFeedPosition();
  else {
    const chat = screen.querySelector('.inline-chat');
    visitor.ui.views[visibleRoute] = {
      scroll: window.scrollY, introOpen: screen.querySelector('.discovery-intro')?.open,
      chatOpen: chat?.querySelector('[data-conversation-history]')?.open, draft: chat?.querySelector('textarea')?.value,
    };
  }
  persist();
}

function feedRowKey(row) {
  return row.dataset.discovery ? `discovery:${row.dataset.discovery}` : `ordinary:${row.dataset.ordinary}`;
}

function rememberFeedPosition() {
  visitor.feed.scroll = window.scrollY;
  const inset = screen.querySelector('.feed-chrome')?.getBoundingClientRect().bottom ?? 0;
  const anchor = window.scrollY > 2 && [...screen.querySelectorAll('#feed-list > article')]
    .find(row => row.getBoundingClientRect().bottom > inset + 2);
  visitor.feed.anchor = anchor ? { key: feedRowKey(anchor), top: anchor.getBoundingClientRect().top - inset } : null;
}

function restoreFeedPosition() {
  window.scrollTo(0, visitor.feed.scroll || 0);
  const anchor = visitor.feed.anchor;
  if (!anchor) return;
  const row = [...screen.querySelectorAll('#feed-list > article')].find(item => feedRowKey(item) === anchor.key);
  if (!row) return;
  const inset = screen.querySelector('.feed-chrome')?.getBoundingClientRect().bottom ?? 0;
  window.scrollBy(0, row.getBoundingClientRect().top - inset - anchor.top);
}

function showRoute() {
  const path = route();
  if (visibleRoute === path) return;
  rememberPage();
  clearTimeout(toastTimer);
  notice.textContent = '';
  if (visibleRoute === 'feed') {
    refreshCycle += 1;
    stopDiscoveryArrival();
  }
  observer?.disconnect();
  const isFeed = path === 'feed';
  const parts = path.split('/');
  const resumed = visitor.ui.views[path];
  visibleRoute = path;
  document.body.dataset.view = parts[0];
  if (drawer.open && path !== 'kanshan/menu') drawer.close();
  if (isFeed) renderFeed();
  else if (parts[0] === 'read' && discoveries.has(parts[1])) {
    const item = discoveries.get(parts[1]);
    if (parts[2] === 'source') renderSource(item, parts[3]);
    else renderDiscovery(item, resumed);
    if (screen.querySelector('.reading-body h1')) visitor.ui.lastRead = path;
  }
  else if (parts[0] === 'article' && articles.has(parts[1])) {
    renderArticle(articles.get(parts[1]));
    visitor.ui.lastRead = path;
  }
  else if (parts[0] === 'kanshan') {
    renderKanshan();
    if (path === 'kanshan/menu') openDrawer();
  } else if (path === 'collections') renderCollections();
  else if (path === 'profile') renderProfile();
  else {
    screen.innerHTML = '<p class="empty">这条内容已经不在当前版本中。 <a href="#feed">回到推荐</a></p>';
  }
  document.documentElement.dataset.theme = visitor.ui.theme;
  for (const b of document.querySelectorAll('[data-theme-toggle]')) {
    const label = visitor.ui.theme === 'dark' ? '切换浅色' : '切换深色';
    b.setAttribute('aria-label', label);
    b.dataset.icon = visitor.ui.theme === 'dark' ? 'sun' : 'moon';
    if (!b.classList.contains('icon-button')) b.textContent = label;
  }
  for (const a of document.querySelectorAll('[data-nav]')) {
    if (a.dataset.nav === parts[0]) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
  drawIcons(document);
  if (!drawer.open) screen.focus({ preventScroll: true });
  updateGuide();
  if (isFeed) {
    restoreFeedPosition();
    if (visitor.ui.tourSeen !== tourVersion && !onboarding.active) onboarding.start();
  }
  else window.scrollTo(0, resumed?.scroll || 0);
}

function navigate(path) {
  if (route() !== path) history.pushState({ s3From: visibleRoute }, '', '#' + path);
  showRoute();
}

document.addEventListener('click', async event => {
  const target = event.target.closest('a,button');
  if (!target || target.disabled || target.getAttribute('aria-disabled') === 'true') return;
  const hash = target.getAttribute('href');
  if (hash?.startsWith('#') && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0) {
    event.preventDefault();
    if (target.matches('[data-back]') && history.state?.s3From === hash.slice(1)) history.back();
    else {
      navigate(hash.slice(1));
      if (target.hasAttribute('data-resume-conversation')) {
        const conversation = screen.querySelector('.inline-chat');
        const historyPanel = conversation?.querySelector('[data-conversation-history]:not([hidden])');
        if (historyPanel) {
          historyPanel.open = true;
          historyPanel.querySelector('summary').focus({ preventScroll: true });
          conversation.scrollIntoView({ block: 'start' });
        }
      }
    }
    return;
  }
  if (target.matches('[data-refresh]')) await loadWave('refresh');
  else if (target.matches('[data-more]')) await loadWave('load');
  else if (target.matches('[data-search-hint]')) toast('搜索暂未开放。刷新推荐，看看看山带回了什么。');
  else if (target.matches('[data-show-author]')) {
    screen.querySelector('[data-author]')?.scrollIntoView({ block: 'center' });
  } else if (target.matches('[data-copy-source]')) {
    const field = target.closest('.source-copy').querySelector('.source-url');
    try {
      await navigator.clipboard.writeText(field.value);
      toast('链接已复制');
    } catch {
      if (!field.isConnected) return;
      field.hidden = false;
      field.focus();
      field.select();
      let copied = false;
      try { copied = document.execCommand('copy'); } catch {}
      if (copied) {
        field.hidden = true;
        target.focus({ preventScroll: true });
        toast('链接已复制');
      } else toast('链接已选中，可复制');
    }
  }
  else if (target.matches('[data-drawer]')) navigate('kanshan/menu');
  else if (target.matches('[data-close-drawer]')) closeDrawer();
  else if (target.matches('[data-search-collections]')) {
    visitor.ui.collectionSearchOpen = !visitor.ui.collectionSearchOpen;
    visitor.ui.collectionQuery = '';
    persist();
    renderCollections();
    drawIcons(screen);
    screen.querySelector(visitor.ui.collectionSearchOpen ? '[data-collection-query]' : '[data-search-collections]').focus();
  }
  else if (target.matches('[data-theme-toggle]')) {
    visitor.ui.theme = visitor.ui.theme === 'dark' ? 'light' : 'dark';
    persist();
    document.documentElement.dataset.theme = visitor.ui.theme;
    for (const button of document.querySelectorAll('[data-theme-toggle]')) {
      button.dataset.icon = visitor.ui.theme === 'dark' ? 'sun' : 'moon';
      const label = visitor.ui.theme === 'dark' ? '切换浅色' : '切换深色';
      button.setAttribute('aria-label', label);
      if (!button.classList.contains('icon-button')) button.textContent = label;
    }
    drawIcons(document);
  } else if (target.matches('[data-guide]')) toggleGuide();
  else if (target.matches('[data-pin-anchor]')) {
    const anchor = screen.querySelector(guideAnchors[target.dataset.pinAnchor]);
    if (anchor) {
      if (anchor.matches('details')) anchor.open = true;
      if (!desktopLayout.matches) toggleGuide();
      anchor.classList.add('guide-pin');
      anchor.scrollIntoView({ block: 'center' });
      setTimeout(() => anchor.classList.remove('guide-pin'), 1500);
    }
  }
  else if (target.matches('[data-open-tour]')) onboarding.start(true);
  else if (target.matches('[data-dismiss-note]')) {
    const note = target.closest('[data-note]');
    if (note) {
      visitor.ui.dismissedNotes.push(note.dataset.note);
      persist();
      note.remove();
    }
  } else if (target.matches('[data-vote]')) {
    const id = target.dataset.vote;
    const on = toggleItem(visitor.votes, id);
    for (const button of screen.querySelectorAll(`[data-vote="${CSS.escape(id)}"]`)) {
      const display = button.querySelector('[data-action-label]');
      const number = 'voteCount' in button.dataset ? countLabel(Number(button.dataset.voteCount) + Number(on)) : '';
      button.setAttribute('aria-pressed', String(on));
      display.textContent = voteCaption(number, button.hasAttribute('data-action-lead'));
    }
    persist();
  } else if (target.matches('[data-dismiss]')) {
    const id = target.dataset.dismiss;
    if (!visitor.hiddenOrdinary.includes(id)) visitor.hiddenOrdinary.push(id);
    visitor.feed.rows = visitor.feed.rows.filter(row => row.kind !== 'ordinary' || row.id !== id);
    target.closest('[data-ordinary]').remove();
    rememberFeedPosition();
    persist();
    updateGuide();
  } else if (target.matches('[data-save-answer]')) {
    const id = target.dataset.saveAnswer;
    const on = toggleItem(visitor.savedAnswers, id);
    for (const button of screen.querySelectorAll(`[data-save-answer="${CSS.escape(id)}"]`)) {
      button.setAttribute('aria-pressed', String(on));
      button.setAttribute('aria-label', (on ? '已' : '') + button.dataset.saveLabel);
      if (button.hasAttribute('data-action-text')) button.querySelector('[data-action-label]').textContent = on ? '已收藏' : '收藏';
    }
    persist();
  } else if (target.matches('[data-save]')) {
    const on = toggleDiscoverySave(visitor, target.dataset.save);
    target.setAttribute('aria-pressed', String(on));
    target.textContent = on ? '已收藏发现' : '收藏发现';
    if (on && firstCollectionHint('save-help:发现')) toast('已收藏。到「看山 → 侧栏 → 收藏列表」接着读');
    drawIcons(screen);
    persist();
    updateGuide();
  } else if (target.matches('[data-follow]')) {
    const on = toggleItem(visitor.followed, target.dataset.follow);
    target.setAttribute('aria-pressed', String(on));
    target.textContent = on ? '已关注此问题' : '关注此问题';
    persist();
  } else if (target.matches('[data-reset]')) {
    resetDialog.returnValue = '';
    resetDialog.showModal();
  }
});

resetDialog.addEventListener('close', () => {
  if (resetDialog.returnValue !== 'clear') return;
  consentVersion += 1;
  chatRequest?.controller.abort();
  chatRequest = null;
  chatStatus.clear();
  const theme = visitor.ui.theme;
  visitor = initialState();
  visitor.ui.theme = theme;
  visibleRoute = undefined;
  localStorage.removeItem(storageKey);
  history.replaceState(null, '', '#feed');
  showRoute();
  toast('已清除本机记录');
});

screen.addEventListener('input', event => {
  if (!event.target.matches('[data-collection-query]')) return;
  visitor.ui.collectionQuery = event.target.value;
  persist();
  renderCollectionEntries();
});

screen.addEventListener('error', event => {
  if (event.target.matches('.author-avatar img')) event.target.hidden = true;
}, true);

for (const name of ['focusin', 'input']) {
  screen.addEventListener(name, event => {
    const form = event.target.closest('[data-chat]');
    if (form) updateComposer(form);
  });
}
screen.addEventListener('focusout', event => {
  const form = event.target.closest('[data-chat]');
  if (form && !form.contains(event.relatedTarget)) {
    requestAnimationFrame(() => { if (form.isConnected) updateComposer(form); });
  }
});
document.addEventListener('change', event => {
  if (!event.target.matches('[data-memory]')) return;
  consentVersion += 1;
  visitor.memoryEnabled = event.target.checked;
  if (!visitor.memoryEnabled) {
    visitor.memories = [];
    for (const slot of visitor.feed.rows) if (slot.reason?.kind === 'memory') slot.reason = { kind: 'memory-withdrawn' };
    toast('已撤回记忆授权');
  }
  persist();
  updateGuide();
});

document.addEventListener('submit', async event => {
  const form = event.target;
  if (!form.matches('[data-chat]')) return;
  event.preventDefault();
  if (!catalog.chatAvailable || chatRequest) return;
  const text = form.elements.message.value.trim();
  if (!text) return;
  const item = form.dataset.chat;
  const authorized = visitor.memoryEnabled;
  const consent = consentVersion;
  const session = visitor;
  const request = { item, controller: new AbortController() };
  chatRequest = request;
  const currentHistory = screen.querySelector('[data-conversation-history]:not([hidden])');
  if (currentHistory) currentHistory.open = true;
  chatStatus.set(item, '看山正在回复…');
  screen.querySelector('[data-chat-status]').textContent = chatStatus.get(item);
  updateComposer(form);
  try {
    const response = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: item, text, memory: authorized, seen: visitor.seen, history: (visitor.threads[item] || []).slice(-3) }),
      signal: request.controller.signal });
    const result = await response.json();
    if (!response.ok || typeof result.reply !== 'string') throw new Error(result.message || '本次回应未取得。');
    if (session !== visitor) return;
    const keepMemory = authorized && consent === consentVersion;
    recordTurn(visitor, item, text, result, keepMemory);
    chatStatus.set(item, result.memory && keepMemory ? '已记住这条线索。' : '');
    const storedView = visitor.ui.views['read/' + item];
    if (storedView?.draft?.trim() === text) storedView.draft = '';
    const active = screen.querySelector('[data-chat]');
    if (active?.dataset.chat === item) {
      active.elements.message.value = '';
      const historyPanel = screen.querySelector('[data-conversation-history]');
      historyPanel.querySelector('[data-messages]').innerHTML = threadContent(item);
      if (historyPanel.hidden) {
        historyPanel.hidden = false;
        historyPanel.open = true;
      }
    }
    persist();
  } catch (error) {
    if (session === visitor) chatStatus.set(item, error instanceof TypeError
      ? '刚才没连上，再试一次？' : error instanceof SyntaxError ? '这次回复没有取到。' : error.message || '这次回复没有取到。');
  } finally {
    if (chatRequest === request) {
      chatRequest = null;
      const active = screen.querySelector('[data-chat]');
      if (active?.dataset.chat === item) screen.querySelector('[data-chat-status]').textContent = chatStatus.get(item);
      if (active) updateComposer(active);
    }
  }
});

function trackPull(gesture, point) {
  const dy = point.clientY - gesture.y;
  const dx = Math.abs(point.clientX - gesture.x);
  if (!gesture.active) {
    if (Math.max(dx, Math.abs(dy)) <= 8) return 'pending';
    if (dy <= dx) return 'away';
    gesture.active = true;
    refreshCycle += 1;
    stopDiscoveryArrival();
  }
  gesture.ready = dy >= pullThreshold && dy > dx;
  const reveal = Math.round(91 * (1 - Math.exp(-Math.max(0, dy) / 83)));
  feedPhase(gesture.ready ? 'ready' : 'pull', gesture.ready ? '松手刷新' : '下拉刷新', reveal);
  return 'pull';
}

function finishPull(pull, commit) {
  if (!pull?.active) return;
  if (pull.ready && commit) loadWave('refresh');
  else feedPhase('idle');
}

screen.addEventListener('pointerdown', event => {
  const link = event.target.closest('#feed-list a');
  pressedFeedLink = link && event.pointerType === 'mouse' && event.button === 0
    ? { link, x: event.clientX, y: event.clientY } : null;
});
screen.addEventListener('click', event => {
  const press = pressedFeedLink;
  pressedFeedLink = null;
  if (!press || !event.detail || !press.link.contains(event.target)) return;
  const distance = Math.max(Math.abs(event.clientX - press.x), Math.abs(event.clientY - press.y));
  if (distance <= 8) return;
  event.preventDefault();
  event.stopPropagation();
}, true);
screen.addEventListener('dragstart', event => {
  if (event.target.closest('.feed-page')) event.preventDefault();
});

window.addEventListener('touchstart', event => {
  if (touch && event.touches.length !== 1) {
    finishPull(touch, false);
    touch = null;
  }
  if (desktopLayout.matches || route() !== 'feed' || window.scrollY > 2 || inBatch || event.touches.length !== 1) return;
  if (!event.target.closest('#feed-list') || event.target.closest('button[data-icon="close"]')) return;
  const p = event.touches[0];
  touch = { x: p.clientX, y: p.clientY, active: false, ready: false };
}, { passive: true });
window.addEventListener('touchmove', event => {
  if (!touch || route() !== 'feed' || event.touches.length !== 1) return;
  if (!event.cancelable) {
    finishPull(touch, false);
    touch = null;
    return;
  }
  const action = trackPull(touch, event.touches[0]);
  if (action === 'away') touch = null;
  if (action === 'pull') event.preventDefault();
}, { passive: false });
for (const eventName of ['touchend', 'touchcancel']) window.addEventListener(eventName, () => {
  const pulled = touch;
  touch = null;
  finishPull(pulled, eventName === 'touchend');
}, { passive: true });
window.addEventListener('scroll', () => {
  if (route() !== 'feed') return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (visibleRoute !== 'feed') return;
    rememberFeedPosition();
    persist();
  }, 110);
}, { passive: true });
window.addEventListener('pagehide', rememberPage);
window.addEventListener('pagehide', stopDiscoveryArrival);
function closeDrawer() {
  if (history.state?.s3From === 'kanshan') history.back();
  else navigate('kanshan');
}
drawer.addEventListener('cancel', event => { event.preventDefault(); closeDrawer(); });
drawer.addEventListener('click', event => { if (event.target === drawer) closeDrawer(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) stopDiscoveryArrival(); });
reducedMotion.addEventListener('change', stopDiscoveryArrival);
desktopLayout.addEventListener('change', updateGuide);
window.addEventListener('popstate', showRoute);
window.addEventListener('hashchange', showRoute);
history.scrollRestoration = 'manual';
showRoute();
