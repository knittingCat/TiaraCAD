// Pure geometry: sketch profiles, extrude and revolve. Y-up world, units are mm.
import * as THREE from 'three';

const EPS = 1e-6;
export const CIRCLE_SEGMENTS = 72;

// ---------- frames ----------
// A frame is { o, u, v, n } (arrays of 3) with u x v = n.
export function frameFromNormal(n, point = [0, 0, 0]) {
  const N = new THREE.Vector3(...n).normalize();
  const ref = Math.abs(N.y) > 0.99 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
  const U = new THREE.Vector3().crossVectors(ref, N).normalize();
  const V = new THREE.Vector3().crossVectors(N, U).normalize();
  const d = N.dot(new THREE.Vector3(...point));
  const O = N.clone().multiplyScalar(d);
  return { o: O.toArray(), u: U.toArray(), v: V.toArray(), n: N.toArray() };
}

export function toWorld(f, x, y, z = 0) {
  return [
    f.o[0] + f.u[0] * x + f.v[0] * y + f.n[0] * z,
    f.o[1] + f.u[1] * x + f.v[1] * y + f.n[1] * z,
    f.o[2] + f.u[2] * x + f.v[2] * y + f.n[2] * z,
  ];
}

function dirToWorld(f, x, y, z = 0) {
  return [
    f.u[0] * x + f.v[0] * y + f.n[0] * z,
    f.u[1] * x + f.v[1] * y + f.n[1] * z,
    f.u[2] * x + f.v[2] * y + f.n[2] * z,
  ];
}

export function frameMatrix(f) {
  const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(...f.u), new THREE.Vector3(...f.v), new THREE.Vector3(...f.n));
  m.setPosition(...f.o);
  return m;
}

export function toLocal(f, p) {
  const d = [p[0] - f.o[0], p[1] - f.o[1], p[2] - f.o[2]];
  const dot = (a) => d[0] * a[0] + d[1] * a[1] + d[2] * a[2];
  return [dot(f.u), dot(f.v)];
}

// ---------- sketch entities ----------
// { id, type: 'line', a:[x,y], b:[x,y], construction }
// { id, type: 'circle', c:[x,y], r, construction }
export function circlePoints(c, r, n = CIRCLE_SEGMENTS) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    pts.push([c[0] + r * Math.cos(t), c[1] + r * Math.sin(t)]);
  }
  return pts;
}

export function entityPolyline(e) {
  if (e.type === 'line') return { pts: [e.a, e.b], closed: false };
  return { pts: circlePoints(e.c, e.r), closed: true };
}

export function distToEntity(e, p) {
  if (e.type === 'circle') return Math.abs(Math.hypot(p[0] - e.c[0], p[1] - e.c[1]) - e.r);
  const [ax, ay] = e.a;
  const dx = e.b[0] - ax, dy = e.b[1] - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 < EPS ? 0 : ((p[0] - ax) * dx + (p[1] - ay) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (ax + t * dx), p[1] - (ay + t * dy));
}

// ---------- profiles ----------
// Loop: { pts: [[x,y]...], smooth: [bool per edge i -> i+1] }
// Profile: { outer: Loop, holes: [Loop], area }
function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

export function pointInPoly(p, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function reverseLoop(L) {
  const n = L.pts.length;
  return {
    pts: L.pts.slice().reverse(),
    smooth: L.pts.map((_, k) => L.smooth[(n - 2 - k + 2 * n) % n]),
  };
}

function orient(L, ccw) {
  return (signedArea(L.pts) > 0) === ccw ? L : reverseLoop(L);
}

function splitSegments(segs) {
  const out = [];
  for (let i = 0; i < segs.length; i++) {
    const [a, b] = segs[i];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    const ts = [0, 1];
    for (let j = 0; j < segs.length; j++) {
      if (i === j) continue;
      const [c, d] = segs[j];
      // endpoints of j lying on i
      for (const q of [c, d]) {
        const t = ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / len2;
        if (t > EPS && t < 1 - EPS) {
          const px = a[0] + t * dx - q[0], py = a[1] + t * dy - q[1];
          if (px * px + py * py < 1e-10) ts.push(t);
        }
      }
      // proper crossing
      const ex = d[0] - c[0], ey = d[1] - c[1];
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-12) continue;
      const t = ((c[0] - a[0]) * ey - (c[1] - a[1]) * ex) / den;
      const s = ((c[0] - a[0]) * dy - (c[1] - a[1]) * dx) / den;
      if (t > EPS && t < 1 - EPS && s > EPS && s < 1 - EPS) ts.push(t);
    }
    ts.sort((x, y) => x - y);
    for (let k = 0; k < ts.length - 1; k++) {
      if (ts[k + 1] - ts[k] < EPS) continue;
      out.push([
        [a[0] + ts[k] * dx, a[1] + ts[k] * dy],
        [a[0] + ts[k + 1] * dx, a[1] + ts[k + 1] * dy],
      ]);
    }
  }
  return out;
}

