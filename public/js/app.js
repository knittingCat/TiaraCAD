import * as THREE from 'three';
import { OrbitControls } from 'orbit';
import {
  frameFromNormal, frameMatrix, toWorld, toLocal, entityPolyline, distToEntity,
  computeProfiles, profileAt, extrudeGeometry, revolveGeometry, coplanarTriangles,
} from './geometry.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (x) => String(Math.round(x * 1000) / 1000);

// ======================================================================
// Scene
// ======================================================================
const canvas = $('#view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(35, 1, 0.5, 20000);
camera.position.set(140, 110, 160);
scene.add(camera);
camera.add(new THREE.DirectionalLight(0xffffff, 1.6));
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a97a8, 1.5));

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.14;
controls.screenSpacePanning = true;

const gBodies = new THREE.Group();
const gSketches = new THREE.Group();
const gTemp = new THREE.Group();
const gDraw = new THREE.Group();
const gGrid = new THREE.Group();
const gOrigin = new THREE.Group();
scene.add(gGrid, gOrigin, gBodies, gSketches, gTemp, gDraw);

const bodyMat = new THREE.MeshStandardMaterial({ color: 0xb9c5d3, metalness: 0.15, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
const edgeMat = new THREE.LineBasicMaterial({ color: 0x27303a });

// origin axes + planes
const ORIGIN_PLANES = [
  { name: 'Front (XY)', n: [0, 0, 1], color: 0x3b82f6 },
  { name: 'Top (XZ)', n: [0, 1, 0], color: 0x2fb457 },
  { name: 'Right (YZ)', n: [1, 0, 0], color: 0xe5484d },
];
const planeMeshes = [];
for (const p of ORIGIN_PLANES) {
  p.frame = frameFromNormal(p.n);
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(80, 80),
    new THREE.MeshBasicMaterial({ color: p.color, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false }),
  );
  m.matrixAutoUpdate = false;
  m.matrix.copy(frameMatrix(p.frame));
  m.userData.plane = p;
  m.visible = false;
  planeMeshes.push(m);
  gOrigin.add(m);
}
for (const [dir, color] of [[[1, 0, 0], 0xe5484d], [[0, 1, 0], 0x2fb457], [[0, 0, 1], 0x3b82f6]]) {
  const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(...dir).multiplyScalar(50)]);
  gOrigin.add(new THREE.Line(g, new THREE.LineBasicMaterial({ color })));
}
const ground = new THREE.GridHelper(400, 40, 0xa7b0bb, 0xc3cad3);
ground.material.transparent = true;
ground.material.opacity = 0.55;
ground.material.depthWrite = false;
gOrigin.add(ground);

// ======================================================================
// Document
// ======================================================================
// sketches: { id, name, frame, entities, hidden }
// entities: { id, type:'line', a, b, construction } | { id, type:'circle', c, r, construction }
// features: { id, name, type:'extrude'|'revolve', profiles:[{s, p:[x,y]}], hidden, ...params }
// timeline: [{ kind:'sketch'|'feature', id }]
const emptyDoc = () => ({ nextId: 1, counters: { sketch: 0, extrude: 0, revolve: 0 }, sketches: [], features: [], timeline: [] });
let doc = emptyDoc();
let hist = [];
let hi = -1;
const STORE_KEY = 'tiaracad-doc';

const sketchById = (id) => doc.sketches.find((s) => s.id === id);
const featureById = (id) => doc.features.find((f) => f.id === id);
const newId = () => doc.nextId++;

function commit() {
  const snap = JSON.stringify(doc);
  hist = hist.slice(0, hi + 1);
  hist.push(snap);
  hi = hist.length - 1;
  try { localStorage.setItem(STORE_KEY, snap); } catch {}
  afterDocChange();
}

function restore(i) {
  hi = i;
  doc = JSON.parse(hist[hi]);
  try { localStorage.setItem(STORE_KEY, hist[hi]); } catch {}
  if (mode === 'sketch') {
    const found = sketchById(S.id);
    if (found) S = found;
    else {
      S.entities = [];
      doc.sketches.push(S);
      doc.timeline.push({ kind: 'sketch', id: S.id });
    }
    selEnts.clear();
    cancelDrawing();
  } else if (mode === 'op') cancelOp();
  afterDocChange();
}

const undo = () => hi > 0 && restore(hi - 1);
const redo = () => hi < hist.length - 1 && restore(hi + 1);

function loadDoc(text) {
  doc = JSON.parse(text);
  hist = [JSON.stringify(doc)];
  hi = 0;
  selected = null;
  afterDocChange();
}

// ======================================================================
// Rebuilding the view from the document
// ======================================================================
const sketchProfiles = new Map(); // sketch id -> profiles
const featureErrors = new Map();
const bodyMeshes = new Map(); // feature id -> mesh
let profileEntries = []; // { mesh, sk, idx }
let selected = null; // { kind, id }

function resolveProfiles(f) {
  const items = [];
  const seen = new Set();
  for (const ref of f.profiles) {
    const sk = sketchById(ref.s);
    if (!sk) throw new Error('Sketch was deleted');
    const profs = sketchProfiles.get(sk.id) || [];
    const idx = profileAt(profs, ref.p);
    if (idx < 0) throw new Error('Profile no longer exists in ' + sk.name);
    if (seen.has(sk.id + ':' + idx)) continue;
    seen.add(sk.id + ':' + idx);
    items.push({ profile: profs[idx], frame: sk.frame, sk });
  }
  if (!items.length) throw new Error('No profile selected');
  return items;
}

function axisFor(sk, ax) {
  if (ax.kind === 'x') return { a: [0, 0], d: [1, 0] };
  if (ax.kind === 'y') return { a: [0, 0], d: [0, 1] };
  const e = sk.entities.find((x) => x.id === ax.id && x.type === 'line');
  if (!e) throw new Error('Axis line no longer exists');
  return { a: e.a, d: [e.b[0] - e.a[0], e.b[1] - e.a[1]] };
}

function featureGeometry(f) {
  const items = resolveProfiles(f);
  if (f.type === 'extrude') {
    const h = Math.abs(f.distance);
    const z0 = f.symmetric ? -h / 2 : f.distance < 0 ? -h : 0;
    return extrudeGeometry(items, z0, h);
  }
  const sk = items[0].sk;
  if (items.some((i) => i.sk !== sk)) throw new Error('Revolve profiles must share one sketch');
  return revolveGeometry(items, axisFor(sk, f.axis), f.angle);
}

