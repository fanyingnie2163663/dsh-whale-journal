// 日记接地审计自检：refs 解析、无 refs、失效 refs、重复、数字 token、归档排除。
// 运行：node scripts/test-audit.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { auditEntries, buildSeqIndex, readTranscriptRange, listTranscriptDays } from '../lib/audit.js';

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

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-audit-'));
const GROUP = 'group:100000001';
const PRIVATE = 'private:100000002';

function msg(seq, scope, text, sender = '阿宁') {
  return { v: 1, day: '2026-11-01', ts: 1000 + seq, seq, sender, text, scope, isSelf: false };
}

const entries = [
  { id: 'e1', date: '2026-11-01', scope: GROUP, text: '今天群里聊比赛，他说明天还来。伤害 100000 那波笑死。', refs: [1, 2], status: 'active' },
  { id: 'e2', date: '2026-11-01', scope: GROUP, text: '他说要早睡。', refs: [99], status: 'active' },
  { id: 'e3', date: '2026-11-01', scope: GROUP, text: '今天没什么特别的。', refs: [], status: 'active' },
  { id: 'e4', date: '2026-11-01', scope: GROUP, text: '今天群里聊比赛，他说明天还来。伤害 100000 那波笑死。', refs: [3], status: 'active' },
  { id: 'e5', date: '2026-11-01', scope: GROUP, text: '归档的旧日记。', refs: [1], status: 'archived' },
  { id: 'e6', date: '2026-11-01', scope: PRIVATE, text: '私聊里他说了晚安。', refs: [1], status: 'active' }
];

