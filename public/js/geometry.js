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
    .filter((e) => e.type === 'line' && !e.construction && !e.noFill && Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]) > EPS)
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

// Revolves profiles about an axis in 3D: axis = { point: [x, y, z], dir: [x, y, z] } in world coordinates.
// The axis must be parallel to each profile's plane (it may sit off the plane, e.g. a screw's own axis).
export function revolveGeometry(items, axis, angleDeg) {
  if (!(angleDeg > EPS)) throw new Error('Angle must be greater than zero');
  const full = angleDeg >= 360 - 1e-9;
  const angle = (Math.min(angleDeg, 360) * Math.PI) / 180;
  const D = new THREE.Vector3(...axis.dir).normalize();
  const A = new THREE.Vector3(...axis.point);
  const steps = Math.max(6, Math.ceil((angle / (Math.PI * 2)) * 96));
  const bld = new Builder();
  const rotDir = (v, t) => v.clone().applyAxisAngle(D, t);
  const rotPoint = (p, t) => rotDir(p.clone().sub(A), t).add(A);
  const unitOr = (v, fallback) => (v.lengthSq() > 1e-18 ? v.normalize() : fallback.clone());

  for (const { profile, frame } of items) {
    const n = new THREE.Vector3(...frame.n);
    if (Math.abs(D.dot(n)) > 1e-6) throw new Error('The axis must be parallel to the profile. Choose another axis.');
    const pt = (x, y) => new THREE.Vector3(...toWorld(frame, x, y));
    const loops = [profile.outer, ...profile.holes];
    const sides = loops.flatMap((L) => L.pts.map(([x, y]) => new THREE.Vector3().crossVectors(D, pt(x, y).sub(A)).dot(n)));
    const hi = Math.max(...sides), lo = Math.min(...sides);
    if (hi > 1e-5 && lo < -1e-5) throw new Error('The axis runs through the middle of this profile, which would sweep the same ring twice. Pick an axis that stays on one side of it.');
    if (hi < 1e-5 && lo > -1e-5) throw new Error('Profile lies on the axis');
    const k = hi > 1e-5 ? 1 : -1; // which way the sweep moves relative to the profile normal

    const emit = (p, q, r) => { // p, q, r: { p: Vector3, n: Vector3 }; k < 0 flips the winding
      const area = new THREE.Vector3().crossVectors(q.p.clone().sub(p.p), r.p.clone().sub(p.p)).length();
      if (area < 1e-12) return;
      return [p, q, r];
    };
    const tri = (t, planar) => {
      if (!t) return;
      const [p, q, r] = k > 0 ? t : [t[0], t[2], t[1]];
      bld.tri(p.p.toArray(), q.p.toArray(), r.p.toArray(), p.n.toArray(), q.n.toArray(), r.n.toArray(), planar);
    };

    for (const L of loops) {
      const pts = L.pts.map(([x, y]) => pt(x, y));
      const m = pts.length;
      const dirs = pts.map((p, i) => unitOr(pts[(i + 1) % m].clone().sub(p), new THREE.Vector3(1, 0, 0)));
      const radial = pts.map((p) => { const w = p.clone().sub(A); return w.sub(D.clone().multiplyScalar(w.dot(D))); });
      const tStart = (i) => (L.smooth[i] && L.smooth[(i - 1 + m) % m] ? unitOr(dirs[i].clone().add(dirs[(i - 1 + m) % m]), dirs[i]) : dirs[i]);
      const tEnd = (i) => (L.smooth[i] && L.smooth[(i + 1) % m] ? unitOr(dirs[i].clone().add(dirs[(i + 1) % m]), dirs[i]) : dirs[i]);
      const vert = (i, other, T0, t) => {
        const r = radial[i].lengthSq() < 1e-18 ? radial[other] : radial[i]; // on the axis: borrow the other end's direction
        const S = new THREE.Vector3().crossVectors(D, rotDir(unitOr(r.clone(), new THREE.Vector3(1, 0, 0)), t));
        const N = unitOr(new THREE.Vector3().crossVectors(rotDir(T0, t), S), n).multiplyScalar(k);
        return { p: rotPoint(pts[i], t), n: N };
      };
      for (let i = 0; i < m; i++) {
        const o = (i + 1) % m;
        const planar = !L.smooth[i] && Math.abs(dirs[i].dot(D)) < 1e-6; // a flat ring perpendicular to the axis
        const ts = tStart(i), te = tEnd(i);
        for (let j = 0; j < steps; j++) {
          const t0 = (angle * j) / steps, t1 = (angle * (j + 1)) / steps;
          const a0 = vert(i, o, ts, t0), b0 = vert(o, i, te, t0), c1 = vert(o, i, te, t1), d1 = vert(i, o, ts, t1);
          tri(emit(a0, b0, c1), planar);
          tri(emit(a0, c1, d1), planar);
        }
      }
    }
    if (!full) { // flat caps at both ends of a partial sweep
      const nEnd = rotDir(n, angle).multiplyScalar(k), nStart = n.clone().multiplyScalar(-k);
      for (const [p, q, r] of capTriangles(profile)) {
        const w = [p, q, r].map(([x, y]) => pt(x, y));
        const e = w.map((v) => rotPoint(v, angle));
        const end = k > 0 ? [0, 1, 2] : [0, 2, 1], start = k > 0 ? [0, 2, 1] : [0, 1, 2];
        bld.tri(...end.map((i) => e[i].toArray()), ...end.map(() => nEnd.toArray()), true);
        bld.tri(...start.map((i) => w[i].toArray()), ...start.map(() => nStart.toArray()), true);
      }
    }
  }
  return bld.geometry();
}

