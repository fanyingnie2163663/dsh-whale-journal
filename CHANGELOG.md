# Changelog

本插件的变更记录。版本号跟随 `package.json`；日期为发布/整理当天。

## 0.1.5 — 未发布（2026-11-29 整理）

按独立代码审查（2026-11-28，commit `eb0f999`）的 P2/P3 清单做边界与诊断加固。

### 修复

- `entries.jsonl` 追加前检查末行：崩溃留下没有换行的半行时先补换行，新记录不再和半行拼在一起被一起跳过。
- 追加与 `pruneArchived` 用 `entries.jsonl.lock` 串行化：清理期间到达的追加会等锁，不再被旧快照覆盖；陈旧锁（>30s）自动清理。
- 消息归档读取错误不再静默降级：`readTranscriptDay` / `listTranscriptDays` 只在 `ENOENT` 时返回空，权限/配错路径向上抛；`journal_audit` 不再把它算成「refs 全失效」。
- `journal_archive` 与其他工具一致，先过 `scope` 白名单再归档。
- 页面 peek 写入按配置时区切天：`createJournalHandler` 接收并透传 `timeZone`，与 `journal_peek` 读取一致。
- 非默认时区在加载期校验：`apply` 用 `Intl.DateTimeFormat` 试构造一次，非法 IANA 名直接失败（不再拖到第一次写日记）。
- 照片导入后元数据校验失败会删除刚导入的文件，不再留下孤儿照片。
- `journal_audit` 增加 `strictDate`（refs 必须命中日记当天）与每行 `resolvedDays`；`from` / `to` 非法日期改为显式报错，不再静默过滤成空结果。
- 简笔画颜色放宽到常见 CSS 命名色（red / black / palegreen…），`rgb()` / `var()` / `url()` 仍被拒绝。
- `test-all.mjs` 里清单内的测试文件缺失改为 FAIL（以前记 SKIP 仍 exit 0）。

### 性能

- 媒体响应改为流式 + 单段 Range（206 / 416、`accept-ranges`），不再整张图读进内存，隧道/手机上可断点续传。
- 页面逐字抖动有单条上限（200 字）与整页预算（1600 字），超出部分按普通文本渲染，大日子不再一次性生成几十万节点。

### 内部

- SVG 白名单与取值校验抽到 `assets/doodle-policy.js`，服务端 `lib/sanitize.js` 与页面 `assets/journal.js` 共用一份，干掉两份实现漂移的风险。

### 测试

- 新增回归：半行后追加、prune/append 持锁与陈旧锁、归档读取错误、`journal_archive` 白名单、web peek 时区透传、坏照片元数据回滚、`strictDate`/`resolvedDays`、命名色与共享白名单、媒体 Range、逐字抖动预算。
- 新增 `scripts/test-index.mjs`：用 `module.registerHooks` 把宿主 peer 包重定向到最小 stub，真跑 `apply` 验证 7 个工具注册、webServer effect 与加载期时区校验。
- 断言 441 → 509（13 个测试文件，以 `npm test` 汇总为准）。

### 文档

- 修正 0.1.4 CHANGELOG 的 `pruneArchived` 触发路径描述（实际只由写入路径触发，归档本身不清理）。
- 同步 README（中英）/ 设计文档的验收数字、`SKIP` 语义、审计字段、媒体 Range 与页面渲染预算；更新 AGENTS.md 当前状态。

## 0.1.4 — 2026-11-28

本版（0.1.4）的修复、加固与文档同步。

### 修复

- `journal_digest` 的 `date` 只接受 `YYYY-MM-DD`，拒绝路径穿越；没有 scope 的消息不再和别的 scope 串号。
- `entries.jsonl` 读取兼容 UTF-8 BOM，读错误不再被静默吞掉（transcript 侧仍按坏行跳过）。
- 正文截断不再把 emoji 拆成半个代理对；写失败时不留下孤儿照片。
- `pruneArchived` 接回写入路径（每次成功写入后 best-effort 触发；归档本身不清理），归档过期条目会按 `retentionDays` 清理。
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