function makeBodyMesh(geometry) {
  const mesh = new THREE.Mesh(geometry, bodyMat.clone());
  mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 30), edgeMat));
  return mesh;
}

function afterDocChange() {
  sketchProfiles.clear();
  for (const sk of doc.sketches) sketchProfiles.set(sk.id, computeProfiles(sk.entities));
  gBodies.clear();
  bodyMeshes.clear();
  featureErrors.clear();
  for (const f of doc.features) {
    try {
      const mesh = makeBodyMesh(featureGeometry(f));
      mesh.userData.featureId = f.id;
      mesh.visible = !f.hidden && !(op && op.editing === f.id);
      gBodies.add(mesh);
      bodyMeshes.set(f.id, mesh);
    } catch (err) {
      featureErrors.set(f.id, err.message);
    }
  }
  rebuildSketches();
  refreshSelectionHighlight();
  renderTree();
  renderTimeline();
  $('#btn-undo').disabled = hi <= 0;
  $('#btn-redo').disabled = hi >= hist.length - 1;
  if (mode === 'op') updatePreview();
}

const lineMat = (color, extra = {}) => new THREE.LineBasicMaterial({ color, ...extra });

function segsFor(e, frame) {
  const { pts, closed } = entityPolyline(e);
  const out = [];
  const count = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < count; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    out.push(...toWorld(frame, a[0], a[1]), ...toWorld(frame, b[0], b[1]));
  }
  return out;
}

function lineObject(flat, material, dashed = false) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(flat, 3));
  const o = new THREE.LineSegments(g, material);
  if (dashed) o.computeLineDistances();
  return o;
}

function profileShape(prof) {
  const v2 = (pts) => pts.map((p) => new THREE.Vector2(p[0], p[1]));
  const shape = new THREE.Shape(v2(prof.outer.pts));
  for (const h of prof.holes) shape.holes.push(new THREE.Path(v2(h.pts)));
  return shape;
}

function profileOpacity(entry) {
  if (mode === 'op') {
    if (isProfileSelected(entry)) return 0.55;
    if (hoverEntry === entry) return 0.4;
    return 0.1;
  }
  return mode === 'sketch' ? (entry.sk === S ? 0.18 : 0.08) : 0.1;
}

function isProfileSelected(entry) {
  return !!op && op.sel.some((r) => r.s === entry.sk.id && profileAt(sketchProfiles.get(entry.sk.id), r.p) === entry.idx);
}

function refreshProfileStyles() {
  for (const e of profileEntries) {
    e.mesh.material.opacity = profileOpacity(e);
    e.mesh.material.color.set(mode === 'op' && isProfileSelected(e) ? 0xff8a1f : 0x2f7de1);
  }
}

