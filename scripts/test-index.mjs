// 插件入口自检：用最小宿主 stub 真跑一遍 apply，验证工具注册 / webServer effect / 时区校验。
// 运行：node scripts/test-index.mjs
//
// lib/index.js 依赖宿主 peer 包（@deepseek-ai/dsh-tools、@deepseek-ai/schemastery），
// 仓库里没有安装它们；这里用 module.registerHooks 把这两个裸模块名重定向到
// scripts/fixtures/ 下的 stub，其余（store/digest/webserver…）都是真实代码。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const fixture = (name) => pathToFileURL(fileURLToPath(new URL('./fixtures/' + name, import.meta.url))).href;
const STUBS = {
  '@deepseek-ai/dsh-tools': fixture('stub-dsh-tools.mjs'),
  '@deepseek-ai/schemastery': fixture('stub-schemastery.mjs')
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    const stub = STUBS[specifier];
    if (stub) return { url: stub, shortCircuit: true };
    return nextResolve(specifier, context);
  }
});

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

function makeCtx() {
  const registered = [];
  const effects = [];
  const routes = [];
  const webServer = { register: (options) => { routes.push(options); return () => {}; } };
  const ctx = {
    tools: { register: (tool) => registered.push(tool) },
    inject(names, callback) {
      if (Array.isArray(names) && names.includes('webServer')) {
        callback({
          effect: (factory, label) => { effects.push(label); factory(); },
          get: (name) => (name === 'webServer' ? webServer : undefined)
        });
      }
    }
  };
  return { ctx, registered, effects, routes };
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'journal-index-'));
try {
  console.log('## 入口结构');
  const mod = await import('../lib/index.js');
  ok(mod.name === 'dsh-whale-journal', '导出插件名');
  ok(Array.isArray(mod.inject) && mod.inject.includes('tools'), 'inject tools');
  ok(Boolean(mod.Config), '导出 Config');

  console.log('\n## apply 装配');
  const first = makeCtx();
  mod.apply(first.ctx, { dir });
  ok(first.registered.length === 7, 'apply 注册 7 个工具');
  ok(
    first.registered.every((tool) => typeof tool.execute === 'function' && typeof tool.output?.render === 'function'),
    '注册项是完整工具规格'
  );
  ok(first.effects.length === 1 && first.effects[0] === 'journal-web', 'webServer effect 带 label');
  ok(
    first.routes.length === 1 && first.routes[0].kind === 'prefix' && first.routes[0].path === '/journal',
    'web 路由按 prefix /journal 注册'
  );
  ok(typeof first.routes[0].handler === 'function', 'web handler 是函数');

  console.log('\n## 装配后的工具可用');
  const byName = new Map(first.registered.map((tool) => [tool.name, tool]));
  const written = await byName.get('journal_write').execute({
    text: '入口自检写了一条。',
    scope: 'group:100000001',
    date: '2026-11-02'
  });
  ok(written?.id?.startsWith('j_'), '经 apply 注册的 journal_write 能落库');
  const read = await byName.get('journal_read').execute({});
  ok(read.count === 1 && read.entries[0].text.includes('入口自检'), '经 apply 注册的 journal_read 能读回');
  ok(typeof byName.get('journal_peek').execute === 'function', 'journal_peek 已注册');

  console.log('\n## 加载期校验');
  let tzError = null;
  try {
    mod.apply(makeCtx().ctx, { dir, timezone: 'Mars/Olympus' });
  } catch (error) {
    tzError = error;
  }
  ok(tzError !== null && /timezone 不合法/.test(tzError.message), '非法 IANA 时区在 apply 期失败');

  let defaultError = null;
  try {
    mod.apply(makeCtx().ctx, { dir });
  } catch (error) {
    defaultError = error;
  }
  ok(defaultError === null, '默认配置可正常 apply');

  console.log('\n## 工具名清单');
  const names = first.registered.map((tool) => tool.name).sort();
  ok(
    JSON.stringify(names) === JSON.stringify([
      'journal_archive',
      'journal_audit',
      'journal_digest',
      'journal_peek',
      'journal_read',
      'journal_search',
      'journal_write'
    ]),
    '注册的 7 个工具名与契约一致'
  );
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