// The connected flat face that contains triangle `tri`, as profiles in the face's own frame
// (so it can be extruded like a sketch profile). Returns { frame, profiles } or null for a curved or empty face.
export function facePatch(geometry, tri) {
  const pos = geometry.attributes.position.array, planar = geometry.userData.planar;
  const tn = triNormals(geometry);
  const n0 = [tn[tri * 3], tn[tri * 3 + 1], tn[tri * 3 + 2]];
  if ((planar && !planar[tri]) || (!n0[0] && !n0[1] && !n0[2])) return null;
  const d0 = n0[0] * pos[tri * 9] + n0[1] * pos[tri * 9 + 1] + n0[2] * pos[tri * 9 + 2];
  const flat = (t) => {
    if (planar && !planar[t]) return false;
    if (tn[t * 3] * n0[0] + tn[t * 3 + 1] * n0[1] + tn[t * 3 + 2] * n0[2] < 0.9999) return false;
    for (let k = 0; k < 3; k++) {
      const i = t * 9 + k * 3;
      if (Math.abs(n0[0] * pos[i] + n0[1] * pos[i + 1] + n0[2] * pos[i + 2] - d0) > 1e-4) return false;
    }
    return true;
  };
  const Q = 1e3;
  const key = (i) => `${Math.round(pos[i] * Q)},${Math.round(pos[i + 1] * Q)},${Math.round(pos[i + 2] * Q)}`;
  const count = pos.length / 9;
  const edgeTris = new Map(); // undirected edge -> coplanar triangles on it
  for (let t = 0; t < count; t++) {
    if (!flat(t)) continue;
    for (let k = 0; k < 3; k++) {
      const a = key(t * 9 + k * 3), b = key(t * 9 + ((k + 1) % 3) * 3);
      const ek = a < b ? a + '|' + b : b + '|' + a;
      if (!edgeTris.has(ek)) edgeTris.set(ek, []);
      edgeTris.get(ek).push(t);
    }
  }
  // grow the region from the clicked triangle across shared edges
  const region = new Set([tri]);
  const queue = [tri];
  while (queue.length) {
    const t = queue.pop();
    for (let k = 0; k < 3; k++) {
      const a = key(t * 9 + k * 3), b = key(t * 9 + ((k + 1) % 3) * 3);
      for (const u of edgeTris.get(a < b ? a + '|' + b : b + '|' + a) || []) if (!region.has(u)) { region.add(u); queue.push(u); }
    }
  }
  // boundary = directed edges whose reverse is not in the region
  const dir = new Map();
  const pt = new Map();
  for (const t of region) {
    for (let k = 0; k < 3; k++) {
      const i = t * 9 + k * 3, j = t * 9 + ((k + 1) % 3) * 3;
      const a = key(i), b = key(j);
      pt.set(a, [pos[i], pos[i + 1], pos[i + 2]]);
      pt.set(b, [pos[j], pos[j + 1], pos[j + 2]]);
      dir.set(a + '>' + b, [a, b]);
    }
  }
  const out = new Map();
  for (const [a, b] of dir.values()) {
    if (dir.has(b + '>' + a)) continue;
    if (!out.has(a)) out.set(a, []);
    out.get(a).push(b);
  }
  const frame = frameFromNormal(n0, [pos[tri * 9], pos[tri * 9 + 1], pos[tri * 9 + 2]]);
  const loops = [];
  const used = new Set();
  for (const [start, nexts] of out) {
    for (const first of nexts) {
      if (used.has(start + '>' + first)) continue;
      const ring = [];
      let a = start, b = first;
      while (!used.has(a + '>' + b)) {
        used.add(a + '>' + b);
        ring.push(toLocal(frame, pt.get(a)));
        a = b;
        const options = (out.get(a) || []).filter((c) => !used.has(a + '>' + c));
        if (!options.length) break;
        b = options[0];
      }
      if (ring.length >= 3) loops.push(ring);
    }
  }
  // drop collinear points (the boolean step leaves many), then work out which edges are curved
  const tidy = (ring) => {
    let pts = ring;
    for (let changed = true; changed && pts.length > 3; ) {
      changed = false;
      for (let i = 0; i < pts.length && pts.length > 3; i++) {
        const p = pts[(i - 1 + pts.length) % pts.length], q = pts[i], r = pts[(i + 1) % pts.length];
        const cr = (q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]);
        const l = Math.hypot(q[0] - p[0], q[1] - p[1]) * Math.hypot(r[0] - q[0], r[1] - q[1]);
        if (l > 0 && Math.abs(cr) / l < 1e-4 && (q[0] - p[0]) * (r[0] - q[0]) + (q[1] - p[1]) * (r[1] - q[1]) > 0) { pts = pts.filter((_, k) => k !== i); changed = true; break; }
      }
    }
    const n = pts.length;
    const d = pts.map((p, i) => {
      const q = pts[(i + 1) % n];
      const l = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
      return [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
    });
    const gentle = (a, b) => a[0] * b[0] + a[1] * b[1] > Math.cos((35 * Math.PI) / 180);
    return { pts, smooth: d.map((v, i) => gentle(d[(i - 1 + n) % n], v) && gentle(v, d[(i + 1) % n])) };
  };
  const outers = [], holes = [];
  for (const ring of loops) (signedArea(ring) > 0 ? outers : holes).push(tidy(ring));
  if (!outers.length) return null;
  const profiles = outers.map((outer) => ({ outer, holes: [], area: signedArea(outer.pts) }));
  for (const h of holes) {
    const host = profiles.find((p) => pointInPoly(h.pts[0], p.outer.pts));
    if (host) host.holes.push(h);
  }
  return { frame, profiles, tris: [...region] };
}

