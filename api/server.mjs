import { gzipSync } from 'node:zlib';
import { createServer } from 'node:http';
import express from 'express';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { converse, makeProvider, ModelError } from './provider.mjs';
import { admitCatalog } from './approved-catalog.mjs';

const dataFile = fileURLToPath(new URL('../catalog.json', import.meta.url));
const { catalog, rejected } = admitCatalog(JSON.parse(await readFile(dataFile, 'utf8')));
if (rejected.length) console.warn('Discovery admission:', JSON.stringify(rejected));
const provider = makeProvider({});
const discoveries = new Map(catalog.discoveries.map(item => [item.id, item]));
const readingMeta = ['public-review', 'public-release'].includes(catalog.mode)
  ? await readFile(new URL('./reading-meta.json', import.meta.url), 'utf8').then(JSON.parse).catch(() => ({}))
  : {};
const phoneQrAvailable = false;
const refreshConfig = JSON.parse(await readFile(new URL('./refresh-config.json', import.meta.url), 'utf8'));
const sharedRefreshUrl = refreshConfig.endpoint ? new URL(refreshConfig.endpoint) : null;
if (sharedRefreshUrl && sharedRefreshUrl.protocol !== 'https:' &&
    !(sharedRefreshUrl.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(sharedRefreshUrl.hostname))) {
  throw new Error('The refresh counter needs an HTTPS backend.');
}

const refreshIds = new Set();
const refreshIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const refreshScope = sharedRefreshUrl ? 'shared' : 'instance';
async function refreshState(ids) {
  if (!sharedRefreshUrl) {
    for (const id of ids ?? []) refreshIds.add(id);
    return { total: refreshIds.size, chatAvailable: false };
  }
  try {
    const response = await fetch(sharedRefreshUrl, {
      ...(ids ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) } : {}),
      redirect: 'error', signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error('refresh_counter_http');
    const result = await response.json();
    if (!Number.isSafeInteger(result.total) || result.total < 0) throw new Error('refresh_counter_data');
    return { total: result.total, chatAvailable: result.chatAvailable === true };
  } catch {
    throw new ModelError('refresh_counter_unavailable', '刷新次数暂未同步。', 503);
  }
}
const visitorLimits = new Map();
const sessionDuration = 12 * 3600000;
const responseHeaders = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; font-src 'self' data:; media-src 'self'; style-src 'self'; script-src 'self'; base-uri 'self'; form-action 'self'" };

