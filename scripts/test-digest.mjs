// 日记素材（digest）自检：读归档、scope 过滤、带 seq、预算裁剪、空天/缺配置。
// 运行：node scripts/test-digest.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readTranscriptDay, formatDigest, buildDigest } from '../lib/digest.js';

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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-digest-'));
const GROUP = 'group:100000001';
const PRIVATE = 'private:100000002';
const base = new Date(2026, 10, 1, 22, 0, 0).getTime();

function line(seq, sender, text, extra = {}) {
  return JSON.stringify({
    v: 1,
    day: '2026-11-01',
    ts: base + seq * 60000,
    at: new Date(base + seq * 60000).toISOString(),
    seq,
    messageId: `m${seq}`,
    sender,
    userId: String(10000 + seq),
    text,
    isSelf: false,
    scope: GROUP,
    ...extra
  });
}

try {
  fs.writeFileSync(
    path.join(dir, '2026-11-01.jsonl'),
    [
      line(1, '阿宁', '今天好累，不想动', { images: ['C:/photos/sunset.jpg'] }),
      line(2, '小克', '摸摸，早点睡', { images: ['C:/photos/cat.png'] }),
      line(3, '我', '[图片]', { isSelf: true, userId: '', images: [{ path: 'C:/photos/sunset.jpg' }] }),
      line(4, '阿宁', '私聊说晚安', { scope: PRIVATE }),
      '{bad json}'
    ].join('\n') + '\n',
    'utf8'
  );

  console.log('## 读归档');
  {
    const day = readTranscriptDay(dir, '2026-11-01');
    ok(day.length === 4, '坏行跳过，读回 4 条');
    ok(readTranscriptDay(dir, '2026-10-31').length === 0, '不存在的一天返回空');
  }

  console.log('\n## 格式化');
  {
    const messages = readTranscriptDay(dir, '2026-11-01').filter((m) => m.scope === GROUP);
    const entries = [{ date: '2026-10-31', text: '昨天我说想早点睡。' }];
    const d = formatDigest({ date: '2026-11-01', scope: GROUP, messages, entries });
    ok(d.stats.messages === 3, '统计消息数');
    ok(d.stats.participants === 3, '统计发言者（含我）');
    ok(d.text.includes('[1]') && d.text.includes('阿宁'), '带 seq 和名字');
    ok(d.text.includes('【你最近写的】') && d.text.includes('昨天我说想早点睡'), '带最近日记');
    ok(d.text.includes('journal_write') && d.text.includes('refs'), '带写作规则');
    ok(d.text.indexOf('[1]') < d.text.indexOf('[2]'), '按 seq 排序');
    ok(!d.text.includes('私聊说晚安'), '不串 scope');
    ok(d.photos.length === 2, '照片按 path 去重');
    ok(d.photos.find((p) => p.path.endsWith('sunset.jpg'))?.from === '阿宁', '照片带发送者');
    ok(d.text.includes('【当天可用的照片') && d.text.includes('sunset.jpg'), '文本里列出照片候选');
  }

  console.log('\n## 预算裁剪');
  {
    const messages = readTranscriptDay(dir, '2026-11-01').filter((m) => m.scope === GROUP);
    const one = formatDigest({ date: '2026-11-01', scope: GROUP, messages, maxMessages: 1 });
    ok(one.stats.included === 1 && one.text.includes('[3]'), 'maxMessages 只留最新一条');
    const tight = formatDigest({ date: '2026-11-01', scope: GROUP, messages, maxChars: 260 });
    ok(tight.text.length <= 900, 'maxChars 生效（允许规则本身超出一点）');
    ok(tight.stats.omitted > 0, '记录省略条数');
  }

  console.log('\n## 照片上限');
  {
    const many = Array.from({ length: 25 }, (_, i) => ({
      seq: i + 1,
      ts: base + i,
      sender: 'x',
      text: 'y',
      images: [`p${i}.png`]
    }));
    const d = formatDigest({ date: '2026-11-01', scope: GROUP, messages: many });
    ok(d.photos.length === 20, '照片最多 20 张');
  }

  console.log('\n## 构建（读文件）');
  {
    const d = buildDigest({ transcriptDir: dir, scope: GROUP, date: '2026-11-01', entries: [] });
    ok(!d.empty && d.text.includes('今天好累'), 'buildDigest 读出当天');
    ok(d.photos.length === 2, 'buildDigest 带照片候选');
    const empty = buildDigest({ transcriptDir: dir, scope: GROUP, date: '2026-10-30' });
    ok(empty.empty === true && typeof empty.hint === 'string', '没有消息时 empty=true + hint');
    ok(empty.photos.length === 0, '空天没有照片');
    let threw = false;
    try { buildDigest({ transcriptDir: '', scope: GROUP }); } catch { threw = true; }
    ok(threw, '未配置 transcriptDir 时抛错');
  }
  console.log('\n## date 校验（路径穿越防护）');
  {
    let error = null;
    try { readTranscriptDay(dir, '../../secret'); } catch (e) { error = e; }
    ok(error !== null && /date 必须是 YYYY-MM-DD/.test(error.message), 'readTranscriptDay 拒绝非法 date');

    error = null;
    try { buildDigest({ transcriptDir: dir, scope: GROUP, date: '../../secret' }); } catch (e) { error = e; }
    ok(error !== null && /date 必须是 YYYY-MM-DD/.test(error.message), 'buildDigest 拒绝非法 date');
    ok(!(error?.message ?? '').includes('../'), '错误信息不回显原始穿越输入');

    // 在 transcriptDir 外放一个真文件：旧实现能用 ../ 读到它。
    const outside = path.join(dir, '..', 'journal-secret-' + process.pid + '.jsonl');
    fs.writeFileSync(outside, JSON.stringify({ seq: 1, scope: GROUP, sender: '阿宁', text: 'SECRET_TOKEN', isSelf: false }) + '\n', 'utf8');
    let leaked = false;
    try {
      const trapped = buildDigest({ transcriptDir: dir, scope: GROUP, date: '../journal-secret-' + process.pid });
      leaked = typeof trapped.text === 'string' && trapped.text.includes('SECRET_TOKEN');
    } catch {
      // 预期：非法 date 抛错
    }
    fs.rmSync(outside, { force: true });
    ok(leaked === false, '无法用 ../ 读到 transcriptDir 外的同名 jsonl');
  }

  console.log('\n## scope 严格匹配');
  {
    fs.writeFileSync(path.join(dir, '2026-10-29.jsonl'), [
      JSON.stringify({ seq: 1, ts: base, scope: GROUP, sender: '阿宁', text: '群里的消息', isSelf: false }),
      JSON.stringify({ seq: 2, ts: base + 1, scope: PRIVATE, sender: '阿宁', text: '私聊的消息', isSelf: false }),
      JSON.stringify({ seq: 3, ts: base + 2, sender: '阿宁', text: '没写 scope 的消息', isSelf: false })
    ].join('\n') + '\n', 'utf8');
    const d = buildDigest({ transcriptDir: dir, scope: GROUP, date: '2026-10-29' });
    ok(d.stats.messages === 1, '只算严格匹配 scope 的消息');
    ok(d.stats.skippedNoScope === 1, 'stats 记录缺 scope 条数');
    ok(d.text.includes('群里的消息'), '本 scope 消息仍在');
    ok(!d.text.includes('私聊的消息'), '其它 scope 不串号');
    ok(!d.text.includes('没写 scope 的消息'), '缺 scope 的消息不再串进任意 scope');
    ok(d.text.includes('1 条缺 scope 已跳过'), 'text 里显式提示缺 scope 跳过');

    const direct = formatDigest({
      date: '2026-10-29',
      scope: GROUP,
      messages: [{ seq: 1, ts: base, sender: '阿宁', text: '只有一条', scope: GROUP }],
      skippedNoScope: 2
    });
    ok(direct.stats.skippedNoScope === 2 && direct.text.includes('2 条缺 scope 已跳过'), 'formatDigest 透传 skippedNoScope');

    fs.writeFileSync(path.join(dir, '2026-10-28.jsonl'), JSON.stringify({ seq: 1, ts: base, sender: '阿宁', text: '只有没 scope 的' }) + '\n', 'utf8');
    const empty = buildDigest({ transcriptDir: dir, scope: GROUP, date: '2026-10-28' });
    ok(empty.empty === true && empty.stats.skippedNoScope === 1, '只有缺 scope 消息时返回 empty 并统计出来');
    ok(empty.hint.includes('缺 scope 已跳过'), '空天 hint 里点出缺 scope');
  }

  console.log('\n## 不泄露 userId');
  {
    fs.writeFileSync(path.join(dir, '2026-10-27.jsonl'), [
      JSON.stringify({ seq: 1, ts: base, scope: GROUP, userId: '10001', text: '没写发送者的消息', images: ['C:/photos/a.jpg'] }),
      JSON.stringify({ seq: 2, ts: base + 1, scope: GROUP, userId: '10002', isSelf: true, text: '我自己的消息' })
    ].join('\n') + '\n', 'utf8');
    const anon = buildDigest({ transcriptDir: dir, scope: GROUP, date: '2026-10-27' });
    ok(anon.text.includes('没写发送者的消息'), '缺 sender 的消息仍能进素材');
    ok(!anon.text.includes('10001'), '缺 sender 时 digest 文本不包含 userId（可能是 QQ 号）');
    ok(anon.text.includes('未知'), '缺 sender 用「未知」占位');
    ok(anon.photos.length === 1 && anon.photos[0].from === '未知', '照片候选的 from 也不回退到 userId');
  }

  console.log('\n## emoji 截断');
  {
    const many = [{ seq: 1, ts: base, scope: GROUP, sender: '阿宁', text: '😀'.repeat(200), isSelf: false }];
    const d = formatDigest({ date: '2026-11-01', scope: GROUP, messages: many });
    ok((d.text.match(/😀/gu) ?? []).length === 200, 'clean 按 code point 截断，不拆 emoji');
    const zero = formatDigest({ date: '2026-11-01', scope: GROUP, messages: many, maxChars: 0 });
    ok(zero.stats.included === 0, 'maxChars=0 运行时兜底（不会无限循环）');
  }
  console.log('\n## 归档读取错误不再降级成空');
  {
    const badRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-digest-bad-'));
    try {
      fs.mkdirSync(path.join(badRoot, '2026-11-01.jsonl'));
      let error = null;
      try { readTranscriptDay(badRoot, '2026-11-01'); } catch (e) { error = e; }
      ok(error !== null, 'readTranscriptDay 对非 ENOENT 错误抛错');
      ok(/读取消息归档失败/.test(error?.message ?? ''), '错误信息说明是归档读取失败');
      let buildError = null;
      try { buildDigest({ transcriptDir: badRoot, scope: GROUP, date: '2026-11-01' }); } catch (e) { buildError = e; }
      ok(buildError !== null, 'buildDigest 不再把读错误吞成 empty=true');
      ok(readTranscriptDay(badRoot, '2026-01-01').length === 0, '缺失的天仍返回空（ENOENT 不算错误）');
    } finally {
      fs.rmSync(badRoot, { recursive: true, force: true });
    }
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
