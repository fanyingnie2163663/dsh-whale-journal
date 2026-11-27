#!/usr/bin/env node
// ENTRY 静态检查包装器：优先用 DSH_STANDARDS_BIN，其次在 profile 的 node_modules 里
// 找 dsh-standards 的可执行入口；找不到就明确 SKIP（exit 0），不假装通过。
//
// 运行：
//   npm run check                  # 等价于 node scripts/check.mjs
//   node scripts/check.mjs --json  # 额外参数原样透传给 dsh-standards
//
// 查找顺序：
//   DSH_STANDARDS_BIN              显式指向 dsh-standards 的入口文件或包目录
//   DSH_PROFILE=desktop            只查指定 profile
//   <repo>/node_modules/...        仓库自己装了 dsh-standards 时
//   $DSH_HOME/profiles/<name>/...  常规 profile（desktop、web 优先）
//   pnpm 的 .pnpm 虚拟目录布局也认
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dshHome = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
const profilesDir = path.join(dshHome, 'profiles');
const extraArgs = process.argv.slice(2);

function listDirs(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return [];
  }
}

// 从一个包目录（或直接的文件）里解析可执行入口。
function resolveEntry(target) {
  if (!target) return null;
  let stat;
  try {
    stat = fs.statSync(target);
  } catch {
    return null;
  }
  if (stat.isFile()) return target;
  if (!stat.isDirectory()) return null;

  let bin = null;
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(target, 'package.json'), 'utf8'));
    if (typeof pkg.bin === 'string') bin = pkg.bin;
    else if (pkg.bin && typeof pkg.bin === 'object') bin = pkg.bin['dsh-standards'] ?? Object.values(pkg.bin)[0];
  } catch {
    bin = null;
  }

  const candidates = [
    ...(typeof bin === 'string' ? [path.resolve(target, bin)] : []),
    path.join(target, 'bin', 'dsh-standards.js'),
    path.join(target, 'bin', 'dsh-standards.mjs'),
    path.join(target, 'dist', 'dsh-standards.js')
  ];
  return (
    candidates.find((file) => {
      try {
        return fs.statSync(file).isFile();
      } catch {
        return false;
      }
    }) ?? null
  );
}

const candidates = [];
if (process.env.DSH_STANDARDS_BIN) candidates.push(process.env.DSH_STANDARDS_BIN);
candidates.push(path.join(root, 'node_modules', 'dsh-standards'));

const profileNames = process.env.DSH_PROFILE
  ? [process.env.DSH_PROFILE]
  : listDirs(profilesDir).sort((a, b) => {
      const rank = (n) => (n === 'desktop' ? 0 : n === 'web' ? 1 : 2);
      return rank(a) - rank(b) || a.localeCompare(b);
    });

for (const name of profileNames) {
  if (!name || name.startsWith('.') || name === 'node_modules' || name === '__temp__') continue;
  const profile = path.join(profilesDir, name);
  candidates.push(path.join(profile, 'node_modules', 'dsh-standards'));
  const pnpmDir = path.join(profile, 'node_modules', '.pnpm');
  for (const entry of listDirs(pnpmDir)) {
    if (!entry.startsWith('dsh-standards@')) continue;
    candidates.push(path.join(pnpmDir, entry, 'node_modules', 'dsh-standards'));
  }
}

const explicit = Boolean(process.env.DSH_STANDARDS_BIN);
const entry = candidates.map(resolveEntry).find(Boolean) ?? null;

if (!entry) {
  if (explicit) {
    console.error(`DSH_STANDARDS_BIN 指向的 dsh-standards 入口不存在：${process.env.DSH_STANDARDS_BIN}`);
    process.exit(1);
  }
  console.log('SKIP：未安装 dsh-standards，ENTRY 静态检查未运行');
  console.log('（已查找仓库 node_modules 与 $DSH_HOME/profiles/*/node_modules；安装 dsh-standards 或设置 DSH_STANDARDS_BIN 后重跑。SKIP 不等于通过。）');
  process.exit(0);
}

console.log(`dsh-standards：${entry}`);
const result = spawnSync(process.execPath, [entry, root, '--scope', 'entry', '--entry-claim', 'static', ...extraArgs], {
  stdio: 'inherit',
  cwd: root
});

if (result.error) {
  console.error(`启动检查失败：${result.error.message}`);
  process.exit(1);
}
process.exit(result.status ?? 1);
