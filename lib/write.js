// 写一条日记的编排层：净化简笔画 → 导入照片 → 落库。
// 坏素材只记录到 dropped，不阻断正文——写日记不该因为一张画或一张照片失败。

import fs from 'node:fs';
import path from 'node:path';
import { sanitizeDoodle } from './sanitize.js';
import { importPhoto } from './media.js';
import {
  MAX_PHOTOS,
  dayKey,
  isDateKey,
  loadEntries,
  normalizePhotoMeta,
  normalizeScope,
  normalizeText,
  pruneArchived,
  resolveJournalDir,
  resolveMaxEntriesPerDay,
  writeEntry
} from './store.js';

export function writeJournal(cfg, args = {}, { now = Date.now() } = {}) {
  const date = args.date ? String(args.date).trim() : dayKey(now, cfg.timezone);
  if (!isDateKey(date)) throw new Error('date 必须是 YYYY-MM-DD');

  // 预校验要在 importPhoto 之前做完：写库失败时不在 media/ 留下没人引用的孤儿照片。
  const scope = normalizeScope(args.scope);
  normalizeText(args.text, cfg.maxEntryChars);
  const maxPerDay = resolveMaxEntriesPerDay(cfg.maxEntriesPerDay);
  // 直接数全量，不要用 listEntries（其 limit 上限 100）：maxEntriesPerDay>100 时预检会漏，
  // importPhoto 先落盘、writeEntry 再抛上限，留下孤儿照片。
  const used = loadEntries(cfg.dir).filter(
    (entry) => entry.date === date && entry.scope === scope && entry.status !== 'archived'
  ).length;
  if (used >= maxPerDay) {
    throw new Error(`今天在 ${scope} 已经写了 ${used} 条（上限 ${maxPerDay}），先归档一条再写`);
  }

  const dropped = { doodle: null, photos: [] };

  let doodle = null;
  if (args.doodle !== undefined && args.doodle !== null) {
    const result = sanitizeDoodle(args.doodle);
    if (result.ok) doodle = result.value;
    else dropped.doodle = result.reason;
  }

  const photos = [];
  const importedFiles = [];
  const rawPhotos = Array.isArray(args.photos) ? args.photos : [];
  for (const raw of rawPhotos) {
    if (photos.length >= MAX_PHOTOS) {
      dropped.photos.push({ path: String(raw?.path ?? ''), reason: `最多 ${MAX_PHOTOS} 张` });
      continue;
    }
    let imported = null;
    try {
      imported = importPhoto(cfg.dir, raw?.path, { date });
      // 先校验元数据、再登记回滚清单：anchor/side 非法时照片已经落盘，
      // 若不在这里回滚，它既不会进 importedFiles 也不会被 writeEntry 失败路径清掉。
      const meta = normalizePhotoMeta({
        file: imported.file,
        anchor: raw?.anchor,
        side: raw?.side,
        caption: raw?.caption
      });
      if (imported.created) importedFiles.push(imported.file);
      photos.push(meta);
    } catch (error) {
      if (imported?.created) {
        try {
          fs.unlinkSync(path.join(resolveJournalDir(cfg.dir), imported.file));
        } catch {
          // 回滚失败不掩盖原始错误。
        }
      }
      dropped.photos.push({ path: String(raw?.path ?? ''), reason: error.message });
    }
  }

  let written;
  try {
    written = writeEntry(cfg.dir, {
      text: args.text,
      scope,
      date,
      mood: args.mood,
      refs: args.refs,
      ...(doodle ? { doodle } : {}),
      ...(photos.length ? { photos } : {})
    }, {
      timeZone: cfg.timezone,
      maxChars: cfg.maxEntryChars,
      maxEntriesPerDay: cfg.maxEntriesPerDay,
      source: 'agent',
      now
    });
  } catch (error) {
    // 落库失败（磁盘满/权限等）时回滚本次新导入的照片，避免孤儿文件。
    for (const file of importedFiles) {
      try {
        fs.unlinkSync(path.join(resolveJournalDir(cfg.dir), file));
      } catch {
        // 回滚失败不掩盖原始错误。
      }
    }
    throw error;
  }
  const { entry, remaining } = written;

  // 归档清理是 best-effort：并发/权限问题不该让这次写入失败。
  try {
    pruneArchived(cfg.dir, { retentionDays: cfg.retentionDays, now });
  } catch {
    // 忽略：清理失败不影响已落库的日记。
  }

  return { entry, remaining, dropped };
}
