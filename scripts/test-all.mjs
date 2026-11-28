#!/usr/bin/env node
// 单测汇总器：按固定顺序逐个跑 scripts/test-*.mjs，全部跑完再汇总。
// 缺失的测试文件（并行开发时可能还没创建）只记 SKIP，不算失败；任一失败最终 exit 1。
//
// 运行：node scripts/test-all.mjs（npm test 即调用它）
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const testFiles = [
  'test-store.mjs',
  'test-digest.mjs',
  'test-audit.mjs',
  'test-sanitize.mjs',
  'test-media.mjs',
  'test-write.mjs',
  'test-peek.mjs',
  'test-tool-contract.mjs',
  'test-index.mjs',
  'test-format.mjs',
  'test-page.mjs',
  'test-webserver.mjs',
  'test-tools.mjs'
];

const results = [];
for (const name of testFiles) {
  const rel = `scripts/${name}`;
  const file = path.join(root, 'scripts', name);
  if (!fs.existsSync(file)) {
    // 清单里列出的测试文件必须存在：文件被删/改名时不能静默 SKIP 通过。
    console.error(`FAIL  ${rel}（测试清单里的文件不存在）`);
    results.push({ rel, status: 'FAIL' });
    continue;
  }
  console.log(`\n▶ ${rel}`);
  const run = spawnSync(process.execPath, [file], { cwd: root, stdio: 'inherit' });
  if (run.error) {
    console.error(`FAIL  ${rel}（启动失败：${run.error.message}）`);
    results.push({ rel, status: 'FAIL' });
    continue;
  }
  const ok = run.status === 0;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${rel}${ok ? '' : `（exit ${run.status ?? 'signal'}）`}`);
  results.push({ rel, status: ok ? 'PASS' : 'FAIL' });
}

const count = (status) => results.filter((r) => r.status === status).length;
console.log('\n—— 汇总 ——');
for (const r of results) console.log(`${r.status.padEnd(4)} ${r.rel}`);
const failed = count('FAIL');
console.log(`总计：${results.length} 个测试文件，${count('PASS')} 通过，${failed} 失败，${count('SKIP')} 跳过`);
process.exit(failed === 0 ? 0 : 1);
