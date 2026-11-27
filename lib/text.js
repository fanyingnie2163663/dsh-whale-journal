// 文本截断：按 Unicode code point 而不是 UTF-16 code unit 切，避免把 emoji / 代理对切成半个字符。
// 只做纯字符串处理，不碰 IO 与配置，方便被 store/digest 复用。

/** 按 code point 截断，max 至少 1；未超长时原样返回。 */
export function truncateChars(value, max) {
  const source = String(value ?? '');
  const limit = Math.max(1, Math.floor(Number(max)) || 1);
  if (source.length <= limit) return source;
  let out = '';
  let count = 0;
  for (const ch of source) {
    out += ch;
    count += 1;
    if (count >= limit) break;
  }
  return out;
}
