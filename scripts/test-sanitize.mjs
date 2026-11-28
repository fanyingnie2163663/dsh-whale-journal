// 简笔画 SVG 自检：白名单、脚本/事件/href/style/url 拒绝、长度与元数据校验。
// 运行：node scripts/test-sanitize.mjs
import fs from 'node:fs';
import { sanitizeDoodle } from '../lib/sanitize.js';
import { ALLOWED_TAGS } from '../assets/doodle-policy.js';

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

console.log('## 合法输入');
{
  const good = sanitizeDoodle({ svg: '<path d="M10 10 L20 20"/>', anchor: '晚霞', side: 'right' });
  ok(good.ok === true && good.value.side === 'right', '合法 SVG 通过');
  ok(
    sanitizeDoodle({ svg: '<circle cx="10" cy="10" r="4" transform="rotate(10)"/>', anchor: 'a' }).ok === true,
    '允许 circle + transform'
  );
  ok(
    sanitizeDoodle({ svg: '<path d="M+10 +10 L20 20"/>', anchor: 'a' }).ok === true,
    '路径数据允许前导 +'
  );
  ok(
    sanitizeDoodle({ svg: '<circle cx="+10" cy="10" r="+4" transform="translate(+10 -5) rotate(+3)"/>', anchor: 'a' }).ok === true,
    '数字属性 / transform 允许前导 +'
  );
}

console.log('\n## 拒绝危险内容');
{
  ok(sanitizeDoodle({ svg: '<script>alert(1)</script>', anchor: 'a' }).ok === false, '拒绝 script');
  ok(sanitizeDoodle({ svg: '<path d="M0 0" onclick="x()"/>', anchor: 'a' }).ok === false, '拒绝事件属性');
  ok(sanitizeDoodle({ svg: '<path d="M0 0" href="javascript:1"/>', anchor: 'a' }).ok === false, '拒绝 href');
  ok(sanitizeDoodle({ svg: '<path d="M0 0" style="x"/>', anchor: 'a' }).ok === false, '拒绝 style');
  ok(
    sanitizeDoodle({ svg: '<circle cx="1" cy="1" r="1" fill="url(#x)"/>', anchor: 'a' }).ok === false,
    '拒绝 url() 填充'
  );
  ok(sanitizeDoodle({ svg: '<rect width="1" height="1"/>', anchor: 'a' }).ok === false, '拒绝未知标签');
  ok(sanitizeDoodle({ svg: '<path d="M0 0" d="M1 1"/>', anchor: 'a' }).ok === false, '拒绝重复属性');
}

console.log('\n## 外层 svg 包装');
{
  const inner = '<circle cx="10" cy="10" r="4"/>';
  const wrapped = sanitizeDoodle({
    svg: '<svg width="120" height="80" viewBox="0 0 120 80" xmlns="http://www.w3.org/2000/svg">' + inner + '</svg>',
    anchor: 'a'
  });
  ok(wrapped.ok === true && wrapped.value.svg === inner, '标准外层 svg 被剥掉');
  ok(
    sanitizeDoodle({ svg: '<SVG width="120" height="80">' + inner + '</SVG>', anchor: 'a' }).ok === true,
    '大写外层 svg 通过'
  );
  ok(
    sanitizeDoodle({ svg: '<svg fill="none">' + inner + '</svg>', anchor: 'a' }).ok === false,
    '拒绝外层非标准属性'
  );
  ok(
    sanitizeDoodle({ svg: '<svg viewBox="0 0 120">' + inner + '</svg>', anchor: 'a' }).ok === false,
    '拒绝非法 viewBox'
  );
  ok(
    sanitizeDoodle({ svg: '<svg xmlns="https://evil.example">' + inner + '</svg>', anchor: 'a' }).ok === false,
    '拒绝非标准 xmlns'
  );
  ok(
    sanitizeDoodle({ svg: '<svg><svg>' + inner + '</svg></svg>', anchor: 'a' }).ok === false,
    '拒绝嵌套 svg'
  );
  ok(
    sanitizeDoodle({ svg: '<svg width="120">' + inner, anchor: 'a' }).ok === false,
    '拒绝未闭合的外层 svg'
  );
}

console.log('\n## 边界');
{
  ok(
    sanitizeDoodle({ svg: '<path d="' + 'M0 0 '.repeat(1600) + '"/>', anchor: 'a' }).ok === false,
    '拒绝超长'
  );
  ok(sanitizeDoodle({ svg: '<path d="M0 0"/>', anchor: '' }).ok === false, '拒绝空 anchor');
  ok(sanitizeDoodle({ svg: '<path d="M0 0"/>', anchor: 'a', side: 'top' }).ok === false, '拒绝坏 side');
}

console.log('\n## 命名色与共享策略');
{
  ok(
    sanitizeDoodle({ svg: '<path d="M0 0" stroke="red"/>', anchor: 'a' }).ok === true,
    '接受常见命名色（stroke="red"）'
  );
  ok(
    sanitizeDoodle({ svg: '<circle cx="1" cy="1" r="1" fill="PaleGreen"/>', anchor: 'a' }).ok === true,
    '命名色大小写不敏感'
  );
  ok(
    sanitizeDoodle({ svg: '<path d="M0 0" fill="rgb(0,0,0)"/>', anchor: 'a' }).ok === false,
    '仍拒绝函数式颜色 rgb()'
  );
  ok(
    sanitizeDoodle({ svg: '<path d="M0 0" fill="var(--x)"/>', anchor: 'a' }).ok === false,
    '仍拒绝 var()'
  );
  ok(ALLOWED_TAGS.has('path') && ALLOWED_TAGS.size === 6, '白名单来自共享策略模块');
  const journalSrc = fs.readFileSync(new URL('../assets/journal.js', import.meta.url), 'utf8');
  ok(!journalSrc.includes('const ALLOWED_TAGS'), '页面不再重复定义白名单（单一来源）');
  ok(journalSrc.includes("from './doodle-policy.js'"), '页面 import 共享策略');
}

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
