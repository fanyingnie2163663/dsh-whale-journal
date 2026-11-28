// 简笔画 SVG 白名单：服务端净化（lib/sanitize.js）和页面重建（assets/journal.js）
// 共用这一份数据与校验，避免两份实现各改各的、静默漂移。
//
// 本文件同时被 Node（测试/插件）和浏览器（<script type="module">）加载，
// 所以只能用纯数据与纯函数，不能 import node:*。

export const DOODLE_MAX_CHARS = 8000;
export const DOODLE_SIDES = ['left', 'right', 'inline'];

export const ALLOWED_TAGS = new Set(['path', 'circle', 'line', 'polyline', 'polygon', 'ellipse']);
export const ALLOWED_ATTRS = new Set([
  'd', 'cx', 'cy', 'r', 'x1', 'y1', 'x2', 'y2', 'points',
  'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin',
  'transform', 'opacity'
]);
export const NUMERIC_ATTRS = new Set(['cx', 'cy', 'r', 'x1', 'y1', 'x2', 'y2']);

export const BAD_PATTERN = /(<script|<style|<image|<use|<foreignobject|on[a-z]+\s*=|href\s*=|javascript:|url\s*\()/i;
export const PATH_DATA = /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s+-]+$/;
export const POINTS = /^[0-9.,\s+-]+$/;
export const NUMERIC = /^[+-]?\d+(?:\.\d+)?$/;
export const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
export const TRANSFORM = /^(?:translate|rotate|scale)\(\s*[0-9.,\s+-]+\s*\)(?:\s+(?:translate|rotate|scale)\(\s*[0-9.,\s+-]+\s*\))*$/;
export const LINE_CAP = /^(?:butt|round|square)$/;
export const LINE_JOIN = /^(?:miter|round|bevel)$/;

// 常见 CSS 命名色：只收安全颜色词；url()/var()/rgb() 等函数式颜色仍会被拒。
export const NAMED_COLORS = new Set([
  'black', 'silver', 'gray', 'grey', 'white', 'maroon', 'red', 'purple', 'fuchsia', 'magenta',
  'green', 'lime', 'olive', 'yellow', 'navy', 'blue', 'teal', 'aqua', 'cyan', 'orange',
  'brown', 'pink', 'gold', 'beige', 'ivory', 'khaki', 'coral', 'salmon', 'tomato', 'crimson',
  'indigo', 'violet', 'plum', 'orchid', 'tan', 'wheat', 'skyblue', 'steelblue', 'royalblue',
  'seagreen', 'forestgreen', 'darkgreen', 'darkred', 'darkblue', 'deeppink', 'hotpink',
  'lightblue', 'lightgreen', 'lightgray', 'lightgrey', 'dimgray', 'dimgrey', 'slategray',
  'slategrey', 'chocolate', 'sienna', 'peru', 'palegreen'
]);

/** 颜色：十六进制或常见命名色（大小写不敏感）。 */
export function colorOk(value) {
  const text = String(value ?? '').trim();
  return HEX_COLOR.test(text) || NAMED_COLORS.has(text.toLowerCase());
}

export function attrValueOk(name, value) {
  switch (name) {
    case 'd':
      return PATH_DATA.test(value);
    case 'points':
      return POINTS.test(value);
    case 'fill':
      return value === 'none' || colorOk(value);
    case 'stroke':
      return value === 'currentColor' || colorOk(value);
    case 'stroke-width': {
      const n = Number(value);
      return Number.isFinite(n) && n >= 0.5 && n <= 3;
    }
    case 'stroke-linecap':
      return LINE_CAP.test(value);
    case 'stroke-linejoin':
      return LINE_JOIN.test(value);
    case 'transform':
      return TRANSFORM.test(value);
    case 'opacity': {
      const n = Number(value);
      return Number.isFinite(n) && n >= 0 && n <= 1;
    }
    default:
      return NUMERIC_ATTRS.has(name) && NUMERIC.test(value);
  }
}