function rebuildSketches() {
  gSketches.clear();
  profileEntries = [];
  hoverEntry = null;
  for (const sk of doc.sketches) {
    const active = mode === 'sketch' && sk === S;
    const visible = active || !sk.hidden || mode === 'op';
    if (!visible) continue;
    const g = new THREE.Group();
    const solid = [], dashed = [], sel = [], dots = [];
    for (const e of sk.entities) {
      const target = active && selEnts.has(e.id) ? sel : e.construction ? dashed : solid;
      target.push(...segsFor(e, sk.frame));
      if (active) {
        if (e.type === 'line') dots.push(...toWorld(sk.frame, ...e.a), ...toWorld(sk.frame, ...e.b));
        else dots.push(...toWorld(sk.frame, ...e.c));
      }
    }
    const depth = !active;
    if (solid.length) g.add(lineObject(solid, lineMat(active ? 0x0b4fd6 : 0x2f7de1, { depthTest: depth })));
    if (dashed.length) g.add(lineObject(dashed, new THREE.LineDashedMaterial({ color: 0x6b7380, dashSize: 2, gapSize: 1.5, depthTest: depth }), true));
    if (sel.length) g.add(lineObject(sel, lineMat(0xff7a00, { depthTest: false })));
    if (dots.length) {
      const pg = new THREE.BufferGeometry();
      pg.setAttribute('position', new THREE.Float32BufferAttribute(dots, 3));
      g.add(new THREE.Points(pg, new THREE.PointsMaterial({ color: 0x0b4fd6, size: 5, sizeAttenuation: false, depthTest: false })));
    }
    sketchProfiles.get(sk.id).forEach((prof, idx) => {
      const mesh = new THREE.Mesh(
        new THREE.ShapeGeometry(profileShape(prof)),
        new THREE.MeshBasicMaterial({ color: 0x2f7de1, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      );
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(frameMatrix(sk.frame));
      mesh.updateMatrixWorld(true);
      g.add(mesh);
      profileEntries.push({ mesh, sk, idx, prof });
    });
    gSketches.add(g);
  }
  refreshProfileStyles();
}

function refreshSelectionHighlight() {
  for (const [id, mesh] of bodyMeshes) {
    mesh.material.emissive.set(selected && selected.kind === 'feature' && selected.id === id ? 0x1a4d8f : 0x000000);
  }
}

// ======================================================================
// Camera helpers
// ======================================================================
let fly = null;
function flyTo(pos, target, ms = 380) {
  fly = { t0: performance.now(), ms, p0: camera.position.clone(), p1: pos, t0v: controls.target.clone(), t1: target };
}

function viewDist() { return Math.min(Math.max(camera.position.distanceTo(controls.target), 60), 600); }

function setView(name) {
  const t = controls.target.clone();
  const d = viewDist();
  const dirs = { home: [0.55, 0.45, 0.7], front: [0, 0.0001, 1], top: [0, 1, 0.0001], right: [1, 0.0001, 0] };
  const dir = new THREE.Vector3(...dirs[name]).normalize();
  if (name === 'home') {
    const box = new THREE.Box3();
    gBodies.children.forEach((m) => m.visible && box.expandByObject(m));
    if (!box.isEmpty()) {
      box.getCenter(t);
      const size = box.getSize(new THREE.Vector3());
      flyTo(t.clone().add(dir.multiplyScalar(Math.max(size.length() * 1.6, 90))), t);
      return;
    }
    t.set(0, 0, 0);
    flyTo(dir.multiplyScalar(220), t);
    return;
  }
  flyTo(t.clone().add(dir.multiplyScalar(d)), t);
}

function lookAtFrame(frame) {
  const n = new THREE.Vector3(...frame.n), v = new THREE.Vector3(...frame.v);
  const target = new THREE.Vector3(...frame.o);
  const d = Math.max(viewDist(), 90);
  const pos = target.clone().add(n.multiplyScalar(d));
  if (Math.abs(frame.n[1]) > 0.99) pos.add(v.clone().multiplyScalar(-Math.sign(frame.n[1]) * 0.0004 * d));
  flyTo(pos, target);
}

// ======================================================================
// Modes
// ======================================================================
let mode = 'idle'; // idle | pickPlane | sketch | op
let S = null; // active sketch
let tool = 'line';
let drawConstruction = false;
const selEnts = new Set();
let draw = null; // in-progress drawing { kind, start, chainStart }
let hoverPlane = null; // { frame }
let hoverEntry = null;
let op = null;

function setMode(m) {
  mode = m;
  document.body.classList.toggle('mode-sketch', m === 'sketch');
  document.body.classList.toggle('mode-solid', m !== 'sketch');
  $('#tab-label').textContent = m === 'sketch' ? 'SKETCH' : 'SOLID';
  const sketchBtn = $('#t-sketch'), exBtn = $('#t-extrude'), revBtn = $('#t-revolve');
  sketchBtn.classList.toggle('active', m === 'pickPlane');
  exBtn.classList.toggle('active', m === 'op' && op.type === 'extrude');
  revBtn.classList.toggle('active', m === 'op' && op.type === 'revolve');
  planeMeshes.forEach((p) => (p.visible = m === 'pickPlane'));
  snapMarker.visible = false;
  ground.visible = m !== 'sketch';
  gGrid.visible = m === 'sketch';
  setNavigation();
  updateHint();
}

function setNavigation() {
  const T = THREE.MOUSE;
  controls.mouseButtons = mode === 'sketch'
    ? { LEFT: -1, MIDDLE: T.PAN, RIGHT: T.ROTATE }
    : { LEFT: T.ROTATE, MIDDLE: T.PAN, RIGHT: T.PAN };
  canvas.style.cursor = mode === 'sketch' && tool !== 'select' ? 'crosshair' : 'default';
}

const HINTS = {
  idle: 'Left-drag to orbit, right-drag to pan, scroll to zoom.',
  pickPlane: 'Pick an origin plane or a flat face to sketch on. Esc cancels.',
  op: 'Click profiles to select them. Enter confirms, Esc cancels.',
  line: 'Line: click points, or click then type a length and press Enter. Enter or Esc ends the chain.',
  rect: 'Rectangle: click a corner, then the opposite one, or type width,height and press Enter.',
  circle: 'Circle: click the center, then a point, or type a diameter and press Enter.',
  select: 'Click a curve to select (Shift adds). Delete removes, X toggles construction.',
};
function updateHint() {
  $('#hint').textContent = mode === 'sketch' ? HINTS[tool] + '  Right-drag orbits.' : HINTS[mode === 'op' && op.type === 'revolve' ? 'op' : mode];
  if (mode === 'op' && op.type === 'revolve') $('#hint').textContent = 'Click a profile, then click a sketch line to use it as the axis (or choose one in the panel). Enter confirms.';
}

// ---- sketch ----
function enterPickPlane() {
  if (mode !== 'idle') return;
  hoverPlane = null;
  setMode('pickPlane');
}

function startSketch(sk) {
  hoverClear();
  if (!sk) {
    doc.counters.sketch++;
    sk = { id: newId(), name: 'Sketch' + doc.counters.sketch, frame: pendingFrame, entities: [], hidden: false };
    doc.sketches.push(sk);
    doc.timeline.push({ kind: 'sketch', id: sk.id });
  }
  S = sk;
  sk.hidden = false;
  selEnts.clear();
  draw = null;
  tool = 'line';
  setMode('sketch');
  syncSketchToolbar();
  lookAtFrame(sk.frame);
  gridKey = '';
  afterDocChange();
}

let pendingFrame = null;

function finishSketch() {
  if (mode !== 'sketch') return;
  cancelDrawing();
  selEnts.clear();
  if (!S.entities.length) {
    doc.sketches = doc.sketches.filter((s) => s !== S);
    doc.timeline = doc.timeline.filter((t) => !(t.kind === 'sketch' && t.id === S.id));
  }
  S = null;
  setMode('idle');
  $('#status-msg').textContent = 'Ready';
  $('#status-pos').textContent = '';
  commit();
}

function syncSketchToolbar() {
  document.querySelectorAll('.sketch-tools [data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
  $('#s-construction').classList.toggle('active', drawConstruction);
  $('#s-snap').classList.toggle('active', snapGrid);
  setNavigation();
  updateHint();
}

function setTool(t) {
  cancelDrawing();
  tool = t;
  if (t !== 'select') selEnts.clear();
  syncSketchToolbar();
  rebuildSketches();
}

function cancelDrawing() {
  draw = null;
  typed = '';
  gDraw.clear();
  hideDim();
}

function addEntity(e) {
  e.id = newId();
  e.construction = drawConstruction;
  S.entities.push(e);
}

// ---- grid ----
let gridKey = '';
function updateGrid() {
  if (mode !== 'sketch') return;
  const dist = camera.position.distanceTo(controls.target);
  const wpp = (2 * dist * Math.tan((camera.fov * Math.PI) / 360)) / canvas.clientHeight;
  const minor = Math.max(0.01, Math.pow(10, Math.ceil(Math.log10(wpp * 12))));
  const major = minor * 10;
  const local = toLocal(S.frame, controls.target.toArray());
  const cx = Math.round(local[0] / major) * major, cy = Math.round(local[1] / major) * major;
  const key = `${minor}|${cx}|${cy}`;
  gridSnap = minor;
  if (key === gridKey) return;
  gridKey = key;
  gGrid.clear();
  const minorSegs = [], majorSegs = [];
  const half = major * 14;
  const add = (arr, a, b) => arr.push(...toWorld(S.frame, a[0], a[1]), ...toWorld(S.frame, b[0], b[1]));
  const n = Math.round((half * 2) / minor);
  for (let i = 0; i <= n; i++) {
    const off = -half + i * minor;
    const isMajor = Math.abs(Math.round(off / major) * major - off) < minor * 0.01;
    const arr = isMajor ? majorSegs : minorSegs;
    add(arr, [cx + off, cy - half], [cx + off, cy + half]);
    add(arr, [cx - half, cy + off], [cx + half, cy + off]);
  }
  const mk = (flat, color) => {
    const o = lineObject(flat, lineMat(color, { transparent: true, opacity: 0.8, depthWrite: false }));
    o.renderOrder = -1;
    return o;
  };
  gGrid.add(mk(minorSegs, 0xd2d8df), mk(majorSegs, 0xaab3bf));
  $('#status-msg').textContent = `Grid ${fmt(minor)} mm  |  ${S.name}`;
}
let gridSnap = 1;
let snapGrid = false; // off: any size; on: snap to the grid lines

// ---- picking helpers ----
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function setRay(ev) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
}

function wppAt(point) {
  return (2 * camera.position.distanceTo(point) * Math.tan((camera.fov * Math.PI) / 360)) / canvas.clientHeight;
}

function planePoint(ev, frame) {
  setRay(ev);
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(...frame.n), new THREE.Vector3(...frame.o));
  const hit = raycaster.ray.intersectPlane(plane, new THREE.Vector3());
  if (!hit) return null;
  return { local: toLocal(frame, hit.toArray()), world: hit, wpp: wppAt(hit) };
}

function snap(local, wpp) {
  const tol = 10 * wpp;
  let best = null, bd = tol;
  const consider = (p) => {
    const d = Math.hypot(p[0] - local[0], p[1] - local[1]);
    if (d < bd) { bd = d; best = p; }
  };
  consider([0, 0]);
  for (const e of S.entities) {
    if (e.type === 'line') { consider(e.a); consider(e.b); } else consider(e.c);
  }
  snapHit = false;
  if (best) { snapHit = true; return best.slice(); }
  const v = [Math.round(local[0] / gridSnap) * gridSnap, Math.round(local[1] / gridSnap) * gridSnap];
  // near a grid vertex: snap onto it (always, when grid snap is on)
  if (snapGrid || Math.hypot(v[0] - local[0], v[1] - local[1]) < tol * 0.8) { snapHit = true; return v; }
  return local.slice();
}

// green dot shown when the cursor is on a grid vertex or an existing point
let snapHit = false;
const dotCanvas = document.createElement('canvas');
dotCanvas.width = dotCanvas.height = 32;
{
  const c = dotCanvas.getContext('2d');
  c.fillStyle = '#16a34a';
  c.strokeStyle = '#ffffff';
  c.lineWidth = 3;
  c.beginPath();
  c.arc(16, 16, 11, 0, Math.PI * 2);
  c.fill();
  c.stroke();
}
const snapMarker = new THREE.Points(
  new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3)),
  new THREE.PointsMaterial({ map: new THREE.CanvasTexture(dotCanvas), size: 12, sizeAttenuation: false, transparent: true, alphaTest: 0.3, depthTest: false }),
);
snapMarker.renderOrder = 10;
snapMarker.visible = false;
snapMarker.frustumCulled = false;
scene.add(snapMarker);