// A copy of the geometry moved by `offset` ([x, y, z] in mm). Normals and flat-face flags carry over.
export function translateGeometry(g, offset) {
  const pos = g.attributes.position.array.slice();
  for (let i = 0; i < pos.length; i++) pos[i] += offset[i % 3];
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', g.attributes.normal.clone());
  if (g.userData.planar) out.userData.planar = g.userData.planar;
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

// A copy of the geometry turned by `angles` ([x, y, z] in degrees) about `center`. Normals and flat-face flags carry over.
export function rotateGeometry(g, angles, center) {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...angles.map((a) => (a * Math.PI) / 180), 'XYZ'));
  const c = new THREE.Vector3(...center);
  const v = new THREE.Vector3();
  const turn = (attr, about) => {
    const arr = attr.array.slice();
    for (let i = 0; i < arr.length; i += 3) {
      v.set(arr[i], arr[i + 1], arr[i + 2]).sub(about).applyQuaternion(q).add(about);
      arr[i] = v.x; arr[i + 1] = v.y; arr[i + 2] = v.z;
    }
    return new THREE.BufferAttribute(arr, 3);
  };
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', turn(g.attributes.position, c));
  out.setAttribute('normal', turn(g.attributes.normal, new THREE.Vector3()));
  if (g.userData.planar) out.userData.planar = g.userData.planar;
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

