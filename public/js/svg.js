// SVG import: turns the paths of an SVG file into sketch lines.
import { SVGLoader } from '/vendor/SVGLoader.js';

const MAX_SEGMENTS = 4000;

// Parses SVG text. Points are in SVG units with y flipped (up is positive).
export function parseSvg(text) {
  const data = new SVGLoader().parse(text);
  const loops = [];
  for (const path of data.paths) {
    for (const sub of path.subPaths) {
      const raw = sub.getPoints(12).map((p) => [p.x, -p.y]);
      const pts = raw.filter((p, i) => i === 0 || Math.hypot(p[0] - raw[i - 1][0], p[1] - raw[i - 1][1]) > 1e-9);
      if (pts.length < 2) continue;
      const closed = sub.autoClose || Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-6;
      if (closed && pts.length > 2 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-6) pts.pop();
      loops.push({ pts, closed });
    }
  }
  const all = loops.flatMap((l) => l.pts);
  if (!all.length) throw new Error('No shapes found in that SVG');
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const minx = Math.min(...xs), maxx = Math.max(...xs), miny = Math.min(...ys), maxy = Math.max(...ys);
  const width = maxx - minx, height = maxy - miny;
  if (!(width > 0) && !(height > 0)) throw new Error('That SVG has no size');
  const segments = loops.reduce((n, l) => n + (l.closed ? l.pts.length : l.pts.length - 1), 0);
  if (segments > MAX_SEGMENTS) throw new Error(`That SVG is too detailed (${segments} segments, the limit is ${MAX_SEGMENTS}). Simplify it first.`);
  return { loops, width, height, cx: (minx + maxx) / 2, cy: (miny + maxy) / 2 };
}

// Sketch lines for the parsed SVG, scaled so it is `widthMm` wide and centred on `center`.
export function svgEntities(parsed, widthMm, center) {
  const s = widthMm / (parsed.width > 0 ? parsed.width : parsed.height);
  const map = (p) => [(p[0] - parsed.cx) * s + center[0], (p[1] - parsed.cy) * s + center[1]];
  const out = [];
  for (const { pts, closed } of parsed.loops) {
    const n = pts.length;
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = map(pts[i]), b = map(pts[(i + 1) % n]);
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-9) out.push({ type: 'line', a, b, construction: true }); // lines only: construction lines are not shaded as profiles
    }
  }
  return out;
}

export const svgHeightFor = (parsed, widthMm) => widthMm * (parsed.height / (parsed.width > 0 ? parsed.width : parsed.height));