function updateSnapMarker(p) {
  snapMarker.visible = mode === 'sketch' && snapHit && tool !== 'select';
  if (snapMarker.visible) {
    snapMarker.position.set(...toWorld(S.frame, p[0], p[1]));
  }
}

function pickEntity(sk, local, wpp) {
  let best = null, bd = 8 * wpp;
  for (const e of sk.entities) {
    const d = distToEntity(e, local);
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}

// ---- dimension readout ----
function showDimAt(text, ev) {
  const el = $('#dim');
  const r = $('#viewport').getBoundingClientRect();
  el.hidden = false;
  el.textContent = text;
  el.style.left = ev.clientX - r.left + 14 + 'px';
  el.style.top = ev.clientY - r.top + 14 + 'px';
}
const hideDim = () => ($('#dim').hidden = true);

// ---- sketch pointer handling ----
// Typed dimensions: a number sets the length (line), diameter (circle) or "width,height" (rectangle).
let typed = '';
let lastP = [0, 0];
let lastEv = null;

function effectivePoint(p) {
  if (!draw || !typed) return p;
  const nums = typed.split(',').map((s) => parseFloat(s));
  const sgn = (v) => (v < 0 ? -1 : 1);
  if (draw.kind === 'rect') {
    const w = Number.isFinite(nums[0]) ? Math.abs(nums[0]) * sgn(p[0] - draw.start[0]) : p[0] - draw.start[0];
    const h = Number.isFinite(nums[1]) ? Math.abs(nums[1]) * sgn(p[1] - draw.start[1]) : p[1] - draw.start[1];
    return [draw.start[0] + w, draw.start[1] + h];
  }
  if (!Number.isFinite(nums[0])) return p;
  let dx = p[0] - draw.start[0], dy = p[1] - draw.start[1];
  const l = Math.hypot(dx, dy);
  if (l < 1e-9) { dx = 1; dy = 0; } else { dx /= l; dy /= l; }
  const len = draw.kind === 'circle' ? nums[0] / 2 : nums[0];
  return [draw.start[0] + dx * len, draw.start[1] + dy * len];
}

function sketchMove(ev) {
  const hit = planePoint(ev, S.frame);
  if (!hit) return;
  lastP = snap(hit.local, hit.wpp);
  updateSnapMarker(lastP);
  lastEv = ev;
  $('#status-pos').textContent = `x ${fmt(lastP[0])}  y ${fmt(lastP[1])} mm`;
  renderDraw();
}

function renderDraw() {
  gDraw.clear();
  if (!draw || tool === 'select' || !lastEv) { hideDim(); return; }
  const ev = lastEv;
  const p = effectivePoint(lastP);
  const f = S.frame;
  const dashed = new THREE.LineDashedMaterial({ color: 0x0b4fd6, dashSize: 1.5, gapSize: 1, depthTest: false });
  const solid = lineMat(0x0b4fd6, { depthTest: false });
  const w = (x, y) => toWorld(f, x, y);
  const showDim = (text) => showDimAt(typed ? `${typed}| mm   (Enter to place)` : text, ev);
  if (draw.kind === 'line') {
    gDraw.add(lineObject([...w(...draw.start), ...w(...p)], solid));
    const dx = p[0] - draw.start[0], dy = p[1] - draw.start[1];
    showDim(`${fmt(Math.hypot(dx, dy))} mm  ${fmt((Math.atan2(dy, dx) * 180) / Math.PI)}°`);
  } else if (draw.kind === 'rect') {
    const [a, b] = [draw.start, p];
    gDraw.add(lineObject([...w(a[0], a[1]), ...w(b[0], a[1]), ...w(b[0], a[1]), ...w(b[0], b[1]), ...w(b[0], b[1]), ...w(a[0], b[1]), ...w(a[0], b[1]), ...w(a[0], a[1])], solid));
    showDim(`${fmt(Math.abs(b[0] - a[0]))} × ${fmt(Math.abs(b[1] - a[1]))} mm`);
  } else if (draw.kind === 'circle') {
    const r = Math.hypot(p[0] - draw.start[0], p[1] - draw.start[1]);
    gDraw.add(lineObject(segsFor({ type: 'circle', c: draw.start, r }, f), solid));
    gDraw.add(lineObject([...w(...draw.start), ...w(...p)], dashed, true));
    showDim(`Ø ${fmt(r * 2)} mm`);
  }
}

function sketchClick(ev) {
  const hit = planePoint(ev, S.frame);
  if (!hit) return;
  if (tool === 'select') {
    const e = pickEntity(S, hit.local, hit.wpp);
    if (!ev.shiftKey) selEnts.clear();
    if (e) {
      if (selEnts.has(e.id) && ev.shiftKey) selEnts.delete(e.id);
      else selEnts.add(e.id);
    }
    rebuildSketches();
    return;
  }
  placePoint(effectivePoint(snap(hit.local, hit.wpp)));
}

function placePoint(p) {
  typed = '';
  const same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9;
  if (tool === 'line') {
    if (!draw) { draw = { kind: 'line', start: p, chainStart: p }; return; }
    if (same(p, draw.start)) { cancelDrawing(); return; }
    addEntity({ type: 'line', a: draw.start, b: p });
    const closed = same(p, draw.chainStart);
    commit();
    if (closed) cancelDrawing();
    else draw = { kind: 'line', start: p, chainStart: draw.chainStart };
  } else if (tool === 'rect') {
    if (!draw) { draw = { kind: 'rect', start: p }; return; }
    const a = draw.start, b = p;
    if (Math.abs(a[0] - b[0]) < 1e-9 || Math.abs(a[1] - b[1]) < 1e-9) return;
    const c = [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]];
    for (let i = 0; i < 4; i++) addEntity({ type: 'line', a: c[i], b: c[(i + 1) % 4] });
    cancelDrawing();
    commit();
  } else if (tool === 'circle') {
    if (!draw) { draw = { kind: 'circle', start: p }; return; }
    const r = Math.hypot(p[0] - draw.start[0], p[1] - draw.start[1]);
    if (r < 1e-9) return;
    addEntity({ type: 'circle', c: draw.start, r });
    cancelDrawing();
    commit();
  }
}

