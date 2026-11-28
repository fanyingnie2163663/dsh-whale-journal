// 写入编排自检：净化简笔画、导入照片、坏素材只丢弃不阻断正文。
// 运行：node scripts/test-write.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { writeJournal } from '../lib/write.js';
import { loadEntries } from '../lib/store.js';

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

/** 递归列出 media/ 下的文件，用来验证失败的写入没有留下孤儿照片。 */
function mediaFiles(root) {
  const mediaRoot = path.join(root, 'media');
  if (!fs.existsSync(mediaRoot)) return [];
  const out = [];
  const walk = (current) => {
    for (const name of fs.readdirSync(current)) {
      const target = path.join(current, name);
      if (fs.statSync(target).isDirectory()) walk(target);
      else out.push(target);
    }
  };
  walk(mediaRoot);
  return out;
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-write-'));
const cfg = { dir, timezone: 'Asia/Shanghai', maxEntryChars: 600, maxEntriesPerDay: 3 };

try {
  const src = path.join(dir, 'p.jpg');
  fs.writeFileSync(src, Buffer.from([0xff, 0xd8, 0xff, 0, 0]));

  const r1 = writeJournal(cfg, {
    text: '今天画了晚霞。',
    scope: 'group:100000001',
    date: '2026-11-02',
    doodle: { svg: '<path d="M0 0 L9 9"/>', anchor: '晚霞', side: 'right' },
    photos: [{ path: src, anchor: '晚霞', side: 'right', caption: '她发的' }]
  }, { now: 1793592000000 });
  ok(r1.entry?.doodle?.anchor === '晚霞', '写入成功并带 doodle');
  ok(
    /^media\/2026-11-02\/[a-f0-9]{12}\.jpg$/.test(r1.entry?.photos?.[0]?.file ?? ''),
    '照片被导入'
  );

  const r2 = writeJournal(cfg, {
    text: '第二篇。',
    scope: 'group:100000001',
    date: '2026-11-02',
    doodle: { svg: '<script>x</script>', anchor: '晚霞' }
  }, { now: 1793592010000 });
  ok(r2.entry && r2.dropped.doodle && !r2.entry.doodle, '坏 doodle 被丢弃但正文写入');

  const r3 = writeJournal(cfg, {
    text: '第三篇。',
    scope: 'group:100000001',
    date: '2026-11-02',
    photos: [{ path: path.join(dir, 'nope.jpg'), anchor: 'x' }]
  }, { now: 1793592020000 });
  ok(r3.entry && r3.dropped.photos.length === 1 && !r3.entry.photos, '坏照片被丢弃');
  console.log('\n## 预校验不留孤儿照片');
  {
    const badDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-write-precheck-'));
    const badCfg = { dir: badDir, timezone: 'Asia/Shanghai', maxEntryChars: 600, maxEntriesPerDay: 3 };
    try {
      const goodPhoto = path.join(badDir, 'good.jpg');
      fs.writeFileSync(goodPhoto, Buffer.from([0xff, 0xd8, 0xff, 0, 1]));
      const now = 1793592000000;
      const rejected = (args, pattern, name) => {
        let error = null;
        try { writeJournal(badCfg, args, { now }); } catch (e) { error = e; }
        ok(error !== null && pattern.test(error.message), name + '：抛错');
        ok(mediaFiles(badDir).length === 0, name + '：media/ 下没有新增照片');
      };
      rejected(
        { text: '   ', scope: 'group:100000001', date: '2026-11-02', photos: [{ path: goodPhoto, anchor: 'x' }] },
        /正文/,
        '坏正文 + 好照片'
      );
      rejected(
        { text: '正文', scope: 'bad scope!', date: '2026-11-02', photos: [{ path: goodPhoto, anchor: 'x' }] },
        /scope/,
        '坏 scope + 好照片'
      );
      rejected(
        { text: '正文', scope: 'group:100000001', date: '2026/11/02', photos: [{ path: goodPhoto, anchor: 'x' }] },
        /YYYY-MM-DD/,
        '坏日期 + 好照片'
      );

      for (let i = 0; i < 3; i += 1) {
        writeJournal(badCfg, { text: '第' + (i + 1) + '篇', scope: 'group:100000001', date: '2026-11-03' }, { now: now + i });
      }
      let limitError = null;
      try {
        writeJournal(badCfg, {
          text: '第四篇',
          scope: 'group:100000001',
          date: '2026-11-03',
          photos: [{ path: goodPhoto, anchor: 'x' }]
        }, { now: now + 10 });
      } catch (e) {
        limitError = e;
      }
      ok(limitError !== null && /上限 3/.test(limitError.message), '超当日上限 + 好照片：抛错');
      ok(mediaFiles(badDir).length === 0, '超当日上限：照片没有先被导入');
    } finally {
      fs.rmSync(badDir, { recursive: true, force: true });
    }
  }

  console.log('\n## 配额预检（>100 条）与落库失败回滚');
  {
    const bigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-write-bigquota-'));
    try {
      const rows = [];
      for (let i = 0; i < 250; i += 1) {
        rows.push(JSON.stringify({ v: 1, id: 'j_seed_' + i, date: '2026-11-05', scope: 'group:100000001', text: '种子 ' + i, status: 'active', createdAt: i, updatedAt: i }));
      }
      fs.writeFileSync(path.join(bigDir, 'entries.jsonl'), rows.join('\n') + '\n', 'utf8');
      const photo = path.join(bigDir, 'p.jpg');
      fs.writeFileSync(photo, Buffer.from([0xff, 0xd8, 0xff, 0, 2]));
      let error = null;
      try {
        writeJournal(
          { ...cfg, dir: bigDir, maxEntriesPerDay: 201 },
          { text: '超上限', scope: 'group:100000001', date: '2026-11-05', photos: [{ path: photo, anchor: 'x' }] },
          { now: 1793592000000 }
        );
      } catch (e) {
        error = e;
      }
      ok(error !== null && /上限 201/.test(error.message), 'maxEntriesPerDay>100 时预检仍能拦住');
      ok(mediaFiles(bigDir).length === 0, '配额预检失败不导入照片');
    } finally {
      fs.rmSync(bigDir, { recursive: true, force: true });
    }
  }

  {
    const ioDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-write-iofail-'));
    try {
      const photo = path.join(ioDir, 'p.jpg');
      fs.writeFileSync(photo, Buffer.from([0xff, 0xd8, 0xff, 0, 3]));
      const originalAppend = fs.appendFileSync;
      fs.appendFileSync = () => {
        const error = new Error('disk full');
        error.code = 'ENOSPC';
        throw error;
      };
      let error = null;
      try {
        writeJournal(
          { ...cfg, dir: ioDir },
          { text: '写不进去', scope: 'group:100000001', date: '2026-11-06', photos: [{ path: photo, anchor: 'x' }] },
          { now: 1793592000000 }
        );
      } catch (e) {
        error = e;
      } finally {
        fs.appendFileSync = originalAppend;
      }
      ok(error !== null && /disk full|ENOSPC/.test(error.message), '落库 IO 失败抛出原始错误');
      ok(mediaFiles(ioDir).length === 0, '落库 IO 失败回滚本次导入的照片');
    } finally {
      fs.rmSync(ioDir, { recursive: true, force: true });
    }
  }

  console.log('\n## 写入成功后的归档清理');
  {
    const pruneDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-write-prune-'));
    const pruneCfg = { dir: pruneDir, timezone: 'Asia/Shanghai', maxEntryChars: 600, maxEntriesPerDay: 3, retentionDays: 7 };
    try {
      const day = 24 * 3600 * 1000;
      const now = 1793592000000;
      const rows = [
        { v: 1, id: 'j_old_archived', date: '2026-01-01', scope: 'group:100000001', text: '很旧的归档', status: 'archived', createdAt: 1, updatedAt: now - 100 * day },
        { v: 1, id: 'j_fresh_archived', date: '2026-11-01', scope: 'group:100000001', text: '新归档', status: 'archived', createdAt: 2, updatedAt: now - 1 * day }
      ];
      fs.writeFileSync(path.join(pruneDir, 'entries.jsonl'), rows.map((row) => JSON.stringify(row)).join('\n') + '\n', 'utf8');

      const written = writeJournal(pruneCfg, { text: '清理触发后写的新日记。', scope: 'group:100000001', date: '2026-11-02' }, { now });
      const ids = loadEntries(pruneDir).map((e) => e.id);
      ok(ids.includes(written.entry.id), '写入成功');
      ok(!ids.includes('j_old_archived'), '旧归档被顺带清理');
      ok(ids.includes('j_fresh_archived'), '未过保留期的新归档保留');

      const partialCfg = { ...pruneCfg, retentionDays: undefined };
      const second = writeJournal(partialCfg, { text: '缺省 retentionDays 也能写。', scope: 'group:100000001', date: '2026-11-03' }, { now: now + 1000 });
      ok(Boolean(second.entry), 'retentionDays 缺省时写入正常（默认 365 天）');
    } finally {
      fs.rmSync(pruneDir, { recursive: true, force: true });
    }
  }
  console.log('\n## 坏照片元数据不留孤儿文件');
  {
    const metaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-write-meta-'));
    try {
      const photo = path.join(metaDir, 'p.jpg');
      fs.writeFileSync(photo, Buffer.from([0xff, 0xd8, 0xff, 0, 4]));
      const r = writeJournal(
        { ...cfg, dir: metaDir },
        { text: '坏照片锚点。', scope: 'group:100000001', date: '2026-11-07', photos: [{ path: photo, anchor: 'x', side: 'diagonal' }] },
        { now: 1793592000000 }
      );
      ok(r.entry && r.dropped.photos.length === 1, '非法 side 的照片被丢弃');
      ok(mediaFiles(metaDir).length === 0, '导入后校验失败的照片被回滚，不留孤儿');
    } finally {
      fs.rmSync(metaDir, { recursive: true, force: true });
    }
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
