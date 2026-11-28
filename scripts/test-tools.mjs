// 工具层自检：直接 import lib/tool-specs.js（不经过 @deepseek-ai/*），用临时目录和
// 合成 transcript 跑 7 个工具的 execute + render。
// 运行：node scripts/test-tools.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildToolSpecs } from '../lib/tool-specs.js';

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

async function rejects(fn, pattern) {
  try {
    await fn();
    return false;
  } catch (error) {
    return pattern.test(String(error?.message ?? error));
  }
}

const TOOL_NAMES = [
  'journal_write',
  'journal_read',
  'journal_search',
  'journal_digest',
  'journal_audit',
  'journal_peek',
  'journal_archive'
];

const specMap = (cfg) => new Map(buildToolSpecs(cfg).map((spec) => [spec.name, spec]));
const requiredOf = (spec) =>
  Object.entries(spec.parameters ?? {})
    .filter(([, def]) => def?.required === true)
    .map(([key]) => key)
    .sort();
const textOf = (spec, args, value) => {
  const blocks = spec.output.render(args, value);
  return Array.isArray(blocks) ? blocks.map((block) => block.text ?? '').join('\n') : '';
};

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-tools-'));
const dir = path.join(root, 'journal');
const emptyDir = path.join(root, 'empty');
const whitelistDir = path.join(root, 'whitelist');
const transcriptDir = path.join(root, 'transcript');
for (const folder of [dir, emptyDir, whitelistDir, transcriptDir]) fs.mkdirSync(folder, { recursive: true });

const fixture = [
  { v: 1, day: '2026-11-02', ts: 1793534400000, seq: 1, sender: '阿宁', userId: '10001', text: '今天去看晚霞了', isSelf: false, scope: 'group:100000001' },
  { v: 1, day: '2026-11-02', ts: 1793534460000, seq: 2, sender: '我', userId: '10000', text: '我也看到了，很红', isSelf: true, scope: 'group:100000001' }
];
fs.writeFileSync(path.join(transcriptDir, '2026-11-02.jsonl'), fixture.map((m) => JSON.stringify(m)).join('\n') + '\n');

const baseCfg = {
  dir,
  transcriptDir,
  timezone: 'Asia/Shanghai',
  maxEntryChars: 600,
  maxEntriesPerDay: 3,
  retentionDays: 365,
  scopes: []
};