// Closed loop of 2D points resampled to n points of equal arc length.
function resampleLoop(pts, n) {
  const m = pts.length;
  const len = pts.map((p, i) => Math.hypot(pts[(i + 1) % m][0] - p[0], pts[(i + 1) % m][1] - p[1]));
  const total = len.reduce((a, b) => a + b, 0);
  const out = [];
  let seg = 0, acc = 0;
  for (let k = 0; k < n; k++) {
    const target = (k * total) / n;
    while (acc + len[seg] < target - 1e-12 && seg < m - 1) { acc += len[seg]; seg++; }
    const t = len[seg] > 0 ? (target - acc) / len[seg] : 0;
    const p = pts[seg], q = pts[(seg + 1) % m];
    out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
  }
  return out;
}

// Loft between two profiles (outer loops only). The loops are matched point to point: directly when
// they have the same number of points, otherwise both are resampled to 72 points.
export function loftGeometry(items) {
  if (items.length !== 2) throw new Error('Select exactly two profiles to loft');
  if (items.some((i) => i.profile.holes.length)) throw new Error('Loft profiles cannot have holes yet');
  const same = items[0].profile.outer.pts.length === items[1].profile.outer.pts.length;
  const N = same ? items[0].profile.outer.pts.length : 72;
  const rings = items.map(({ profile, frame }) => {
    const L = profile.outer;
    return { frame, p2: same ? L.pts.map((p) => p.slice()) : resampleLoop(L.pts, N), smooth: same ? L.smooth.slice() : new Array(N).fill(true) };
  });
  const world = (r) => r.p2.map(([x, y]) => new THREE.Vector3(...toWorld(r.frame, x, y)));
  const areaVec = (pts) => {
    const s = new THREE.Vector3();
    pts.forEach((p, i) => s.add(new THREE.Vector3().crossVectors(p, pts[(i + 1) % pts.length])));
    return s;
  };
  let [a, b] = rings;
  let pa = world(a), pb = world(b);
  if (areaVec(pa).dot(areaVec(pb)) < 0) { // make both loops run the same way round
    b = { ...b, p2: b.p2.slice().reverse(), smooth: b.p2.map((_, k) => b.smooth[(N - 2 - k + 2 * N) % N]) };
    pb = world(b);
  }
  let shift = 0, best = Infinity;
  for (let s = 0; s < N; s++) {
    let d = 0;
    for (let i = 0; i < N; i++) d += pa[i].distanceToSquared(pb[(i + s) % N]);
    if (d < best) { best = d; shift = s; }
  }
  b = { ...b, p2: b.p2.map((_, i) => b.p2[(i + shift) % N]), smooth: b.smooth.map((_, i) => b.smooth[(i + shift) % N]) };
  pb = world(b);

  const smooth = a.smooth;
  const qn = pa.map((_, i) => {
    const j = (i + 1) % N;
    const n = new THREE.Vector3().crossVectors(pa[j].clone().sub(pa[i]), pb[j].clone().sub(pa[i]));
    if (n.lengthSq() < 1e-18) n.crossVectors(pb[i].clone().sub(pa[i]), pb[j].clone().sub(pa[i]));
    return n.normalize();
  });
  const centre = new THREE.Vector3();
  [...pa, ...pb].forEach((p) => centre.add(p));
  centre.divideScalar(2 * N);
  let flux = 0;
  qn.forEach((n, i) => flux += n.dot(pa[i].clone().add(pb[(i + 1) % N]).multiplyScalar(0.5).sub(centre)));
  const flip = flux < 0;
  const at = (i, side) => { // normal at ring vertex i for the quad on `side` (0: starts at i, 1: ends at i)
    const own = side === 0 ? i : (i - 1 + N) % N, other = side === 0 ? (i - 1 + N) % N : i;
    return smooth[own] && smooth[other] ? qn[own].clone().add(qn[other]).normalize() : qn[own].clone();
  };
  const bld = new Builder();
  const emit = (p, q, r, np, nq, nr, planar) => {
    if (flip) bld.tri(p.toArray(), r.toArray(), q.toArray(), np.clone().multiplyScalar(-1).toArray(), nr.clone().multiplyScalar(-1).toArray(), nq.clone().multiplyScalar(-1).toArray(), planar);
    else bld.tri(p.toArray(), q.toArray(), r.toArray(), np.toArray(), nq.toArray(), nr.toArray(), planar);
  };
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    const planar = !smooth[i];
    emit(pa[i], pa[j], pb[j], at(i, 0), at(j, 1), at(j, 1), planar);
    emit(pa[i], pb[j], pb[i], at(i, 0), at(j, 1), at(i, 0), planar);
  }
  // end caps face away from the other end
  const cap = (ring, pts, other) => {
    const n = new THREE.Vector3(...ring.frame.n);
    const away = pts[0].clone().sub(other[0]);
    const out = n.clone().multiplyScalar(n.dot(away) >= 0 ? 1 : -1);
    const keep = out.dot(n) > 0;
    for (const [p, q, r] of capTriangles({ outer: { pts: ring.p2, smooth: ring.smooth }, holes: [] })) {
      const P = new THREE.Vector3(...toWorld(ring.frame, p[0], p[1])), Q = new THREE.Vector3(...toWorld(ring.frame, q[0], q[1])), R = new THREE.Vector3(...toWorld(ring.frame, r[0], r[1]));
      if (keep) bld.tri(P.toArray(), Q.toArray(), R.toArray(), out.toArray(), out.toArray(), out.toArray(), true);
      else bld.tri(P.toArray(), R.toArray(), Q.toArray(), out.toArray(), out.toArray(), out.toArray(), true);
    }
  };
  cap(a, pa, pb);
  cap(b, pb, pa);
  return bld.geometry();
}

