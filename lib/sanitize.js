// 简笔画 SVG 净化：只放行「线条画」需要的标签和属性，拒绝脚本/事件/外链。
//
// 设计：整串必须由允许的标签与空白组成——不做宽松替换，避免把危险内容
// 「洗掉一部分」后继续渲染。任何不合规都返回 { ok:false, reason }，不抛错，
// 由调用方决定丢弃（写日记仍然成功）。

import { ALLOWED_ATTRS, ALLOWED_TAGS, BAD_PATTERN, DOODLE_MAX_CHARS, DOODLE_SIDES, attrValueOk } from '../assets/doodle-policy.js';

export { DOODLE_MAX_CHARS, DOODLE_SIDES };

// 可选的一层外层 <svg> 包装（模型常直接贴整段 SVG）：只放行这四种标准属性，
// 校验后剥掉外壳，内部图元仍走同一套白名单。
const OUTER_SVG_ATTRS = new Set(['width', 'height', 'viewbox', 'xmlns']);
const SVG_NS = 'http://www.w3.org/2000/svg';
const SVG_LENGTH = /^\d+(?:\.\d+)?(?:px)?$/i;
const VIEWBOX = /^[+-]?\d+(?:\.\d+)?(?:[\s,]+[+-]?\d+(?:\.\d+)?){3}$/;

/**
 * 识别并剥掉可选的一层外层 svg。
 * 返回 { inner }（无包装时原样返回）或 { error }。
 */
function unwrapOuterSvg(src) {
  if (!/^<svg\b/i.test(src)) return { inner: src };
  const open = /^<svg((?:\s+[a-zA-Z][\w:-]*\s*=\s*"[^"]*")*)\s*>/i.exec(src);
  if (!open) return { error: '外层 svg 格式非法' };
  if (!/<\/svg>$/i.test(src)) return { error: '外层 svg 未闭合' };

  const attrText = open[1] ?? '';
  const attrRe = /([a-zA-Z][\w:-]*)\s*=\s*"([^"]*)"/g;
  const seen = new Set();
  let attr;
  while ((attr = attrRe.exec(attrText)) !== null) {
    const name = attr[1].toLowerCase();
    if (!OUTER_SVG_ATTRS.has(name)) return { error: `外层 svg 不允许的属性 ${name}` };
    if (seen.has(name)) return { error: `外层 svg 重复属性 ${name}` };
    seen.add(name);
    const value = attr[2].trim();
    if (name === 'xmlns') {
      if (value !== SVG_NS) return { error: '外层 svg 的 xmlns 非法' };
    } else if (name === 'viewbox') {
      if (!VIEWBOX.test(value)) return { error: '外层 svg 的 viewBox 非法' };
    } else if (!SVG_LENGTH.test(value)) {
      return { error: `外层 svg 的 ${name} 非法` };
    }
  }
  attrRe.lastIndex = 0;
  if (attrText.replace(attrRe, '').trim()) return { error: '外层 svg 属性格式非法' };
  return { inner: src.slice(open[0].length, -'</svg>'.length) };
}

function sanitizeSvg(input) {
  const src = String(input ?? '').trim();
  if (!src) return { ok: false, reason: 'svg 为空' };
  if (src.length > DOODLE_MAX_CHARS) return { ok: false, reason: 'svg 过长' };

  const wrapped = unwrapOuterSvg(src);
  if (wrapped.error) return { ok: false, reason: wrapped.error };
  const inner = wrapped.inner;
  if (BAD_PATTERN.test(inner)) return { ok: false, reason: 'svg 含不允许的内容' };

  const tagRe = /<([a-zA-Z][\w:-]*)((?:\s+[a-zA-Z][\w:-]*\s*=\s*"[^"]*")*)\s*\/?>/g;
  const attrRe = /([a-zA-Z][\w:-]*)\s*=\s*"([^"]*)"/g;
  const out = [];
  let cursor = 0;
  let match;

  while ((match = tagRe.exec(inner)) !== null) {
    if (inner.slice(cursor, match.index).trim()) {
      return { ok: false, reason: 'svg 含标签外的文本' };
    }
    const tag = match[1].toLowerCase();
    if (!ALLOWED_TAGS.has(tag)) return { ok: false, reason: `不允许的标签 ${tag}` };

    const attrText = match[2] ?? '';
    const attrs = [];
    const names = new Set();
    let attr;
    while ((attr = attrRe.exec(attrText)) !== null) {
      const name = attr[1].toLowerCase();
      if (!ALLOWED_ATTRS.has(name)) return { ok: false, reason: `不允许的属性 ${name}` };
      // 浏览器解析重复属性会整段失败；这里明确拒绝，避免「存进去却画不出来」。
      if (names.has(name)) return { ok: false, reason: `重复属性 ${name}` };
      names.add(name);
      if (!attrValueOk(name, attr[2])) return { ok: false, reason: `属性值非法 ${name}` };
      attrs.push(`${name}="${attr[2]}"`);
    }
    attrRe.lastIndex = 0;
    if (attrText.replace(attrRe, '').trim()) {
      return { ok: false, reason: '属性格式非法' };
    }
    attrRe.lastIndex = 0;

    out.push(`<${tag}${attrs.length ? ` ${attrs.join(' ')}` : ''}/>`);
    cursor = match.index + match[0].length;
  }

  if (inner.slice(cursor).trim()) return { ok: false, reason: 'svg 含标签外的文本' };
  if (out.length === 0) return { ok: false, reason: 'svg 没有可用图元' };
  return { ok: true, svg: out.join('') };
}

export function sanitizeDoodle(input) {
  if (!input || typeof input !== 'object') {
    return { ok: false, reason: 'doodle 必须是对象' };
  }
  const svg = sanitizeSvg(input.svg);
  if (!svg.ok) return svg;

  const anchor = String(input.anchor ?? '').trim();
  if (!anchor || anchor.length > 80) {
    return { ok: false, reason: 'anchor 需要 1–80 字' };
  }
  const side = input.side === undefined ? 'right' : String(input.side);
  if (!DOODLE_SIDES.includes(side)) {
    return { ok: false, reason: 'side 只能是 left/right/inline' };
  }
  return { ok: true, value: { svg: svg.svg, anchor, side } };
}