try {
  fs.writeFileSync(
    path.join(dir, '2026-11-01.jsonl'),
    [
      msg(1, GROUP, '明天还来'),
      msg(2, GROUP, '那波伤害 100000 真离谱'),
      msg(3, GROUP, '晚安'),
      msg(1, PRIVATE, '晚安')
    ].map((m) => JSON.stringify(m)).join('\n') + '\n',
    'utf8'
  );

  console.log('## 索引与范围');
  {
    const messages = readTranscriptRange(dir, '2026-11-01', '2026-11-01');
    ok(messages.length === 4, '读出 4 条');
    ok(listTranscriptDays(dir).length === 1, '列出一天');
    const index = buildSeqIndex(messages);
    ok(index.get(GROUP)?.get(2)?.text.includes('100000'), '按 scope 建 seq 索引');
    ok(index.get(PRIVATE)?.has(1), '私聊 seq 独立');
  }

  console.log('\n## 审计');
  {
    const r = auditEntries(entries, { transcriptDir: dir });
    ok(r.summary.entries === 5, '归档条目被排除');
    ok(r.summary.grounded === 3, '有据 3 条（e1/e4/e6）');
    ok(r.summary.noRefs === 1, '无 refs 1 条（e3）');
    ok(r.summary.refsUnresolved === 1, 'refs 失效 1 条（e2）');
    ok(r.summary.refsTotal === 5 && r.summary.refsResolved === 4, 'refs 解析统计');
    ok(r.summary.duplicatePairs === 1, '重复 1 对');
    const e1 = r.rows.find((x) => x.id === 'e1');
    ok(e1.status === 'grounded' && e1.missing.length === 0, 'e1 grounded');
    ok(e1.numeric.includes('100000'), '记录数字 token');
    const e2 = r.rows.find((x) => x.id === 'e2');
    ok(e2.status === 'refs-unresolved' && e2.missing[0] === 99, '失效 refs 记下缺失 seq');
    const e3 = r.rows.find((x) => x.id === 'e3');
    ok(e3.status === 'no-refs', '无 refs 状态');
  }

  console.log('\n## 无归档时');
  {
    const r = auditEntries(entries, { transcriptDir: '' });
    ok(r.summary.hasTranscript === false, '标记没有 transcript');
    ok(r.summary.grounded === 0, '没有归档时不算有据');
    ok(r.summary.refsUnresolved === 4, '有 refs 的全部失效');
  }

  console.log('\n## 过滤');
  {
    const r = auditEntries(entries, { transcriptDir: dir, scope: PRIVATE });
    ok(r.summary.entries === 1 && r.rows[0].id === 'e6', '按 scope 过滤');
    const r2 = auditEntries(entries, { transcriptDir: dir, from: '2026-11-02' });
    ok(r2.summary.entries === 0, '按日期过滤');
  }
  console.log('\n## 数字 token 5–12 位');
  {
    const r = auditEntries([
      { id: 'n1', date: '2026-11-01', scope: GROUP, text: '四位 1234，五位 54321，十二位 123456789012，十三位 1234567890123。', refs: [], status: 'active' }
    ], { transcriptDir: '' });
    const numeric = r.rows[0].numeric;
    ok(numeric.length === 2, '只记录 5–12 位数字 token');
    ok(numeric.includes('54321') && numeric.includes('123456789012'), '5 位与 12 位都被记下');
    ok(!numeric.includes('1234'), '4 位数字不记入');
    ok(numeric.every((x) => x.length <= 12), '13 位长数字不会被截成 12 位记录');
  }

  console.log('\n## 3-gram 重复');
  {
    const tricky = auditEntries([
      { id: 'g1', date: '2026-11-01', scope: GROUP, text: 'abcabc', refs: [], status: 'active' },
      { id: 'g2', date: '2026-11-01', scope: GROUP, text: 'abca', refs: [], status: 'active' }
    ], { transcriptDir: '' });
    ok(tricky.summary.duplicatePairs === 0, 'bigram 会误报的一对按 3-gram 不算重复');

    const same = auditEntries([
      { id: 'h1', date: '2026-11-01', scope: GROUP, text: '今天天气真的很好', refs: [], status: 'active' },
      { id: 'h2', date: '2026-11-01', scope: GROUP, text: '今天天气真的很好', refs: [], status: 'active' }
    ], { transcriptDir: '' });
    ok(same.summary.duplicatePairs === 1 && same.duplicates[0]?.similarity === 1, '3-gram 仍能抓到完全重复');
  }

  console.log('\n## 重复明细上限');
  {
    const many = Array.from({ length: 21 }, (_, i) => ({
      id: 'cap' + i, date: '2026-11-01', scope: GROUP, text: '今天天气真的很好', refs: [], status: 'active'
    }));
    const r = auditEntries(many, { transcriptDir: '' });
    ok(r.summary.duplicatePairs === 210, 'summary.duplicatePairs 保留总数 210');
    ok(r.duplicates.length === 200, 'duplicates 明细最多 200 对');
    ok(r.summary.duplicatesTruncated === true, '明细被截断时标记 duplicatesTruncated');
    const few = auditEntries(many.slice(0, 2), { transcriptDir: '' });
    ok(few.duplicates.length === 1 && few.summary.duplicatesTruncated === false, '未超上限时不标记截断');
  }

  console.log('\n## 重复检测性能（gram 预计算）');
  {
    const big = Array.from({ length: 800 }, (_, i) => ({
      id: 'perf' + i,
      date: '2026-11-01',
      scope: GROUP,
      text: ('今天天气不错我们出去走走' + (i % 7)).repeat(40),
      refs: [],
      status: 'active'
    }));
    const started = performance.now();
    const r = auditEntries(big, { transcriptDir: '' });
    const elapsed = performance.now() - started;
    // 每对重建 gram 的旧实现约 9s；这里只留 1500ms 余量（本机约 70ms）。
    ok(elapsed < 1500, '800 条审计耗时 ' + Math.round(elapsed) + 'ms < 1500ms（防每对重建 gram 的回归）');
    ok(r.summary.duplicatePairs > 0, '大数据集仍能算出重复');
  }
  console.log('\n## 归档目录读取错误不再静默');
  {
    const badRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-audit-bad-'));
    try {
      const asFile = path.join(badRoot, 'not-a-dir');
      fs.writeFileSync(asFile, 'x', 'utf8');
      let listError = null;
      try { listTranscriptDays(asFile); } catch (e) { listError = e; }
      ok(listError !== null, 'listTranscriptDays 对非 ENOENT 错误抛错');
      ok(/读取消息归档目录失败/.test(listError?.message ?? ''), '错误信息说明是归档目录读取失败');
      let auditError = null;
      try { auditEntries(entries, { transcriptDir: asFile }); } catch (e) { auditError = e; }
      ok(auditError !== null, 'auditEntries 不再把读错误降级成 refs 全失效');
      ok(listTranscriptDays(path.join(badRoot, 'missing')).length === 0, '目录不存在仍返回空（ENOENT 不算错误）');
    } finally {
      fs.rmSync(badRoot, { recursive: true, force: true });
    }
  }
  console.log('\n## 跨天引用与 strictDate');
  {
    const secondDay = { ...msg(10, GROUP, '第二天的消息'), day: '2026-11-02' };
    fs.writeFileSync(path.join(dir, '2026-11-02.jsonl'), JSON.stringify(secondDay) + '\n', 'utf8');
    const crossDay = [{ id: 'x1', date: '2026-11-02', scope: GROUP, text: '引用了前一天。', refs: [1], status: 'active' }];
    const loose = auditEntries(crossDay, { transcriptDir: dir });
    ok(loose.rows[0].status === 'grounded', '默认允许跨天回查');
    ok(JSON.stringify(loose.rows[0].resolvedDays) === '["2026-11-01"]', '行里给出 refs 命中的日期');
    const strict = auditEntries(crossDay, { transcriptDir: dir, strictDate: true });
    ok(strict.rows[0].status === 'refs-unresolved', 'strictDate 下跨天引用判失效');
    ok(strict.summary.strictDate === true, 'summary 标出 strictDate 模式');
    const sameDay = auditEntries(
      [{ id: 'x2', date: '2026-11-02', scope: GROUP, text: '引用当天。', refs: [10], status: 'active' }],
      { transcriptDir: dir, strictDate: true }
    );
    ok(sameDay.rows[0].status === 'grounded', 'strictDate 下当天引用正常');
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