function deleteSelectedEntities() {
  if (!selEnts.size) return;
  S.entities = S.entities.filter((e) => !selEnts.has(e.id));
  selEnts.clear();
  commit();
}

function toggleSnap() {
  snapGrid = !snapGrid;
  syncSketchToolbar();
}

function toggleConstruction() {
  if (selEnts.size) {
    const ents = S.entities.filter((e) => selEnts.has(e.id));
    const to = !ents.every((e) => e.construction);
    ents.forEach((e) => (e.construction = to));
    commit();
  } else {
    drawConstruction = !drawConstruction;
    syncSketchToolbar();
  }
}

// ---- pick plane / face ----
function pickPlaneHover(ev) {
  setRay(ev);
  const candidates = [...planeMeshes.map((m) => ({ obj: m })), ...[...bodyMeshes.values()].filter((m) => m.visible).map((m) => ({ obj: m }))];
  const hits = raycaster.intersectObjects(candidates.map((c) => c.obj), false);
  let found = null;
  for (const h of hits) {
    if (h.object.userData.plane) { found = { kind: 'plane', plane: h.object.userData.plane, mesh: h.object }; break; }
    const planar = h.object.geometry.userData.planar;
    if (planar && planar[h.faceIndex]) { found = { kind: 'face', hit: h }; break; }
    break; // a curved face blocks whatever is behind it
  }
  planeMeshes.forEach((m) => (m.material.opacity = 0.18));
  gTemp.clear();
  hoverPlane = null;
  if (!found) return;
  if (found.kind === 'plane') {
    found.mesh.material.opacity = 0.45;
    hoverPlane = { frame: found.plane.frame };
  } else {
    const { normal, triangles } = coplanarTriangles(found.hit.object.geometry, found.hit.faceIndex);
    const pos = [];
    const off = normal.clone().multiplyScalar(0.05);
    for (const tri of triangles) for (const v of tri) pos.push(v.x + off.x, v.y + off.y, v.z + off.z);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    gTemp.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x2f7de1, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false })));
    hoverPlane = { frame: frameFromNormal(normal.toArray(), found.hit.point.toArray()) };
  }
}

function hoverClear() {
  gTemp.clear();
  planeMeshes.forEach((m) => (m.material.opacity = 0.18));
  hoverPlane = null;
}

// ======================================================================
// Extrude / Revolve operations
// ======================================================================
const previewMat = new THREE.MeshStandardMaterial({ color: 0x4aa3ff, transparent: true, opacity: 0.6, side: THREE.DoubleSide });

function openOp(type, feature) {
  if (mode !== 'idle') return;
  const base = type === 'extrude'
    ? { distance: 10, symmetric: false }
    : { angle: 360, axis: { kind: 'y' } };
  op = { type, sel: [], editing: null, error: '', ...base };
  if (feature) {
    op.editing = feature.id;
    op.sel = feature.profiles.map((r) => ({ s: r.s, p: r.p.slice() }));
    Object.assign(op, JSON.parse(JSON.stringify(type === 'extrude' ? { distance: feature.distance, symmetric: feature.symmetric } : { angle: feature.angle, axis: feature.axis })));
    const m = bodyMeshes.get(feature.id);
    if (m) m.visible = false;
  }
  setMode('op');
  rebuildSketches();
  renderDialog();
  updatePreview();
}

function cancelOp() {
  if (!op) return;
  op = null;
  gTemp.clear();
  $('#dialog').hidden = true;
  setMode('idle');
  afterDocChange();
}

function applyOp() {
  if (!op || op.error || !op.sel.length) return;
  const fields = op.type === 'extrude' ? { distance: op.distance, symmetric: op.symmetric } : { angle: op.angle, axis: op.axis };
  let f;
  if (op.editing) {
    f = featureById(op.editing);
    Object.assign(f, fields, { profiles: op.sel });
  } else {
    doc.counters[op.type]++;
    const n = doc.counters[op.type];
    f = { id: newId(), name: (op.type === 'extrude' ? 'Extrude' : 'Revolve') + n, type: op.type, profiles: op.sel, hidden: false, ...fields };
    doc.features.push(f);
    doc.timeline.push({ kind: 'feature', id: f.id });
    for (const r of op.sel) {
      const sk = sketchById(r.s);
      if (sk) sk.hidden = true;
    }
  }
  selected = { kind: 'feature', id: f.id };
  op = null;
  gTemp.clear();
  $('#dialog').hidden = true;
  setMode('idle');
  commit();
}

