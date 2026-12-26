// Threaded holes and screws. Everything is a closed solid built from rings of points
// (a "surface of revolution" whose radius can depend on the angle, which gives helical threads and hex heads).
import * as THREE from 'three';
import { toWorld, computePlanarFlags } from './geometry.js';

// ISO metric coarse: d = major diameter, p = pitch, s = hex head across flats, k = head height (mm)
export const METRIC = {
  M2: { d: 2, p: 0.4, s: 4, k: 1.4 },
  'M2.5': { d: 2.5, p: 0.45, s: 5, k: 1.75 },
  M3: { d: 3, p: 0.5, s: 5.5, k: 2 },
  M4: { d: 4, p: 0.7, s: 7, k: 2.8 },
  M5: { d: 5, p: 0.8, s: 8, k: 3.5 },
  M6: { d: 6, p: 1, s: 10, k: 4 },
  M8: { d: 8, p: 1.25, s: 13, k: 5.3 },
  M10: { d: 10, p: 1.5, s: 16, k: 6.4 },
  M12: { d: 12, p: 1.75, s: 18, k: 7.5 },
};

const NT = 60; // points per ring (multiple of 6 and 10 so hex corners and thread breakpoints land on the grid)
const ROWS_PER_PITCH = 10;
const TAU = Math.PI * 2;

// rows: [{ z, r: (theta) => radius }] from bottom to top. Flat-shaded closed mesh, local coordinates.
function ringsMesh(rows) {
  const ring = rows.map((row) => Array.from({ length: NT }, (_, j) => {
    const t = (j / NT) * TAU, r = row.r(t);
    return [r * Math.cos(t), r * Math.sin(t), row.z];
  }));
  const pos = [];
  const tri = (a, b, c) => pos.push(...a, ...b, ...c);
  for (let i = 0; i < rows.length - 1; i++) {
    for (let j = 0; j < NT; j++) {
      const k = (j + 1) % NT;
      tri(ring[i][j], ring[i][k], ring[i + 1][k]);
      tri(ring[i][j], ring[i + 1][k], ring[i + 1][j]);
    }
  }
  const bottom = [0, 0, rows[0].z], top = [0, 0, rows[rows.length - 1].z];
  const first = ring[0], last = ring[rows.length - 1];
  for (let j = 0; j < NT; j++) {
    const k = (j + 1) % NT;
    tri(bottom, first[k], first[j]);
    tri(top, last[j], last[k]);
  }
  return pos;
}

// Right-handed thread radius: crest at D/2, root at D/2 - 0.6134 P, flat crest and flank profile.
function threadRadius(D, P) {
  const h = 0.6134 * P;
  const root = D / 2 - h;
  const frac = (x) => x - Math.floor(x);
  return { root, r: (t, z) => root + h * Math.min(1, Math.min(frac((z - (P * t) / TAU) / P), 1 - frac((z - (P * t) / TAU) / P)) / 0.3) };
}

function zList(z0, z1, step) {
  const out = [];
  for (let z = z0; z < z1 - 1e-9; z += step) out.push(z);
  out.push(z1);
  return out;
}

function toGeometry(localPos, frame, center) {
  const out = new Float32Array(localPos.length);
  const nor = new Float32Array(localPos.length);
  for (let i = 0; i < localPos.length; i += 3) out.set(toWorld(frame, center[0] + localPos[i], center[1] + localPos[i + 1], localPos[i + 2]), i);
  for (let t = 0; t < out.length; t += 9) {
    const a = new THREE.Vector3().fromArray(out, t), b = new THREE.Vector3().fromArray(out, t + 3), c = new THREE.Vector3().fromArray(out, t + 6);
    const n = b.sub(a).cross(c.sub(a)).normalize();
    for (let k = 0; k < 3; k++) n.toArray(nor, t + k * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(out, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return computePlanarFlags(g);
}

// The solid that is subtracted to make a hole: a plain cylinder, or a threaded rod
// (cutting a threaded rod leaves an internal thread). It runs from `depth` below the face to just above it.
export function holeTool(frame, center, { diameter, pitch, depth, threaded }) {
  const z0 = -depth, z1 = 0.001;
  let rows;
  if (threaded) {
    const th = threadRadius(diameter, pitch);
    rows = zList(z0, z1, pitch / ROWS_PER_PITCH).map((z) => ({ z, r: (t) => th.r(t, z) }));
  } else rows = [{ z: z0, r: () => diameter / 2 }, { z: z1, r: () => diameter / 2 }];
  return toGeometry(ringsMesh(rows), frame, center);
}

// A hex-head screw standing on the face: head above it, shank (optionally threaded) going into the part.
// headWidth (across the flats) and headHeight default to the ISO values for the size.
export function screwGeometry(frame, center, { size, length, threaded, headWidth, headHeight }) {
  const base = METRIC[size];
  if (!base) throw new Error('Unknown screw size ' + size);
  const m = { ...base, s: headWidth > 0 ? headWidth : base.s, k: headHeight > 0 ? headHeight : base.k };
  if (m.s <= m.d) throw new Error('The head must be wider than the screw');
  const rows = [];
  if (threaded) {
    const th = threadRadius(m.d, m.p);
    rows.push({ z: -length, r: () => th.root });
    for (const z of zList(-length + m.p / ROWS_PER_PITCH, 0, m.p / ROWS_PER_PITCH)) rows.push({ z, r: (t) => th.r(t, z) });
  } else {
    rows.push({ z: -length, r: () => m.d / 2 }, { z: 0, r: () => m.d / 2 });
  }
  const apothem = m.s / 2;
  const hex = (t) => apothem / Math.cos((t % (TAU / 6)) - TAU / 12);
  rows.push({ z: 0, r: hex }, { z: m.k, r: hex });
  return toGeometry(ringsMesh(rows), frame, center);
}
