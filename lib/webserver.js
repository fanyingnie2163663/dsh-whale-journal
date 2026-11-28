// /journal 的只读 HTTP 面：页面、数据、媒体、偷看计数。
// 只依赖 node:http 与本地模块；不引入框架，也不做任何写日记的入口。

import fs from 'node:fs';
import path from 'node:path';
import { buildDay, listDays } from './page.js';
import { photoFile } from './media.js';
import { recordPeek } from './peek.js';
import { DEFAULT_TIMEZONE, isDateKey } from './store.js';

const ASSETS = {
  'journal.html': 'text/html; charset=utf-8',
  'journal.css': 'text/css; charset=utf-8',
  'journal.js': 'text/javascript; charset=utf-8',
  'doodle-policy.js': 'text/javascript; charset=utf-8',
  'journal-hand.woff2': 'font/woff2'
};
const MEDIA_TYPES = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp'
};
const MAX_BODY = 8192;

// 页面资源全部同源：无外链脚本/样式/字体，SVG 图元内联。
// 正文抖动走 CSSOM（element.style.*），不受 style-src 限制，因此不放行 unsafe-inline。
const PAGE_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'"
].join('; ');

// 字体 ~2MB、内容随版本稳定：只给字体一年 immutable。CSS/JS 没有内容哈希，
// 一年 immutable 会在插件升级后让浏览器拿旧脚本配新 HTML，所以要求每次回源校验。
const CACHE_FONT_IMMUTABLE = 'public, max-age=31536000, immutable';

// 网络边界是 socket 对端地址；Host 白名单只做 DNS rebinding 的纵深防御。
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

function sendJson(res, status, value, head = false) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store'
  });
  res.end(head ? undefined : body);
}

function sendText(res, status, text, head = false) {
  res.writeHead(status, {
    'content-type': 'text/plain; charset=utf-8',
    'content-length': Buffer.byteLength(text)
  });
  res.end(head ? undefined : text);
}

function sendMethodNotAllowed(res, allow) {
  const body = JSON.stringify({ error: 'method not allowed' });
  res.writeHead(405, {
    'content-type': 'application/json; charset=utf-8',
    'allow': allow,
    'content-length': Buffer.byteLength(body)
  });
  res.end(body);
}