function opAxisChoices() {
  const sk = op.sel.length ? sketchById(op.sel[0].s) : null;
  const choices = [{ value: 'x', label: 'Sketch X axis', axis: { kind: 'x' } }, { value: 'y', label: 'Sketch Y axis', axis: { kind: 'y' } }];
  if (sk) {
    sk.entities.filter((e) => e.type === 'line').forEach((e, i) => {
      choices.push({ value: 'l' + e.id, label: `${e.construction ? 'Construction line' : 'Line'} ${i + 1} (${fmt(e.a[0])}, ${fmt(e.a[1])}) to (${fmt(e.b[0])}, ${fmt(e.b[1])})`, axis: { kind: 'line', id: e.id } });
    });
  }
  return choices;
}

function renderDialog() {
  const d = $('#dialog');
  d.hidden = false;
  const isEx = op.type === 'extrude';
  d.innerHTML = `
    <h3>${isEx ? 'EXTRUDE' : 'REVOLVE'}${op.editing ? ' (EDIT)' : ''}</h3>
    <div class="rows">
      <label>Profiles</label><span class="val" id="d-sel"></span>
      ${isEx ? `
        <label>Distance</label><input id="d-dist" type="number" step="any" value="${op.distance}">
        <label>Direction</label>
        <select id="d-dir"><option value="one"${op.symmetric ? '' : ' selected'}>One side</option><option value="sym"${op.symmetric ? ' selected' : ''}>Symmetric</option></select>
      ` : `
        <label>Axis</label><select id="d-axis"></select>
        <label>Angle</label><input id="d-angle" type="number" step="any" min="0" max="360" value="${op.angle}">
      `}
      <label>Operation</label><span class="val">New Body</span>
      <div class="err" id="d-err"></div>
    </div>
    <div class="actions"><button id="d-cancel">Cancel</button><button id="d-ok" class="ok">OK</button></div>`;
  if (isEx) {
    $('#d-dist').addEventListener('input', (e) => { op.distance = parseFloat(e.target.value) || 0; updatePreview(); });
    $('#d-dir').addEventListener('change', (e) => { op.symmetric = e.target.value === 'sym'; updatePreview(); });
  } else {
    $('#d-angle').addEventListener('input', (e) => { op.angle = parseFloat(e.target.value) || 0; updatePreview(); });
    $('#d-axis').addEventListener('change', (e) => {
      const c = opAxisChoices().find((x) => x.value === e.target.value);
      if (c) op.axis = c.axis;
      updatePreview();
    });
  }
  $('#d-cancel').onclick = cancelOp;
  $('#d-ok').onclick = applyOp;
  d.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyOp(); } }));
  refreshDialog();
}

function refreshDialog() {
  const n = op.sel.length;
  $('#d-sel').textContent = n ? `${n} selected` : 'Select profiles';
  if (op.type === 'revolve') {
    const choices = opAxisChoices();
    const cur = op.axis.kind === 'line' ? 'l' + op.axis.id : op.axis.kind;
    $('#d-axis').innerHTML = choices.map((c) => `<option value="${c.value}"${c.value === cur ? ' selected' : ''}>${esc(c.label)}</option>`).join('');
  }
  $('#d-ok').disabled = !!op.error || !n;
  $('#d-err').textContent = op.error;
}

function updatePreview() {
  if (!op) return;
  gTemp.clear();
  op.error = '';
  if (op.sel.length) {
    try {
      const f = { type: op.type, profiles: op.sel, distance: op.distance, symmetric: op.symmetric, angle: op.angle, axis: op.axis };
      const mesh = new THREE.Mesh(featureGeometry(f), previewMat);
      gTemp.add(mesh);
      if (op.type === 'revolve') {
        const sk = sketchById(op.sel[0].s);
        const ax = axisFor(sk, op.axis);
        const L = 400, len = Math.hypot(...ax.d);
        const d = [ax.d[0] / len, ax.d[1] / len];
        gTemp.add(lineObject([...toWorld(sk.frame, ax.a[0] - d[0] * L, ax.a[1] - d[1] * L), ...toWorld(sk.frame, ax.a[0] + d[0] * L, ax.a[1] + d[1] * L)], lineMat(0xff7a00, { depthTest: false })));
      }
    } catch (err) {
      op.error = err.message;
    }
  }
  if ($('#dialog') && !$('#dialog').hidden) refreshDialog();
}

function opHover(ev) {
  setRay(ev);
  const hits = raycaster.intersectObjects(profileEntries.map((e) => e.mesh), false);
  const next = hits.length ? profileEntries.find((e) => e.mesh === hits[0].object) : null;
  if (next !== hoverEntry) {
    hoverEntry = next;
    refreshProfileStyles();
  }
  canvas.style.cursor = next ? 'pointer' : 'default';
}

function opClick(ev) {
  // revolve: a click on a sketch line sets the axis
  if (op.type === 'revolve' && op.sel.length) {
    const sk = sketchById(op.sel[0].s);
    const hit = planePoint(ev, sk.frame);
    if (hit) {
      const lines = { ...sk, entities: sk.entities.filter((e) => e.type === 'line') };
      const e = pickEntity(lines, hit.local, hit.wpp * 0.6);
      if (e) { op.axis = { kind: 'line', id: e.id }; updatePreview(); return; }
    }
  }
  setRay(ev);
  const hits = raycaster.intersectObjects(profileEntries.map((e) => e.mesh), false);
  if (!hits.length) return;
  const entry = profileEntries.find((e) => e.mesh === hits[0].object);
  const p = toLocal(entry.sk.frame, hits[0].point.toArray());
  const profs = sketchProfiles.get(entry.sk.id);
  const idx = profileAt(profs, p);
  if (idx < 0) return;
  const existing = op.sel.findIndex((r) => r.s === entry.sk.id && profileAt(profs, r.p) === idx);
  if (existing >= 0) op.sel.splice(existing, 1);
  else {
    if (op.type === 'revolve' && op.sel.length && op.sel[0].s !== entry.sk.id) {
      op.sel = [];
      op.axis = { kind: 'y' };
    }
    op.sel.push({ s: entry.sk.id, p });
  }
  refreshProfileStyles();
  updatePreview();
}