// Per-triangle face normals (cached on the geometry). Degenerate triangles get a zero normal.
function triNormals(geometry) {
  if (geometry.userData.triN) return geometry.userData.triN;
  const p = geometry.attributes.position.array;
  const count = p.length / 9;
  const out = new Float32Array(count * 3);
  for (let t = 0; t < count; t++) {
    const i = t * 9;
    const ux = p[i + 3] - p[i], uy = p[i + 4] - p[i + 1], uz = p[i + 5] - p[i + 2];
    const vx = p[i + 6] - p[i], vy = p[i + 7] - p[i + 1], vz = p[i + 8] - p[i + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l > 1e-12) { out[t * 3] = nx / l; out[t * 3 + 1] = ny / l; out[t * 3 + 2] = nz / l; }
  }
  geometry.userData.triN = out;
  return out;
}

// Marks each triangle as planar when its three vertex normals all match the face normal
// (flat shaded). Used for geometry that didn't come straight from extrude/revolve (CSG, imports).
export function computePlanarFlags(geometry) {
  const tn = triNormals(geometry);
  const nor = geometry.attributes.normal.array;
  const count = tn.length / 3;
  const flags = new Uint8Array(count);
  for (let t = 0; t < count; t++) {
    let ok = tn[t * 3] !== 0 || tn[t * 3 + 1] !== 0 || tn[t * 3 + 2] !== 0;
    for (let k = 0; ok && k < 3; k++) {
      const j = t * 9 + k * 3;
      const dot = nor[j] * tn[t * 3] + nor[j + 1] * tn[t * 3 + 1] + nor[j + 2] * tn[t * 3 + 2];
      if (dot < 0.99999) ok = false;
    }
    flags[t] = ok ? 1 : 0;
  }
  geometry.userData.planar = flags;
  return geometry;
}

