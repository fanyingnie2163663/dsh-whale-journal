// 工具契约的静态守卫：规格对象从 lib/tool-specs.js 来（不依赖 @deepseek-ai/*），
// 结构化断言名字、必填参数、宽松 JSON 参数和描述关键句。
// 运行：node scripts/test-tool-contract.mjs
import fs from 'node:fs';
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

const TOOL_NAMES = [
  'journal_write',
  'journal_read',
  'journal_search',
  'journal_digest',
  'journal_audit',
  'journal_peek',
  'journal_archive'
];

const cfg = {
  dir: '',
  transcriptDir: '',
  timezone: 'Asia/Shanghai',
  maxEntryChars: 600,
  maxEntriesPerDay: 3,
  retentionDays: 365,
  scopes: []
};

const specs = buildToolSpecs(cfg);
const byName = new Map(specs.map((spec) => [spec.name, spec]));
const requiredOf = (name) =>
  Object.entries(byName.get(name).parameters ?? {})
    .filter(([, def]) => def?.required === true)
    .map(([key]) => key)
    .sort();
const desc = (name) => byName.get(name).description;

console.log('## 工具清单');
{
  ok(specs.length === 7, '共 7 个工具规格');
  ok(specs.every((spec) => typeof spec.name === 'string' && spec.name.startsWith('journal_')), '工具名都是 journal_*');
  for (const name of TOOL_NAMES) ok(byName.has(name), `${name} 已注册`);
}

console.log('\n## 通用字段');
{
  for (const [name, spec] of byName) {
    ok(typeof spec.description === 'string' && /[\u4e00-\u9fa5]/.test(spec.description), `${name} 有中文描述`);
    ok(
      spec.output && typeof spec.output.render === 'function' && spec.output.schema && typeof spec.output.schema === 'object',
      `${name} 有 output.schema/render`
    );
    ok(typeof spec.execute === 'function', `${name} 有 execute`);
    ok(typeof spec.isConcurrencySafe === 'function', `${name} 有 isConcurrencySafe`);
    ok(spec.parameters && typeof spec.parameters === 'object' && !Array.isArray(spec.parameters), `${name} parameters 是对象`);
  }
}

console.log('\n## 必填参数');
{
  const expected = new Map([
    ['journal_write', ['scope', 'text']],
    ['journal_read', []],
    ['journal_search', ['query']],
    ['journal_digest', ['scope']],
    ['journal_audit', []],
    ['journal_peek', []],
    ['journal_archive', ['id']]
  ]);
  for (const [name, want] of expected) {
    const got = requiredOf(name);
    ok(JSON.stringify(got) === JSON.stringify(want), `${name} 必填参数是 ${want.length ? want.join('/') : '无'}`, `实际 ${JSON.stringify(got)}`);
  }
}

console.log('\n## 宽松 JSON 参数（坏素材不阻断正文）');
{
  const params = byName.get('journal_write').parameters;
  ok(params.doodle?.type === 'json', 'doodle 是宽松 json（坏画不阻断正文）');
  ok(params.photos?.type === 'json', 'photos 是宽松 json（坏照片不阻断正文）');
  ok(!JSON.stringify(params).includes('"enum"'), 'side 不在工具层用 enum 拒绝');
}

console.log('\n## 描述关键句');
{
  ok(desc('journal_write').includes('日记') && desc('journal_write').includes('refs'), 'write 描述说明写日记与 refs');
  ok(desc('journal_read').includes('全局最新'), 'read 描述说明是全局最新 N 条');
  ok(desc('journal_read').includes('scope'), 'read 描述说明可按 scope 过滤');
  ok(desc('journal_read').includes('不要每轮都读'), 'read 描述保留「不要每轮都读」');
  ok(!desc('journal_read').includes('每个 scope 最新'), 'read 描述不再声称「每个 scope 最新」');
  ok(desc('journal_search').includes('关键词') && desc('journal_search').includes('不要全量读'), 'search 描述说明按关键词搜、不要全量读');
  ok(desc('journal_digest').includes('写日记素材') && desc('journal_digest').includes('empty=true'), 'digest 描述说明素材与 empty');
  ok(desc('journal_audit').includes('接地审计') && desc('journal_audit').includes('refs'), 'audit 描述说明接地审计与 refs');
  ok(desc('journal_peek').includes('只读事实') && desc('journal_peek').includes('不要写进日记'), 'peek 描述说明只读事实、不要写进日记');
  ok(desc('journal_archive').includes('软删除'), 'archive 描述说明软删除');
}

console.log('\n## index.js 结构（缺宿主 peer 依赖，只读源码做静态约束）');
{
  const src = fs.readFileSync(new URL('../lib/index.js', import.meta.url), 'utf8');
  ok(src.includes('buildToolSpecs(cfg)'), 'apply 用 buildToolSpecs(cfg) 生成规格');
  ok(/defineTool\(spec\)/.test(src), 'index.js 逐个 defineTool(spec) 注册');
  ok(!/name: 'journal_/.test(src), '7 个工具规格已移出 index.js');
  ok((src.match(/\.min\(1\)/g) ?? []).length === 3, '三个数值 Config 有 .min(1) 下限');
  ok(src.includes("'journal-web'"), 'webServer effect 带 label');
  ok(src.includes('assertTimeZone(cfg.timezone)'), 'apply 在加载期校验 timezone');
  ok(/createJournalHandler\(\{[^}]*timeZone/.test(src), 'web handler 透传配置时区');
}

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