function json(response, status, payload) {
  response.writeHead(status, { ...responseHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(payload));
}

let catalogResponse;

function sendCatalog(request, response) {
  const total = sharedRefreshUrl ? undefined : refreshIds.size;
  if (!catalogResponse || catalogResponse.total !== total) {
    const plain = Buffer.from(JSON.stringify({ ...catalog, readingMeta, chatAvailable: provider.available,
      phoneQrAvailable, refreshTotal: total }));
    catalogResponse = { total, plain, compressed: gzipSync(plain, { level: 4 }) };
  }
  const encodings = String(request.headers['accept-encoding'] || '').split(',').map(value => value.trim());
  const gzip = encodings.some(value => {
    const [name, quality] = value.split(';').map(part => part.trim());
    return name.toLowerCase() === 'gzip' && (!quality || Number(quality.replace(/^q=/i, '')) > 0);
  });
  const body = gzip ? catalogResponse.compressed : catalogResponse.plain;
  response.writeHead(200, { ...responseHeaders, 'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store', 'Vary': 'Accept-Encoding', 'Content-Length': body.byteLength,
    ...(gzip ? { 'Content-Encoding': 'gzip' } : {}) });
  response.end(body);
}

async function readInput(request) {
  if (!request.headers['content-type']?.startsWith('application/json') || request.headers['sec-fetch-site'] === 'cross-site') {
    throw new ModelError('request_type', '请从当前阅读页发送消息。', 415);
  }
  const chunks = [];
  let bytes = 0;
  for await (const next of request) {
    bytes += next.length;
    if (bytes > 20000) throw new ModelError('request_size', '消息太长。', 413);
    chunks.push(next);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new ModelError('request_json', '消息格式无效。', 400); }
}

function reserveVisitor(request, response) {
  const now = Date.now();
  if (visitorLimits.size > 800) {
    for (const [key, value] of visitorLimits) if (value.expires < now) visitorLimits.delete(key);
  }
  const sent = /(?:^|;\s*)s3Guest=([a-f0-9]{32})(?:;|$)/.exec(request.headers.cookie || '')?.[1];
  let row = sent ? visitorLimits.get(sent) : undefined;
  if (!row || row.expires < now) {
    if (visitorLimits.size > 1600) throw new ModelError('capacity', '访客较多，请稍后再试。', 429);
    const id = randomBytes(16).toString('hex');
    row = { expires: now + sessionDuration, attempts: 0, last: 0 };
    visitorLimits.set(id, row);
    const secure = request.socket.encrypted || request.headers['x-forwarded-proto'] === 'https';
    response.setHeader('Set-Cookie', 's3Guest=' + id + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200' + (secure ? '; Secure' : ''));
  }
  if (row.attempts >= 8 || now - row.last < 900) {
    throw new ModelError('visitor_limit', '暂时无法继续发送，阅读和收藏仍可使用。', 429);
  }
  row.attempts += 1;
  row.last = now;
}

async function handleTurn(request, response) {
  if (!provider.available && !sharedRefreshUrl) throw new ModelError('unconfigured', '此部署尚未接入知乎直答。');
  const input = await readInput(request);
  const item = discoveries.get(input?.id);
  const text = typeof input?.text === 'string' ? input.text.trim() : '';
  if (!item || !text || text.length > 800) throw new ModelError('message', '这条发现或消息无效。', 400);
  reserveVisitor(request, response);
  const history = Array.isArray(input.history) ? input.history.slice(-3).filter(turn =>
    typeof turn?.text === 'string' && typeof turn?.reply === 'string').map(turn =>
    ({ text: turn.text.slice(0, 380), reply: turn.reply.slice(0, 420) })) : [];
  const seen = Array.isArray(input.seen) ? new Set(input.seen.filter(id => discoveries.has(id))) : new Set();
  if (!provider.available) {
    try {
      const upstream = await fetch(new URL('/api/chat', sharedRefreshUrl), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: item.id, text, history, seen: [...seen], memory: input.memory === true }),
        redirect: 'error', signal: AbortSignal.timeout(37000),
      });
      return json(response, upstream.status, await upstream.json());
    } catch {
      throw new ModelError('chat_relay', '看山暂时没连上知乎直答，请稍后再试。', 502);
    }
  }
  const inventory = catalog.discoveries.filter(candidate => !seen.has(candidate.id));
  const result = await converse(provider, { item, text, history, allowed: input.memory === true, inventory });
  json(response, 200, result);
}

async function handleRequest(request, response) {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (request.method === 'GET' && pathname === '/api/catalog') {
      sendCatalog(request, response);
    } else if (request.method === 'GET' && pathname === '/api/runtime') {
      const state = await refreshState().catch(() => ({}));
      json(response, 200, { chatAvailable: provider.available || state.chatAvailable === true, refreshTotal: state.total, refreshScope });
    } else if (request.method === 'POST' && pathname === '/api/refresh-count') {
      const input = await readInput(request);
      const ids = input?.ids ?? (input?.id ? [input.id] : []);
      if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100 ||
          ids.some(id => typeof id !== 'string' || !refreshIdPattern.test(id))) {
        return json(response, 400, { code: 'refresh_event' });
      }
      json(response, 200, { total: (await refreshState(ids)).total, scope: refreshScope });
    } else if (request.method === 'POST' && pathname === '/api/chat') {
      await handleTurn(request, response);
    } else if (request.method === 'GET' || request.method === 'HEAD') {
      json(response, 404, { code: 'not_found' });
    } else {
      json(response, 405, { code: 'method' });
    }
  } catch (error) {
    if (response.headersSent) return response.end();
    if (error instanceof ModelError) json(response, error.status, { code: error.code, message: error.message });
    else json(response, 400, { code: 'request_failed', message: '请求暂时无法处理。' });
  }
}
const app = express();
app.disable('x-powered-by');
app.get('/api/catalog', handleRequest);
app.get('/api/runtime', handleRequest);
app.post('/api/refresh-count', handleRequest);
app.post('/api/chat', handleRequest);
app.use((request, response) => json(response, 404, { code: 'not_found' }));
const server = createServer(app);
server.listen(Number(process.env.PORT || 4179), process.env.HOST || '127.0.0.1', () => {
  console.log('Zhihu S3 prototype listening on ' + server.address().port);
});
