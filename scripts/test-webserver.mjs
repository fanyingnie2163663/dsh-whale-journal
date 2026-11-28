// /journal HTTP 处理器自检：页面、数据、媒体、peek、路径、来源、安全头与坏输入。
// 运行：node scripts/test-webserver.mjs
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeEntry } from '../lib/store.js';
import { createJournalHandler, isLoopbackAddress, isLoopbackHost } from '../lib/webserver.js';
import { navDates, JITTER_MAX_CHARS, PAGE_JITTER_BUDGET } from '../assets/journal.js';

let pass = 0;
let fail = 0;
function ok(cond, name, extra = '') {
  if (cond) {
    pass += 1;
    console.log('  ✅ ' + name);
  } else {
    fail += 1;
    console.error('  ❌ ' + name + (extra ? ' — ' + extra : ''));
  }
}

const repoAssets = fileURLToPath(new URL('../assets', import.meta.url));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-web-'));
fs.mkdirSync(path.join(dir, 'media', '2026-11-02'), { recursive: true });
fs.writeFileSync(path.join(dir, 'media', '2026-11-02', 'a.jpg'), Buffer.from([0xff, 0xd8, 0xff]));
fs.writeFileSync(path.join(dir, 'media', '2026-11-02', 'notes.txt'), 'not an image');

const outside = path.join(dir, 'outside');
fs.mkdirSync(outside, { recursive: true });
fs.writeFileSync(path.join(outside, 'secret.jpg'), 'secret');
let linked = false;
try {
  fs.symlinkSync(outside, path.join(dir, 'media', '2026-11-02', 'link'), 'junction');
  linked = true;
} catch {
  // 某些平台不允许建链接：跳过这一条
}

writeEntry(dir, { text: '今天画了晚霞。', scope: 'group:100000001', date: '2026-11-02' }, { now: 1 });
writeEntry(dir, {
  text: '给晚霞描了一笔。',
  scope: 'global',
  date: '2026-11-02',
  doodle: {
    svg: '<svg width="120" height="80" viewBox="0 0 120 80" xmlns="http://www.w3.org/2000/svg"><path d="M10 10 L20 20"/></svg>',
    anchor: '晚霞',
    side: 'right'
  }
}, { now: 2 });

const servers = [];
async function start(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return server.address().port;
}
const handler = createJournalHandler({ dir, assetsDir: repoAssets });
const port = await start(handler);
const base = 'http://127.0.0.1:' + port;
const pageUrl = base;
const url = (pathname) => base + pathname;

// 存储层报错的替身，用于验证「非日期错误 → 500」。
const brokenDir = { toString() { throw new Error('boom'); } };
const brokenPort = await start(createJournalHandler({ dir: brokenDir, assetsDir: repoAssets }));