/** 解析单段 Range：null = 没带 Range；'invalid' = 不满足（回 416）；否则 {start,end}。 */
function parseRange(header, size) {
  if (!header) return null;
  const text = String(header).trim();
  const match = /^bytes=(\d*)-(\d*)$/i.exec(text);
  if (!match) return 'invalid'; // 多段 Range / 非 bytes 一律不支持
  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') return 'invalid';
  if (size <= 0) return 'invalid';
  if (rawStart === '') {
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'invalid';
    return { start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(rawStart);
  if (!Number.isSafeInteger(start) || start >= size) return 'invalid';
  const end = rawEnd === '' ? size - 1 : Number(rawEnd);
  if (!Number.isSafeInteger(end) || start > end) return 'invalid';
  return { start, end: Math.min(end, size - 1) };
}

/** socket 对端必须是 loopback：Host 头可以伪造，remoteAddress 不能。 */
export function isLoopbackAddress(address) {
  const raw = String(address ?? '').trim().toLowerCase();
  const zone = raw.indexOf('%');
  return LOOPBACK_ADDRESSES.has(zone >= 0 ? raw.slice(0, zone) : raw);
}

/** Host 只做 rebinding 的纵深防御：用 URL 精确取 hostname，避免 [::1]evil.com 之类误判。 */
export function isLoopbackHost(hostHeader) {
  const raw = String(hostHeader ?? '').trim();
  if (!raw) return false;
  let hostname;
  try {
    hostname = new URL(`http://${raw}`).hostname.toLowerCase();
  } catch {
    return false;
  }
  return LOOPBACK_HOSTS.has(hostname);
}

/** 本请求预期的 Origin（scheme + host），用于和 Origin 头精确比对。 */
function expectedOrigin(req) {
  const proto = req.socket?.encrypted ? 'https' : 'http';
  try {
    return new URL(`${proto}://${req.headers.host ?? ''}`).origin;
  } catch {
    return '';
  }
}

function serveAsset(res, assetsDir, name, head = false) {
  let body;
  try {
    body = fs.readFileSync(path.join(assetsDir, name));
  } catch {
    return sendText(res, 404, 'not found');
  }
  res.writeHead(200, {
    'content-type': ASSETS[name],
    'content-length': body.length,
    'cache-control': name === 'journal.html'
      ? 'no-store'
      : name === 'journal-hand.woff2' ? CACHE_FONT_IMMUTABLE : 'no-cache'
  });
  return res.end(head ? undefined : body);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) {
      const error = new Error('body 过大');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createJournalHandler({ dir, assetsDir, timeZone = DEFAULT_TIMEZONE }) {
  return async function journalHandler(req, res) {
    try {
      // 全站响应头：不嗅探 MIME、不带 Referer 出去。
      res.setHeader('x-content-type-options', 'nosniff');
      res.setHeader('referrer-policy', 'no-referrer');

      const isHead = req.method === 'HEAD';
      const isGet = req.method === 'GET' || isHead;

      // 页面只给本机/隧道用。Host 白名单不是网络边界：先要求 socket 对端是 loopback。
      if (!isLoopbackAddress(req.socket?.remoteAddress)) {
        return sendJson(res, 403, { error: 'forbidden address' }, isHead);
      }

      const url = new URL(req.url ?? '/', 'http://localhost');
      const pathname = url.pathname;

      // Host 校验挡住 DNS rebinding 的常见形态（真正的边界是上面的 remoteAddress）。
      if (!isLoopbackHost(req.headers.host)) {
        return sendJson(res, 403, { error: 'forbidden host' }, isHead);
      }

      if (pathname === '/journal' || pathname === '/journal/') {
        if (!isGet) return sendMethodNotAllowed(res, 'GET, HEAD');
        res.setHeader('content-security-policy', PAGE_CSP);
        return serveAsset(res, assetsDir, 'journal.html', isHead);
      }

      if (pathname.startsWith('/journal/assets/')) {
        if (!isGet) return sendMethodNotAllowed(res, 'GET, HEAD');
        const name = pathname.slice('/journal/assets/'.length);
        if (!Object.hasOwn(ASSETS, name)) return sendText(res, 404, 'not found', isHead);
        return serveAsset(res, assetsDir, name, isHead);
      }

      if (pathname === '/journal/api/days' && isGet) {
        const scope = url.searchParams.get('scope') ?? '';
        const limit = Number(url.searchParams.get('limit') ?? 60);
        return sendJson(res, 200, { days: listDays(dir, { scope, limit }) }, isHead);
      }

      if (pathname === '/journal/api/day' && isGet) {
        const date = url.searchParams.get('date') ?? '';
        const scope = url.searchParams.get('scope') ?? '';
        // 只有「日期格式不对」才是 400；读存储失败等其他异常是 500。
        if (!isDateKey(date)) {
          return sendJson(res, 400, { error: 'date 必须是 YYYY-MM-DD' }, isHead);
        }
        try {
          return sendJson(res, 200, buildDay(dir, { date, scope }), isHead);
        } catch {
          return sendJson(res, 500, { error: 'server error' }, isHead);
        }
      }

      if (pathname.startsWith('/journal/media/')) {
        if (!isGet) return sendMethodNotAllowed(res, 'GET, HEAD');
        let rel;
        try {
          rel = decodeURIComponent(pathname.slice('/journal/media/'.length));
        } catch {
          return sendText(res, 400, 'bad path', isHead);
        }
        // 只按扩展名服务白名单图片；其它扩展名一律 404，不给浏览器猜 MIME 的机会。
        const ext = path.extname(rel).toLowerCase();
        if (!Object.hasOwn(MEDIA_TYPES, ext)) return sendText(res, 404, 'not found', isHead);
        let file;
        try {
          file = photoFile(dir, path.posix.join('media', rel));
        } catch {
          return sendText(res, 404, 'not found', isHead);
        }
        let stat;
        try {
          stat = fs.statSync(file);
        } catch {
          return sendText(res, 404, 'not found', isHead);
        }
        if (!stat.isFile()) return sendText(res, 404, 'not found', isHead);
        if (stat.size > 16 * 1024 * 1024) return sendText(res, 413, 'too large', isHead);

        const type = MEDIA_TYPES[ext];
        const range = parseRange(req.headers.range, stat.size);
        if (range === 'invalid') {
          const body = 'range not satisfiable';
          res.writeHead(416, {
            'content-type': 'text/plain; charset=utf-8',
            'content-length': Buffer.byteLength(body),
            'content-range': `bytes */${stat.size}`,
            'accept-ranges': 'bytes'
          });
          return res.end(isHead ? undefined : body);
        }
        const start = range ? range.start : 0;
        const end = range ? range.end : stat.size - 1;
        const headers = {
          'content-type': type,
          'content-length': stat.size === 0 ? 0 : end - start + 1,
          'cache-control': 'private, max-age=300',
          'accept-ranges': 'bytes'
        };
        if (range) headers['content-range'] = `bytes ${start}-${end}/${stat.size}`;
        res.writeHead(range ? 206 : 200, headers);
        if (isHead || stat.size === 0) return res.end();

        // 流式返回 + 单段 Range：不再整张图读进内存，隧道/手机上可断点续传。
        // headers 已发后再出错只能断开连接，不能改状态码。
        const stream = fs.createReadStream(file, { start, end });
        stream.on('error', () => res.destroy());
        stream.pipe(res);
        return undefined;
      }

      if (pathname === '/journal/api/peek' && req.method === 'POST') {
        // 媒体类型必须恰好是 application/json（只允许 ; 后的参数，如 charset）。
        const contentType = String(req.headers['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase();
        if (contentType !== 'application/json') {
          return sendJson(res, 415, { error: 'content-type must be application/json' });
        }
        const site = req.headers['sec-fetch-site'];
        if (site && site !== 'same-origin' && site !== 'none') {
          return sendJson(res, 403, { error: 'cross-site request' });
        }
        const origin = req.headers.origin;
        if (origin) {
          // Origin 必须精确等于本请求的 scheme + host，不做「host 相同即可」的放宽。
          let originValue = '';
          try {
            originValue = new URL(String(origin)).origin;
          } catch {
            originValue = '';
          }
          if (!originValue || originValue !== expectedOrigin(req)) {
            return sendJson(res, 403, { error: 'cross-origin request' });
          }
        } else if (site !== 'same-origin' && site !== 'none') {
          // 没有 Origin 时只能靠 Sec-Fetch-Site 证明同源；两者都没有就拒绝。
          return sendJson(res, 403, { error: 'cross-site request' });
        }

        let body;
        try {
          body = JSON.parse(await readBody(req));
        } catch (error) {
          return sendJson(res, error.status ?? 400, { error: 'bad body' });
        }
        try {
          return sendJson(res, 200, recordPeek(dir, {
            date: body?.date,
            scope: body?.scope ?? 'all',
            source: 'web',
            timeZone
          }));
        } catch {
          return sendJson(res, 400, { error: 'bad date or scope' });
        }
      }

      if (pathname === '/journal/api/days' || pathname === '/journal/api/day') {
        return sendMethodNotAllowed(res, 'GET, HEAD');
      }
      if (pathname === '/journal/api/peek') {
        return sendMethodNotAllowed(res, 'POST');
      }
      return sendText(res, 404, 'not found', isHead);
    } catch {
      if (!res.headersSent) return sendText(res, 500, 'server error');
      return res.end();
    }
  };
}