// Finds closed faces among line segments (planar graph face traversal).
// Returns { faces: [Loop CCW], outers: [Loop] } where outers are the outer boundaries of each connected component.
function lineFaces(segs) {
  const key = (p) => `${Math.round(p[0] * 1e5)},${Math.round(p[1] * 1e5)}`;
  const nodeIds = new Map();
  const nodes = [];
  const idOf = (p) => {
    const k = key(p);
    if (!nodeIds.has(k)) {
      nodeIds.set(k, nodes.length);
      nodes.push(p);
    }
    return nodeIds.get(k);
  };
  const edgeKeys = new Set();
  let edges = [];
  for (const [p, q] of splitSegments(segs)) {
    const a = idOf(p), b = idOf(q);
    if (a === b) continue;
    const k = a < b ? `${a}-${b}` : `${b}-${a}`;
    if (edgeKeys.has(k)) continue;
    edgeKeys.add(k);
    edges.push([a, b]);
  }
  // prune dangling edges
  for (let changed = true; changed; ) {
    changed = false;
    const deg = new Array(nodes.length).fill(0);
    for (const [a, b] of edges) { deg[a]++; deg[b]++; }
    const kept = edges.filter(([a, b]) => deg[a] > 1 && deg[b] > 1);
    if (kept.length !== edges.length) { edges = kept; changed = true; }
  }
  // half-edges: 2k = a->b, 2k+1 = b->a
  const origin = (h) => edges[h >> 1][h & 1];
  const dest = (h) => edges[h >> 1][1 - (h & 1)];
  const out = nodes.map(() => []);
  edges.forEach((_, k) => { out[edges[k][0]].push(2 * k); out[edges[k][1]].push(2 * k + 1); });
  const angle = (h) => {
    const p = nodes[origin(h)], q = nodes[dest(h)];
    return Math.atan2(q[1] - p[1], q[0] - p[0]);
  };
  const posInList = new Map();
  out.forEach((list) => {
    list.sort((x, y) => angle(x) - angle(y));
    list.forEach((h, i) => posInList.set(h, i));
  });
  const visited = new Set();
  const faces = [], outers = [];
  for (let h0 = 0; h0 < edges.length * 2; h0++) {
    if (visited.has(h0)) continue;
    const pts = [];
    let h = h0;
    while (!visited.has(h)) {
      visited.add(h);
      pts.push(nodes[origin(h)]);
      const list = out[dest(h)];
      const k = posInList.get(h ^ 1);
      h = list[(k - 1 + list.length) % list.length];
    }
    if (pts.length < 3) continue;
    const loop = { pts, smooth: pts.map(() => false) };
    if (signedArea(pts) > 1e-9) faces.push(loop);
    else if (signedArea(pts) < -1e-9) outers.push(orient(loop, true));
  }
  return { faces, outers };
}

export function computeProfiles(entities) {
  const regions = []; // { loop (CCW), area }
  const holeCandidates = []; // { loop (CCW), area }
  for (const e of entities) {
    if (e.type !== 'circle' || e.construction || e.r < EPS) continue;
    const loop = { pts: circlePoints(e.c, e.r), smooth: new Array(CIRCLE_SEGMENTS).fill(true) };
    const area = signedArea(loop.pts);
    regions.push({ loop, area });
    holeCandidates.push({ loop, area });
  }
  const segs = entities
    .filter((e) => e.type === 'line' && !e.construction && Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]) > EPS)
    .map((e) => [e.a, e.b]);
  if (segs.length >= 3) {
    const { faces, outers } = lineFaces(segs);
    for (const loop of faces) regions.push({ loop, area: signedArea(loop.pts) });
    for (const loop of outers) holeCandidates.push({ loop, area: signedArea(loop.pts) });
  }
  const profiles = regions.map((r) => ({ outer: r.loop, holes: [], area: r.area }));
  for (const h of holeCandidates) {
    let best = null;
    for (const p of profiles) {
      if (p.area <= h.area * (1 + 1e-6) + 1e-9) continue;
      if (!pointInPoly(h.loop.pts[0], p.outer.pts)) continue;
      if (!best || p.area < best.area) best = p;
    }
    if (best) best.holes.push(orient(h.loop, false));
  }
  return profiles;
}

export function inProfile(p, prof) {
  return pointInPoly(p, prof.outer.pts) && !prof.holes.some((h) => pointInPoly(p, h.pts));
}