// Triangles of the planar face containing triangle `tri` (same normal and plane offset).
export function coplanarTriangles(geometry, tri) {
  const pos = geometry.attributes.position.array;
  const planar = geometry.userData.planar;
  const tn = triNormals(geometry);
  const nx = tn[tri * 3], ny = tn[tri * 3 + 1], nz = tn[tri * 3 + 2];
  const d = nx * pos[tri * 9] + ny * pos[tri * 9 + 1] + nz * pos[tri * 9 + 2];
  const out = [];
  for (let t = 0; t < tn.length / 3; t++) {
    if (planar && !planar[t]) continue;
    if (tn[t * 3] * nx + tn[t * 3 + 1] * ny + tn[t * 3 + 2] * nz < 0.9999) continue;
    const i = t * 9;
    let ok = true;
    for (let k = 0; k < 3 && ok; k++) ok = Math.abs(nx * pos[i + k * 3] + ny * pos[i + k * 3 + 1] + nz * pos[i + k * 3 + 2] - d) < 1e-4;
    if (ok) out.push([0, 1, 2].map((k) => new THREE.Vector3(pos[i + k * 3], pos[i + k * 3 + 1], pos[i + k * 3 + 2])));
  }
  return { normal: new THREE.Vector3(nx, ny, nz), triangles: out };
}

// Geometric centroid of the connected planar face containing the picked triangle.
// Weight triangle centers by area so the result is independent of tessellation.
export function planarFaceCenter(geometry, tri) {
  const { triangles } = coplanarTriangles(geometry, tri);
  const position = geometry.attributes.position;
  const key = v => `${Math.round(v.x * 1e4)},${Math.round(v.y * 1e4)},${Math.round(v.z * 1e4)}`;
  const picked = new Set([0, 1, 2].map(k => key(new THREE.Vector3().fromBufferAttribute(position, tri * 3 + k))));
  const edgeKey = (a, b) => a < b ? a + '|' + b : b + '|' + a;
  const edges = new Map();
  const keys = triangles.map((vertices, index) => {
    const verticesKeys = vertices.map(key);
    for (let k = 0; k < 3; k++) {
      const edge = edgeKey(verticesKeys[k], verticesKeys[(k + 1) % 3]);
      if (!edges.has(edge)) edges.set(edge, []);
      edges.get(edge).push(index);
    }
    return verticesKeys;
  });
  const first = keys.findIndex(vertices => vertices.every(vertex => picked.has(vertex)));
  if (first < 0) throw new Error('The selected face could not be located.');
  const pending = [first], visited = new Set(), center = new THREE.Vector3();
  let area = 0;
  while (pending.length) {
    const index = pending.pop();
    if (visited.has(index)) continue;
    visited.add(index);
    const [a, b, c] = triangles[index];
    const weight = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).length() / 2;
    center.addScaledVector(a.clone().add(b).add(c).multiplyScalar(1 / 3), weight);
    area += weight;
    for (let k = 0; k < 3; k++) for (const neighbor of edges.get(edgeKey(keys[index][k], keys[index][(k + 1) % 3])) || []) if (!visited.has(neighbor)) pending.push(neighbor);
  }
  if (area < 1e-10) throw new Error('The selected face has no area.');
  return center.divideScalar(area);
}

