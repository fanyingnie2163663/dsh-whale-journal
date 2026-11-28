// 日记存储自检：写入、上限、截断、读取、归档、搜索、折叠、清理。
// 运行：node scripts/test-store.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  assertTimeZone,
  dayKey,
  writeEntry,
  listEntries,
  loadEntries,
  archiveEntry,
  searchEntries,
  journalStats,
  pruneArchived,
  normalizeScope,
  resolveJournalDir
} from '../lib/store.js';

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
function throws(fn) {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-store-'));
const SCOPE = 'group:100000001';
const t = new Date(2026, 10, 2, 10, 0, 0).getTime();

try {
  console.log('## 基础');
  {
    ok(dayKey(t) === '2026-11-02', 'dayKey 按本地日期');
    ok(dayKey(t, 'UTC') === '2026-11-02', 'dayKey 支持时区参数');
    ok(normalizeScope(SCOPE) === SCOPE, 'scope 归一化');
    let threw = false;
    try { normalizeScope('bad scope!'); } catch { threw = true; }
    ok(threw, '非法 scope 抛错');
    ok(resolveJournalDir(dir) === path.resolve(dir), '显式目录');
  }

  console.log('\n## 写入');
  const first = writeEntry(dir, { text: '今天群里聊了比赛，我跟着起哄了两句。', scope: SCOPE, date: '2026-11-02', mood: '松弛', refs: [1, 2, 2] }, { now: t });
  ok(first.entry.id.startsWith('j_'), '生成 id');
  ok(first.entry.text.includes('比赛'), '正文保存');
  ok(first.entry.refs.length === 2, 'refs 去重');
  ok(first.remaining === 2, '剩余条数');

  {
    const truncated = writeEntry(dir, { text: 'x'.repeat(700), scope: SCOPE, date: '2026-11-02' }, { now: t + 1, maxChars: 10 });
    ok(truncated.entry.truncated === true && truncated.entry.text.length === 10, '超长截断并标 truncated');
  }

  console.log('\n## 上限');
  {
    writeEntry(dir, { text: '第二条', scope: SCOPE, date: '2026-11-02' }, { now: t + 2, maxEntriesPerDay: 3 });
    let threw = false;
    try {
      writeEntry(dir, { text: '第四条', scope: SCOPE, date: '2026-11-02' }, { now: t + 3, maxEntriesPerDay: 3 });
    } catch (e) {
      threw = /上限/.test(String(e.message));
    }
    ok(threw, '超过每日上限抛错');
    ok(listEntries(dir, { date: '2026-11-02' }).length === 3, '当天 3 条');
  }

  console.log('\n## 读取与过滤');
  {
    writeEntry(dir, { text: '私聊里他说了晚安。', scope: 'private:100000002', date: '2026-11-01' }, { now: t - 86400000 });
    ok(listEntries(dir, { scope: SCOPE }).length === 3, '按 scope 过滤');
    ok(listEntries(dir, { scope: 'private:100000002' }).length === 1, '私聊单独');
    ok(listEntries(dir, { date: '2026-11-01' }).length === 1, '按日期过滤');
    ok(listEntries(dir, { limit: 2 }).length === 2, 'limit 生效');
    ok(listEntries(dir, { scope: SCOPE })[0].date === '2026-11-02', '最新在前');
  }

  console.log('\n## 归档（软删除）');
  {
    const target = first.entry.id;
    const archived = archiveEntry(dir, target, { reason: '写重了', now: t + 10 });
    ok(archived.status === 'archived', '归档状态');
    ok(listEntries(dir, { scope: SCOPE }).length === 2, '默认读不到归档');
    ok(listEntries(dir, { scope: SCOPE, includeArchived: true }).length === 3, 'includeArchived 能读到');
    const folded = loadEntries(dir).filter((e) => e.id === target);
    ok(folded.length === 1 && folded[0].status === 'archived', '同 id 折叠成最新一条');
    let threw = false;
    try { archiveEntry(dir, 'missing'); } catch { threw = true; }
    ok(threw, '归档不存在的 id 抛错');
  }

  console.log('\n## 搜索与统计');
  {
    const hits = searchEntries(dir, '晚安');
    ok(hits.length === 1 && hits[0].score > 0, '关键词搜索');
    ok(searchEntries(dir, '晚安', { scope: 'private:100000002' }).length === 1, 'scope 过滤命中');
    ok(searchEntries(dir, '晚安', { scope: SCOPE }).length === 0, 'scope 过滤不串台');
    let threw = false;
    try { searchEntries(dir, '  '); } catch { threw = true; }
    ok(threw, '空 query 抛错');
    const stats = journalStats(dir);
    ok(stats.total === 4 && stats.active === 3, '统计 active/total');
    ok(stats.scopes[SCOPE] === 3, '按 scope 统计');
  }

  console.log('\n## 保留期清理');
  {
    const removed = pruneArchived(dir, { retentionDays: 1, now: t + 3 * 86400000 });
    ok(removed.removed === 1, '只清理归档且过期的');
    ok(loadEntries(dir).length === 3, '剩余条数正确');
  }

  console.log('\n## 参数校验');
  {
    for (const [name, input] of [
      ['空正文', { text: '  ', scope: SCOPE }],
      ['非法日期', { text: 'x', scope: SCOPE, date: '2026/11/02' }],
      ['日历上不存在', { text: 'x', scope: SCOPE, date: '2026-02-31' }],
      ['非法月份', { text: 'x', scope: SCOPE, date: '2026-13-01' }],
      ['非法 scope', { text: 'x', scope: '坏 scope' }]
    ]) {
      let threw = false;
      try { writeEntry(dir, input); } catch { threw = true; }
      ok(threw, `${name} 抛错`);
    }
  }

  console.log('\n## BOM 与读取错误');
  {
    const bomDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-bom-'));
    try {
      const rec = { v: 1, id: 'j_bom', date: '2026-11-02', scope: SCOPE, text: '记事本保存的日记', status: 'active', createdAt: 1 };
      fs.writeFileSync(path.join(bomDir, 'entries.jsonl'), '\uFEFF' + JSON.stringify(rec) + '\n', 'utf8');
      const loaded = loadEntries(bomDir);
      ok(loaded.length === 1 && loaded[0].id === 'j_bom', '剥掉行首 BOM 后整本日记可读');
      ok(loaded[0]?.text === '记事本保存的日记', 'BOM 后的第一行没有变成坏行');
    } finally {
      fs.rmSync(bomDir, { recursive: true, force: true });
    }

    const errDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-readerr-'));
    try {
      fs.mkdirSync(path.join(errDir, 'entries.jsonl'));
      let error = null;
      try { loadEntries(errDir); } catch (e) { error = e; }
      ok(error !== null, '非 ENOENT 读错误不再被吞掉');
      ok(/entries\.jsonl/.test(error?.message ?? ''), '错误里带上文件路径');
      ok(/EISDIR|EACCES|EPERM/.test(error?.message ?? ''), '错误里带上系统 code');
    } finally {
      fs.rmSync(errDir, { recursive: true, force: true });
    }

    const missingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-missing-'));
    try {
      ok(loadEntries(missingDir).length === 0, '还没有 entries.jsonl 时返回空（ENOENT 仍吞掉）');
    } finally {
      fs.rmSync(missingDir, { recursive: true, force: true });
    }
  }

  console.log('\n## 截断按 code point');
  {
    const emojiDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-emoji-'));
    try {
      const e1 = writeEntry(emojiDir, { text: '😀'.repeat(5), scope: 'global', date: '2026-11-02' }, { now: t, maxChars: 2 });
      ok([...e1.entry.text].length === 2, '按 code point 截断到 2 个 emoji');
      ok(e1.entry.text.length === 4, '2 个 emoji 是 4 个 UTF-16 单元');
      ok(e1.entry.truncated === true, 'emoji 截断标 truncated');
      ok(!/[\uD800-\uDBFF]$/.test(e1.entry.text), '截断结果没有孤立高代理');
      const e2 = writeEntry(emojiDir, { text: 'abc', scope: 'global', date: '2026-11-02' }, { now: t + 1, maxChars: 0 });
      ok(e2.entry.text === 'a' && e2.entry.truncated === true, 'maxChars=0 运行时兜底为 1');
    } finally {
      fs.rmSync(emojiDir, { recursive: true, force: true });
    }
  }

  console.log('\n## 每日上限运行时兜底');
  {
    const limitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-limit-'));
    try {
      writeEntry(limitDir, { text: '第一篇', scope: 'global', date: '2026-11-02' }, { now: t, maxEntriesPerDay: 0 });
      let error = null;
      try {
        writeEntry(limitDir, { text: '第二篇', scope: 'global', date: '2026-11-02' }, { now: t + 1, maxEntriesPerDay: 0 });
      } catch (e) {
        error = e;
      }
      ok(error !== null && /上限 1/.test(error.message), 'maxEntriesPerDay=0 兜底为 1（第二条抛错）');
    } finally {
      fs.rmSync(limitDir, { recursive: true, force: true });
    }
  }

  console.log('\n## 归档清理的保留与并发保护');
  {
    const pruneDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-prune-'));
    try {
      const day = 24 * 3600 * 1000;
      const rows = [
        { v: 1, id: 'j_old', date: '2025-11-01', scope: 'global', text: '一年前的归档', status: 'archived', createdAt: 1, updatedAt: t - 400 * day },
        { v: 1, id: 'j_new', date: '2026-11-02', scope: 'global', text: '刚归档的', status: 'archived', createdAt: 2, updatedAt: t - 2 * day },
        { v: 1, id: 'j_active', date: '2026-11-02', scope: 'global', text: '活跃的', status: 'active', createdAt: 3, updatedAt: t - 400 * day }
      ];
      fs.writeFileSync(path.join(pruneDir, 'entries.jsonl'), rows.map((row) => JSON.stringify(row)).join('\n') + '\n', 'utf8');
      const pruned = pruneArchived(pruneDir, { retentionDays: 365, now: t });
      ok(pruned.removed === 1 && pruned.skipped === false, '只清理过期归档');
      const left = loadEntries(pruneDir).map((e) => e.id).sort();
      ok(left.join(',') === 'j_active,j_new', '旧归档被清、新归档与活跃条目保留');
    } finally {
      fs.rmSync(pruneDir, { recursive: true, force: true });
    }

    const raceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-prune-race-'));
    const raceFile = path.join(raceDir, 'entries.jsonl');
    const oldRow = { v: 1, id: 'j_race_old', date: '2025-11-01', scope: 'global', text: '旧归档', status: 'archived', createdAt: 1, updatedAt: 1 };
    const keepRow = { v: 1, id: 'j_race_keep', date: '2026-11-02', scope: 'global', text: '活跃', status: 'active', createdAt: 2, updatedAt: 2 };
    fs.writeFileSync(raceFile, [oldRow, keepRow].map((row) => JSON.stringify(row)).join('\n') + '\n', 'utf8');
    const realRead = fs.readFileSync;
    const realAppend = fs.appendFileSync;
    let injected = false;
    let raceResult = null;
    try {
      // 模拟「本进程读完、rename 前别的进程追加了一条记录」。
      fs.readFileSync = function readWithRace(filePath, ...rest) {
        const data = realRead.call(this, filePath, ...rest);
        if (!injected && String(filePath) === raceFile) {
          injected = true;
          realAppend.call(this, raceFile, JSON.stringify({ v: 1, id: 'j_race_new', date: '2026-11-03', scope: 'global', text: '并发追加', status: 'active', createdAt: 3, updatedAt: 3 }) + '\n');
        }
        return data;
      };
      raceResult = pruneArchived(raceDir, { retentionDays: 7, now: Date.parse('2026-11-04T00:00:00Z') });
    } finally {
      fs.readFileSync = realRead;
    }
    ok(raceResult?.skipped === true && raceResult.removed === 0, '读后文件被追加时跳过清理（skipped:true）');
    const raceIds = loadEntries(raceDir).map((e) => e.id);
    ok(raceIds.includes('j_race_old'), '跳过清理后旧归档仍在（没有半截覆盖）');
    ok(raceIds.includes('j_race_new'), '并发追加的记录没有被 rename 覆盖');
    fs.rmSync(raceDir, { recursive: true, force: true });
  }

  console.log('\n## 画与照片字段');
  {
    const artDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-art-'));
    try {
      const withArt = writeEntry(artDir, {
        text: '今天画了晚霞。',
        scope: 'group:100000001',
        date: '2026-11-02',
        doodle: { svg: '<path d="M0 0 L10 10"/>', anchor: '晚霞', side: 'right' },
        photos: [{ file: 'media/2026-11-02/ab12cd34ef56.jpg', anchor: '晚霞', side: 'right', caption: '她发的' }]
      }, { now: Date.now(), maxEntriesPerDay: 3 });
      const back = loadEntries(artDir).find((e) => e.id === withArt.entry.id);
      ok(back?.doodle?.anchor === '晚霞' && back.doodle.side === 'right', 'doodle 往返');
      ok(
        back?.photos?.length === 1 && back.photos[0].file === 'media/2026-11-02/ab12cd34ef56.jpg',
        'photos 往返'
      );
      ok(
        throws(() => writeEntry(artDir, { text: 'x', scope: 'global', photos: [{ file: '../x.jpg' }] })),
        '非法 photo.file 抛错'
      );
      ok(
        throws(() => writeEntry(artDir, {
          text: 'x',
          scope: 'global',
          photos: Array(4).fill({ file: 'media/2026-11-02/ab12cd34ef56.jpg' })
        })),
        'photos 超过 3 张抛错'
      );
      ok(
        throws(() => writeEntry(artDir, {
          text: 'x',
          scope: 'global',
          date: '2026-11-03',
          doodle: { svg: '<script>alert(1)</script>', anchor: 'a' }
        })),
        'store 拒绝未净化 SVG'
      );
      const plain = writeEntry(artDir, { text: '没有画也没有照片。', scope: 'global', date: '2026-11-03' }, { now: Date.now(), maxEntriesPerDay: 3 });
      const plainBack = loadEntries(artDir).find((e) => e.id === plain.entry.id);
      ok(!('doodle' in plainBack) && !('photos' in plainBack), '没有画/照片时不写这两个字段');
    } finally {
      fs.rmSync(artDir, { recursive: true, force: true });
    }
  }
  console.log('\n## 时区校验');
  {
    ok(assertTimeZone('UTC') === 'UTC', '合法 IANA 时区通过');
    ok(throws(() => assertTimeZone('Mars/Olympus')), '非法时区抛错');
    ok(throws(() => assertTimeZone('')), '空时区抛错');
  }

  console.log('\n## 崩溃留下半行后仍能追加');
  {
    const halfDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-half-'));
    try {
      const good = { v: 1, id: 'j_before_crash', date: '2026-11-02', scope: SCOPE, text: '崩溃前写好的', status: 'active', createdAt: 1 };
      fs.writeFileSync(path.join(halfDir, 'entries.jsonl'), JSON.stringify(good) + '\n' + '{"v":1,"id":"j_half', 'utf8');
      const written = writeEntry(halfDir, { text: '崩溃后新写的一条。', scope: SCOPE, date: '2026-11-02' }, { now: t });
      const ids = loadEntries(halfDir).map((e) => e.id);
      ok(ids.includes('j_before_crash'), '半行前的完整记录仍可读');
      ok(ids.includes(written.entry.id), '半行后的新记录可读（追加前补了换行）');
      const rawAfter = fs.readFileSync(path.join(halfDir, 'entries.jsonl'), 'utf8');
      ok(rawAfter.includes('"j_half\n'), '半行被换行截断，没有和新记录拼在一起');
    } finally {
      fs.rmSync(halfDir, { recursive: true, force: true });
    }
  }

  console.log('\n## prune 与追加的锁');
  {
    const lockDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-lock-'));
    const lockFile = path.join(lockDir, 'entries.jsonl.lock');
    try {
      const day = 24 * 3600 * 1000;
      const seed = () => [
        { v: 1, id: 'j_lock_old', date: '2025-11-01', scope: 'global', text: '旧归档', status: 'archived', createdAt: 1, updatedAt: t - 400 * day },
        { v: 1, id: 'j_lock_keep', date: '2026-11-02', scope: 'global', text: '活跃', status: 'active', createdAt: 2, updatedAt: t }
      ].map((row) => JSON.stringify(row)).join('\n') + '\n';
      fs.writeFileSync(path.join(lockDir, 'entries.jsonl'), seed(), 'utf8');

      // 持锁进程崩溃留下的陈旧锁要能被清掉，否则之后的写入/清理会一直等锁超时。
      fs.writeFileSync(lockFile, '999999', 'utf8');
      const old = new Date(Date.now() - 60 * 1000);
      fs.utimesSync(lockFile, old, old);
      const stale = pruneArchived(lockDir, { retentionDays: 365, now: t });
      ok(stale.removed === 1 && stale.skipped === false, '陈旧锁被清掉后继续清理');
      ok(!fs.existsSync(lockFile), '清理结束后锁文件被释放');

      // rename 期间锁必须仍被持有：别的进程此刻追加只会等锁。
      fs.writeFileSync(path.join(lockDir, 'entries.jsonl'), seed(), 'utf8');
      const realRename = fs.renameSync;
      let renamedUnderLock = null;
      fs.renameSync = function renameWithLockCheck(from, to) {
        renamedUnderLock = fs.existsSync(lockFile) && fs.readFileSync(lockFile, 'utf8') === String(process.pid);
        return realRename.call(this, from, to);
      };
      try {
        pruneArchived(lockDir, { retentionDays: 365, now: t });
      } finally {
        fs.renameSync = realRename;
      }
      ok(renamedUnderLock === true, 'prune 写临时文件并 rename 时仍持有锁');
      ok(!fs.existsSync(lockFile), 'prune 结束后没有残留锁文件');

      // 追加同样在锁内：否则它会和 prune 的快照互相覆盖。
      const realAppend = fs.appendFileSync;
      let appendedUnderLock = null;
      fs.appendFileSync = function appendWithLockCheck(...args) {
        appendedUnderLock = fs.existsSync(lockFile) && fs.readFileSync(lockFile, 'utf8') === String(process.pid);
        return realAppend.apply(this, args);
      };
      try {
        writeEntry(lockDir, { text: '锁内追加。', scope: 'global', date: '2026-11-02' }, { now: t + 1 });
      } finally {
        fs.appendFileSync = realAppend;
      }
      ok(appendedUnderLock === true, 'appendRecord 在锁内追加');
      ok(!fs.existsSync(lockFile), 'appendRecord 结束后没有残留锁文件');

      // Windows 上锁文件刚被删除时 open('wx') 可能报 EPERM（delete-pending），要按竞争重试。
      const realOpen = fs.openSync;
      let epermInjected = false;
      fs.openSync = function openWithEperm(...args) {
        if (!epermInjected && String(args[0]).endsWith('.lock')) {
          epermInjected = true;
          const error = new Error('EPERM: operation not permitted');
          error.code = 'EPERM';
          throw error;
        }
        return realOpen.apply(this, args);
      };
      try {
        writeEntry(lockDir, { text: '锁竞争重试。', scope: 'global', date: '2026-11-03' }, { now: t + 2 });
      } finally {
        fs.openSync = realOpen;
      }
      ok(epermInjected, '模拟锁创建 EPERM 注入生效');
      ok(loadEntries(lockDir).some((e) => e.text === '锁竞争重试。'), '锁创建遇到 EPERM 时重试成功');
    } finally {
      fs.rmSync(lockDir, { recursive: true, force: true });
    }
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
