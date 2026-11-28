// 7 个工具规格：原本写在 lib/index.js 里的 defineTool({...}) 规格对象搬到这里，
// index.js 只保留 Config / cfgOf / apply，循环 buildToolSpecs(cfg) 逐个注册。
//
// 为什么单独放：工具层可以脱离 DSH 运行时直接测试（scripts/test-tools.mjs 调
// execute/render），所以本文件不得 import @deepseek-ai/*（测试环境没有宿主 peer 依赖）。
// 插件仍然不调用模型、不联网：写什么由 agent 决定，这里只负责存、查、给素材、对账。

import {
  archiveEntry,
  isDateKey,
  listEntries,
  loadEntries,
  searchEntries
} from './store.js';
import { buildDigest } from './digest.js';
import { auditEntries } from './audit.js';
import { writeJournal } from './write.js';
import { readPeekFacts } from './peek.js';
import { entryLine } from './format.js';

const ENTRY_SCHEMA = {
  type: 'object',
  additionalProperties: true,
  properties: {
    id: { type: 'string' },
    date: { type: 'string' },
    scope: { type: 'string' },
    text: { type: 'string' },
    mood: { type: 'string' },
    refs: { type: 'array', items: { type: 'integer' } },
    doodle: { type: 'object', additionalProperties: true },
    photos: { type: 'array', items: { type: 'object', additionalProperties: true } },
    status: { type: 'string' },
    createdAt: { type: 'number' }
  }
};

function checkScope(scope, cfg) {
  if (Array.isArray(cfg.scopes) && cfg.scopes.length > 0 && !cfg.scopes.includes(scope)) {
    throw new Error(`scope ${scope} 不在白名单里（允许：${cfg.scopes.join(', ')}）`);
  }
}

function allowedScopes(cfg) {
  return Array.isArray(cfg.scopes) ? cfg.scopes : [];
}

/** 没传 scope 时只保留白名单内的条目；白名单为空 = 不限制。 */
function keepAllowed(entries, cfg) {
  const scopes = allowedScopes(cfg);
  if (scopes.length === 0) return entries;
  return entries.filter((entry) => scopes.includes(entry.scope));
}

/** render 用的日记行：末尾带可归档 id，否则「超上限→先归档」链路走不通。 */
function entryLineWithId(entry) {
  const line = entryLine(entry);
  return entry?.id ? `${line}\n（id: ${entry.id}）` : line;
}

function byNewest(a, b) {
  return String(b.date).localeCompare(String(a.date)) || (Number(b.createdAt) || 0) - (Number(a.createdAt) || 0);
}

/**
 * 读条目：显式 scope 先过白名单；没传 scope 时只合并白名单内的 scope。
 * 逐 scope 各取 limit 条再归并：store.listEntries 单次最多返回 100 条，整段读一次
 * 会被白名单外的最新条目挤掉名额。
 */
function readSome(cfg, { scope = '', date = '', includeArchived = false, limit = 5 } = {}) {
  if (scope) {
    checkScope(scope, cfg);
    return listEntries(cfg.dir, { scope, date, includeArchived, limit });
  }
  const scopes = allowedScopes(cfg);
  if (scopes.length === 0) {
    return listEntries(cfg.dir, { scope: '', date, includeArchived, limit });
  }
  const max = Math.max(1, Math.min(100, Number(limit) || 5));
  return scopes
    .flatMap((one) => listEntries(cfg.dir, { scope: one, date, includeArchived, limit: max }))
    .sort(byNewest)
    .slice(0, max);
}

/** 搜条目：规则同 readSome（显式 scope 过白名单，未传时只合并白名单内 scope）。 */
function searchSome(cfg, { query, scope = '', limit = 10 } = {}) {
  if (scope) {
    checkScope(scope, cfg);
    return searchEntries(cfg.dir, query, { scope, limit });
  }
  const scopes = allowedScopes(cfg);
  if (scopes.length === 0) {
    return searchEntries(cfg.dir, query, { limit });
  }
  const max = Math.max(1, Math.min(50, Number(limit) || 10));
  return scopes
    .flatMap((one) => searchEntries(cfg.dir, query, { scope: one, limit: max }))
    .sort((a, b) => b.score - a.score || String(b.date).localeCompare(String(a.date)))
    .slice(0, max);
}