// ======================================================================
// Browser tree + timeline
// ======================================================================
function renderTree() {
  const rows = [];
  const row = (cls, inner, attrs = '') => rows.push(`<div class="t-row ${cls}" ${attrs}>${inner}</div>`);
  row('head', '<span class="name">Origin</span>');
  ORIGIN_PLANES.forEach((p) => row('child', `<span class="name">${p.name}</span>`));
  row('head', '<span class="name">Sketches</span>');
  if (!doc.sketches.length) rows.push('<div class="t-empty">none</div>');
  for (const sk of doc.sketches) {
    const sel = selected && selected.kind === 'sketch' && selected.id === sk.id;
    row(`child${sel ? ' sel' : ''}`, `<button class="eye${sk.hidden ? ' off' : ''}" data-act="eye-sk" title="Show/hide">&#9673;</button><span class="name${sk.hidden ? ' off' : ''}">${esc(sk.name)}</span><button class="del" data-act="del-sk" title="Delete">&#10005;</button>`, `data-kind="sketch" data-id="${sk.id}"`);
  }
  row('head', '<span class="name">Bodies</span>');
  if (!doc.features.length) rows.push('<div class="t-empty">none</div>');
  doc.features.forEach((f, i) => {
    const sel = selected && selected.kind === 'feature' && selected.id === f.id;
    const err = featureErrors.get(f.id);
    row(`child${sel ? ' sel' : ''}`, `<button class="eye${f.hidden ? ' off' : ''}" data-act="eye-f" title="Show/hide">&#9673;</button><span class="name${f.hidden ? ' off' : ''}${err ? ' err' : ''}" title="${esc(err || f.name)}">Body${i + 1} (${esc(f.name)})</span><button class="del" data-act="del-f" title="Delete">&#10005;</button>`, `data-kind="feature" data-id="${f.id}"`);
  });
  $('#tree').innerHTML = rows.join('');
}

function renderTimeline() {
  $('#tl-items').innerHTML = doc.timeline.map((t) => {
    const item = t.kind === 'sketch' ? sketchById(t.id) : featureById(t.id);
    if (!item) return '';
    const type = t.kind === 'sketch' ? 'sketch' : item.type;
    const sel = selected && selected.kind === t.kind && selected.id === t.id;
    const err = t.kind === 'feature' && featureErrors.has(t.id);
    return `<button class="tl-chip${sel ? ' sel' : ''}${err ? ' err' : ''}" data-kind="${t.kind}" data-id="${t.id}"><i class="${type}"></i>${esc(item.name)}</button>`;
  }).join('');
}

function select(kind, id) {
  selected = { kind, id };
  refreshSelectionHighlight();
  renderTree();
  renderTimeline();
}

function editItem(kind, id) {
  if (mode !== 'idle') return;
  if (kind === 'sketch') startSketch(sketchById(id));
  else {
    const f = featureById(id);
    if (f) openOp(f.type, f);
  }
}

function deleteSketch(id) {
  const dependents = doc.features.filter((f) => f.profiles.some((r) => r.s === id));
  if (dependents.length && !confirm(`Deleting this sketch also deletes ${dependents.map((f) => f.name).join(', ')}. Continue?`)) return;
  const dead = new Set(dependents.map((f) => f.id));
  doc.features = doc.features.filter((f) => !dead.has(f.id));
  doc.sketches = doc.sketches.filter((s) => s.id !== id);
  doc.timeline = doc.timeline.filter((t) => !(t.kind === 'sketch' && t.id === id) && !(t.kind === 'feature' && dead.has(t.id)));
  selected = null;
  commit();
}

function deleteFeature(id) {
  doc.features = doc.features.filter((f) => f.id !== id);
  doc.timeline = doc.timeline.filter((t) => !(t.kind === 'feature' && t.id === id));
  selected = null;
  commit();
}

$('#tree').addEventListener('click', (ev) => {
  const rowEl = ev.target.closest('[data-id]');
  if (!rowEl) return;
  const id = Number(rowEl.dataset.id), kind = rowEl.dataset.kind;
  const act = ev.target.closest('[data-act]')?.dataset.act;
  if (act === 'eye-sk') { const s = sketchById(id); s.hidden = !s.hidden; commit(); }
  else if (act === 'eye-f') { const f = featureById(id); f.hidden = !f.hidden; commit(); }
  else if (act === 'del-sk') { if (mode === 'idle') deleteSketch(id); }
  else if (act === 'del-f') { if (mode === 'idle') deleteFeature(id); }
  else select(kind, id);
});
$('#tree').addEventListener('dblclick', (ev) => {
  const rowEl = ev.target.closest('[data-id]');
  if (rowEl && !ev.target.closest('[data-act]')) editItem(rowEl.dataset.kind, Number(rowEl.dataset.id));
});
$('#tl-items').addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-id]');
  if (el) select(el.dataset.kind, Number(el.dataset.id));
});
$('#tl-items').addEventListener('dblclick', (ev) => {
  const el = ev.target.closest('[data-id]');
  if (el) editItem(el.dataset.kind, Number(el.dataset.id));
});

// ======================================================================
// Input
// ======================================================================
let down = null;
canvas.addEventListener('pointerdown', (ev) => { down = { x: ev.clientX, y: ev.clientY, button: ev.button }; });
canvas.addEventListener('pointerup', (ev) => {
  if (!down || down.button !== 0 || ev.button !== 0) return;
  const moved = Math.hypot(ev.clientX - down.x, ev.clientY - down.y);
  down = null;
  if (moved > 5) return;
  if (mode === 'sketch') sketchClick(ev);
  else if (mode === 'pickPlane') {
    if (hoverPlane) {
      pendingFrame = hoverPlane.frame;
      startSketch(null);
    }
  } else if (mode === 'op') opClick(ev);
  else if (mode === 'idle') {
    setRay(ev);
    const hit = raycaster.intersectObjects([...bodyMeshes.values()].filter((m) => m.visible), false)[0];
    if (hit) select('feature', hit.object.userData.featureId);
    else { selected = null; refreshSelectionHighlight(); renderTree(); renderTimeline(); }
  }
});
canvas.addEventListener('pointermove', (ev) => {
  if (ev.buttons) return;
  if (mode === 'sketch') sketchMove(ev);
  else if (mode === 'pickPlane') pickPlaneHover(ev);
  else if (mode === 'op') opHover(ev);
});
canvas.addEventListener('pointerleave', () => { hideDim(); snapMarker.visible = false; });

