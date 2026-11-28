// dsh-whale-journal —— 小肥鱼日记：给陪伴型 agent 的叙事记忆插件。
//
// 它不是「再存一份聊天记录」，而是四件事：
//   1) 按天、按场景写日记（journal_write），正文可带消息 seq 作为证据；
//   2) 按天/场景读、按关键词搜（journal_read / journal_search）；
//   3) 把某天的消息整理成可直接写日记的素材（journal_digest）；
//   4) 接地审计：refs 能不能在消息归档里回查（journal_audit）。
//
// 纯逻辑在 ./store.js、./digest.js、./audit.js，工具规格在 ./tool-specs.js，
// 都可以脱离 dsh 单独测试。插件本身不调用模型、不联网：写什么由 agent 决定，
// 这里只负责存、查、给素材、对账。

import { fileURLToPath } from 'node:url';
import { defineTool } from '@deepseek-ai/dsh-tools';
import Schema from '@deepseek-ai/schemastery';
import { buildToolSpecs } from './tool-specs.js';
import { assertTimeZone } from './store.js';
import { createJournalHandler } from './webserver.js';

export const name = 'dsh-whale-journal';
export const inject = ['tools'];

const DEFAULTS = {
  dir: '',
  transcriptDir: '',
  timezone: 'Asia/Shanghai',
  maxEntryChars: 600,
  maxEntriesPerDay: 3,
  retentionDays: 365,
  scopes: []
};

// 所有可调参数都走 Schemastery：宿主在加载期校验，非法配置响亮失败（guide §3.6）。
export const Config = Schema.object({
  dir: Schema.string().default('').description('日记目录；留空 = $DSH_HOME/journal'),
  transcriptDir: Schema.string()
    .default('')
    .description('消息归档目录（qq-bridge 的 state/transcript）；留空则 digest/audit 不可用'),
  timezone: Schema.string().default('Asia/Shanghai').description('按哪个时区切天'),
  maxEntryChars: Schema.natural().min(1).default(600).description('单条日记最多多少字，超出截断'),
  maxEntriesPerDay: Schema.natural().min(1).default(3).description('每个 scope 每天最多几条'),
  retentionDays: Schema.natural().min(1).default(365).description('归档条目的保留天数'),
  scopes: Schema.array(Schema.string())
    .default([])
    .description('允许的 scope 白名单（如 group:100000001）；留空 = 不限制')
});

function cfgOf(config = {}) {
  const merged = { ...DEFAULTS };
  for (const [key, value] of Object.entries(config ?? {})) {
    if (value !== undefined) merged[key] = value;
  }
  return merged;
}

export function apply(ctx, config) {
  const cfg = cfgOf(config);
  // 时区决定「今天」怎么切：非法 IANA 名必须加载期就失败，不能等第一次写日记才炸。
  assertTimeZone(cfg.timezone);

  // 有 Web 服务（web profile）时挂只读页面；headless/SDK profile 没有它，工具照常。
  //
  // 用 ctx.inject 等 webServer 就绪，而不是 apply 时 ctx.get('webServer') 读一次：
  // 该服务由宿主异步初始化，晚到的话一次性读取会静默不挂页面。依据：
  //   - dsh-plugin-guide docs/boost.md LEV-2：等待服务用 ctx.inject()，可选服务用 ctx.get()；
  //   - docs/entry.md C-6.2：effect 必须带 label；
  //   - 本机已装 dshmarket/lib/index.js 的 apply 同样是
  //     ctx.inject(['webServer', 'loader'], (hostCtx) => hostCtx.effect(...))。
  // 没有 webServer 的 profile 回调不会跑，下面的工具注册不受影响。
  ctx.inject(['webServer'], (webCtx) => {
    const assetsDir = fileURLToPath(new URL('../assets', import.meta.url));
    webCtx.effect(() => webCtx.get('webServer').register({
      kind: 'prefix',
      path: '/journal',
      handler: createJournalHandler({ dir: cfg.dir, assetsDir, timeZone: cfg.timezone })
    }), 'journal-web');
  });

  for (const spec of buildToolSpecs(cfg)) {
    ctx.tools.register(defineTool(spec));
  }
}