try {
  console.log('## 规格结构');
  const specs = buildToolSpecs(baseCfg);
  const byName = new Map(specs.map((spec) => [spec.name, spec]));
  ok(specs.length === 7, '共 7 个工具规格');
  for (const name of TOOL_NAMES) ok(byName.has(name), `${name} 存在`);
  for (const spec of specs) {
    ok(
      typeof spec.description === 'string' && spec.description.length > 10 && /[\u4e00-\u9fa5]/.test(spec.description),
      `${spec.name} 有中文描述`
    );
    ok(typeof spec.execute === 'function', `${spec.name} 有 execute`);
    ok(typeof spec.isConcurrencySafe === 'function', `${spec.name} 有 isConcurrencySafe`);
    ok(
      typeof spec.output?.render === 'function' && spec.output?.schema && typeof spec.output.schema === 'object',
      `${spec.name} 有 output.schema/render`
    );
  }

  const expectedRequired = new Map([
    ['journal_write', ['scope', 'text']],
    ['journal_read', []],
    ['journal_search', ['query']],
    ['journal_digest', ['scope']],
    ['journal_audit', []],
    ['journal_peek', []],
    ['journal_archive', ['id']]
  ]);
  for (const [name, expected] of expectedRequired) {
    ok(
      JSON.stringify(requiredOf(byName.get(name))) === JSON.stringify(expected),
      `${name} 必填参数是 ${expected.length ? expected.join('/') : '无'}`
    );
  }

  const writeParams = byName.get('journal_write').parameters;
  ok(writeParams.doodle?.type === 'json', 'doodle 是宽松 json（坏画不阻断正文）');
  ok(writeParams.photos?.type === 'json', 'photos 是宽松 json（坏照片不阻断正文）');
  ok(!JSON.stringify(writeParams).includes('"enum"'), 'side 不在工具层用 enum 拒绝');

  console.log('\n## 空库 read');
  const emptyRead = specMap({ ...baseCfg, dir: emptyDir }).get('journal_read');
  const emptyResult = await emptyRead.execute({});
  ok(emptyResult.count === 0 && Array.isArray(emptyResult.entries), '空库 read 返回 count=0');
  ok(textOf(emptyRead, {}, emptyResult) === '还没有日记。', '空库 read 文案是「还没有日记。」');

  console.log('\n## journal_write');
  const write = byName.get('journal_write');
  const w1 = await write.execute({
    text: '今天在楼下看见了晚霞，风很轻。',
    scope: 'group:100000001',
    date: '2026-11-02',
    mood: '安静',
    refs: [1]
  });
  ok(/^j_/.test(w1.id ?? ''), 'write 返回可归档 id');
  ok(w1.remaining === 2, 'write 返回当天剩余条数');
  ok(w1.charCount === w1.text.length, 'write 返回 charCount');
  ok(Array.isArray(w1.refs) && w1.refs.length === 1 && w1.refs[0] === 1, 'write 保存 refs');
  const w1Text = textOf(write, {}, w1);
  ok(w1Text.includes(w1.id), 'write render 暴露可归档 id');
  ok(w1Text.includes('今天在楼下看见了晚霞'), 'write render 展示正文');

  const w2 = await write.execute({
    text: '画了一只橘猫。',
    scope: 'group:100000001',
    date: '2026-11-02',
    doodle: { svg: '<path d="M0 0 L9 9"/>', anchor: '橘猫', side: 'right' }
  });
  ok(w2.doodle?.anchor === '橘猫' && String(w2.doodle?.svg).startsWith('<path'), 'write 保存净化后的 doodle');
  ok(!textOf(write, {}, w2).includes('<path'), 'write render 不返回 doodle SVG 原文');

  const w3 = await write.execute({
    text: '他说周末去爬山。',
    scope: 'group:100000001',
    date: '2026-11-02',
    refs: [999]
  });
  ok(/^j_/.test(w3.id ?? ''), 'write 写到当天上限（第 3 条）仍成功');

  console.log('\n## journal_read');
  const read = byName.get('journal_read');
  const readAll = await read.execute({});
  ok(readAll.count === 3, 'read 默认读出当天 3 条');
  const readText = textOf(read, {}, readAll);
  ok(readText.includes(w1.id) && readText.includes(w2.id) && readText.includes(w3.id), 'read render 每条都带 id');
  ok(!readText.includes('<path'), 'read render 不含 doodle SVG 原文');
  const readScoped = await read.execute({ scope: 'private:100000002' });
  ok(readScoped.count === 0, 'read 可按 scope 过滤');

  console.log('\n## journal_search');
  const search = byName.get('journal_search');
  const found = await search.execute({ query: '晚霞' });
  ok(found.count === 1 && found.entries[0].id === w1.id, 'search 命中关键词');
  const foundText = textOf(search, { query: '晚霞' }, found);
  ok(foundText.includes('命中') && foundText.includes(w1.id), 'search render 带命中次数与 id');
  const missing = await search.execute({ query: '没有这个词' });
  ok(missing.count === 0 && textOf(search, {}, missing) === '没搜到相关日记。', 'search 无命中文案');

  console.log('\n## journal_digest');
  const digest = byName.get('journal_digest');
  const digestHit = await digest.execute({ scope: 'group:100000001', date: '2026-11-02' });
  ok(digestHit.empty === false, 'digest 有消息时 empty=false');
  ok(digestHit.text.includes('[1]') && digestHit.text.includes('今天去看晚霞了'), 'digest 带 seq 与聊天正文');
  ok(digestHit.text.includes('【写日记的规则】'), 'digest 带写作规则');
  ok(textOf(digest, {}, digestHit).includes('[1]'), 'digest render 输出素材');
  const digestEmpty = await digest.execute({ scope: 'group:100000001', date: '2026-11-03' });
  ok(digestEmpty.empty === true, 'digest 无消息时 empty=true');
  ok(textOf(digest, {}, digestEmpty).includes('没有消息'), 'digest 无消息 render 用 hint');
  ok(
    await rejects(() => digest.execute({ scope: 'group:100000001', date: '2026/11/02' }), /date 必须是 YYYY-MM-DD/),
    'digest 拒绝非 YYYY-MM-DD'
  );
  ok(
    await rejects(() => digest.execute({ scope: 'group:100000001', date: '../../escape' }), /date 必须是 YYYY-MM-DD/),
    'digest 拒绝路径穿越 date'
  );

  console.log('\n## journal_audit');
  const audit = byName.get('journal_audit');
  const audited = await audit.execute({});
  ok(audited.summary.entries === 3, 'audit 统计到 3 条日记');
  const row1 = audited.rows.find((row) => row.id === w1.id);
  const row3 = audited.rows.find((row) => row.id === w3.id);
  ok(row1?.status === 'grounded', 'audit 把能回查的 refs 标成 grounded');
  ok(row3?.status === 'refs-unresolved', 'audit 把找不到的 refs 标成 refs-unresolved');
  const auditText = textOf(audit, {}, audited);
  ok(auditText.split('\n')[0].startsWith(`日记 ${audited.summary.entries} 条：`), 'audit render 首行是统计');
  ok(auditText.includes(w3.id), 'audit render 暴露问题条目的 id');
  ok(await rejects(() => audit.execute({ from: '2026-13-99' }), /from 必须是 YYYY-MM-DD/), 'audit 拒绝非法 from');
  ok(await rejects(() => audit.execute({ to: '2026-02-31' }), /to 必须是 YYYY-MM-DD/), 'audit 拒绝非法 to');
  const strictAudited = await audit.execute({ strictDate: true });
  ok(strictAudited.summary.strictDate === true, 'audit 透传 strictDate');

  console.log('\n## journal_peek');
  const peekTs = 1793592000000;
  fs.writeFileSync(
    path.join(dir, 'peek.jsonl'),
    JSON.stringify({ v: 1, ts: peekTs, date: '2026-11-02', scope: 'global', source: 'web' }) + '\n'
  );
  const peek = byName.get('journal_peek');
  const peekFacts = await peek.execute();
  ok(peekFacts.total === 1 && peekFacts.lastAt === peekTs, 'peek 读取次数与上次时间');
  ok(textOf(peek, {}, peekFacts).includes(new Date(peekTs).toISOString()), 'peek render 输出上次时间');

  console.log('\n## journal_archive');
  const archive = byName.get('journal_archive');
  const archived = await archive.execute({ id: w3.id, reason: '测试' });
  ok(archived.id === w3.id && archived.status === 'archived', 'archive 正常归档');
  ok(textOf(archive, { id: w3.id }, archived).includes(w3.id), 'archive render 含 id');
  ok(await rejects(() => archive.execute({ id: 'j_not_found' }), /找不到日记/), 'archive 不存在的 id 抛错');
  ok((await read.execute({})).count === 2, 'archive 后默认读不到该条');

  console.log('\n## scope 白名单');
  const whitelistCfg = { ...baseCfg, dir: whitelistDir, transcriptDir: '' };
  const plain = specMap(whitelistCfg);
  await plain.get('journal_write').execute({ text: '群里的晚霞很好看。', scope: 'group:100000001', date: '2026-11-02' });
  await plain.get('journal_write').execute({ text: '私聊说晚安，晚霞也好看。', scope: 'private:100000002', date: '2026-11-02' });
  const scoped = specMap({ ...whitelistCfg, scopes: ['group:100000001'] });
  const scopedRead = await scoped.get('journal_read').execute({});
  ok(
    scopedRead.count === 1 && scopedRead.entries[0].scope === 'group:100000001',
    'read 未传 scope 时只返回白名单内条目'
  );
  ok((await scoped.get('journal_search').execute({ query: '晚安' })).count === 0, 'search 未传 scope 时过滤白名单外条目');
  ok((await scoped.get('journal_audit').execute({})).summary.entries === 1, 'audit 未传 scope 时只审计白名单内条目');
  const bothScopes = specMap({ ...whitelistCfg, scopes: ['group:100000001', 'private:100000002'] });
  ok((await bothScopes.get('journal_read').execute({})).count === 2, 'read 白名单含多个 scope 时合并返回');
  ok((await bothScopes.get('journal_read').execute({ limit: 1 })).count === 1, 'read 白名单合并后再按 limit 截断');
  ok((await bothScopes.get('journal_search').execute({ query: '晚霞' })).count === 2, 'search 白名单含多个 scope 时合并返回');
  ok(
    await rejects(() => scoped.get('journal_read').execute({ scope: 'private:100000002' }), /不在白名单里/),
    'read 显式 scope 白名单外抛错'
  );
  ok(
    await rejects(() => scoped.get('journal_search').execute({ query: '晚安', scope: 'private:100000002' }), /不在白名单里/),
    'search 显式 scope 白名单外抛错'
  );
  ok(
    await rejects(() => scoped.get('journal_audit').execute({ scope: 'private:100000002' }), /不在白名单里/),
    'audit 显式 scope 白名单外抛错'
  );
  ok(
    await rejects(() => scoped.get('journal_digest').execute({ scope: 'private:100000002', date: '2026-11-02' }), /不在白名单里/),
    'digest scope 白名单外抛错'
  );
  ok(
    await rejects(() => scoped.get('journal_write').execute({ text: '越权写。', scope: 'private:100000002', date: '2026-11-02' }), /不在白名单里/),
    'write scope 白名单外抛错'
  );

  console.log('\n## archive 也要过 scope 白名单');
  {
    const privateEntry = (await plain.get('journal_read').execute({ scope: 'private:100000002' })).entries[0];
    const groupEntry = (await plain.get('journal_read').execute({ scope: 'group:100000001' })).entries[0];
    ok(Boolean(privateEntry?.id && groupEntry?.id), '拿到白名单内外的条目 id');
    ok(
      await rejects(() => scoped.get('journal_archive').execute({ id: privateEntry.id }), /不在白名单里/),
      'archive 白名单外条目被拒'
    );
    const archivedGroup = await scoped.get('journal_archive').execute({ id: groupEntry.id });
    ok(archivedGroup?.status === 'archived', 'archive 白名单内条目正常归档');
  }

  console.log('\n## 依赖边界');
  const source = fs.readFileSync(new URL('../lib/tool-specs.js', import.meta.url), 'utf8');
  ok(!/from\s+['"]@deepseek-ai/.test(source), 'tool-specs.js 不 import @deepseek-ai/*（测试可脱离宿主运行）');
  ok(!source.includes('ctx.tools'), 'tool-specs.js 不直接依赖宿主 ctx');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