function rawRequest(pathname, { method = 'GET', headers = {}, body, port: targetPort = port } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: targetPort, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

const jsonHeaders = { 'content-type': 'application/json' };
const sameOrigin = { ...jsonHeaders, origin: base, 'sec-fetch-site': 'same-origin' };

try {
  console.log('## 页面与资产');
  {
    const page = await fetch(pageUrl + '/journal');
    const html = await page.text();
    ok(page.status === 200 && html.includes('本子'), '页面 200 且返回 HTML');
    ok(html.includes('/journal/assets/journal.css') && html.includes('/journal/assets/journal.js'), '页面引用 css/js');
    ok(page.headers.get('cache-control') === 'no-store', 'HTML no-store');
    ok(page.headers.get('x-content-type-options') === 'nosniff', '全站 nosniff');
    ok(page.headers.get('referrer-policy') === 'no-referrer', 'Referrer-Policy: no-referrer');
    const csp = page.headers.get('content-security-policy') ?? '';
    ok(
      csp.includes("default-src 'none'") && csp.includes("script-src 'self'") && csp.includes("frame-ancestors 'none'"),
      'CSP：default-src none + script self + frame-ancestors none'
    );
    ok(csp.includes("style-src 'self'") && !csp.includes('unsafe-inline'), 'CSP 未放行内联样式');

    const css = await fetch(url('/journal/assets/journal.css'));
    ok(css.status === 200 && (css.headers.get('content-type') ?? '').includes('text/css'), 'CSS 资源');
    ok((css.headers.get('cache-control') ?? '').includes('no-cache'), 'CSS 不设长缓存（no-cache）');
    const js = await fetch(url('/journal/assets/journal.js'));
    ok(js.status === 200 && (js.headers.get('content-type') ?? '').includes('text/javascript'), 'JS 资源');
    ok((js.headers.get('cache-control') ?? '').includes('no-cache'), 'JS 不设长缓存（no-cache）');
    const policy = await fetch(url('/journal/assets/doodle-policy.js'));
    ok(policy.status === 200 && (policy.headers.get('content-type') ?? '').includes('text/javascript'), '共享 SVG 策略模块可访问');

    const font = await fetch(url('/journal/assets/journal-hand.woff2'));
    const fontBody = Buffer.from(await font.arrayBuffer());
    ok(font.status === 200 && font.headers.get('content-type') === 'font/woff2', '字体 200 + font/woff2');
    ok(fontBody.length > 1024 * 1024 && fontBody.length === Number(font.headers.get('content-length')), '字体按字节返回（>1MB）');
    ok((font.headers.get('cache-control') ?? '').includes('immutable'), '字体一年 immutable 缓存');

    ok((await fetch(url('/journal/assets/secret.txt'))).status === 404, '非白名单资产 404');
    const headPage = await rawRequest('/journal', { method: 'HEAD' });
    ok(headPage.status === 200 && headPage.body === '', 'HEAD 页面 200 且无 body');
    const postPage = await rawRequest('/journal', { method: 'POST' });
    ok(postPage.status === 405 && (postPage.headers.allow ?? '').includes('GET'), 'POST 页面 405 + Allow');
  }

  console.log('\n## 翻页方向');
  {
    // state.days 是日期倒序：prev（HTML 的「前一天」）必须指向更旧，next 指向更新。
    const days = [{ date: '2026-11-03' }, { date: '2026-11-02' }, { date: '2026-11-01' }];
    const middle = navDates(days, '2026-11-02');
    ok(middle.prev === '2026-11-01', 'prev 指向更旧的一天');
    ok(middle.next === '2026-11-03', 'next 指向更新的一天');
    ok(navDates(days, '2026-11-03').prev === '2026-11-02', '最新一天仍有 prev');
    ok(navDates(days, '2026-11-01').next === '2026-11-02', '最旧一天仍有 next');
    const edges = navDates([{ date: '2026-11-02' }], '2026-11-02');
    ok(edges.prev === '' && edges.next === '', '只有一天时两侧都禁用');
    const unknown = navDates(days, '2026-01-01');
    ok(unknown.prev === '' && unknown.next === '', '当前天不在列表里时两侧都禁用');
    const html = fs.readFileSync(path.join(repoAssets, 'journal.html'), 'utf8');
    ok(
      /id="prev"[^>]*aria-label="前一天"/.test(html) && /id="next"[^>]*aria-label="后一天"/.test(html),
      'HTML 箭头语义（前一天 / 后一天）与 navDates 一致'
    );
  }

  console.log('\n## 页面渲染预算');
  {
    ok(JITTER_MAX_CHARS > 0 && JITTER_MAX_CHARS <= 400, '单条逐字抖动有上限');
    ok(PAGE_JITTER_BUDGET >= JITTER_MAX_CHARS && PAGE_JITTER_BUDGET <= 5000, '整页逐字抖动有总预算');
  }

  console.log('\n## 数据接口');
  {
    const daysRaw = await rawRequest('/journal/api/days');
    ok(daysRaw.headers['x-content-type-options'] === 'nosniff', 'API 响应也带 nosniff');
    const days = JSON.parse(daysRaw.body);
    ok(days.days.length === 1 && days.days[0].date === '2026-11-02' && days.days[0].count === 2, 'days 汇总');
    const day = await (await fetch(url('/journal/api/day?date=2026-11-02'))).json();
    ok(day.entries.length === 2 && day.entries[0].text === '今天画了晚霞。', 'day 返回条目（按写入时间升序）');
    ok(day.entries[1]?.doodle?.svg === '<path d="M10 10 L20 20"/>', '外层 svg 包装在入库前被剥掉');
    ok((await fetch(url('/journal/api/day?date=2026-13-01'))).status === 400, '非法日期 400');
    ok((await fetch(url('/journal/api/day?date=bad'))).status === 400, '坏 date 400');
    ok((await fetch(url('/journal/nope'))).status === 404, '未知路径 404');
    const headDay = await rawRequest('/journal/api/day?date=2026-11-02', { method: 'HEAD' });
    ok(headDay.status === 200 && headDay.body === '', 'HEAD API 200 且无 body');
    const postDays = await rawRequest('/journal/api/days', { method: 'POST' });
    ok(postDays.status === 405 && postDays.headers.allow === 'GET, HEAD', 'POST API 405 + Allow');
    const getPeek = await rawRequest('/journal/api/peek', { method: 'GET' });
    ok(getPeek.status === 405 && getPeek.headers.allow === 'POST', 'GET peek 405 + Allow');
    // 存储异常不是客户端错误：内部错误必须是 500，坏日期仍是 400。
    const brokenDay = await rawRequest('/journal/api/day?date=2026-11-02', { port: brokenPort });
    ok(brokenDay.status === 500, '存储异常 → 500');
    const brokenBadDate = await rawRequest('/journal/api/day?date=bad', { port: brokenPort });
    ok(brokenBadDate.status === 400, '存储异常时坏 date 仍是 400');
  }

  console.log('\n## 媒体');
  {
    const okImg = await fetch(url('/journal/media/2026-11-02/a.jpg'));
    ok(okImg.status === 200 && okImg.headers.get('content-type') === 'image/jpeg', '媒体 200 + 类型');
    ok(okImg.headers.get('x-content-type-options') === 'nosniff', '媒体响应带 nosniff');
    const headImg = await rawRequest('/journal/media/2026-11-02/a.jpg', { method: 'HEAD' });
    ok(headImg.status === 200 && headImg.body === '', 'HEAD 媒体 200 且无 body');
    ok((await fetch(url('/journal/media/2026-11-02/missing.jpg'))).status === 404, '缺失媒体 404');
    ok((await fetch(url('/journal/media/2026-11-02/notes.txt'))).status === 404, '非图片扩展名 404');
    const postImg = await rawRequest('/journal/media/2026-11-02/a.jpg', { method: 'POST' });
    ok(postImg.status === 405 && (postImg.headers.allow ?? '').includes('GET'), 'POST 媒体 405 + Allow');
    const bad = await fetch(url('/journal/media/%2e%2e%2f%2e%2e%2fcredentials.yaml'));
    ok(bad.status === 404 || bad.status === 400, '媒体穿越被拒绝');
    ok((okImg.headers.get('accept-ranges') ?? '') === 'bytes', '媒体声明 accept-ranges');
    const ranged = await rawRequest('/journal/media/2026-11-02/a.jpg', { headers: { range: 'bytes=0-1' } });
    ok(
      ranged.status === 206 && ranged.headers['content-range'] === 'bytes 0-1/3' && ranged.body.length === 2,
      'Range 请求 206 + Content-Range + 只回请求区段'
    );
    const suffix = await rawRequest('/journal/media/2026-11-02/a.jpg', { headers: { range: 'bytes=-2' } });
    ok(suffix.status === 206 && suffix.body.length === 2, '后缀 Range 生效');
    const headRange = await rawRequest('/journal/media/2026-11-02/a.jpg', { method: 'HEAD', headers: { range: 'bytes=0-0' } });
    ok(headRange.status === 206 && headRange.body === '', 'HEAD + Range 只回头');
    const badRange = await rawRequest('/journal/media/2026-11-02/a.jpg', { headers: { range: 'bytes=99-100' } });
    ok(
      badRange.status === 416 && badRange.headers['content-range'] === 'bytes */3',
      '越界 Range 416 + bytes */size'
    );
    if (linked) {
      const viaLink = await fetch(url('/journal/media/2026-11-02/link/secret.jpg'));
      ok(viaLink.status === 404, 'junction 越界被拒绝');
    }
  }

  console.log('\n## 来源校验');
  {
    ok(
      isLoopbackAddress('127.0.0.1') && isLoopbackAddress('::1') && isLoopbackAddress('::ffff:127.0.0.1'),
      'loopback 网络地址识别'
    );
    ok(!isLoopbackAddress('10.0.0.1') && !isLoopbackAddress('127.0.0.2') && !isLoopbackAddress(''), '非 loopback 网络地址拒绝');
    ok(isLoopbackHost('127.0.0.1:3080') && isLoopbackHost('localhost') && isLoopbackHost('[::1]:3080'), 'loopback Host 识别');
    ok(
      !isLoopbackHost('[::1]evil.example') && !isLoopbackHost('evil.example') && !isLoopbackHost('127.0.0.1.evil.example'),
      'Host 精确匹配（URL 解析）'
    );
    const evilHost = await rawRequest('/journal/api/days', { headers: { host: 'evil.example' } });
    ok(evilHost.status === 403, '非 loopback Host 403');
    const bracketHost = await rawRequest('/journal/api/days', { headers: { host: '[::1]:' + port } });
    ok(bracketHost.status === 200, 'IPv6 bracket Host 正常');

    // 网络边界是 socket 对端，不是 Host：对端非 loopback 时伪造 loopback Host 也必须 403。
    const fakeRes = () => {
      const state = { status: 0, headers: {}, body: '', headersSent: false };
      return {
        state,
        setHeader(name, value) { state.headers[name] = value; },
        writeHead(status, headers = {}) { state.status = status; Object.assign(state.headers, headers); this.headersSent = true; return this; },
        end(body) { state.body += body === undefined ? '' : String(body); }
      };
    };
    const remoteRes = fakeRes();
    await handler({
      method: 'GET',
      url: '/journal/api/days',
      headers: { host: '127.0.0.1:' + port },
      socket: { remoteAddress: '10.1.2.3', encrypted: false }
    }, remoteRes);
    ok(remoteRes.state.status === 403, '非 loopback 对端 403（即使 Host 伪造）');
  }

  console.log('\n## peek');
  {
    const first = await rawRequest('/journal/api/peek', {
      method: 'POST',
      headers: sameOrigin,
      body: JSON.stringify({ date: '2026-11-02' })
    });
    ok(JSON.parse(first.body).recorded === true, '第一次记录');
    const second = await rawRequest('/journal/api/peek', {
      method: 'POST',
      headers: sameOrigin,
      body: JSON.stringify({ date: '2026-11-02' })
    });
    ok(JSON.parse(second.body).recorded === false, '10 分钟内去重');

    const noOrigin = await rawRequest('/journal/api/peek', {
      method: 'POST',
      headers: { ...jsonHeaders, 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ date: '2026-11-05' })
    });
    ok(noOrigin.status === 200, '缺 Origin + same-origin Sec-Fetch-Site 允许');

    const neither = await rawRequest('/journal/api/peek', {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ date: '2026-11-06' })
    });
    ok(neither.status === 403, '缺 Origin 且缺 Sec-Fetch-Site 403');

    const crossSite = await rawRequest('/journal/api/peek', {
      method: 'POST',
      headers: { ...jsonHeaders, origin: base, 'sec-fetch-site': 'cross-site' },
      body: JSON.stringify({ date: '2026-11-07' })
    });
    ok(crossSite.status === 403, 'Sec-Fetch-Site cross-site 403');

    const evilOrigin = await rawRequest('/journal/api/peek', {
      method: 'POST',
      headers: { ...jsonHeaders, origin: 'https://evil.example', 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ date: '2026-11-08' })
    });
    ok(evilOrigin.status === 403, '跨源 Origin 403');

    const wrongScheme = await rawRequest('/journal/api/peek', {
      method: 'POST',
      headers: { ...jsonHeaders, origin: 'https://127.0.0.1:' + port, 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ date: '2026-11-09' })
    });
    ok(wrongScheme.status === 403, 'scheme 不一致的 Origin 403');

    const charset = await rawRequest('/journal/api/peek', {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8', origin: base, 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ date: '2026-11-10' })
    });
    ok(charset.status === 200, 'application/json; charset=utf-8 允许');

    const jsonp = await rawRequest('/journal/api/peek', {
      method: 'POST',
      headers: { 'content-type': 'application/jsonp', origin: base, 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ date: '2026-11-11' })
    });
    ok(jsonp.status === 415, 'application/jsonp 415');

    const plain = await rawRequest('/journal/api/peek', {
      method: 'POST',
      headers: { 'content-type': 'text/plain', origin: base, 'sec-fetch-site': 'same-origin' },
      body: JSON.stringify({ date: '2026-11-12' })
    });
    ok(plain.status === 415, 'peek 要求 application/json');

    const badJson = await rawRequest('/journal/api/peek', { method: 'POST', headers: sameOrigin, body: '{' });
    ok(badJson.status === 400, '坏 JSON 400');
    const badDate = await rawRequest('/journal/api/peek', {
      method: 'POST',
      headers: sameOrigin,
      body: JSON.stringify({ date: 'x' })
    });
    ok(badDate.status === 400, '坏 date 400');
    const badScope = await rawRequest('/journal/api/peek', {
      method: 'POST',
      headers: sameOrigin,
      body: JSON.stringify({ date: '2026-11-13', scope: 'x'.repeat(200) })
    });
    ok(badScope.status === 400, '非法 scope 400');
    const huge = await rawRequest('/journal/api/peek', {
      method: 'POST',
      headers: sameOrigin,
      body: JSON.stringify({ date: '2026-11-14', pad: 'x'.repeat(9000) })
    });
    ok(huge.status === 413, '超大 body 413');
  }
  console.log('\n## peek 透传 handler 时区');
  {
    const tzDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-web-tz-'));
    try {
      const tzHandler = createJournalHandler({ dir: tzDir, assetsDir: repoAssets, timeZone: 'Pacific/Auckland' });
      const tzPort = await start(tzHandler);
      const tzBase = 'http://127.0.0.1:' + tzPort;
      const tzHeaders = { ...jsonHeaders, origin: tzBase, 'sec-fetch-site': 'same-origin' };
      const realNow = Date.now;
      // 2026-11-28T15:00:00Z = 上海 11-28 23:00 / 奥克兰 11-29 04:00：两地对「今天」不同。
      Date.now = () => Date.parse('2026-11-28T15:00:00Z');
      try {
        const auckland = await rawRequest('/journal/api/peek', {
          method: 'POST', headers: tzHeaders, body: JSON.stringify({ date: '2026-11-29' }), port: tzPort
        });
        ok(auckland.status === 200, '奥克兰时区下 11-29 是今天，peek 接受');
        const shanghai = await rawRequest('/journal/api/peek', {
          method: 'POST', headers: sameOrigin, body: JSON.stringify({ date: '2026-11-29' })
        });
        ok(shanghai.status === 400, '默认上海时区下 11-29 是未来日期，peek 拒绝');
      } finally {
        Date.now = realNow;
      }
    } finally {
      fs.rmSync(tzDir, { recursive: true, force: true });
    }
  }
} finally {
  for (const server of servers) {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log('\n结果：' + pass + ' 通过，' + fail + ' 失败');
process.exit(fail === 0 ? 0 : 1);