// Index of the smallest profile containing point p, or -1.
export function profileAt(profiles, p) {
  let best = -1;
  profiles.forEach((prof, i) => {
    if (inProfile(p, prof) && (best < 0 || prof.area < profiles[best].area)) best = i;
  });
  return best;
}

// ---------- mesh building ----------
class Builder {
  constructor() { this.pos = []; this.nor = []; this.planar = []; }
  tri(a, b, c, na, nb, nc, planar) {
    this.pos.push(...a, ...b, ...c);
    this.nor.push(...na, ...nb, ...nc);
    this.planar.push(planar ? 1 : 0);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.userData.planar = Uint8Array.from(this.planar);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

const norm2 = (v) => {
  const l = Math.hypot(v[0], v[1]);
  return l < EPS ? [0, 0] : [v[0] / l, v[1] / l];
};

// Per-edge [startNormal, endNormal] (outward for CCW outer loops / CW holes).
function edgeVertexNormals(pts, smooth) {
  const n = pts.length;
  const e = pts.map((p, i) => {
    const q = pts[(i + 1) % n];
    return norm2([q[1] - p[1], -(q[0] - p[0])]);
  });
  return pts.map((_, i) => {
    const prev = (i - 1 + n) % n, next = (i + 1) % n;
    let s = e[i], t = e[i];
    if (smooth[i] && smooth[prev]) s = norm2([e[i][0] + e[prev][0], e[i][1] + e[prev][1]]) ;
    if (smooth[i] && smooth[next]) t = norm2([e[i][0] + e[next][0], e[i][1] + e[next][1]]);
    if (s[0] === 0 && s[1] === 0) s = e[i];
    if (t[0] === 0 && t[1] === 0) t = e[i];
    return [s, t];
  });
}

function capTriangles(profile) {
  const all = [...profile.outer.pts, ...profile.holes.flatMap((h) => h.pts)];
  const v2 = (pts) => pts.map((p) => new THREE.Vector2(p[0], p[1]));
  const tris = THREE.ShapeUtils.triangulateShape(v2(profile.outer.pts), profile.holes.map((h) => v2(h.pts)));
  return tris.map(([i, j, k]) => {
    const cross = (all[j][0] - all[i][0]) * (all[k][1] - all[i][1]) - (all[j][1] - all[i][1]) * (all[k][0] - all[i][0]);
    return cross < 0 ? [all[i], all[k], all[j]] : [all[i], all[j], all[k]];
  });
}

// items: [{ profile, frame }]; extrudes from z0 to z0 + h along the sketch normal.
export function extrudeGeometry(items, z0, h) {
  if (!(h > EPS)) throw new Error('Distance must not be zero');
  const b = new Builder();
  const z1 = z0 + h;
  for (const { profile, frame } of items) {
    for (const L of [profile.outer, ...profile.holes]) {
      const vn = edgeVertexNormals(L.pts, L.smooth);
      const n = L.pts.length;
      for (let i = 0; i < n; i++) {
        const p = L.pts[i], q = L.pts[(i + 1) % n];
        const A = toWorld(frame, p[0], p[1], z0), B = toWorld(frame, q[0], q[1], z0);
        const C = toWorld(frame, q[0], q[1], z1), D = toWorld(frame, p[0], p[1], z1);
        const na = dirToWorld(frame, vn[i][0][0], vn[i][0][1]);
        const nb = dirToWorld(frame, vn[i][1][0], vn[i][1][1]);
        const planar = !L.smooth[i];
        b.tri(A, B, C, na, nb, nb, planar);
        b.tri(A, C, D, na, nb, na, planar);
      }
    }
    const up = frame.n, down = frame.n.map((x) => -x);
    for (const [p, q, r] of capTriangles(profile)) {
      b.tri(toWorld(frame, p[0], p[1], z1), toWorld(frame, q[0], q[1], z1), toWorld(frame, r[0], r[1], z1), up, up, up, true);
      b.tri(toWorld(frame, p[0], p[1], z0), toWorld(frame, r[0], r[1], z0), toWorld(frame, q[0], q[1], z0), down, down, down, true);
    }
  }
  return b.geometry();
}

// axis: { a:[x,y], d:[dx,dy] } in sketch coordinates (d is normalized here).
export function revolveGeometry(items, axis, angleDeg) {
  if (!(angleDeg > EPS)) throw new Error('Angle must be greater than zero');
  const full = angleDeg >= 360 - 1e-9;
  const angle = Math.min(angleDeg, 360) * (Math.PI / 180);
  const [dx, dy] = norm2(axis.d);
  if (dx === 0 && dy === 0) throw new Error('Axis has no length');
  const b = new Builder();
  const steps = Math.max(6, Math.ceil((angle / (Math.PI * 2)) * 96));

  for (const { profile, frame } of items) {
    // to (s, rr): s along axis, rr signed distance from axis
    const toSR = (p) => {
      const qx = p[0] - axis.a[0], qy = p[1] - axis.a[1];
      return [qx * dx + qy * dy, dx * qy - dy * qx];
    };
    const loops = [profile.outer, ...profile.holes].map((L) => ({ pts: L.pts.map(toSR), smooth: L.smooth }));
    const all = loops.flatMap((L) => L.pts.map((p) => p[1]));
    const hi = Math.max(...all), lo = Math.min(...all);
    if (hi > 1e-5 && lo < -1e-5) throw new Error('Profile crosses the axis of revolution');
    const sign = hi > 1e-5 ? 1 : -1;
    const sr = loops.map((L, i) => {
      const pts = L.pts.map(([s, rr]) => [s, Math.abs(rr)]);
      const loop = { pts, smooth: L.smooth };
      return orient(loop, i === 0);
    });
    const D3 = dirToWorld(frame, dx, dy);
    const R3 = dirToWorld(frame, -dy * sign, dx * sign);
    const W3 = [
      D3[1] * R3[2] - D3[2] * R3[1],
      D3[2] * R3[0] - D3[0] * R3[2],
      D3[0] * R3[1] - D3[1] * R3[0],
    ];
    const A3 = toWorld(frame, axis.a[0], axis.a[1]);
    const radial = (t) => R3.map((x, i) => x * Math.cos(t) + W3[i] * Math.sin(t));
    const tangent = (t) => R3.map((x, i) => -x * Math.sin(t) + W3[i] * Math.cos(t));
    const P = (s, r, t) => {
      const rad = radial(t);
      return A3.map((x, i) => x + D3[i] * s + rad[i] * r);
    };
    const N3 = (ns, nr, t) => {
      const rad = radial(t);
      return D3.map((x, i) => x * ns + rad[i] * nr);
    };

    for (const L of sr) {
      const vn = edgeVertexNormals(L.pts, L.smooth);
      const n = L.pts.length;
      for (let i = 0; i < n; i++) {
        const p = L.pts[i], q = L.pts[(i + 1) % n];
        // edge lies on a flat disc (perpendicular to axis) and isn't flagged smooth
        const planar = !L.smooth[i] && Math.abs(q[0] - p[0]) < 1e-9;
        for (let j = 0; j < steps; j++) {
          const t0 = (angle * j) / steps, t1 = (angle * (j + 1)) / steps;
          const A = P(p[0], p[1], t0), B = P(q[0], q[1], t0);
          const C = P(q[0], q[1], t1), D = P(p[0], p[1], t1);
          const na0 = N3(vn[i][0][0], vn[i][0][1], t0), nb0 = N3(vn[i][1][0], vn[i][1][1], t0);
          const na1 = N3(vn[i][0][0], vn[i][0][1], t1), nb1 = N3(vn[i][1][0], vn[i][1][1], t1);
          b.tri(A, B, C, na0, nb0, nb1, planar);
          b.tri(A, C, D, na0, nb1, na1, planar);
        }
      }
    }
    if (!full) {
      const capProfile = { outer: sr[0], holes: sr.slice(1) };
      const t0 = 0, t1 = angle;
      const back = tangent(t0).map((x) => -x), fwd = tangent(t1);
      for (const [p, q, r] of capTriangles(capProfile)) {
        b.tri(P(p[0], p[1], t1), P(q[0], q[1], t1), P(r[0], r[1], t1), fwd, fwd, fwd, true);
        b.tri(P(p[0], p[1], t0), P(r[0], r[1], t0), P(q[0], q[1], t0), back, back, back, true);
      }
    }
  }
  return b.geometry();
}

// Triangles of the planar face containing triangle `tri` (same normal and plane offset).
export function coplanarTriangles(geometry, tri) {
  const pos = geometry.attributes.position;
  const planar = geometry.userData.planar;
  const get = (t, k) => new THREE.Vector3().fromBufferAttribute(pos, t * 3 + k);
  const a = get(tri, 0), b = get(tri, 1), c = get(tri, 2);
  const n = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
  const d = n.dot(a);
  const out = [];
  for (let t = 0; t < pos.count / 3; t++) {
    if (planar && !planar[t]) continue;
    const p = get(t, 0), q = get(t, 1), r = get(t, 2);
    const m = new THREE.Vector3().crossVectors(q.clone().sub(p), r.clone().sub(p)).normalize();
    if (m.dot(n) > 0.9999 && Math.abs(n.dot(p) - d) < 1e-4 && Math.abs(n.dot(q) - d) < 1e-4 && Math.abs(n.dot(r) - d) < 1e-4) out.push([p, q, r]);
  }
  return { normal: n, triangles: out };
}
