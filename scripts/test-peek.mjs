// 偷看记录自检：计数、10 分钟去重、按天汇总、只读事实。
// 运行：node scripts/test-peek.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { peekPath, recordPeek, readPeekFacts } from '../lib/peek.js';

let pass = 0;
let fail = 0;
function ok(cond, name, extra = '') {
  if (cond) {
    pass += 1;
    console.log(`  ✅ ${name}`);
  } else {
    fail += 1;
    console.error(`  ❌ ${name}${extra ? ` — ${extra}` : ''}`);
  }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-peek-'));
const t0 = 1793592000000; // 2026-11-02 12:00 +08:00

try {
  console.log('## 记录与去重');
  {
    ok(recordPeek(dir, { date: '2026-11-02', now: t0 }).recorded === true, '第一次记录');
    ok(recordPeek(dir, { date: '2026-11-02', now: t0 + 599000 }).recorded === false, '9:59 内不重复记');
    ok(recordPeek(dir, { date: '2026-11-02', scope: 'group:100000001', now: t0 + 590000 }).recorded === false, '同一天换 scope 仍算同一页');
    ok(recordPeek(dir, { date: '2026-11-02', now: t0 + 601000 }).recorded === true, '10:01 后重新记');
    ok(recordPeek(dir, { date: '2026-11-01', now: t0 + 602000 }).recorded === true, '不同日期不互相去重');
  }

  console.log('\n## 只读事实');
  {
    const facts = readPeekFacts(dir, { now: t0 + 602000 });
    ok(facts.total === 3, '总数 3');
    ok(facts.today === 2, '今天（11-02）2 次');
    ok(facts.lastAt === t0 + 602000, 'lastAt 是最后一条');
    ok(facts.byDay.find((d) => d.date === '2026-11-02')?.count === 2, 'byDay 按天汇总');
  }
  console.log('\n## 去重取最大 ts');
  {
    const orderDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-peek-order-'));
    try {
      fs.appendFileSync(peekPath(orderDir), [
        JSON.stringify({ v: 1, ts: t0 + 500000, date: '2026-11-02', scope: 'all', source: 'web' }),
        JSON.stringify({ v: 1, ts: t0 + 100000, date: '2026-11-02', scope: 'all', source: 'web' })
      ].join('\n') + '\n', 'utf8');
      ok(recordPeek(orderDir, { date: '2026-11-02', now: t0 + 700000 }).recorded === false, '乱序文件里取最大 ts 去重');
    } finally {
      fs.rmSync(orderDir, { recursive: true, force: true });
    }

    const futureTsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-peek-future-ts-'));
    try {
      fs.appendFileSync(peekPath(futureTsDir), JSON.stringify({ v: 1, ts: t0 + 900000, date: '2026-11-02', scope: 'all', source: 'web' }) + '\n', 'utf8');
      ok(recordPeek(futureTsDir, { date: '2026-11-02', now: t0 + 700000 }).recorded === true, '未来 ts（负 delta）不参与去重');
    } finally {
      fs.rmSync(futureTsDir, { recursive: true, force: true });
    }
  }

  console.log('\n## 未来日期');
  {
    let error = null;
    try { recordPeek(dir, { date: '2026-11-03', now: t0 }); } catch (e) { error = e; }
    ok(error !== null && /未来/.test(error.message), '拒绝未来日期');

    error = null;
    try { recordPeek(dir, { date: '2026/11/02', now: t0 }); } catch (e) { error = e; }
    ok(error !== null && /YYYY-MM-DD/.test(error.message), '非法日期格式抛错');

    const todayDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-peek-today-'));
    try {
      ok(recordPeek(todayDir, { date: '2026-11-02', now: t0 }).recorded === true, 'date == 今天可以记录');
    } finally {
      fs.rmSync(todayDir, { recursive: true, force: true });
    }
  }

  console.log('\n## 时区');
  {
    const tzDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-peek-tz-'));
    try {
      // 2026-11-03 00:30 Asia/Shanghai == 2026-11-02 16:30 UTC
      const shanghaiNextDay = Date.UTC(2026, 10, 2, 16, 30);
      ok(recordPeek(tzDir, { date: '2026-11-03', now: shanghaiNextDay }).recorded === true, '上海时区已跨天，可记 11-03');
      const cn = readPeekFacts(tzDir, { now: shanghaiNextDay });
      ok(cn.today === 1, 'today 用默认上海时区（11-03）');
      const utc = readPeekFacts(tzDir, { now: shanghaiNextDay, timeZone: 'UTC' });
      ok(utc.today === 0, 'today 用配置的 UTC 时区（还是 11-02）');
      ok(utc.last7 === 0, 'last7 按配置时区封顶，未来日期不计入');
      ok(cn.last7 === 1, '上海 last7 计入 11-03');
    } finally {
      fs.rmSync(tzDir, { recursive: true, force: true });
    }
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