export function buildToolSpecs(cfg) {
  return [
    {
      name: 'journal_write',
      description:
        '写一条日记（叙事记忆，不是事实卡）：3–5 句第一人称，只写今天真实发生/注意到的事，可引用原话片段。正文里不要写 QQ 号、隐私、真名。refs 填你引用的消息 seq（来自 journal_digest 的 [数字]），方便以后对账。',
      parameters: {
        text: { type: 'string', required: true, description: '日记正文，3–5 句，第一人称' },
        scope: { type: 'string', required: true, description: '场景，如 group:100000001 / private:100000002' },
        date: { type: 'string', description: 'YYYY-MM-DD，默认今天（按配置时区）' },
        mood: { type: 'string', description: '一个词的心情，可空' },
        refs: { type: 'array', items: { type: 'integer' }, description: '引用的消息 seq 列表' },
        doodle: {
          type: 'json',
          description: '可选简笔画对象 {svg, anchor, side}：120×80 线条图元，跟着 anchor 那句走；颜色用 #RRGGBB 或常见颜色名（red/black/gray…），不合规会被丢弃，不影响正文'
        },
        photos: {
          type: 'json',
          description: '可选照片数组 [{path, anchor, side, caption}]，最多 3 张；从当天素材里自己挑，不合规的会被丢弃'
        }
      },
      output: {
        schema: ENTRY_SCHEMA,
        render: (_args, v) => {
          const notes = [];
          if (v.dropped?.doodle) notes.push('（简笔画没通过检查，已跳过）');
          if (v.dropped?.photos?.length) notes.push(`（${v.dropped.photos.length} 张照片被跳过）`);
          const id = v.id ? `\n（id: ${v.id}）` : '';
          return [{
            type: 'text',
            text: `${v.truncated ? '（超长已截断）' : ''}已记下 ${v.date} · ${v.scope}：\n${v.text}${notes.length ? `\n${notes.join('')}` : ''}${id}`
          }];
        }
      },
      isConcurrencySafe: () => false,
      async execute(args) {
        checkScope(args.scope, cfg);
        const { entry, remaining, dropped } = writeJournal(cfg, args);
        return { ...entry, remaining, charCount: entry.text.length, dropped };
      }
    },
    {
      name: 'journal_read',
      description: '读最近的日记（全局最新 N 条，可按 scope / 日期过滤；默认 5 条）。用于回忆「我昨天/上周怎么想的」，不要每轮都读。',
      parameters: {
        scope: { type: 'string', description: '只看某个场景；不传=全部' },
        date: { type: 'string', description: '只看某天 YYYY-MM-DD' },
        limit: { type: 'integer', description: '条数 1–100，默认 5' },
        includeArchived: { type: 'boolean', description: '是否包含已归档，默认 false' }
      },
      output: {
        schema: { type: 'object', additionalProperties: true, properties: { count: { type: 'integer' }, entries: { type: 'array', items: ENTRY_SCHEMA } } },
        render: (_args, v) =>
          [{ type: 'text', text: v.count ? v.entries.map(entryLineWithId).join('\n\n') : '还没有日记。' }]
      },
      isConcurrencySafe: () => true,
      async execute(args) {
        const entries = readSome(cfg, {
          scope: args.scope ?? '',
          date: args.date ?? '',
          includeArchived: args.includeArchived === true,
          limit: args.limit ?? 5
        });
        return { count: entries.length, entries };
      }
    },
    {
      name: 'journal_search',
      description: '按关键词搜日记（正文/心情）。想问「我以前是不是写过…」时用，不要全量读。',
      parameters: {
        query: { type: 'string', required: true, description: '关键词' },
        scope: { type: 'string', description: '限定场景' },
        limit: { type: 'integer', description: '条数 1–50，默认 10' }
      },
      output: {
        schema: { type: 'object', additionalProperties: true, properties: { count: { type: 'integer' }, entries: { type: 'array', items: ENTRY_SCHEMA } } },
        render: (_args, v) =>
          [{ type: 'text', text: v.count
            ? v.entries.map((e) => `${entryLine(e)}\n(命中 ${e.score} 次)${e.id ? `\n（id: ${e.id}）` : ''}`).join('\n\n')
            : '没搜到相关日记。' }]
      },
      isConcurrencySafe: () => true,
      async execute(args) {
        const entries = searchSome(cfg, {
          query: args.query,
          scope: args.scope ?? '',
          limit: args.limit ?? 10
        });
        return { count: entries.length, entries };
      }
    },
    {
      name: 'journal_digest',
      description:
        '取某天某个场景的「写日记素材」：带 seq 的聊天记录 + 最近几篇日记 + 写作规则 + 当天可用的照片路径。写完用 journal_write 落库。没有消息时返回 empty=true，可以跳过。',
      parameters: {
        scope: { type: 'string', required: true, description: '场景，如 group:100000001' },
        date: { type: 'string', description: 'YYYY-MM-DD，默认今天' },
        maxMessages: { type: 'integer', description: '最多带多少条消息，默认 200' }
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, v) => [{ type: 'text', text: v.empty ? v.hint ?? '今天没有消息。' : v.text }]
      },
      isConcurrencySafe: () => true,
      async execute(args) {
        // date 会拼进 transcript 文件路径：工具层先挡掉非 YYYY-MM-DD（含路径穿越），
        // 不把「哪天」的校验完全留给 buildDigest。
        if (args.date !== undefined && args.date !== null && !isDateKey(args.date)) {
          throw new Error('date 必须是 YYYY-MM-DD');
        }
        checkScope(args.scope, cfg);
        const entries = listEntries(cfg.dir, { scope: args.scope, limit: 3 });
        return buildDigest({
          transcriptDir: cfg.transcriptDir,
          scope: args.scope,
          date: args.date ?? '',
          entries,
          maxMessages: args.maxMessages ?? 200,
          timeZone: cfg.timezone
        });
      }
    },
    {
      name: 'journal_audit',
      description:
        '日记接地审计（确定性部分）：检查每条日记的 refs 能否在消息归档里找到，统计无 refs/refs 失效/重复/数字 token。语义真假要周检拿聊天记录逐句对账，这里只回答「有没有留下可回查的证据」。',
      parameters: {
        scope: { type: 'string', description: '限定场景' },
        from: { type: 'string', description: '起始日期 YYYY-MM-DD' },
        to: { type: 'string', description: '结束日期 YYYY-MM-DD' },
        strictDate: { type: 'boolean', description: 'refs 必须命中日记当天（默认 false：只要求能找到）' }
      },
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, v) => {
          const s = v.summary;
          const head = `日记 ${s.entries} 条：有据 ${s.grounded} / 无 refs ${s.noRefs} / refs 失效 ${s.refsUnresolved}；重复 ${s.duplicatePairs} 对；平均 ${s.avgChars} 字`;
          const bad = v.rows.filter((r) => r.status !== 'grounded').slice(0, 10);
          const lines = bad.map((r) => `- ${r.date} ${r.scope}：${r.refs ? `refs ${r.missing.join(',')} 找不到` : '没有 refs'}${r.id ? `（id: ${r.id}）` : ''}`);
          const strict = s.strictDate ? '（strictDate：refs 必须命中日记当天）' : '';
          return [{ type: 'text', text: [head, ...lines, strict, s.hasTranscript ? '' : '（未配置 transcriptDir，refs 无法校验）'].filter(Boolean).join('\n') }];
        }
      },
      isConcurrencySafe: () => true,
      async execute(args) {
        if (args.scope) checkScope(args.scope, cfg);
        // from/to 会参与日期字符串比较：非法值只会静默过滤出空结果，必须显式拒绝。
        for (const [key, value] of [['from', args.from], ['to', args.to]]) {
          if (value !== undefined && value !== null && value !== '' && !isDateKey(value)) {
            throw new Error(`${key} 必须是 YYYY-MM-DD`);
          }
        }
        // 没传 scope 时，白名单外的条目连审计都不看。
        const entries = keepAllowed(loadEntries(cfg.dir), cfg);
        return auditEntries(entries, {
          transcriptDir: cfg.transcriptDir,
          scope: args.scope ?? '',
          from: args.from ?? '',
          to: args.to ?? '',
          strictDate: args.strictDate === true
        });
      }
    },
    {
      name: 'journal_peek',
      description:
        '读取「被偷看」的只读事实：总次数、按天次数、上次时间、最近 7 天。只给聊天会话用；写日记时不要提，也不要写进日记。',
      parameters: {},
      output: {
        schema: { type: 'object', additionalProperties: true },
        render: (_args, v) => {
          const last = v.lastAt ? new Date(v.lastAt).toISOString() : '还没被看过';
          return [{ type: 'text', text: `被看过 ${v.total} 次（今天 ${v.today} 次，最近 7 天 ${v.last7} 次）；上次：${last}` }];
        }
      },
      isConcurrencySafe: () => true,
      async execute() {
        // 和日记切天用同一个时区（readPeekFacts 的「今天 / 最近 7 天」按它算）。
        return readPeekFacts(cfg.dir, { timeZone: cfg.timezone });
      }
    },
    {
      name: 'journal_archive',
      description: '归档一条日记（软删除，可回滚）：内容留在文件里，但不再参与读取/搜索/审计。',
      parameters: {
        id: { type: 'string', required: true, description: '日记 id' },
        reason: { type: 'string', description: '归档原因' }
      },
      output: {
        schema: { type: 'object', additionalProperties: true, properties: { id: { type: 'string' }, status: { type: 'string' } } },
        render: (_args, v) => [{ type: 'text', text: `已归档 ${v.id}` }]
      },
      isConcurrencySafe: () => false,
      async execute(args) {
        // 归档也要过白名单：否则只要拿到 id 就能归档白名单外的条目，
        // 与「白名单约束读/搜/审计」的承诺不一致。
        const entry = loadEntries(cfg.dir).find((e) => String(e.id) === String(args.id));
        if (!entry) throw new Error(`找不到日记 ${args.id}`);
        checkScope(entry.scope, cfg);
        const next = archiveEntry(cfg.dir, args.id, { reason: args.reason ?? '' });
        return { id: next.id, status: next.status, archivedAt: next.archivedAt };
      }
    }
  ];
}
