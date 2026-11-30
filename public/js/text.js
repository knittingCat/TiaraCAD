// Text: turns a string and a font into sketch-like profiles that can be extruded.
import { Font } from '/vendor/FontLoader.js';

// label -> file in public/vendor/fonts
export const FONTS = {
  'Sans (Helvetiker)': 'helvetiker_regular',
  'Sans Bold (Helvetiker)': 'helvetiker_bold',
  'Serif (Optimer)': 'optimer_regular',
  'Serif Bold (Optimer)': 'optimer_bold',
  'Droid Sans': 'droid_sans_regular',
  'Droid Sans Bold': 'droid_sans_bold',
  'Droid Serif': 'droid_serif_regular',
  'Droid Serif Bold': 'droid_serif_bold',
  'Droid Mono': 'droid_sans_mono_regular',
};
export const DEFAULT_FONT = 'Sans (Helvetiker)';

const loaded = new Map(); // label -> Font
const loading = new Map(); // label -> Promise

// Returns the font if it has been fetched, otherwise starts fetching and returns null.
// `onLoad` runs once the font arrives so the caller can rebuild.
export function fontIfReady(label, onLoad) {
  if (loaded.has(label)) return loaded.get(label);
  if (!loading.has(label) && FONTS[label]) {
    loading.set(
      label,
      fetch(`/vendor/fonts/${FONTS[label]}.typeface.json`)
        .then((r) => r.json())
        .then((json) => {
          loaded.set(label, new Font(json));
          if (onLoad) onLoad();
        }),
    );
  }
  return null;
}

const area = (pts) => pts.reduce((a, p, i) => a + (p[0] * pts[(i + 1) % pts.length][1] - pts[(i + 1) % pts.length][0] * p[1]), 0) / 2;

// A loop is "smooth" at an edge when it turns gently on both ends of that edge, so curves shade smoothly
// and letter corners stay sharp.
function loopOf(vs, ccw) {
  let pts = vs.map((v) => [v.x, v.y]);
  if (pts.length > 1 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-9) pts.pop();
  if ((area(pts) > 0) !== ccw) pts = pts.reverse();
  const n = pts.length;
  const dir = pts.map((p, i) => {
    const q = pts[(i + 1) % n];
    const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    return [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
  });
  const gentle = (a, b) => a[0] * b[0] + a[1] * b[1] > Math.cos((35 * Math.PI) / 180);
  const smooth = dir.map((d, i) => gentle(dir[(i - 1 + n) % n], d) && gentle(d, dir[(i + 1) % n]));
  return { pts, smooth };
}

// Profiles for the text, centred on `center` (sketch coordinates). `size` is the letter height in mm.
export function textProfiles(font, text, size, center) {
  const shapes = font.generateShapes(text, size);
  const parts = shapes.map((s) => {
    const { shape, holes } = s.extractPoints(8);
    return { outer: loopOf(shape, true), holes: holes.map((h) => loopOf(h, false)) };
  }).filter((p) => p.outer.pts.length >= 3);
  if (!parts.length) return [];
  const all = parts.flatMap((p) => p.outer.pts);
  const cx = (Math.min(...all.map((p) => p[0])) + Math.max(...all.map((p) => p[0]))) / 2;
  const cy = (Math.min(...all.map((p) => p[1])) + Math.max(...all.map((p) => p[1]))) / 2;
  const move = (L) => ({ pts: L.pts.map((p) => [p[0] - cx + center[0], p[1] - cy + center[1]]), smooth: L.smooth });
  return parts.map((p) => ({ outer: move(p.outer), holes: p.holes.map(move), area: Math.abs(area(p.outer.pts)) }));
}
