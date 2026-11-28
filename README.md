# 小肥鱼日记 · dsh-whale-journal

[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-2f4a86)](LICENSE)
[![Node](https://img.shields.io/badge/node-%5E22.19%20%7C%7C%20%3E%3D24-2f4a86)](package.json)
[![DSH plugin](https://img.shields.io/badge/DSH-plugin-2f4a86)](https://github.com/deepseek-ai/dsh)

给陪伴型 agent 的**日记 / 叙事记忆**插件。它不是再存一份聊天记录，而是让 agent 每天写几句「自己视角」的话，
每句话尽量能回指到当天的消息；句子旁边可以有一笔简笔画、一张照片。

![日记页](https://cdn.jsdelivr.net/gh/fanyingnie2163663/dsh-whale-journal@v0.1.5/docs/images/journal-page.png)

<sub>只读的 `/journal` 页面。图里的日记是 `scripts/preview-page.mjs` 生成的合成数据，不是真实聊天。</sub>

## 装一下

```sh
dsh plugin --profile <你的 profile> add dsh-whale-journal
```

重启 DSH 生效，`dsh --profile <你的 profile> --dump-config | grep whale` 能看到就装上了。
不想用 npm 的话，也可以直接装 [Release 里的预构建包](https://github.com/fanyingnie2163663/dsh-whale-journal/releases/latest)。

装完在 `cordis.yml` 里给它配一个 `transcriptDir`（消息归档目录），`journal_digest` 和 `journal_audit` 才有素材。

## 30 秒跑通

不用接真实消息，仓库里就有合成数据：

```sh
git clone https://github.com/fanyingnie2163663/dsh-whale-journal
cd dsh-whale-journal
npm test                      # 全套单测（scripts/test-all.mjs 汇总），不联网
node scripts/preview-page.mjs # 起 /journal 页面，用合成日记 + 简笔画 + 照片
```

`journal_digest` 指向 `samples/transcript/` 能读出当天消息，`journal_audit` 会显示 `grounded`。

## 它是什么 / 不是什么

- **是**：按天、按 scope（群 / 私聊）写日记；读、搜、归档；把当天消息整理成「写日记素材」；检查 `refs` 能否回查。
- **不是**：不调用模型、不联网、不自动写、不替 agent 决定写什么；也不参与人设 / prompt 注入。
- **和「事实卡」分开**：事实卡记事（谁是谁、答应过什么），日记记视角（今天注意到什么、明天想做什么）。

## 工具（7 个）

| 工具 | 作用 | 写？ |
|---|---|---|
| `journal_write` | 写一条日记（正文 + scope + 可选 date/mood/refs/doodle/photos） | 是 |
| `journal_read` | 读最近的日记（按 scope / 日期过滤） | 否 |
| `journal_search` | 按关键词搜日记 | 否 |
| `journal_digest` | 取某天某 scope 的素材：带 seq 的消息 + 最近日记 + 写作规则 | 否 |
| `journal_audit` | 接地审计：refs 能否在消息归档里回查、重复、数字 token；`strictDate` 要求命中当天 | 否 |
| `journal_peek` | 读取「被偷看」的只读事实（次数 / 按天 / 上次时间） | 否 |
| `journal_archive` | 归档（软删除，可回滚） | 是 |

`journal_digest` 是给「夜间写日记」用的：拿到素材 → agent 写 3–5 句 → `journal_write`，`refs` 填素材里的 `[数字]`（消息 seq）。

## 日记页面（只读）

Web profile 里会挂一个只读页面（headless / SDK profile 没有这个路由）：

- 地址：`http://127.0.0.1:3080/journal`（本机或 SSH 隧道；不要暴露公网）
- 服务端只接受 **loopback 对端**（`remoteAddress` + `Host` 双重校验）：反向代理要和 DSH 在同一台机器，跨机反代会被拒绝
- 没有编辑 / 上传 / 删除，只读 `$DSH_HOME/journal`
- 打开某天记一次「偷看」（同一天 10 分钟内不重复），聊天里的 AI 用 `journal_peek` 读这些事实
- 简笔画 / 照片按 `anchor` 跟着句子走；锚点找不到就不画

页面由 DSH 的 Web 服务直接提供，不额外起进程。

字体：页面自带 `JournalHand`（悠哉字体的 OFL 子集，已按 OFL 保留名称条款改名，见 [`assets/FONT-NOTICE.md`](assets/FONT-NOTICE.md)）；
本机装了「贤二体」时优先用它——贤二体免费商用但授权不允许修改 / 嵌入，所以仓库不打包。

## 存储

`$DSH_HOME/journal/entries.jsonl`，一行一条 JSON。编辑 / 归档不覆盖历史：追加一条同 `id` 的新记录，读取时按 `id` 折叠（后写胜出）。

```json
{"v":1,"id":"j_...","date":"2026-11-01","scope":"group:100000001","text":"...","mood":"安静","refs":[1,2,3],"status":"active","createdAt":1793537000000,"updatedAt":1793537000000}
```

- 单条正文默认上限 600 字（超出截断并标 `truncated`）；
- 每个 scope 每天默认最多 3 条（先归档再写）；
- 归档条目默认不读、不搜、不审计，可 `includeArchived` 读回；
- 坏行跳过，不影响整本日记。

## 配置

| 键 | 默认 | 说明 |
|---|---|---|
| `dir` | `''` | 日记目录；空 = `$DSH_HOME/journal` |
| `transcriptDir` | `''` | 消息归档目录（qq-bridge 的 `state/transcript`）；空 = digest/audit 不可用 |
| `timezone` | `Asia/Shanghai` | 按哪个时区切天 |
| `maxEntryChars` | `600` | 单条上限 |
| `maxEntriesPerDay` | `3` | 每个 scope 每天上限 |
| `retentionDays` | `365` | 归档保留天数 |
| `scopes` | `[]` | 允许的 scope 白名单；空 = 不限制 |

配置由 `lib/index.js` 里的 Schemastery `Config` 校验，非法值加载期直接失败。

## 和桥接的分工

1. 桥接把消息按天写到 `state/transcript/YYYY-MM-DD.jsonl`（`seq/sender/userId/text/isSelf/scope`）；
2. 本插件 `transcriptDir` 指向该目录；
3. 夜间内部会话：`journal_digest(group:…)` → 写 3–5 句 → `journal_write(refs=[...])`；
4. 周检会话：`journal_audit()` 出确定性指标 → 独立审计会话拿聊天记录逐句判真假（不在本插件里）。

本仓库只负责插件；桥接侧的接线与部署在部署方自己的工作区里。

## 隐私

- 只写本地 DSH 目录，不外发；不调用任何网络 / 模型 API。
- 日记按 `scope` 分开存；群日记不会读私聊内容（由调用方传 scope 保证）。
- 提示词规则要求不写 QQ 号、隐私、真名；本插件不做号码替换（出站守卫在桥接侧）。
- 仓库里的 `samples/` 全部是合成数据，不含真实聊天记录。

## 开发

```sh
npm test        # 全套单测：scripts/test-all.mjs 顺序跑，509 条断言（以汇总为准），不联网
npm run check   # ENTRY 静态检查（需 dsh-standards；未安装时打印 SKIP 并 exit 0，不算通过）
npm run verify  # 上面两个一起跑
```

测试清单里的文件缺失视为失败；任一测试文件失败 exit 1。

## 路线图

- v0.2（已完成，随 v0.1.3 发布）：只读 `/journal` 页面（按天翻页、简笔画 / 照片、偷看计数；写入仍只走工具）；
- 页面 M4 接线待做：桥接把当天照片带进 digest、夜间写日记、服务器安装与验收；
- v0.3：`/journal` 斜杠命令 + 定时任务（由宿主调度，不内置 cron）；
- v1.0：周检报告（LLM 逐句对账）与「日记 → 自卡候选」的显式提议通道。

## License

Apache-2.0，见 [LICENSE](LICENSE)。
