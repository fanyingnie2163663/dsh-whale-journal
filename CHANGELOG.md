# Changelog

本插件的变更记录。版本号跟随 `package.json`；日期为发布/整理当天。

## 0.1.4 — 2026-11-28

本版（0.1.4）的修复、加固与文档同步。

### 修复

- `journal_digest` 的 `date` 只接受 `YYYY-MM-DD`，拒绝路径穿越；没有 scope 的消息不再和别的 scope 串号。
- `entries.jsonl` 读取兼容 UTF-8 BOM，读错误不再被静默吞掉（transcript 侧仍按坏行跳过）。
- 正文截断不再把 emoji 拆成半个代理对；写失败时不留下孤儿照片。
- `pruneArchived` 接回写入/归档路径，归档过期条目会按 `retentionDays` 清理。
- `journal_peek` 按配置时区切天，同一天 10 分钟内重复打开不重复计数。
- `/journal` 翻页方向修正；`/journal/api/day` 的日期错误映射为 400；`journal_read` 描述与可归档 id 对齐。
- 简笔画净化拒绝重复属性，与客户端白名单保持一致。

### 加固

- 页面只接受 loopback 对端（`remoteAddress` + `Host` 校验），跨机反向代理会被拒绝。
- 页面/接口带 CSP、`X-Content-Type-Options: nosniff` 与 `frame-ancestors` 约束。
- peek 接口严格校验 MIME / Origin；媒体只服务白名单扩展名；静态资源允许有限缓存。
- `scope` 白名单约束读/搜/审计；`Config` 补下限，非法配置在加载期失败。
- `engines.dsh` 与 peer 依赖 `dsh-tools` 追加 `>=0.2.2-0 <0.3.0`（兼容 0.2.2-rc.5）；补 `author` 字段。

### 测试

- 新增 `scripts/test-all.mjs` 汇总器，`npm test` 统一入口：逐文件汇总通过/失败/缺失，缺失记 SKIP，任一失败 exit 1。
- 工具规格抽到 `lib/tool-specs.js`，新增 `scripts/test-tools.mjs` 并重写 `test-tool-contract.mjs`。
- 补 digest 日期/串号/BOM、审计 3-gram 与数字 token、页面翻页与安全头、sanitize 边界等回归。
- `npm run check` 改为探测 `dsh-standards`（`DSH_STANDARDS_BIN` 或 profile 的 `node_modules`）；未安装时打印 SKIP 并 exit 0，不再引用已不存在的 `dsh-plugin-dev`。

### 文档

- README 中英同步：7 个工具、以 `npm test` 汇总为准（现 441 条断言）、loopback 入口说明、路线图与 M4 状态。
- `docs/plugin-design.md`：验收数字、字符级 3-gram 与 5–12 位数字 token、v0.2 页面完成 / M4 待做、只读页面安全行为。
- `docs/notebook-page-design.md`：M1–M3 已实现、SVG 白名单补 `polygon` / `ellipse` 与可选外层 `<svg>`、`open-tunnels.sh` 标注为部署机脚本。
- `cordis.patch.yml` 与设计文档里的桥接路径改用 `$BRIDGE_HOME` 占位符，去掉内部服务器绝对路径。
- 新增本 CHANGELOG。

## 0.1.3 — 2026-11-03

- `files` 带上 `NOTICE`（Apache-2.0 要求随包分发）。
- README 截图改走 jsDelivr CDN，npm 页面与 GitHub 都不会裂图。
- 补市场卡片图标与 `screenshots.json`；社交预览图改用新包名。
- 功能与 0.1.2 一致：7 个工具、只读日记页、接地审计。

## 0.1.2 — 2026-11-03

- 包名从 `dsh-whale-notes` 改为 `dsh-whale-journal`（`notes` 容易被读成便签）；中文名「小肥鱼日记」、功能与数据格式不变。
- 旧包名不再更新，仓库旧地址重定向。

## 0.1.1 — 2026-11-03

- 日记本页面（M1–M3）：`doodle` / `photos` / `journal_peek`、SVG 净化、照片导入、`/journal` 只读页面与数据接口、偷看计数、OFL 手写字体。
- `journal_digest` 增加当天照片候选与简笔画 / 照片摘要。
- README 补齐真实页面截图、Apache-2.0 全文与 git 直装命令；安装 pin 到 tag。

## 0.1.0 — 2026-11-02

- 首个可安装版本：`journal_write` / `read` / `search` / `digest` / `audit` / `archive` 六个工具。
- JSONL 存储（同 id 折叠、软删除归档、每日上限、超长截断、坏行跳过）。
- digest 素材与接地审计（refs 回查、重复、数字 token、长度分布）；67 条单测。
