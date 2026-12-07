import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, sep, extname } from 'node:path';
import { converse, makeProvider, ModelError } from './provider.mjs';
import { admitCatalog } from './approved-catalog.mjs';

const publicRoot = fileURLToPath(new URL('./public/', import.meta.url));
const dataFile = process.env.S3_CATALOG_PATH || fileURLToPath(new URL('./catalog.json', import.meta.url));
const { catalog, rejected } = admitCatalog(JSON.parse(await readFile(dataFile, 'utf8')));
if (rejected.length) console.warn('Discovery admission:', JSON.stringify(rejected));
const provider = makeProvider(catalog.mode === 'public-release' ? { cli: process.env.S3_ZHIHU_CLI, secret: process.env.ZHIHU_ACCESS_SECRET,
  allowance: Math.min(24, Math.max(1, Number(process.env.S3_MODEL_ALLOWANCE) || 16)) } : {});
const discoveries = new Map(catalog.discoveries.map(item => [item.id, item]));
const readingMeta = ['public-review', 'public-release'].includes(catalog.mode)
  ? await readFile(new URL('./reading-meta.json', import.meta.url), 'utf8').then(JSON.parse).catch(() => ({}))
  : {};
const phoneQrAvailable = await stat(new URL('./public/brand/demo-phone-qr.svg', import.meta.url))
  .then(file => file.isFile(), () => false);
const tallyPath = process.env.S3_REFRESH_TALLY_PATH;
const refreshTally = tallyPath ? await openRefreshTally(resolve(tallyPath)).catch(() => {
  console.warn('Anonymous refresh tally is unavailable.');
  return null;
}) : null;
const visitorLimits = new Map();
const sessionDuration = 12 * 3600000;
const mime = new Map([['.html', 'text/html; charset=utf-8'], ['.css', 'text/css; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'], ['.mp4', 'video/mp4'], ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'], ['.webp', 'image/webp'], ['.gif', 'image/gif'],
  ['.svg', 'image/svg+xml'], ['.woff2', 'font/woff2']]);
const responseHeaders = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; img-src 'self'; media-src 'self'; style-src 'self'; script-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'" };

function json(response, status, payload) {
  response.writeHead(status, { ...responseHeaders, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(payload));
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

async function openRefreshTally(path) {
  let total = 0;
  try {
    ({ total } = JSON.parse(await readFile(path, 'utf8')));
    if (!Number.isSafeInteger(total) || total < 0) throw new Error('Invalid refresh tally');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const recent = new Set();
  let queue = Promise.resolve();

  return {
    get total() { return total; },
    add(id) {
      const result = queue.then(async () => {
        if (recent.has(id)) return total;
        const next = total + 1;
        if (!Number.isSafeInteger(next)) throw new Error('Refresh tally is full');
        const temporary = path + '.' + randomBytes(8).toString('hex') + '.tmp';
        await writeFile(temporary, JSON.stringify({ total: next }) + '\n', { flag: 'wx' });
        try {
          await rename(temporary, path);
        } catch (error) {
          await unlink(temporary).catch(() => {});
          throw error;
        }
        total = next;
        recent.add(id);
        if (recent.size > 4096) recent.delete(recent.values().next().value);
        return total;
      });
      queue = result.catch(() => {});
      return result;
    },
  };
}

async function handleTurn(request, response) {
  if (!provider.available) throw new ModelError('unconfigured', '此部署尚未接入知乎直答。');
  const input = await readInput(request);
  const item = discoveries.get(input?.id);
  const text = typeof input?.text === 'string' ? input.text.trim() : '';
  if (!item || !text || text.length > 800) throw new ModelError('message', '这条发现或消息无效。', 400);
  reserveVisitor(request, response);
  const history = Array.isArray(input.history) ? input.history.slice(-3).filter(turn =>
    typeof turn?.text === 'string' && typeof turn?.reply === 'string').map(turn =>
    ({ text: turn.text.slice(0, 380), reply: turn.reply.slice(0, 420) })) : [];
  const seen = Array.isArray(input.seen) ? new Set(input.seen.filter(id => discoveries.has(id))) : new Set();
  const inventory = catalog.discoveries.filter(candidate => !seen.has(candidate.id));
  const result = await converse(provider, { item, text, history, allowed: input.memory === true, inventory });
  json(response, 200, result);
}

async function serveFile(request, response, pathname) {
  const wanted = pathname === '/' ? 'index.html' : pathname === '/video/' ? 'video.html' : pathname.slice(1);
  const path = resolve(publicRoot, wanted);
  if (!path.startsWith(resolve(publicRoot) + sep) || !mime.has(extname(path))) return json(response, 404, { code: 'not_found' });
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) return json(response, 404, { code: 'not_found' });
  const headers = { ...responseHeaders, 'Content-Type': mime.get(extname(path)), 'Cache-Control': 'no-cache' };
  let start = 0;
  let end = info.size - 1;
  let code = 200;
  if (extname(path) === '.mp4') {
    headers['Accept-Ranges'] = 'bytes';
    if (request.headers.range) {
      const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range);
      if (!range || (!range[1] && !range[2])) {
        response.writeHead(416, { 'Content-Range': 'bytes */' + info.size }).end();
        return;
      }
      start = range[1] ? Number(range[1]) : Math.max(0, info.size - Number(range[2]));
      end = Math.min(end, range[1] && range[2] ? Number(range[2]) : end, start + 2097151);
      if (start > end) {
        response.writeHead(416, { 'Content-Range': 'bytes */' + info.size }).end();
        return;
      }
      code = 206;
      headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + info.size;
    }
  }
  response.writeHead(code, { ...headers, 'Content-Length': end - start + 1 });
  if (request.method === 'HEAD' || !info.size) response.end();
  else {
    const stream = createReadStream(path, { start, end });
    response.on('close', () => stream.destroy());
    stream.on('error', () => response.destroy());
    stream.pipe(response);
  }
}

const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    if (request.method === 'GET' && pathname === '/api/catalog') {
      json(response, 200, { ...catalog, readingMeta, chatAvailable: provider.available, phoneQrAvailable,
        refreshTotal: refreshTally?.total });
    } else if (request.method === 'POST' && pathname === '/api/refresh-count') {
      if (!refreshTally) return json(response, 404, { code: 'not_found' });
      const { id } = await readInput(request) ?? {};
      if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) {
        return json(response, 400, { code: 'refresh_event' });
      }
      json(response, 200, { total: await refreshTally.add(id) });
    } else if (pathname.startsWith('/local-reader/')) {
      json(response, 404, { code: 'not_found' });
    } else if (request.method === 'POST' && pathname === '/api/chat') {
      await handleTurn(request, response);
    } else if (request.method === 'GET' || request.method === 'HEAD') {
      await serveFile(request, response, pathname);
    } else {
      json(response, 405, { code: 'method' });
    }
  } catch (error) {
    if (response.headersSent) return response.end();
    if (error instanceof ModelError) json(response, error.status, { code: error.code, message: error.message });
    else json(response, 400, { code: 'request_failed', message: '请求暂时无法处理。' });
  }
});
server.listen(Number(process.env.PORT || 4178), process.env.HOST || '127.0.0.1', () => {
  console.log('Zhihu S3 prototype listening on ' + server.address().port);
});