// Boolean results contain T-junctions: a vertex that sits in the middle of a neighbouring triangle's
// edge. Those break edge matching (stray outline lines, invalid STEP shells). This splits every
// triangle that has such vertices on its edges so all shared edges match exactly.
export function weldTJunctions(geometry, maxTriangles = 40000) {
  const pos = geometry.attributes.position.array, nor = geometry.attributes.normal.array;
  const triCount = pos.length / 9;
  if (triCount > maxTriangles) return geometry;
  const Q = 1e3;
  const vmap = new Map();
  const verts = [];
  const vid = (x, y, z) => {
    const k = `${Math.round(x * Q)},${Math.round(y * Q)},${Math.round(z * Q)}`;
    let i = vmap.get(k);
    if (i === undefined) { i = verts.length; vmap.set(k, i); verts.push([x, y, z]); }
    return i;
  };
  const tris = [];
  for (let t = 0; t < triCount; t++) {
    const i = t * 9;
    // drop zero-area slivers left by the boolean step
    const ux = pos[i + 3] - pos[i], uy = pos[i + 4] - pos[i + 1], uz = pos[i + 5] - pos[i + 2];
    const vx = pos[i + 6] - pos[i], vy = pos[i + 7] - pos[i + 1], vz = pos[i + 8] - pos[i + 2];
    if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) < 2e-6) continue;
    tris.push({
      ids: [vid(pos[i], pos[i + 1], pos[i + 2]), vid(pos[i + 3], pos[i + 4], pos[i + 5]), vid(pos[i + 6], pos[i + 7], pos[i + 8])],
      n: [0, 1, 2].map((k) => [nor[i + k * 3], nor[i + k * 3 + 1], nor[i + k * 3 + 2]]),
    });
  }
  // spatial grid of vertices
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const v of verts) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], v[k]); hi[k] = Math.max(hi[k], v[k]); }
  const cell = Math.max(Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) / 40, 1e-3);
  const cellOf = (x, k) => Math.floor((x - lo[k]) / cell);
  const grid = new Map();
  verts.forEach((v, i) => {
    const key = `${cellOf(v[0], 0)},${cellOf(v[1], 1)},${cellOf(v[2], 2)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(i);
  });
  const ON_EDGE = 1e-4;
  const pointsOnEdge = (a, b) => {
    const A = verts[a], B = verts[b];
    const d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
    const len2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    const found = [];
    const c0 = [0, 1, 2].map((k) => cellOf(Math.min(A[k], B[k]) - ON_EDGE, k));
    const c1 = [0, 1, 2].map((k) => cellOf(Math.max(A[k], B[k]) + ON_EDGE, k));
    for (let x = c0[0]; x <= c1[0]; x++) for (let y = c0[1]; y <= c1[1]; y++) for (let z = c0[2]; z <= c1[2]; z++) {
      for (const w of grid.get(`${x},${y},${z}`) || []) {
        if (w === a || w === b) continue;
        const P = verts[w];
        const t = ((P[0] - A[0]) * d[0] + (P[1] - A[1]) * d[1] + (P[2] - A[2]) * d[2]) / len2;
        if (t <= 1e-6 || t >= 1 - 1e-6) continue;
        if (Math.hypot(A[0] + d[0] * t - P[0], A[1] + d[1] * t - P[1], A[2] + d[2] * t - P[2]) < ON_EDGE) found.push({ w, t });
      }
    }
    return found.sort((p, q) => p.t - q.t).map((f) => f.w);
  };

  const outPos = [], outNor = [];
  const emit = (p, n) => { outPos.push(p[0], p[1], p[2]); outNor.push(n[0], n[1], n[2]); };
  const bary = (p, a, b, c) => {
    const v0 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v1 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], v2 = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
    const d00 = v0[0] * v0[0] + v0[1] * v0[1] + v0[2] * v0[2], d01 = v0[0] * v1[0] + v0[1] * v1[1] + v0[2] * v1[2], d11 = v1[0] * v1[0] + v1[1] * v1[1] + v1[2] * v1[2];
    const d20 = v2[0] * v0[0] + v2[1] * v0[1] + v2[2] * v0[2], d21 = v2[0] * v1[0] + v2[1] * v1[1] + v2[2] * v1[2];
    const den = d00 * d11 - d01 * d01 || 1;
    const v = (d11 * d20 - d01 * d21) / den, w = (d00 * d21 - d01 * d20) / den;
    return [1 - v - w, v, w];
  };
  for (const tri of tris) {
    const corners = tri.ids.map((i) => verts[i]);
    const boundary = []; // vertex ids around the triangle, including points found on its edges
    let split = false;
    for (let k = 0; k < 3; k++) {
      boundary.push(tri.ids[k]);
      const extra = pointsOnEdge(tri.ids[k], tri.ids[(k + 1) % 3]);
      if (extra.length) { split = true; boundary.push(...extra); }
    }
    const normalAt = (p) => {
      const [u, v, w] = bary(p, corners[0], corners[1], corners[2]);
      const n = [0, 1, 2].map((c) => u * tri.n[0][c] + v * tri.n[1][c] + w * tri.n[2][c]);
      const l = Math.hypot(...n) || 1;
      return [n[0] / l, n[1] / l, n[2] / l];
    };
    if (!split) {
      for (let k = 0; k < 3; k++) emit(corners[k], tri.n[k]);
      continue;
    }
    const centre = [0, 1, 2].map((c) => (corners[0][c] + corners[1][c] + corners[2][c]) / 3);
    const cn = normalAt(centre);
    for (let k = 0; k < boundary.length; k++) {
      const p = verts[boundary[k]], q = verts[boundary[(k + 1) % boundary.length]];
      emit(p, normalAt(p));
      emit(q, normalAt(q));
      emit(centre, cn);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(outNor, 3));
  return g;
}

// Outline edges for display: an edge is drawn when it is on a boundary or when the vertex normals on
// its two sides differ by more than `angleDeg`. Using vertex normals (rather than triangle shapes)
// keeps sliver triangles from the boolean step from producing stray lines.
export function featureEdges(geometry, angleDeg = 30) {
  const pos = geometry.attributes.position.array, nor = geometry.attributes.normal.array;
  const cosLimit = Math.cos((angleDeg * Math.PI) / 180);
  const Q = 1e3; // coarse on purpose: float rounding in the boolean step must not split one vertex into two
  const key = (i) => `${Math.round(pos[i] * Q)},${Math.round(pos[i + 1] * Q)},${Math.round(pos[i + 2] * Q)}`;
  const edges = new Map();
  for (let t = 0; t < pos.length / 9; t++) {
    for (let k = 0; k < 3; k++) {
      const i = t * 9 + k * 3, j = t * 9 + ((k + 1) % 3) * 3;
      const ki = key(i), kj = key(j);
      if (ki === kj) continue;
      const swap = ki > kj;
      const rec = { a: swap ? j : i, b: swap ? i : j };
      const ek = swap ? kj + '|' + ki : ki + '|' + kj;
      const list = edges.get(ek);
      if (list) list.push(rec);
      else edges.set(ek, [rec]);
    }
  }
  const dotN = (p, q) => nor[p] * nor[q] + nor[p + 1] * nor[q + 1] + nor[p + 2] * nor[q + 2];
  const out = [];
  for (const list of edges.values()) {
    // every edge of a closed solid has exactly two triangles; anything else is a matching artifact, not an outline
    if (list.length !== 2) continue;
    const feature = dotN(list[0].a, list[1].a) < cosLimit || dotN(list[0].b, list[1].b) < cosLimit;
    if (feature) {
      const r = list[0];
      out.push(pos[r.a], pos[r.a + 1], pos[r.a + 2], pos[r.b], pos[r.b + 1], pos[r.b + 2]);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  return g;
}

// Copies a sketch's curves onto another frame by orthogonal projection along that frame's normal.
// Returns entities (without ids) in the target frame's coordinates. Circles stay circles when the
// planes are parallel; otherwise they become polylines (their projection is an ellipse).
export function projectEntities(entities, fromFrame, toFrame) {
  const parallel = Math.abs(fromFrame.n[0] * toFrame.n[0] + fromFrame.n[1] * toFrame.n[1] + fromFrame.n[2] * toFrame.n[2]) > 0.99999;
  const map = (p) => toLocal(toFrame, toWorld(fromFrame, p[0], p[1]));
  const out = [];
  for (const e of entities) {
    if (e.type === 'line') {
      const a = map(e.a), b = map(e.b);
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) > EPS) out.push({ type: 'line', a, b, construction: !!e.construction });
    } else if (parallel) {
      out.push({ type: 'circle', c: map(e.c), r: e.r, construction: !!e.construction });
    } else {
      const pts = circlePoints(e.c, e.r).map(map);
      pts.forEach((p, i) => out.push({ type: 'line', a: p, b: pts[(i + 1) % pts.length], construction: !!e.construction }));
    }
  }
  return out;
}