$('#t-sketch').onclick = () => (mode === 'pickPlane' ? (hoverClear(), setMode('idle')) : enterPickPlane());
$('#t-extrude').onclick = () => openOp('extrude');
$('#t-revolve').onclick = () => openOp('revolve');
document.querySelectorAll('.sketch-tools [data-tool]').forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));
$('#s-construction').onclick = toggleConstruction;
$('#s-delete').onclick = deleteSelectedEntities;
$('#s-snap').onclick = toggleSnap;
$('#s-finish').onclick = finishSketch;
$('#btn-undo').onclick = undo;
$('#btn-redo').onclick = redo;
document.querySelectorAll('#viewctl [data-view]').forEach((b) => (b.onclick = () => setView(b.dataset.view)));

window.addEventListener('keydown', (ev) => {
  const typing = ev.target.matches && ev.target.matches('input, select, textarea');
  const mod = ev.ctrlKey || ev.metaKey;
  if (mod && ev.key.toLowerCase() === 'z') { ev.preventDefault(); ev.shiftKey ? redo() : undo(); return; }
  if (mod && ev.key.toLowerCase() === 'y') { ev.preventDefault(); redo(); return; }
  if (mod && ev.key.toLowerCase() === 's') { ev.preventDefault(); saveFile(); return; }
  if (mode === 'sketch' && draw && !typing && !mod && tool !== 'select') {
    if (/^[0-9.,-]$/.test(ev.key) || ev.key === 'Tab' || (ev.key === 'Backspace' && typed)) {
      ev.preventDefault();
      if (ev.key === 'Backspace') typed = typed.slice(0, -1);
      else typed += ev.key === 'Tab' ? ',' : ev.key;
      renderDraw();
      return;
    }
    if (ev.key === 'Enter' && typed) {
      ev.preventDefault();
      placePoint(effectivePoint(lastP));
      renderDraw();
      return;
    }
    if (ev.key === 'Escape' && typed) { typed = ''; renderDraw(); return; }
  }
  if (ev.key === 'Escape') {
    if (mode === 'op') cancelOp();
    else if (mode === 'pickPlane') { hoverClear(); setMode('idle'); }
    else if (mode === 'sketch') {
      if (draw) cancelDrawing();
      else if (selEnts.size) { selEnts.clear(); rebuildSketches(); }
      else if (tool !== 'select') setTool('select');
    }
    return;
  }
  if (ev.key === 'Enter') {
    if (mode === 'op') { applyOp(); ev.preventDefault(); }
    else if (mode === 'sketch') { draw ? cancelDrawing() : finishSketch(); ev.preventDefault(); }
    return;
  }
  if (typing || mod || ev.altKey) return;
  const k = ev.key.toLowerCase();
  if (mode === 'sketch') {
    if (k === 'l') setTool('line');
    else if (k === 'r') setTool('rect');
    else if (k === 'c') setTool('circle');
    else if (k === 'v') setTool('select');
    else if (k === 'x') toggleConstruction();
    else if (k === 'g') toggleSnap();
    else if (ev.key === 'Delete' || ev.key === 'Backspace') deleteSelectedEntities();
  } else if (mode === 'idle') {
    if (k === 's') enterPickPlane();
    else if (k === 'e') openOp('extrude');
    else if (ev.key === 'Delete' || ev.key === 'Backspace') {
      if (selected && selected.kind === 'feature') deleteFeature(selected.id);
    }
  }
});

// ======================================================================
// Files
// ======================================================================
function download(name, blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function saveFile() { download('design.tiara', new Blob([JSON.stringify(doc, null, 1)], { type: 'application/json' })); }

function exportSTL() {
  const tris = [];
  for (const mesh of bodyMeshes.values()) {
    if (!mesh.visible) continue;
    const pos = mesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i += 3) {
      const v = [0, 1, 2].map((k) => {
        const [x, y, z] = [pos.getX(i + k), pos.getY(i + k), pos.getZ(i + k)];
        return new THREE.Vector3(x, -z, y); // Y-up -> Z-up
      });
      tris.push(v);
    }
  }
  if (!tris.length) { alert('Nothing to export yet.'); return; }
  const buf = new ArrayBuffer(84 + tris.length * 50);
  const dv = new DataView(buf);
  dv.setUint32(80, tris.length, true);
  tris.forEach(([a, b, c], i) => {
    const n = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
    let o = 84 + i * 50;
    for (const v of [n, a, b, c]) for (const x of v.toArray()) { dv.setFloat32(o, x, true); o += 4; }
  });
  download('design.stl', new Blob([buf], { type: 'model/stl' }));
}

$('#btn-save').onclick = saveFile;
$('#btn-stl').onclick = exportSTL;
$('#btn-open').onclick = () => $('#file-open').click();
$('#file-open').onchange = async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed.sketches || !parsed.features) throw new Error('not a TiaraCAD file');
    if (mode === 'op') cancelOp();
    if (mode === 'sketch') { cancelDrawing(); S = null; }
    setMode('idle');
    loadDoc(JSON.stringify(parsed));
    commit();
    setView('home');
  } catch (err) { alert('Could not open file: ' + err.message); }
};
$('#btn-new').onclick = () => {
  if ((doc.sketches.length || doc.features.length) && !confirm('Start a new design? Unsaved work is lost (undo still works).')) return;
  if (mode === 'op') cancelOp();
  if (mode === 'sketch') { cancelDrawing(); S = null; }
  setMode('idle');
  doc = emptyDoc();
  selected = null;
  commit();
};

// ======================================================================
// Main loop
// ======================================================================
function resize() {
  const vp = $('#viewport');
  renderer.setSize(vp.clientWidth, vp.clientHeight, false);
  camera.aspect = vp.clientWidth / Math.max(vp.clientHeight, 1);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe($('#viewport'));

function animate() {
  requestAnimationFrame(animate);
  if (fly) {
    const t = Math.min((performance.now() - fly.t0) / fly.ms, 1);
    const s = t * t * (3 - 2 * t);
    camera.position.lerpVectors(fly.p0, fly.p1, s);
    controls.target.lerpVectors(fly.t0v, fly.t1, s);
    if (t >= 1) fly = null;
  }
  controls.update();
  updateGrid();
  renderer.render(scene, camera);
}

// ======================================================================
// Start
// ======================================================================
try {
  const saved = localStorage.getItem(STORE_KEY);
  if (saved) {
    const parsed = JSON.parse(saved);
    if (parsed.sketches && parsed.features) doc = parsed;
  }
} catch {}
hist = [JSON.stringify(doc)];
hi = 0;
setMode('idle');
resize();
afterDocChange();
setView('home');
animate();
$('#status-msg').textContent = 'Ready';

// handy for debugging from the console
window.tiara = { get doc() { return doc; } };
