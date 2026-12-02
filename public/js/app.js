import * as THREE from 'three';
import { OrbitControls } from 'orbit';
import { Brush, Evaluator, SUBTRACTION } from 'three-bvh-csg';
import {
  frameFromNormal, frameMatrix, toWorld, toLocal, entityPolyline, distToEntity,
  computeProfiles, profileAt, extrudeGeometry, revolveGeometry, coplanarTriangles,
  computePlanarFlags, projectEntities, weldTJunctions, featureEdges, loftGeometry, planarFaceCenter,
  translateGeometry, rotateGeometry, facePatch, inProfile,
} from './geometry.js';
import { METRIC, holeTool, screwGeometry } from './fasteners.js';
import { FONTS, DEFAULT_FONT, fontIfReady, textProfiles } from './text.js';
import { stlGeometry } from './stl-import.js';
import { parseSvg, svgEntities, svgHeightFor } from './svg.js';
import { buildStep } from './step.js';
import { shapeGeometry, mountStudio } from './studio.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmt = (x) => String(Math.round(x * 100000) / 100000);

// Everything is stored in millimetres. The unit only changes what is shown and what you type.
const UNITS = { mm: 1, cm: 10, m: 1000, in: 25.4 };
const UNIT_KEY = 'tiaracad-unit';
let unit = 'mm';
try { if (UNITS[localStorage.getItem(UNIT_KEY)]) unit = localStorage.getItem(UNIT_KEY); } catch {}
const toU = (mm) => mm / UNITS[unit]; // mm -> current unit
const fromU = (v) => v * UNITS[unit]; // current unit -> mm
const fmtU = (mm) => String(Math.round(toU(mm) * 1e5) / 1e5);
const defaultLength = () => fromU({ mm: 10, cm: 1, m: 0.01, in: 0.5 }[unit]); // a sensible starting size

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
const gHover = new THREE.Group(); // highlight of the body face under the cursor
const gGizmo = new THREE.Group(); // rotate handles
const gGrid = new THREE.Group();
const gOrigin = new THREE.Group();
scene.add(gGrid, gOrigin, gBodies, gSketches, gTemp, gDraw, gHover, gGizmo);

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
const emptyDoc = () => ({ workplane: frameFromNormal([0,1,0]), nextId: 1, counters: { sketch: 0, extrude: 0, revolve: 0 }, sketches: [], features: [], timeline: [] });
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
  else if (mode === 'project') cancelProject();
  else if (mode === 'place') cancelPlace();
  else if (mode === 'move') cancelMove();
  else if (mode === 'rotate') cancelRotate();
  afterDocChange();
}

const undo = () => hi > 0 && restore(hi - 1);
const redo = () => hi < hist.length - 1 && restore(hi + 1);

function loadDoc(text) {
  doc = JSON.parse(text);
  hist = [JSON.stringify(doc)];
  hi = 0;
  selected = null;
  selFeatures.clear();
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
const selFeatures = new Set(); // several bodies selected by dragging a box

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
  // flat faces of bodies picked in Extrude are stored with the feature as ready-made profiles
  for (const patch of f.faces || []) for (const profile of patch.profiles) items.push({ profile, frame: patch.frame });
  if (!items.length) throw new Error('No profile selected');
  return items;
}

// Revolve axes: the world X, Y or Z axis, a line through the middle of the first profile along its width or height
// ('u' / 'v'), or the axis of a screw. An axis must be parallel to the profile (it may sit off its plane).
const WORLD_AXES = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
function axisFor(sk, ax) {
  if (ax.kind === 'u' || ax.kind === 'v') return {a:[0,0], d:ax.kind === 'u' ? [1,0] : [0,1]};
  const dir = WORLD_AXES[ax.kind] || WORLD_AXES.y;
  const f = sk.frame;
  const dot = (a) => a[0] * dir[0] + a[1] * dir[1] + a[2] * dir[2];
  if (Math.abs(dot(f.n)) > 1e-6 || Math.hypot(...f.o) > 1e-6) {
    throw new Error(`The ${ax.kind.toUpperCase()} axis is not in this sketch's plane. Use a sketch on an origin plane that contains it.`);
  }
  return { a: [0, 0], d: [dot(f.u), dot(f.v)] };
}
const validAxes = (sk) => ['v', 'u', 'y', 'x', 'z'].filter((k) => { try { axisFor(sk, { kind: k }); return true; } catch { return false; } });
function axisFor(items, ax) {
  const f = items[0].frame;
  if (WORLD_AXES[ax.kind]) return { point: [0, 0, 0], dir: WORLD_AXES[ax.kind] };
  if (ax.kind === 'u' || ax.kind === 'v') {
    const xs = items.flatMap((i) => i.profile.outer.pts.map((p) => p[0])), ys = items.flatMap((i) => i.profile.outer.pts.map((p) => p[1]));
    return { point: toWorld(f, (Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2), dir: ax.kind === 'u' ? f.u : f.v };
  }
  if (ax.kind === 'screw') {
    const s = featureById(ax.id);
    if (!s || s.type !== 'screw') throw new Error('That screw no longer exists');
    return { point: toWorld(s.frame, s.center[0], s.center[1], 0), dir: s.frame.n };
  }
  return { point: [0, 0, 0], dir: WORLD_AXES.y };
}
function axisChoices() {
  const base = [['y', 'Y axis'], ['x', 'X axis'], ['z', 'Z axis'], ['u', 'Through the middle, along the width'], ['v', 'Through the middle, along the height']]
    .map(([kind, label]) => ({ value: kind, label, axis: { kind } }));
  const screws = doc.features.filter((f) => f.type === 'screw').map((f) => ({ value: 's' + f.id, label: `${f.name} axis`, axis: { kind: 'screw', id: f.id } }));
  return [...base, ...screws];
}
const axisValue = (ax) => (ax.kind === 'screw' ? 's' + ax.id : ax.kind);
const validAxes = (items) => axisChoices().filter((c) => {
  try {
    const a = axisFor(items, c.axis);
    return items.every((i) => Math.abs(i.frame.n[0] * a.dir[0] + i.frame.n[1] * a.dir[1] + i.frame.n[2] * a.dir[2]) < 1e-6);
  } catch { return false; }
}).map((c) => c.axis);

// These features erase material from existing bodies instead of making a body of their own:
// an extrude or text with a negative distance, a hole, and a loft set to Difference.
const isCut = (f) => ((f.type === 'extrude' && !f.symmetric) || f.type === 'text') && f.distance < 0 || f.type === 'hole' || (f.type === 'loft' && f.op === 'difference');

// How far below a face a hole must reach to go all the way through the given bodies.
function throughDepth(frame, boxes) {
  let d = 1;
  for (const box of boxes) {
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const below = -((x - frame.o[0]) * frame.n[0] + (y - frame.o[1]) * frame.n[1] + (z - frame.o[2]) * frame.n[2]);
      d = Math.max(d, below + 0.5);
    }
  }
  return d;
}
const CUT_OVERSHOOT = 0.001; // tool pokes out of the sketch plane so the cut is never coplanar

// Side store for imported STEP meshes (too big for undo snapshots): dataId -> { pos, nor }
const imports = new Map();

function importGeometry(f) {
  const d = imports.get(f.dataId);
  if (!d) throw new Error('Imported data is missing; open the STEP file again');
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(d.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(d.nor, 3));
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return computePlanarFlags(g);
}

function featureGeometry(f, boxes = []) {
  const g = baseFeatureGeometry(f, boxes);
  if (!f.matrix || ['shape', 'solid'].includes(f.type)) return g;
  const transformed = shapeGeometry({type:'solid', positions:Array.from(g.attributes.position.array), normals:Array.from(g.attributes.normal.array), matrix:f.matrix});
  g.dispose();
  return transformed;
}
function baseFeatureGeometry(f, boxes = []) {
  if (f.type === 'shape' || f.type === 'solid') return shapeGeometry(f);
  if (f.type === 'import') return importGeometry(f);
  if (f.type === 'screw') return screwGeometry(f.frame, f.center, f);
  if (f.type === 'text') {
    const font = fontIfReady(f.font, afterFontLoad);
    if (!font) throw new Error('Loading the font...');
    if (!f.text || !f.text.trim()) throw new Error('Type some text');
    if (!(f.size > 0)) throw new Error('Text size must be greater than zero');
    const items = textProfiles(font, f.text, f.size, f.center).map((profile) => ({ profile, frame: f.frame }));
    if (!items.length) throw new Error('These characters have no outline in this font');
    const h = Math.abs(f.distance);
    return isCut(f) ? extrudeGeometry(items, -h, h + CUT_OVERSHOOT) : extrudeGeometry(items, 0, h);
  }
  if (f.type === 'hole') {
    const depth = f.through ? throughDepth(f.frame, boxes) : f.depth;
    return holeTool(f.frame, f.center, { diameter: f.diameter, pitch: f.pitch, depth, threaded: f.threaded });
  }
  const items = resolveProfiles(f);
  if (f.type === 'loft') return loftGeometry(items);
  if (f.type === 'extrude') {
    const h = Math.abs(f.distance);
    if (isCut(f)) return extrudeGeometry(items, -h, h + CUT_OVERSHOOT);
    const z0 = f.symmetric ? -h / 2 : 0;
    return extrudeGeometry(items, z0, h);
  }
  return revolveGeometry(items, axisFor(items, f.axis), f.angle);
}

function makeBodyMesh(geometry) {
  const mesh = new THREE.Mesh(geometry, bodyMat.clone());
  mesh.add(new THREE.LineSegments(featureEdges(geometry), edgeMat));
  return mesh;
}

// A font arrived: rebuild whatever was waiting for it.
function afterFontLoad() {
  if (mode === 'place' && pl) updatePlacePreview();
  else if (mode === 'idle') afterDocChange();
}

const evaluator = new Evaluator();
evaluator.attributes = ['position', 'normal'];
evaluator.useGroups = false;

function subtract(body, tool) {
  const a = new Brush(body.clone());
  const b = new Brush(tool.clone());
  a.updateMatrixWorld();
  b.updateMatrixWorld();
  const result = evaluator.evaluate(a, b, SUBTRACTION).geometry;
  const g = weldTJunctions(result.index ? result.toNonIndexed() : result);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return computePlanarFlags(g);
}

// Cuts `tool` out of every body it touches. Returns false when it touched nothing.
function applyCut(bodies, tool) {
  tool.computeBoundingBox();
  let touched = false;
  for (const b of bodies) {
    if (!b.geometry || !b.geometry.boundingBox.intersectsBox(tool.boundingBox)) continue;
    touched = true;
    const g = subtract(b.geometry, tool);
    b.geometry = g.attributes.position.count ? g : null;
  }
  return touched;
}

function afterDocChange() {
  sketchProfiles.clear();
  for (const sk of doc.sketches) sketchProfiles.set(sk.id, computeProfiles(sk.entities));
  gBodies.traverse(object => { if (object.geometry) object.geometry.dispose(); if (object.isMesh) object.material.dispose(); });
  gBodies.clear();
  bodyMeshes.clear();
  featureErrors.clear();
  const bodies = []; // { fid, geometry }; cuts edit earlier bodies in place
  for (const f of doc.features) {
    try {
      if (f.type === 'move') {
        // while a move is being edited its bodies are shown unmoved, and the preview shows the new position
        const live = !(mv && mv.editing === f.id);
        const hit = bodies.filter((b) => b.geometry && f.targets.includes(b.fid));
        if (!hit.length) featureErrors.set(f.id, 'The bodies to move no longer exist');
        else if (live) hit.forEach((b) => (b.geometry = translateGeometry(b.geometry, f.offset)));
      } else if (f.type === 'rotate') {
        const live = !(rt && rt.editing === f.id);
        const hit = bodies.filter((b) => b.geometry && f.targets.includes(b.fid));
        if (!hit.length) featureErrors.set(f.id, 'The bodies to rotate no longer exist');
        else if (live) {
          const c = boxCenter(hit.map((b) => b.geometry));
          hit.forEach((b) => (b.geometry = rotateGeometry(b.geometry, f.angles, c)));
        }
      } else if (isCut(f)) {
        const boxes = bodies.filter((b) => b.geometry).map((b) => b.geometry.boundingBox);
        if (!applyCut(bodies, featureGeometry(f, boxes))) featureErrors.set(f.id, `${f.type === 'hole' ? 'Hole' : 'Cut'} does not touch any body`);
      } else bodies.push({ fid: f.id, geometry: featureGeometry(f) });
    } catch (err) {
      featureErrors.set(f.id, err.message);
    }
  }
  for (const b of bodies) {
    if (!b.geometry) continue;
    const f = featureById(b.fid);
    const mesh = makeBodyMesh(b.geometry);
    if (f.color) mesh.material.color.set(f.color);
    if (f.hole || f.transparent) {
      mesh.material.transparent = true;
      mesh.material.opacity = f.hole ? 0.3 : 0.45;
      if (f.hole) mesh.material.color.set('#97a0af');
    }
    mesh.userData.hole=!!f.hole;
    mesh.userData.featureId = b.fid;
    mesh.visible = !f.hidden && !(op && op.editing === b.fid);
    gBodies.add(mesh);
    bodyMeshes.set(b.fid, mesh);
  }
  rebuildSketches();
  refreshSelectionHighlight();
  renderTree();
  renderTimeline();
  window.dispatchEvent(new Event('tiara-change'));
  $('#btn-undo').disabled = hi <= 0;
  $('#btn-redo').disabled = hi >= hist.length - 1;
  if (mode === 'op') updatePreview();
  else if (mode === 'move') updateMovePreview();
  else if (mode === 'rotate') updateRotPreview();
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
    const visible = active || !sk.hidden || mode === 'op' || mode === 'project';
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
    const on = selFeatures.has(id) || (selected && selected.kind === 'feature' && selected.id === id);
    mesh.material.emissive.set(on ? 0x1a4d8f : 0x000000);
  }
  window.dispatchEvent(new Event('tiara-selection'));
}

// ======================================================================
// Camera helpers
// ======================================================================
let fly = null;
function flyTo(pos, target, ms = 380) {
  const t0v = controls.target.clone();
  const o0 = camera.position.clone().sub(t0v), o1 = pos.clone().sub(target);
  // rotate the camera around the target (rather than cutting straight through it)
  const q = new THREE.Quaternion().setFromUnitVectors(o0.clone().normalize(), o1.clone().normalize());
  fly = { t0: performance.now(), ms, t0v, t1: target, o0, l0: o0.length(), l1: o1.length(), q };
}

function viewFromDir(dir) {
  const d = new THREE.Vector3(...dir).normalize();
  if (Math.abs(d.y) > 0.999) d.z += Math.sign(d.y) * 0.0001; // keep "up" well-defined looking along Y
  const t = controls.target.clone();
  flyTo(t.clone().add(d.normalize().multiplyScalar(viewDist())), t);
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
  window.dispatchEvent(new Event('tiara-mode'));
  document.body.classList.toggle('mode-sketch', m === 'sketch');
  document.body.classList.toggle('mode-solid', m !== 'sketch');
  $('#tab-label').textContent = m === 'sketch' ? 'SKETCH' : 'SOLID';
  const sketchBtn = $('#t-sketch'), exBtn = $('#t-extrude'), revBtn = $('#t-revolve');
  sketchBtn.classList.toggle('active', m === 'pickPlane');
  $('#t-project').classList.toggle('active', m === 'project');
  exBtn.classList.toggle('active', m === 'op' && op.type === 'extrude');
  $('#t-loft').classList.toggle('active', m === 'op' && op.type === 'loft');
  $('#t-hole').classList.toggle('active', m === 'place' && pl.type === 'hole');
  $('#t-screw').classList.toggle('active', m === 'place' && pl.type === 'screw');
  $('#t-text').classList.toggle('active', m === 'place' && pl.type === 'text');
  planeMeshes.forEach((p) => (p.visible = m === 'pickPlane' || (m === 'place' && pl.type === 'text')));
  gOrigin.children.forEach(child => { if (child.isLine && child !== ground) child.visible = m !== 'idle'; });
  $('#t-move').classList.toggle('active', m === 'move');
  revBtn.classList.toggle('active', m === 'rotate');
  planeMeshes.forEach((p) => (p.visible = m === 'pickPlane' || (m === 'place' && (pl.type === 'text' || pl.type === 'svg'))));
  snapMarker.visible = false;
  ground.visible = m !== 'sketch';
  gGrid.visible = m === 'sketch';
  setNavigation();
  updateHint();
}

function setNavigation() {
  // Empty-space drags select; right-drag or Ctrl-left-drag orbits, middle/Shift-right pans.
  const T = THREE.MOUSE;
  controls.enableRotate = mode === 'idle';
  controls.mouseButtons = { LEFT: -1, MIDDLE: T.PAN, RIGHT: mode === 'idle' ? T.ROTATE : T.PAN };
  canvas.style.cursor = mode === 'sketch' && tool !== 'select' ? 'crosshair' : 'default';
}

const HINTS = {
  idle: 'Drag shapes to move. Shift-click to select more. Right-drag to orbit; Shift + right-drag to pan. Press ? for shortcuts.',
  pickPlane: 'Pick an origin plane or a flat face to sketch on. Esc cancels.',
  op: 'Click sketch profiles, or any flat face of a body (text tops, screw heads, box sides). A negative distance cuts. Enter confirms, Esc cancels.',
  project: 'Pick the sketch (list, or click it) and click a flat face to project onto. Default is the top face. Enter confirms.',
  move: 'Click the bodies to move (Shift-click adds), then type how far to move them. Enter confirms.',
  rotate: 'Click the bodies to rotate (Shift-click adds). Drag a ring to turn them (snaps to 22.5 degrees, hold Shift for free), or type the angles. Enter confirms.',
  place: 'Click a flat face to place it there, then adjust the size and position. Enter confirms.',
  loft: 'Click two profiles (in different sketches). Fill makes a new body, Difference cuts it out of existing bodies.',
  line: 'Line: click points, or click then type a length and press Enter. Enter or Esc ends the chain.',
  rect: 'Rectangle: click a corner, then the opposite one, or type width,height and press Enter.',
  circle: 'Circle: click the center, then a point, or type a diameter and press Enter.',
  select: 'Click a curve to select (Shift adds). Delete removes, X toggles construction.',
};
function updateHint() {
  $('#hint').textContent = mode === 'sketch' ? HINTS[tool] : HINTS[mode === 'op' && op.type === 'loft' ? 'loft' : mode];
  if (mode === 'op' && op.type === 'revolve') $('#hint').textContent = 'Click a sketch profile or a flat face (such as the side of a screw head), then pick the axis to revolve around. Enter confirms.';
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
  const finished = S;
  cancelDrawing();
  selEnts.clear();
  if (!S.entities.length) {
    doc.sketches = doc.sketches.filter((s) => s !== S);
    doc.timeline = doc.timeline.filter((t) => !(t.kind === 'sketch' && t.id === S.id));
  }
  S = null;
  selFeatures.clear();
  selected = finished.entities.length ? {kind:'sketch',id:finished.id} : null;
  setMode('idle');
  $('#status-msg').textContent = 'Ready';
  $('#status-pos').textContent = '';
  commit();
}

function syncSketchToolbar() {
  document.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === tool));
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
  // grid steps are powers of ten of the current unit (0.1 in, 1 cm, 10 mm ...)
  const minor = Math.max(0.001, Math.pow(10, Math.ceil(Math.log10((wpp * 12) / UNITS[unit]))) * UNITS[unit]);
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
  $('#status-msg').textContent = `Grid ${fmtU(minor)} ${unit}  |  ${S.name}`;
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
  const nums = typed.split(',').map((s) => fromU(parseFloat(s))); // typed in the current unit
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
  $('#status-pos').textContent = `x ${fmtU(lastP[0])}  y ${fmtU(lastP[1])} ${unit}`;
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
  const showDim = (text) => showDimAt(typed ? `${typed}| ${unit}   (Enter to place)` : text, ev);
  if (draw.kind === 'line') {
    gDraw.add(lineObject([...w(...draw.start), ...w(...p)], solid));
    const dx = p[0] - draw.start[0], dy = p[1] - draw.start[1];
    showDim(`${fmtU(Math.hypot(dx, dy))} ${unit}  ${fmt((Math.atan2(dy, dx) * 180) / Math.PI)}°`);
  } else if (draw.kind === 'rect') {
    const [a, b] = [draw.start, p];
    gDraw.add(lineObject([...w(a[0], a[1]), ...w(b[0], a[1]), ...w(b[0], a[1]), ...w(b[0], b[1]), ...w(b[0], b[1]), ...w(a[0], b[1]), ...w(a[0], b[1]), ...w(a[0], a[1])], solid));
    showDim(`${fmtU(Math.abs(b[0] - a[0]))} × ${fmtU(Math.abs(b[1] - a[1]))} ${unit}`);
  } else if (draw.kind === 'circle') {
    const r = Math.hypot(p[0] - draw.start[0], p[1] - draw.start[1]);
    gDraw.add(lineObject(segsFor({ type: 'circle', c: draw.start, r }, f), solid));
    gDraw.add(lineObject([...w(...draw.start), ...w(...p)], dashed, true));
    showDim(`Ø ${fmtU(r * 2)} ${unit}`);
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

// Lines marked noFill (imported SVG outlines) never shade; this turns the fill on or off for the selection, or the whole sketch.
function toggleFill() {
  const ents = selEnts.size ? S.entities.filter((e) => selEnts.has(e.id)) : S.entities;
  const filled = ents.filter((e) => e.type === 'line' && !e.construction);
  if (!filled.length) { flash('No lines to fill.'); return; }
  const to = !filled.every((e) => e.noFill); // all filled already -> turn the fill off
  filled.forEach((e) => (e.noFill = to));
  flash(to ? 'Lines only (not filled)' : 'Filled: closed shapes shade and can be extruded');
  commit();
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
    const { mesh, normal } = faceHighlight(found.hit.object.geometry, found.hit.faceIndex);
    gTemp.add(mesh);
    hoverPlane = { frame: frameFromNormal(normal.toArray(), found.hit.point.toArray()) };
  }
}

// Translucent overlay on the whole flat face that contains triangle `tri`.
function faceHighlight(geometry, tri) {
  const { normal, triangles } = coplanarTriangles(geometry, tri);
  const pos = [];
  const off = normal.clone().multiplyScalar(0.05);
  for (const t of triangles) for (const v of t) pos.push(v.x + off.x, v.y + off.y, v.z + off.z);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x2f7de1, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false }));
  return { mesh, normal };
}

// ======================================================================
// Project: copy a sketch onto a face as a new sketch (default: the top of the object)
// ======================================================================
let proj = null; // { srcId, face: { frame, geometry, tri } | null }

function topFace() {
  let best = null;
  const targets = selFeatures.size ? [...selFeatures] : selected?.kind === 'feature' ? [selected.id] : [];
  for (const [id,m] of bodyMeshes) {
    if (!m.visible || targets.length && !targets.includes(id)) continue;
    const g = m.geometry, p = g.attributes.position.array, planar = g.userData.planar;
    for (let t = 0; t < p.length / 9; t++) {
      if (planar && !planar[t]) continue;
      const i = t * 9;
      const ux = p[i + 3] - p[i], uy = p[i + 4] - p[i + 1], uz = p[i + 5] - p[i + 2];
      const vx = p[i + 6] - p[i], vy = p[i + 7] - p[i + 1], vz = p[i + 8] - p[i + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz);
      if (l < 1e-12 || ny / l < 0.9999) continue;
      if (!best || p[i + 1] > best.y + 1e-6) best = { y: p[i + 1], point: [p[i], p[i + 1], p[i + 2]], geometry: g, tri: t };
    }
  }
  return best && { frame: frameFromNormal([0, 1, 0], best.point), geometry: best.geometry, tri: best.tri };
}

function openProject() {
  if (mode !== 'idle') return;
  if (!doc.sketches.length) { flash('Create a sketch first, then project it onto a body.'); return; }
  const src = selected && selected.kind === 'sketch' ? selected.id : doc.sketches[doc.sketches.length - 1].id;
  proj = { srcId: src, face: topFace() };
  setMode('project');
  rebuildSketches();
  renderProjectDialog();
  updateProjectPreview();
}

function cancelProject() {
  proj = null;
  gTemp.clear();
  $('#dialog').hidden = true;
  setMode('idle');
  afterDocChange();
}

function renderProjectDialog() {
  const d = $('#dialog');
  d.hidden = false;
  d.innerHTML = `
    <h3>PROJECT</h3>
    <div class="rows">
      <label>Sketch</label><select id="p-sk">${doc.sketches.map((s) => `<option value="${s.id}"${s.id === proj.srcId ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
      <label>Onto</label><span class="val" id="p-face"></span>
      <div class="err" id="p-err"></div>
    </div>
    <div class="actions"><button id="p-cancel">Cancel</button><button id="p-ok" class="ok">OK</button></div>`;
  $('#p-sk').addEventListener('change', (e) => { proj.srcId = Number(e.target.value); updateProjectPreview(); });
  $('#p-cancel').onclick = cancelProject;
  $('#p-ok').onclick = applyProject;
}

function updateProjectPreview() {
  gTemp.clear();
  const src = sketchById(proj.srcId);
  let err = '';
  if (!proj.face) err = 'There is no flat face to project onto';
  else if (!src || !src.entities.length) err = 'That sketch is empty';
  if (proj.face) {
    const { mesh } = faceHighlight(proj.face.geometry, proj.face.tri);
    gTemp.add(mesh);
  }
  if (!err) {
    const flat = projectEntities(src.entities, src.frame, proj.face.frame).flatMap((e) => segsFor(e, proj.face.frame));
    if (flat.length) gTemp.add(lineObject(flat, lineMat(0xff7a00, { depthTest: false })));
  }
  $('#p-face').textContent = proj.face ? (proj.face.picked ? 'Picked face' : 'Top face') : 'none';
  $('#p-err').textContent = err;
  $('#p-ok').disabled = !!err;
}

function projectClick(ev) {
  setRay(ev);
  const pHit = raycaster.intersectObjects(profileEntries.map((e) => e.mesh), false)[0];
  const bHit = raycaster.intersectObjects([...bodyMeshes.values()].filter((m) => m.visible), false)[0];
  if (bHit && (!pHit || bHit.distance < pHit.distance - 1e-3)) {
    const planar = bHit.object.geometry.userData.planar;
    if (planar && !planar[bHit.faceIndex]) { flash('That face is curved. Pick a flat face.'); return; }
    const { normal } = faceHighlight(bHit.object.geometry, bHit.faceIndex);
    proj.face = { frame: frameFromNormal(normal.toArray(), bHit.point.toArray()), geometry: bHit.object.geometry, tri: bHit.faceIndex, picked: true };
  } else if (pHit) {
    proj.srcId = profileEntries.find((e) => e.mesh === pHit.object).sk.id;
    $('#p-sk').value = String(proj.srcId);
  } else return;
  updateProjectPreview();
}

function applyProject() {
  const src = sketchById(proj.srcId);
  if (!src || !proj.face) return;
  const entities = projectEntities(src.entities, src.frame, proj.face.frame).map((e) => ({ ...e, id: newId() }));
  if (!entities.length) return;
  doc.counters.sketch++;
  const sk = { id: newId(), name: 'Sketch' + doc.counters.sketch, frame: proj.face.frame, entities, hidden: false };
  doc.sketches.push(sk);
  doc.timeline.push({ kind: 'sketch', id: sk.id });
  selected = { kind: 'sketch', id: sk.id };
  proj = null;
  gTemp.clear();
  $('#dialog').hidden = true;
  setMode('idle');
  commit();
}

// ======================================================================
// Hole and Screw: click a flat face to place one there
// ======================================================================
let pl = null; // { type, editing, face: { frame, geometry?, tri? } | null, center, size, threaded, depth, through, length, error }

function openPlace(type, feature) {
  if (mode !== 'idle') return;
  pl = { type, editing: null, face: null, center: [0, 0], size: 'M6', threaded: true, depth: defaultLength(), through: false, length: defaultLength() * 1.2, text: 'Text', font: DEFAULT_FONT, height: defaultLength(), distance: defaultLength() / 10, width: defaultLength() * 4, headWidth: METRIC.M6.s, headHeight: METRIC.M6.k, error: '' };
  fontIfReady(DEFAULT_FONT, afterFontLoad);
  if (feature) {
    pl.editing = feature.id;
    pl.face = { frame: feature.frame };
    const keys = type === 'text' ? ['center', 'text', 'font', 'distance'] : ['center', 'size', 'threaded', 'depth', 'through', 'length', 'headWidth', 'headHeight'];
    for (const k of keys) if (feature[k] !== undefined) pl[k] = JSON.parse(JSON.stringify(feature[k]));
    if (type === 'screw') { // screws made before head sizes were adjustable use the standard head
      pl.headWidth = feature.headWidth || METRIC[pl.size].s;
      pl.headHeight = feature.headHeight || METRIC[pl.size].k;
    }
    if (type === 'text') pl.height = feature.size;
    const m = bodyMeshes.get(feature.id);
    if (m) m.visible = false;
  }
  if(type === 'text' && !feature) pl.face = {frame:structuredClone(doc.workplane || frameFromNormal([0,1,0]))};
  setMode('place');
  renderPlaceDialog();
  updatePlacePreview();
}

function cancelPlace() {
  pl = null;
  gTemp.clear();
  $('#dialog').hidden = true;
  setMode('idle');
  afterDocChange();
}

function placeFields() {
  if (pl.type === 'svg') return { type: 'svg', frame: pl.face && pl.face.frame, center: pl.center, width: pl.width };
  if (pl.type === 'text') return { type: 'text', frame: pl.face && pl.face.frame, center: pl.center, text: pl.text, font: pl.font, size: pl.height, distance: pl.distance };
  const m = METRIC[pl.size];
  return { type: pl.type, frame: pl.face && pl.face.frame, center: pl.center, size: pl.size, diameter: m.d, pitch: m.p, threaded: pl.threaded, depth: pl.depth, through: pl.through, length: pl.length, headWidth: pl.headWidth, headHeight: pl.headHeight };
}

function renderPlaceDialog() {
  const d = $('#dialog');
  d.hidden = false;
  const hole = pl.type === 'hole', isText = pl.type === 'text', isSvg = pl.type === 'svg';
  const sizes = Object.keys(METRIC).map((k) => `<option value="${k}"${k === pl.size ? ' selected' : ''}>${k} x ${METRIC[k].p}</option>`).join('');
  const fonts = Object.keys(FONTS).map((k) => `<option${k === pl.font ? ' selected' : ''}>${esc(k)}</option>`).join('');
  const specific = isSvg
    ? `<label>File</label><span class="val">${esc(svgData.name)}</span>
       <label>Width (${unit})</label><input id="p-width" type="number" step="any" min="0" value="${fmtU(pl.width)}">
       <label>Height</label><span class="val" id="p-height-ro"></span>
       <label>Fill the middle</label><input id="p-fill" type="checkbox"${pl.fill ? ' checked' : ''} title="Filled shapes can be extruded; unfilled are lines only">`
    : isText
    ? `<label>Text</label><input id="p-text" type="text" value="${esc(pl.text)}">
       <label>Font</label><select id="p-font">${fonts}</select>
       <label>Height (${unit})</label><input id="p-height" type="number" step="any" min="0" value="${fmtU(pl.height)}">
       <label>Distance (${unit})</label><input id="p-dist" type="number" step="any" value="${fmtU(pl.distance)}">
       <label>Operation</label><span class="val" id="p-opname"></span>`
    : `<label>Size</label><select id="p-size">${sizes}</select>
       <label>Threaded</label><input id="p-thr" type="checkbox"${pl.threaded ? ' checked' : ''}>
       ${hole
    ? `<label>Depth (${unit})</label><input id="p-depth" type="number" step="any" min="0" value="${fmtU(pl.depth)}">
       <label>Through all</label><input id="p-through" type="checkbox"${pl.through ? ' checked' : ''}>`
    : `<label>Length (${unit})</label><input id="p-len" type="number" step="any" min="0" value="${fmtU(pl.length)}">
       <label>Head width (${unit})</label><input id="p-hw" type="number" step="any" min="0" value="${fmtU(pl.headWidth)}">
       <label>Head height (${unit})</label><input id="p-hh" type="number" step="any" min="0" value="${fmtU(pl.headHeight)}">`}`;
  d.innerHTML = `
    <h3>${{ hole: 'HOLE', screw: 'SCREW', text: 'TEXT', svg: 'IMPORT SVG' }[pl.type]}${pl.editing ? ' (EDIT)' : ''}</h3>
    <div class="rows">
      <label>Face</label><span class="val" id="p-face"></span>
      ${specific}
      <label>Position X (${unit})</label><input id="p-x" type="number" step="any" value="${fmtU(pl.center[0])}">
      <label>Position Y (${unit})</label><input id="p-y" type="number" step="any" value="${fmtU(pl.center[1])}">
      <div class="err" id="p-err"></div>
    </div>
    <div class="actions"><button id="p-cancel">Cancel</button><button id="p-ok" class="ok">OK</button></div>`;
  const on = (id, ev, fn) => $(id).addEventListener(ev, fn);
  if (isSvg) {
    on('#p-width', 'input', (e) => { pl.width = fromU(parseFloat(e.target.value) || 0); updatePlacePreview(); });
    on('#p-fill', 'change', (e) => { pl.fill = e.target.checked; });
  } else if (isText) {
    on('#p-text', 'input', (e) => { pl.text = e.target.value; updatePlacePreview(); });
    on('#p-font', 'change', (e) => { pl.font = e.target.value; updatePlacePreview(); });
    on('#p-height', 'input', (e) => { pl.height = fromU(parseFloat(e.target.value) || 0); updatePlacePreview(); });
    on('#p-dist', 'input', (e) => { pl.distance = fromU(parseFloat(e.target.value) || 0); updatePlacePreview(); });
  } else {
    on('#p-size', 'change', (e) => {
      pl.size = e.target.value;
      pl.headWidth = METRIC[pl.size].s; // a new size brings its standard head back
      pl.headHeight = METRIC[pl.size].k;
      if (!hole) { $('#p-hw').value = fmtU(pl.headWidth); $('#p-hh').value = fmtU(pl.headHeight); }
      updatePlacePreview();
    });
    on('#p-thr', 'change', (e) => { pl.threaded = e.target.checked; updatePlacePreview(); });
    if (hole) {
      on('#p-depth', 'input', (e) => { pl.depth = fromU(parseFloat(e.target.value) || 0); updatePlacePreview(); });
      on('#p-through', 'change', (e) => { pl.through = e.target.checked; updatePlacePreview(); });
    } else {
      on('#p-len', 'input', (e) => { pl.length = fromU(parseFloat(e.target.value) || 0); updatePlacePreview(); });
      on('#p-hw', 'input', (e) => { pl.headWidth = fromU(parseFloat(e.target.value) || 0); updatePlacePreview(); });
      on('#p-hh', 'input', (e) => { pl.headHeight = fromU(parseFloat(e.target.value) || 0); updatePlacePreview(); });
    }
  }
  on('#p-x', 'input', (e) => { pl.center[0] = fromU(parseFloat(e.target.value) || 0); updatePlacePreview(); });
  on('#p-y', 'input', (e) => { pl.center[1] = fromU(parseFloat(e.target.value) || 0); updatePlacePreview(); });
  $('#p-cancel').onclick = cancelPlace;
  $('#p-ok').onclick = applyPlace;
  d.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyPlace(); } }));
}

function updatePlacePreview() {
  gTemp.clear();
  pl.error = '';
  if (!pl.face) pl.error = pl.type === 'text' || pl.type === 'svg' ? `Click a flat face or an origin plane to place the ${pl.type === 'svg' ? 'drawing' : 'text'}` : 'Click a flat face to center the hole or screw on it';
  else if (pl.type === 'svg') {
    if (!(pl.width > 0)) pl.error = 'Width must be greater than zero';
    else {
      const flat = svgEntities(svgData.parsed, pl.width, pl.center).flatMap((e) => [...toWorld(pl.face.frame, ...e.a), ...toWorld(pl.face.frame, ...e.b)]);
      gTemp.add(lineObject(flat, lineMat(0xff7a00, { depthTest: false })));
      $('#p-height-ro').textContent = `${fmtU(svgHeightFor(svgData.parsed, pl.width))} ${unit}`;
    }
  } else {
    if (pl.face.geometry) gTemp.add(faceHighlight(pl.face.geometry, pl.face.tri).mesh);
    try {
      const boxes = [...bodyMeshes.values()].filter((m) => m.visible).map((m) => m.geometry.boundingBox);
      const f = { ...placeFields(), matrix:pl.editing ? featureById(pl.editing)?.matrix : undefined };
      const geometry = featureGeometry(f, boxes);
      const cut = isCut(f);
      gTemp.add(new THREE.Mesh(geometry, cut ? cutPreviewMat : previewMat));
      if (cut && !boxes.some((b) => b.intersectsBox(geometry.boundingBox))) pl.error = `The ${pl.type === 'hole' ? 'hole' : 'engraving'} does not touch any body`;
      if (pl.type === 'hole' && !pl.through && !(pl.depth > 0)) pl.error = 'Depth must be greater than zero';
      if (pl.type === 'screw' && !(pl.length > 0)) pl.error = 'Length must be greater than zero';
      if (pl.type === 'screw' && !(pl.headHeight > 0)) pl.error = 'Head height must be greater than zero';
    } catch (err) {
      pl.error = err.message;
    }
  }
  $('#p-face').textContent = pl.face ? (pl.type === 'text' ? 'Picked' : 'Centered on face') : 'none';
  if (pl.type === 'text') {
    const cut = pl.distance < 0, name = $('#p-opname');
    name.textContent = cut ? 'Cut (engrave)' : 'New Body (raised)';
    name.style.color = cut ? '#c62828' : '';
  }
  $('#p-err').textContent = pl.error;
  $('#p-ok').disabled = !!pl.error;
}

function placeClick(ev) {
  setRay(ev);
  // text can also go on an origin plane; holes and screws need a body face
  const targets = [...bodyMeshes.values()].filter((m) => m.visible);
  if (pl.type === 'text' || pl.type === 'svg') targets.push(...planeMeshes);
  const hit = raycaster.intersectObjects(targets, false)[0];
  if (!hit) return;
  let frame;
  let placementPoint = hit.point;
  if (hit.object.userData.plane) {
    frame = hit.object.userData.plane.frame;
    pl.face = { frame };
  } else {
    const planar = hit.object.geometry.userData.planar;
    if (planar && !planar[hit.faceIndex]) { flash('That face is curved. Pick a flat face.'); return; }
    const { normal } = faceHighlight(hit.object.geometry, hit.faceIndex);
    if (pl.type === 'hole' || pl.type === 'screw') placementPoint = planarFaceCenter(hit.object.geometry, hit.faceIndex);
    frame = frameFromNormal(normal.toArray(), placementPoint.toArray());
    pl.face = { frame, geometry: hit.object.geometry, tri: hit.faceIndex };
  }
  pl.center = toLocal(frame, placementPoint.toArray());
  $('#p-x').value = fmtU(pl.center[0]);
  $('#p-y').value = fmtU(pl.center[1]);
  updatePlacePreview();
}

function applyPlace() {
  if (!pl || pl.error || !pl.face) return;
  if (pl.type === 'svg') { // the drawing becomes an ordinary sketch
    const fill = !!pl.fill;
    const entities = svgEntities(svgData.parsed, pl.width, pl.center).map((e) => ({ ...e, noFill: !fill, id: newId() }));
    doc.counters.sketch++;
    const sk = { id: newId(), name: 'Sketch' + doc.counters.sketch, frame: pl.face.frame, entities, hidden: false };
    doc.sketches.push(sk);
    doc.timeline.push({ kind: 'sketch', id: sk.id });
    selected = { kind: 'sketch', id: sk.id };
    pl = null;
    gTemp.clear();
    $('#dialog').hidden = true;
    setMode('idle');
    flash(`Imported ${entities.length} lines from ${svgData.name}.${fill ? ' Use Extrude on the shaded shapes.' : ' Lines only: select them and press F to fill the middle so you can extrude.'}`);
    commit();
    return;
  }
  const fields = placeFields();
  let f;
  if (pl.editing) {
    f = featureById(pl.editing);
    Object.assign(f, fields);
  } else {
    doc.counters[pl.type] = (doc.counters[pl.type] || 0) + 1;
    f = { id: newId(), name: { hole: 'Hole', screw: 'Screw', text: 'Text' }[pl.type] + doc.counters[pl.type], profiles: [], hidden: false, ...fields };
    doc.features.push(f);
    doc.timeline.push({ kind: 'feature', id: f.id });
  }
  selected = { kind: 'feature', id: f.id };
  selFeatures.clear();
  pl = null;
  gTemp.clear();
  $('#dialog').hidden = true;
  setMode('idle');
  flash('Working out the geometry...');
  setTimeout(commit, 20);
}

// ---- SVG import: choose a file, then place it like text ----
let svgData = null; // { name, parsed }

async function importSvgFile(file) {
  if (mode !== 'idle') { alert('Finish the current command first.'); return; }
  try {
    svgData = { name: file.name, parsed: parseSvg(await file.text()) };
  } catch (err) {
    alert('Could not import that SVG: ' + err.message);
    return;
  }
  openPlace('svg');
}

// ======================================================================
// Move: shift bodies by an offset
// ======================================================================
let mv = null; // { sel: [feature ids of the bodies], offset: [x, y, z] in mm, editing: feature id | null }

function openMove(feature) {
  if (mode !== 'idle') return;
  const wanted = feature ? feature.targets : selFeatures.size ? [...selFeatures] : selected && selected.kind === 'feature' ? [selected.id] : [];
  mv = { sel: wanted.filter((id) => bodyMeshes.has(id)), offset: feature ? feature.offset.slice() : [0, 0, 0], editing: feature ? feature.id : null };
  setMode('move');
  if (feature) afterDocChange(); // rebuild with this move left out so the bodies show where they were
  renderMoveDialog();
  updateMovePreview();
}

function cancelMove() {
  mv = null;
  gTemp.clear();
  $('#dialog').hidden = true;
  setMode('idle');
  afterDocChange();
}

function renderMoveDialog() {
  const d = $('#dialog');
  d.hidden = false;
  d.innerHTML = `
    <h3>MOVE${mv.editing ? ' (EDIT)' : ''}</h3>
    <div class="rows">
      <label>Bodies</label><span class="val" id="m-sel"></span>
      <label>X, right (${unit})</label><input id="m-x" type="number" step="any" value="${fmtU(mv.offset[0])}">
      <label>Y, up (${unit})</label><input id="m-y" type="number" step="any" value="${fmtU(mv.offset[1])}">
      <label>Z, toward you (${unit})</label><input id="m-z" type="number" step="any" value="${fmtU(mv.offset[2])}">
      <label>Workplane</label><button id="m-bring" title="Slide the bodies along the workplane's up direction until their lowest point rests on it">Bring to workplane</button>
      <div class="err" id="m-err"></div>
    </div>
    <div class="actions"><button id="m-cancel">Cancel</button><button id="m-ok" class="ok">OK</button></div>`;
  ['x', 'y', 'z'].forEach((k, i) => $('#m-' + k).addEventListener('input', (e) => { mv.offset[i] = fromU(parseFloat(e.target.value) || 0); updateMovePreview(); }));
  $('#m-bring').onclick = bringToWorkplane;
  $('#m-cancel').onclick = cancelMove;
  $('#m-ok').onclick = applyMove;
  d.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyMove(); } }));
}

// Sets the offset so the selected bodies' lowest point (along the workplane normal) lands on the workplane.
function bringToWorkplane() {
  const wp = doc.workplane || frameFromNormal([0, 1, 0]);
  const n = wp.n, o = wp.o || [0, 0, 0];
  let low = Infinity;
  for (const id of mv.sel) {
    const mesh = bodyMeshes.get(id);
    const pos = mesh && mesh.geometry.getAttribute('position');
    if (!pos) continue;
    for (let i = 0; i < pos.count; i++) low = Math.min(low, pos.getX(i) * n[0] + pos.getY(i) * n[1] + pos.getZ(i) * n[2]);
  }
  if (!isFinite(low)) return;
  const d = n[0] * o[0] + n[1] * o[1] + n[2] * o[2] - low;
  mv.offset = [n[0] * d, n[1] * d, n[2] * d].map((v) => (Math.abs(v) < 1e-9 ? 0 : v));
  renderMoveDialog();
  updateMovePreview();
}

function updateMovePreview() {
  if (!mv) return;
  gTemp.clear();
  for (const [id, mesh] of bodyMeshes) {
    const moving = mv.sel.includes(id);
    mesh.visible = !featureById(id).hidden && !moving;
    if (moving) {
      const ghost = new THREE.Mesh(mesh.geometry, previewMat);
      ghost.position.set(...mv.offset);
      gTemp.add(ghost);
    }
  }
  const err = !mv.sel.length ? 'Click the bodies to move (Shift-click adds more)' : mv.offset.every((v) => v === 0) ? 'Enter how far to move' : '';
  $('#m-sel').textContent = `${mv.sel.length} selected`;
  $('#m-err').textContent = err;
  $('#m-ok').disabled = !!err;
}

function moveClick(ev) {
  setRay(ev);
  const meshes = [...bodyMeshes].filter(([id]) => !featureById(id).hidden).map(([, m]) => m);
  const hit = raycaster.intersectObjects(meshes, false)[0];
  if (!hit) { if (!ev.shiftKey) { mv.sel = []; updateMovePreview(); } return; }
  const id = hit.object.userData.featureId;
  const at = mv.sel.indexOf(id);
  if (at >= 0) mv.sel.splice(at, 1);
  else if (ev.shiftKey) mv.sel.push(id);
  else mv.sel = [id];
  updateMovePreview();
}

function applyMove() {
  if (!mv || !mv.sel.length || mv.offset.every((v) => v === 0)) return;
  let f;
  if (mv.editing) {
    f = featureById(mv.editing);
    f.targets = mv.sel.slice();
    f.offset = mv.offset.slice();
  } else {
    doc.counters.move = (doc.counters.move || 0) + 1;
    f = { id: newId(), name: 'Move' + doc.counters.move, type: 'move', targets: mv.sel.slice(), offset: mv.offset.slice(), profiles: [], hidden: false };
    doc.features.push(f);
    doc.timeline.push({ kind: 'feature', id: f.id });
  }
  selected = { kind: 'feature', id: f.id };
  mv = null;
  gTemp.clear();
  $('#dialog').hidden = true;
  setMode('idle');
  commit();
}

// ======================================================================
// Rotate (Tinkercad style): drag a ring around the selected bodies
// ======================================================================
let rt = null; // { sel: [feature ids], angles: [x, y, z] in degrees, editing: feature id | null }
let ringDrag = null; // { axis, start, base }
const RING_COLORS = [0xe5484d, 0x30a46c, 0x3e63dd];
const RING_NORMALS = [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)];

function boxCenter(geoms) {
  const box = new THREE.Box3();
  for (const g of geoms) { if (!g.boundingBox) g.computeBoundingBox(); box.union(g.boundingBox); }
  return box.getCenter(new THREE.Vector3()).toArray();
}

function openRotate(feature) {
  if (mode !== 'idle') return;
  const wanted = feature ? feature.targets : selFeatures.size ? [...selFeatures] : selected && selected.kind === 'feature' ? [selected.id] : [];
  rt = { sel: wanted.filter((id) => bodyMeshes.has(id)), angles: feature ? feature.angles.slice() : [0, 0, 0], editing: feature ? feature.id : null };
  setMode('rotate');
  if (feature) afterDocChange(); // rebuild with this rotation left out so the bodies show where they were
  renderRotDialog();
  updateRotPreview();
}

function cancelRotate() {
  rt = null;
  ringDrag = null;
  gTemp.clear();
  gGizmo.clear();
  $('#dialog').hidden = true;
  setMode('idle');
  afterDocChange();
}

function renderRotDialog() {
  const d = $('#dialog');
  d.hidden = false;
  d.innerHTML = `
    <h3>ROTATE${rt.editing ? ' (EDIT)' : ''}</h3>
    <div class="rows">
      <label>Bodies</label><span class="val" id="r-sel"></span>
      <label>About X (degrees)</label><input id="r-x" type="number" step="any" value="${rt.angles[0]}">
      <label>About Y (degrees)</label><input id="r-y" type="number" step="any" value="${rt.angles[1]}">
      <label>About Z (degrees)</label><input id="r-z" type="number" step="any" value="${rt.angles[2]}">
      <div class="err" id="r-err"></div>
    </div>
    <div class="actions"><button id="r-cancel">Cancel</button><button id="r-ok" class="ok">OK</button></div>`;
  ['x', 'y', 'z'].forEach((k, i) => $('#r-' + k).addEventListener('input', (e) => { rt.angles[i] = parseFloat(e.target.value) || 0; updateRotPreview(); }));
  $('#r-cancel').onclick = cancelRotate;
  $('#r-ok').onclick = applyRotate;
  d.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyRotate(); } }));
}

function updateRotPreview() {
  if (!rt) return;
  gTemp.clear();
  gGizmo.clear();
  const geoms = [];
  for (const [id, mesh] of bodyMeshes) {
    const turning = rt.sel.includes(id);
    mesh.visible = !featureById(id).hidden && !turning;
    if (turning) geoms.push(mesh.geometry);
  }
  if (geoms.length) {
    const c = boxCenter(geoms);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...rt.angles.map((a) => (a * Math.PI) / 180), 'XYZ'));
    for (const g of geoms) {
      const ghost = new THREE.Mesh(g, previewMat);
      ghost.quaternion.copy(q);
      ghost.position.copy(new THREE.Vector3(...c).sub(new THREE.Vector3(...c).applyQuaternion(q)));
      gTemp.add(ghost);
    }
    const box = new THREE.Box3();
    geoms.forEach((g) => box.union(g.boundingBox));
    const radius = box.getSize(new THREE.Vector3()).length() * 0.5 + 4;
    RING_NORMALS.forEach((n, i) => {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(radius, Math.max(radius * 0.012, 0.3), 8, 72), new THREE.MeshBasicMaterial({ color: RING_COLORS[i], depthTest: false, transparent: true, opacity: 0.85 }));
      ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
      ring.position.set(...c);
      ring.renderOrder = 10;
      ring.userData.axis = i;
      gGizmo.add(ring);
    });
  }
  const err = !rt.sel.length ? 'Click the bodies to rotate (Shift-click adds more)' : rt.angles.every((v) => v === 0) ? 'Drag a ring or type an angle' : '';
  $('#r-sel').textContent = `${rt.sel.length} selected`;
  $('#r-err').textContent = err;
  $('#r-ok').disabled = !!err;
}

function rotClick(ev) {
  setRay(ev);
  const meshes = [...bodyMeshes].filter(([id]) => !featureById(id).hidden).map(([, m]) => m);
  const hit = raycaster.intersectObjects(meshes, false)[0];
  if (!hit) { if (!ev.shiftKey) { rt.sel = []; rt.angles = [0, 0, 0]; renderRotDialog(); updateRotPreview(); } return; }
  const id = hit.object.userData.featureId;
  const at = rt.sel.indexOf(id);
  if (at >= 0) rt.sel.splice(at, 1);
  else if (ev.shiftKey) rt.sel.push(id);
  else rt.sel = [id];
  rt.angles = [0, 0, 0];
  renderRotDialog();
  updateRotPreview();
}

// angle of the pointer around a ring's axis, measured from the ring's centre
function ringAngle(ev, axis) {
  setRay(ev);
  const c = new THREE.Vector3(...boxCenter(rt.sel.map((id) => bodyMeshes.get(id).geometry)));
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(RING_NORMALS[axis], c);
  const p = new THREE.Vector3();
  if (!raycaster.ray.intersectPlane(plane, p)) return null;
  p.sub(c);
  const a = RING_NORMALS[(axis + 1) % 3], b = RING_NORMALS[(axis + 2) % 3]; // right-handed pair around the axis
  return (Math.atan2(p.dot(b), p.dot(a)) * 180) / Math.PI;
}

canvas.addEventListener('pointerdown', (ev) => {
  if (mode !== 'rotate' || ev.button !== 0 || !rt || !gGizmo.children.length) return;
  setRay(ev);
  const hit = raycaster.intersectObjects(gGizmo.children, false)[0];
  if (!hit) return;
  const axis = hit.object.userData.axis;
  const start = ringAngle(ev, axis);
  if (start === null) return;
  ringDrag = { axis, start, base: rt.angles[axis] };
  canvas.setPointerCapture(ev.pointerId);
  ev.stopImmediatePropagation();
}, true);
canvas.addEventListener('pointermove', (ev) => {
  if (!ringDrag) return;
  const now = ringAngle(ev, ringDrag.axis);
  if (now === null) return;
  let a = ringDrag.base + now - ringDrag.start;
  if (!ev.shiftKey) a = Math.round(a / 22.5) * 22.5;
  a = Math.round(a * 100) / 100;
  rt.angles[ringDrag.axis] = ((a + 180) % 360 + 360) % 360 - 180;
  ['x', 'y', 'z'].forEach((k, i) => { const el = $('#r-' + k); if (el) el.value = rt.angles[i]; });
  updateRotPreview();
  ev.stopImmediatePropagation();
}, true);
canvas.addEventListener('pointerup', (ev) => {
  if (!ringDrag) return;
  ringDrag = null;
  ev.stopImmediatePropagation();
}, true);

function applyRotate() {
  if (!rt || !rt.sel.length || rt.angles.every((v) => v === 0)) return;
  let f;
  if (rt.editing) {
    f = featureById(rt.editing);
    f.targets = rt.sel.slice();
    f.angles = rt.angles.slice();
  } else {
    doc.counters.rotate = (doc.counters.rotate || 0) + 1;
    f = { id: newId(), name: 'Rotate' + doc.counters.rotate, type: 'rotate', targets: rt.sel.slice(), angles: rt.angles.slice(), profiles: [], hidden: false };
    doc.features.push(f);
    doc.timeline.push({ kind: 'feature', id: f.id });
  }
  selected = { kind: 'feature', id: f.id };
  rt = null;
  gTemp.clear();
  gGizmo.clear();
  $('#dialog').hidden = true;
  setMode('idle');
  commit();
}

function flash(msg) { $('#status-msg').textContent = msg; }

function toggleHideSelected() {
  if (!selected && !selFeatures.size) { flash('Select a body or sketch first (click or drag over it, or pick it in the browser).'); return; }
  const items = selFeatures.size
    ? [...selFeatures].map(featureById)
    : [selected.kind === 'sketch' ? sketchById(selected.id) : featureById(selected.id)];
  const targets = items.filter((it) => it && !(it.type && (isCut(it) || it.type === 'move' || it.type === 'rotate')));
  if (!targets.length) { flash('A cut or hole has no body of its own to hide.'); return; }
  const hide = targets.some((it) => !it.hidden);
  targets.forEach((it) => (it.hidden = hide));
  flash(`${hide ? 'Hid' : 'Showed'} ${targets.length === 1 ? targets[0].name : targets.length + ' items'}`);
  commit();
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
const cutPreviewMat = new THREE.MeshStandardMaterial({ color: 0xe5484d, transparent: true, opacity: 0.55, side: THREE.DoubleSide });

function profileReferences(sk) {
  const refs=[];
  for (const prof of sketchProfiles.get(sk.id) || []) {
    const v2 = pts => pts.map(p => new THREE.Vector2(...p));
    const vertices = [...prof.outer.pts, ...prof.holes.flatMap(h => h.pts)];
    const triangles = THREE.ShapeUtils.triangulateShape(v2(prof.outer.pts), prof.holes.map(h => v2(h.pts)));
    if (triangles.length) {
      const p = [0,0];
      for (const i of triangles[0]) {p[0] += vertices[i][0]/3;p[1] += vertices[i][1]/3;}
      refs.push({s:sk.id,p});
    }
  }
  return refs;
}

function openOp(type, feature) {
  if (mode !== 'idle') return;
  if (!feature && !doc.sketches.length) return flash('Create a sketch with a closed profile first, using Create Sketch on the workplane.');
  const fieldsOf = (src) => (type === 'extrude' ? { distance: src.distance, symmetric: src.symmetric } : type === 'loft' ? { op: src.op } : { angle: src.angle, axis: src.axis });
  op = { type, sel: [], faces: [], editing: null, error: '', ...fieldsOf({ distance: defaultLength(), symmetric: false, op: 'fill', angle: 360, axis: { kind: 'y' } }) };
  if (feature) {
    op.editing = feature.id;
    op.sel = feature.profiles.map((r) => ({ s: r.s, p: r.p.slice() }));
    op.faces = JSON.parse(JSON.stringify(feature.faces || []));
    Object.assign(op, JSON.parse(JSON.stringify(fieldsOf(feature))));
    const m = bodyMeshes.get(feature.id);
    if (m) m.visible = false;
  }
  if (!feature) {
    const source = selected?.kind === 'sketch' ? sketchById(selected.id) : null;
    if (source) op.sel = type === 'loft' ? profileReferences(source).slice(0,1) : profileReferences(source);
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
  gHover.clear();
  $('#dialog').hidden = true;
  setMode('idle');
  afterDocChange();
}

function applyOp() {
  if (!op || op.error || !(op.sel.length + op.faces.length)) return;
  const fields = op.type === 'extrude' ? { distance: op.distance, symmetric: op.symmetric, faces: JSON.parse(JSON.stringify(op.faces)) } : op.type === 'loft' ? { op: op.op } : { angle: op.angle, axis: op.axis, faces: JSON.parse(JSON.stringify(op.faces)) };
  let f;
  if (op.editing) {
    f = featureById(op.editing);
    Object.assign(f, fields, { profiles: op.sel });
  } else {
    doc.counters[op.type] = (doc.counters[op.type] || 0) + 1;
    const n = doc.counters[op.type];
    f = { id: newId(), name: { extrude: 'Extrude', revolve: 'Revolve', loft: 'Fill Difference' }[op.type] + n, type: op.type, profiles: op.sel, hidden: false, ...fields };
    doc.features.push(f);
    doc.timeline.push({ kind: 'feature', id: f.id });
    for (const r of op.sel) {
      const sk = sketchById(r.s);
      if (sk) sk.hidden = true;
    }
  }
  selected = { kind: 'feature', id: f.id };
  selFeatures.clear();
  op = null;
  gTemp.clear();
  gHover.clear();
  $('#dialog').hidden = true;
  setMode('idle');
  commit();
}

function renderDialog() {
  const d = $('#dialog');
  d.hidden = false;
  const title = { extrude: 'EXTRUDE', revolve: 'REVOLVE', loft: 'FILL DIFFERENCE' }[op.type];
  const fields = { // functions, so only the active tool's fields are built
    extrude: () => `
      <label>Distance (${unit})</label><input id="d-dist" type="number" step="any" value="${fmtU(op.distance)}">
      <label>Direction</label>
      <select id="d-dir"><option value="one"${op.symmetric ? '' : ' selected'}>One side</option><option value="sym"${op.symmetric ? ' selected' : ''}>Symmetric</option></select>
      <label>Operation</label><span class="val" id="d-opname">New Body</span>`,
    revolve: () => `
      <label>Axis</label><select id="d-axis">${['u', 'v', 'x', 'y', 'z'].map((k) => `<option value="${k}"${op.axis.kind === k ? ' selected' : ''}>${k === "u" || k === "v" ? "Sketch " + k.toUpperCase() : "World " + k.toUpperCase()} axis</option>`).join('')}</select>
      <label>Axis</label><select id="d-axis">${axisChoices().map((c) => `<option value="${c.value}"${c.value === axisValue(op.axis) ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}</select>
      <label>Angle</label><input id="d-angle" type="number" step="any" min="0" max="360" value="${op.angle}">
      <label>Operation</label><span class="val">New Body</span>`,
    loft: () => `
      <label>Operation</label>
      <select id="d-loftop"><option value="fill"${op.op === 'fill' ? ' selected' : ''}>Fill (new body)</option><option value="difference"${op.op === 'difference' ? ' selected' : ''}>Difference (cut)</option></select>`,
  }[op.type]();
  d.innerHTML = `
    <h3>${title}${op.editing ? ' (EDIT)' : ''}</h3>
    <div class="rows">
      <label>Profiles</label><span class="val" id="d-sel"></span>
      ${fields}
      <div class="err" id="d-err"></div>
    </div>
    <div class="actions"><button id="d-cancel">Cancel</button><button id="d-ok" class="ok">OK</button></div>`;
  if (op.type === 'extrude') {
    $('#d-dist').addEventListener('input', (e) => { op.distance = fromU(parseFloat(e.target.value) || 0); updatePreview(); });
    $('#d-dir').addEventListener('change', (e) => { op.symmetric = e.target.value === 'sym'; updatePreview(); });
  } else if (op.type === 'revolve') {
    $('#d-angle').addEventListener('input', (e) => { op.angle = parseFloat(e.target.value) || 0; updatePreview(); });
    $('#d-axis').addEventListener('change', (e) => { op.axis = axisChoices().find((c) => c.value === e.target.value).axis; updatePreview(); });
  } else {
    $('#d-loftop').addEventListener('change', (e) => { op.op = e.target.value; updatePreview(); });
  }
  $('#d-cancel').onclick = cancelOp;
  $('#d-ok').onclick = applyOp;
  d.querySelectorAll('input').forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyOp(); } }));
  refreshDialog();
}

function refreshDialog() {
  const n = op.sel.length + op.faces.length;
  $('#d-sel').textContent = op.type === 'loft' ? `${n} of 2 selected` : n ? `${n} selected` : op.type === 'loft' ? 'Select profiles' : 'Select profiles or faces';
  if (op.type === 'revolve') $('#d-axis').value = axisValue(op.axis);
  if (op.type === 'extrude') {
    const cut = isCut({ type: 'extrude', symmetric: op.symmetric, distance: op.distance });
    const name = $('#d-opname');
    name.textContent = cut ? 'Cut' : 'New Body';
    name.style.color = cut ? '#c62828' : '';
  }
  $('#d-ok').disabled = !!op.error || !n || (op.type === 'loft' && n !== 2);
  $('#d-err').textContent = op.error;
}

function updatePreview() {
  if (!op) return;
  gTemp.clear();
  op.error = '';
  let revolveItems = null;
  if (op.type === 'revolve' && op.sel.length + op.faces.length) { // keep the axis on one that is parallel to the profile
    try {
      revolveItems = resolveProfiles({ profiles: op.sel, faces: op.faces });
      const ok = validAxes(revolveItems);
      if (ok.length && !ok.some((a) => axisValue(a) === axisValue(op.axis))) op.axis = ok[0];
    } catch { /* reported below */ }
  }
  if (op.faces.length) { // outline the picked body faces
    const flat = [];
    for (const patch of op.faces) {
      for (const pr of patch.profiles) {
        for (const L of [pr.outer, ...pr.holes]) {
          L.pts.forEach((a, i) => { const b = L.pts[(i + 1) % L.pts.length]; flat.push(...toWorld(patch.frame, a[0], a[1]), ...toWorld(patch.frame, b[0], b[1])); });
        }
      }
    }
    gTemp.add(lineObject(flat, lineMat(0xff7a00, { depthTest: false })));
  }
  if (op.sel.length + op.faces.length && !(op.type === 'loft' && op.sel.length !== 2)) {
    try {
      const f = { matrix: op.editing ? featureById(op.editing)?.matrix : undefined, type: op.type, profiles: op.sel, distance: op.distance, symmetric: op.symmetric, angle: op.angle, axis: op.axis, op: op.op };
      const f = { type: op.type, profiles: op.sel, faces: op.faces, distance: op.distance, symmetric: op.symmetric, angle: op.angle, axis: op.axis, op: op.op };
      const geometry = featureGeometry(f);
      const cut = isCut(f);
      gTemp.add(new THREE.Mesh(geometry, cut ? cutPreviewMat : previewMat));
      if (cut) {
        const box = geometry.boundingBox;
        const touches = [...bodyMeshes.values()].some((m) => m.visible && m.geometry.boundingBox.intersectsBox(box));
        if (!touches) op.error = 'Nothing to cut: this removes material from existing bodies, and none are in the way';
      }
      if (op.type === 'revolve' && revolveItems) { // show the axis
        const ax = axisFor(revolveItems, op.axis), L = 400;
        const d = new THREE.Vector3(...ax.dir).normalize().multiplyScalar(L), p = new THREE.Vector3(...ax.point);
        gTemp.add(lineObject([...p.clone().sub(d).toArray(), ...p.clone().add(d).toArray()], lineMat(0xff7a00, { depthTest: false })));
      }
    } catch (err) {
      op.error = err.message;
    }
  }
  if ($('#dialog') && !$('#dialog').hidden) refreshDialog();
}

// The nearest thing under the cursor: a sketch profile or, in Extrude only, a flat face of a body.
function opPick(ev) {
  setRay(ev);
  const pHit = raycaster.intersectObjects(profileEntries.map((e) => e.mesh), false)[0];
  const bHit = op.type === 'extrude' || op.type === 'revolve' ? raycaster.intersectObjects([...bodyMeshes.values()].filter((m) => m.visible), false)[0] : null;
  if (bHit && (!pHit || bHit.distance < pHit.distance - 1e-3)) return { face: bHit };
  return pHit ? { profile: pHit } : {};
}

const patchCache = new WeakMap(); // geometry -> Map(triangle -> patch); bodies are rebuilt on every edit, so this never goes stale
function patchAt(geometry, tri) {
  if (!patchCache.has(geometry)) patchCache.set(geometry, new Map());
  const cache = patchCache.get(geometry);
  if (!cache.has(tri)) cache.set(tri, facePatch(geometry, tri));
  return cache.get(tri);
}

function opHover(ev) {
  const pick = opPick(ev);
  const next = pick.profile ? profileEntries.find((e) => e.mesh === pick.profile.object) : null;
  if (next !== hoverEntry) {
    hoverEntry = next;
    refreshProfileStyles();
  }
  gHover.clear();
  if (pick.face) {
    const patch = patchAt(pick.face.object.geometry, pick.face.faceIndex);
    if (patch) {
      const pos = pick.face.object.geometry.attributes.position.array;
      const off = new THREE.Vector3(...patch.frame.n).multiplyScalar(0.05);
      const v = [];
      for (const t of patch.tris) for (let k = 0; k < 3; k++) v.push(pos[t * 9 + k * 3] + off.x, pos[t * 9 + k * 3 + 1] + off.y, pos[t * 9 + k * 3 + 2] + off.z);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
      gHover.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x2f7de1, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false })));
    }
  }
  canvas.style.cursor = next || pick.face ? 'pointer' : 'default';
}

function opClick(ev) {
  const pick = opPick(ev);
  if (pick.face) {
    const patch = patchAt(pick.face.object.geometry, pick.face.faceIndex);
    if (!patch) { flash('That surface is curved. Pick a flat face.'); return; }
    const P = pick.face.point.toArray();
    const at = op.faces.findIndex((f) => {
      const [x, y] = toLocal(f.frame, P);
      const off = (P[0] - f.frame.o[0]) * f.frame.n[0] + (P[1] - f.frame.o[1]) * f.frame.n[1] + (P[2] - f.frame.o[2]) * f.frame.n[2];
      return Math.abs(off) < 1e-3 && f.profiles.some((pr) => inProfile([x, y], pr));
    });
    if (at >= 0) op.faces.splice(at, 1);
    else op.faces.push({ frame: patch.frame, profiles: patch.profiles.map(({ outer, holes, area }) => ({ outer, holes, area })) });
    updatePreview();
    return;
  }
  const hits = pick.profile ? [pick.profile] : [];
  if (!hits.length) return;
  const entry = profileEntries.find((e) => e.mesh === hits[0].object);
  const p = toLocal(entry.sk.frame, hits[0].point.toArray());
  const profs = sketchProfiles.get(entry.sk.id);
  const idx = profileAt(profs, p);
  if (idx < 0) return;
  const existing = op.sel.findIndex((r) => r.s === entry.sk.id && profileAt(profs, r.p) === idx);
  if (existing >= 0) op.sel.splice(existing, 1);
  else {
    if (op.type === 'loft' && op.sel.length >= 2) op.sel.shift(); // keep the two most recent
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
  let bodyNo = 0;
  doc.features.forEach((f) => {
    const sel = selected && selected.kind === 'feature' && selected.id === f.id;
    const err = featureErrors.get(f.id);
    const cut = isCut(f) || f.type === 'move' || f.type === 'rotate'; // these have no body of their own
    const label = cut ? `${f.name} (${{ hole: 'hole', move: 'move', rotate: 'rotate' }[f.type] || 'cut'})` : `Body${++bodyNo} (${f.name})`;
    const eye = cut ? '<span class="eye"></span>' : `<button class="eye${f.hidden ? ' off' : ''}" data-act="eye-f" title="Show/hide">&#9673;</button>`;
    row(`child${sel ? ' sel' : ''}`, `${eye}<span class="name${f.hidden ? ' off' : ''}${err ? ' err' : ''}" title="${esc(err || label)}">${esc(label)}</span><button class="del" data-act="del-f" title="Delete">&#10005;</button>`, `data-kind="feature" data-id="${f.id}"`);
  });
  $('#tree').innerHTML = rows.join('');
}

function renderTimeline() {
  $('#tl-items').innerHTML = doc.timeline.map((t) => {
    const item = t.kind === 'sketch' ? sketchById(t.id) : featureById(t.id);
    if (!item) return '';
    const type = t.kind === 'sketch' ? 'sketch' : item.type;
    const sel = t.kind === 'feature' && selFeatures.has(t.id) || selected && selected.kind === t.kind && selected.id === t.id;
    const err = t.kind === 'feature' && featureErrors.has(t.id);
    return `<button class="tl-chip${sel ? ' sel' : ''}${err ? ' err' : ''}" title="${esc(featureErrors.get(t.id) || (t.kind === 'sketch' || !['shape','solid','import'].includes(type) ? 'Double-click to edit ' + item.name : 'Select ' + item.name))}" data-kind="${t.kind}" data-id="${t.id}"><i class="${type}"></i>${esc(item.name)}</button>`;
  }).join('');
}

function select(kind, id, add = false) {
  if (add && kind === 'feature') {
    if (!selFeatures.size && selected?.kind === 'feature') selFeatures.add(selected.id);
    if (selFeatures.has(id)) selFeatures.delete(id); else selFeatures.add(id);
    selected = selFeatures.size ? {kind, id: [...selFeatures][0]} : null;
  } else { selFeatures.clear(); selected = { kind, id }; }
  refreshSelectionHighlight();
  markSelection();
}

// Highlights the selected rows without rebuilding the lists, so a double-click on a row still lands on the same element.
function markSelection() {
  document.querySelectorAll('#tree [data-id], #tl-items [data-id]').forEach((el) => {
    const id = Number(el.dataset.id);
    const on = (selected && selected.kind === el.dataset.kind && selected.id === id) || (el.dataset.kind === 'feature' && selFeatures.has(id));
    el.classList.toggle('sel', !!on);
  });
}

function editItem(kind, id) {
  if (mode !== 'idle') return;
  if (kind === 'sketch') startSketch(sketchById(id));
  else {
    const f = featureById(id);
    if (f && f.type === 'move') openMove(f);
    else if (f && f.type === 'rotate') openRotate(f);
    else if (f && (f.type === 'hole' || f.type === 'screw' || f.type === 'text')) openPlace(f.type, f);
    else if (f && !['import', 'shape', 'solid'].includes(f.type)) openOp(f.type, f);
  }
}

function deleteSketch(id) {
  const dependents = doc.features.filter((f) => f.profiles?.some((r) => r.s === id));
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

// While a tool is open, clicking an item's name in the browser or timeline picks it for the tool.
function interiorPoint(prof) {
  const pts = prof.outer.pts;
  const c = [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
  if (inProfile(c, prof)) return c;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  for (let i = 1; i < 40; i++) for (let j = 1; j < 40; j++) {
    const p = [x0 + ((x1 - x0) * i) / 40, y0 + ((y1 - y0) * j) / 40];
    if (inProfile(p, prof)) return p;
  }
  return c;
}

function pickByName(kind, id) {
  const toggle = (list) => { const at = list.indexOf(id); if (at >= 0) list.splice(at, 1); else list.push(id); };
  if (mode === 'move' && kind === 'feature' && bodyMeshes.has(id)) { toggle(mv.sel); updateMovePreview(); return true; }
  if (mode === 'rotate' && kind === 'feature' && bodyMeshes.has(id)) { toggle(rt.sel); rt.angles = [0, 0, 0]; renderRotDialog(); updateRotPreview(); return true; }
  if (mode === 'project' && kind === 'sketch') { proj.srcId = id; $('#p-sk').value = id; rebuildSketches(); updateProjectPreview(); return true; }
  if (mode === 'op') {
    if (kind === 'feature') { flash('Click the face of that body in the view to pick it.'); return true; }
    const profs = sketchProfiles.get(id) || [];
    if (!profs.length) { flash('That sketch has no closed shapes to pick.'); return true; }
    const have = (i) => op.sel.some((r) => r.s === id && profileAt(profs, r.p) === i);
    if (profs.every((_, i) => have(i))) op.sel = op.sel.filter((r) => r.s !== id);
    else profs.forEach((prof, i) => {
      if (have(i)) return;
      if (op.type === 'loft' && op.sel.length >= 2) op.sel.shift();
      op.sel.push({ s: id, p: interiorPoint(prof) });
    });
    refreshProfileStyles();
    updatePreview();
    return true;
  }
  return false;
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
  else if (!pickByName(kind, id)) select(kind, id);
});
$('#tree').addEventListener('dblclick', (ev) => {
  const rowEl = ev.target.closest('[data-id]');
  if (rowEl && !ev.target.closest('[data-act]')) editItem(rowEl.dataset.kind, Number(rowEl.dataset.id));
});
$('#tl-items').addEventListener('click', (ev) => {
  const el = ev.target.closest('[data-id]');
  if (!el) return;
  const id=Number(el.dataset.id);
  if (mode === 'idle') select(el.dataset.kind, id, ev.shiftKey);
  else if(mode === 'op' && el.dataset.kind === 'sketch') {
    const refs=profileReferences(sketchById(id));
    if(op.sel.some(r=>r.s===id)) op.sel=op.sel.filter(r=>r.s!==id);
    else if(op.type==='loft') op.sel=[...op.sel, ...refs.slice(0,1)].slice(-2);
    else op.sel=op.type==='revolve' ? refs : [...op.sel,...refs];
    updatePreview();refreshProfileStyles();
  } else if(mode === 'project' && el.dataset.kind === 'sketch') {
    proj.srcId=id;$('#p-sk').value=String(id);updateProjectPreview();
  }
  if (el && !pickByName(el.dataset.kind, Number(el.dataset.id))) select(el.dataset.kind, Number(el.dataset.id));
});
$('#tl-items').addEventListener('dblclick', (ev) => {
  const el = ev.target.closest('[data-id]');
  if (el) editItem(el.dataset.kind, Number(el.dataset.id));
});

// ======================================================================
// Input
// ======================================================================
let down = null;
let dragging = false;
const canMarquee = () => mode === 'idle' || (mode === 'sketch' && tool === 'select');

function marqueeRect(a, b) {
  return { x0: Math.min(a.x, b.clientX), y0: Math.min(a.y, b.clientY), x1: Math.max(a.x, b.clientX), y1: Math.max(a.y, b.clientY) };
}

function drawMarquee(r) {
  const vp = $('#viewport').getBoundingClientRect(), m = $('#marquee');
  m.hidden = false;
  Object.assign(m.style, { left: r.x0 - vp.left + 'px', top: r.y0 - vp.top + 'px', width: r.x1 - r.x0 + 'px', height: r.y1 - r.y0 + 'px' });
}

function clientPoint(v) {
  const p = v.clone().project(camera), r = canvas.getBoundingClientRect();
  return [r.left + ((p.x + 1) / 2) * r.width, r.top + ((1 - p.y) / 2) * r.height];
}

// Selects what the dragged rectangle touches: bodies when nothing is being edited, curves in a sketch.
function boxSelect(r, add) {
  const hits = (pts) => {
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return Math.min(...xs) <= r.x1 && Math.max(...xs) >= r.x0 && Math.min(...ys) <= r.y1 && Math.max(...ys) >= r.y0;
  };
  if (mode === 'sketch') {
    if (!add) selEnts.clear();
    for (const e of S.entities) {
      if (hits(entityPolyline(e).pts.map((p) => clientPoint(new THREE.Vector3(...toWorld(S.frame, p[0], p[1])))))) selEnts.add(e.id);
    }
    rebuildSketches();
    return;
  }
  const ids = [];
  for (const [id, mesh] of bodyMeshes) {
    if (!mesh.visible) continue;
    const b = mesh.geometry.boundingBox;
    const corners = [];
    for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) corners.push(clientPoint(new THREE.Vector3(x, y, z)));
    if (hits(corners)) ids.push(id);
  }
  if (!add) selFeatures.clear();
  ids.forEach((id) => selFeatures.add(id));
  selected = selFeatures.size ? { kind: 'feature', id: [...selFeatures][0] } : null;
  refreshSelectionHighlight();
  renderTree();
  renderTimeline();
  flash(selFeatures.size ? `${selFeatures.size} ${selFeatures.size === 1 ? 'body' : 'bodies'} selected` : 'Nothing selected');
}

canvas.addEventListener('pointerdown', (ev) => { if(mode==='idle'&&(ev.ctrlKey||ev.metaKey))return; down = { x: ev.clientX, y: ev.clientY, button: ev.button }; dragging = false; });
canvas.addEventListener('pointerup', (ev) => {
  if (!down || down.button !== 0 || ev.button !== 0) return;
  const moved = Math.hypot(ev.clientX - down.x, ev.clientY - down.y);
  if (dragging) {
    boxSelect(marqueeRect(down, ev), ev.shiftKey);
    $('#marquee').hidden = true;
    dragging = false;
    down = null;
    return;
  }
  down = null;
  if (moved > 5) return;
  if (mode === 'sketch') sketchClick(ev);
  else if (mode === 'pickPlane') {
    if (hoverPlane) {
      pendingFrame = hoverPlane.frame;
      startSketch(null);
    }
  } else if (mode === 'op') opClick(ev);
  else if (mode === 'project') projectClick(ev);
  else if (mode === 'place') placeClick(ev);
  else if (mode === 'move') moveClick(ev);
  else if (mode === 'rotate') rotClick(ev);
  else if (mode === 'idle') {
    setRay(ev);
    const hit = raycaster.intersectObjects([...bodyMeshes.values()].filter((m) => m.visible), false)[0];
    if (hit) select('feature', hit.object.userData.featureId, ev.shiftKey);
    else { selected = null; selFeatures.clear(); refreshSelectionHighlight(); renderTree(); renderTimeline(); }
  }
});
canvas.addEventListener('pointermove', (ev) => {
  if (down && down.button === 0 && (ev.buttons & 1) && canMarquee()) {
    if (dragging || Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 5) {
      dragging = true;
      drawMarquee(marqueeRect(down, ev));
    }
    return;
  }
  if (ev.buttons) return;
  if (mode === 'sketch') sketchMove(ev);
  else if (mode === 'pickPlane') pickPlaneHover(ev);
  else if (mode === 'op') opHover(ev);
});
canvas.addEventListener('pointerleave', () => { hideDim(); snapMarker.visible = false; });

$('#t-sketch').onclick = (event) => {
  if (mode !== 'idle') return;
  if (selected?.kind === 'sketch') return startSketch(sketchById(selected.id));
  if (event?.shiftKey) return enterPickPlane();
  pendingFrame = structuredClone(doc.workplane || frameFromNormal([0,1,0]));
  startSketch(null);
};
$('#t-extrude').onclick = () => openOp('extrude');
$('#t-revolve').onclick = () => (mode === 'rotate' ? cancelRotate() : openRotate());
$('#t-project').onclick = () => (mode === 'project' ? cancelProject() : openProject());
$('#t-hide').onclick = toggleHideSelected;
$('#t-loft').onclick = () => openOp('loft');
$('#t-hole').onclick = () => openPlace('hole');
$('#t-screw').onclick = () => openPlace('screw');
$('#t-text').onclick = () => openPlace('text');
document.querySelectorAll('[data-tool]').forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));
$('#t-move').onclick = () => (mode === 'move' ? cancelMove() : openMove());
$('#t-svg').onclick = () => (mode === 'idle' ? $('#file-svg').click() : null);
// Fill without entering the sketch: the selected sketch, or the newest one
$('#t-fill').onclick = () => {
  if (mode !== 'idle') return;
  const sk = selected && selected.kind === 'sketch' ? sketchById(selected.id) : doc.sketches[doc.sketches.length - 1];
  if (!sk) { flash('Create or import a sketch first.'); return; }
  const lines = sk.entities.filter((e) => e.type === 'line' && !e.construction);
  if (!lines.length) { flash(`${sk.name} has no lines to fill.`); return; }
  const to = !lines.every((e) => e.noFill);
  lines.forEach((e) => (e.noFill = to));
  flash(to ? `${sk.name}: lines only (not filled)` : `${sk.name}: filled, closed shapes can be extruded`);
  commit();
};
$('#file-svg').onchange = (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (file) importSvgFile(file);
};
document.querySelectorAll('.sketch-tools [data-tool]').forEach((b) => (b.onclick = () => setTool(b.dataset.tool)));
$('#s-construction').onclick = toggleConstruction;
$('#s-fill').onclick = toggleFill;
$('#s-delete').onclick = deleteSelectedEntities;
$('#s-snap').onclick = toggleSnap;
$('#s-finish').onclick = finishSketch;
$('#unit').value = unit;
$('#unit').addEventListener('change', (e) => {
  unit = e.target.value;
  try { localStorage.setItem(UNIT_KEY, unit); } catch {}
  gridKey = '';
  if (mode === 'op') { renderDialog(); updatePreview(); }
  else if (mode === 'place') { renderPlaceDialog(); updatePlacePreview(); }
  else if (mode === 'move') { renderMoveDialog(); updateMovePreview(); }
  flash(`Units: ${unit}`);
  e.target.blur();
});
// Editing interface: 'shapes' (Tinkercad style) or 'cad' (Fusion style). Both edit the same design.
const UI_KEY = 'tiaracad-ui';
let studioGround = null;
const cadGround = new THREE.GridHelper(400, 40, 0xa7b0bb, 0xc3cad3).geometry;
function setInterface(ui) {
  const cad = ui === 'cad';
  document.body.dataset.ui = cad ? 'cad' : 'shapes';
  // the dense blue Shapes grid hides sketch lines on the ground planes; CAD keeps the plain 10 mm grid
  studioGround ||= { geometry: ground.geometry, opacity: ground.material.opacity, color: ground.material.color.clone() };
  ground.geometry = cad ? cadGround : studioGround.geometry;
  ground.material.opacity = cad ? 0.55 : studioGround.opacity;
  $('#toolbar').hidden = !cad; // the shape bar stays: in CAD it only shows undo/redo, settings and the Import/Export menus (see style.css)
  $('#shape-palette').hidden = cad;
  document.querySelector('.palette-heading').hidden = cad;
  $('#tree').hidden = !cad;
  $('#timeline').hidden = !cad;
  $('#ui-mode').value = cad ? 'cad' : 'shapes';
  try { localStorage.setItem(UI_KEY, cad ? 'cad' : 'shapes'); } catch {}
  flash(cad ? 'CAD editor: sketch, extrude, rotate and a timeline.' : 'Shape editor');
}
$('#ui-mode').addEventListener('change', (e) => { if (mode !== 'idle') { e.target.value = document.body.dataset.ui; flash('Finish the current command first.'); return; } setInterface(e.target.value); e.target.blur(); });
let savedUi = 'shapes';
try { if (localStorage.getItem(UI_KEY) === 'cad') savedUi = 'cad'; } catch {}
setInterface(savedUi);
$('#btn-undo').onclick = undo;
$('#btn-redo').onclick = redo;
document.querySelectorAll('#viewctl [data-view]').forEach((b) => (b.onclick = () => setView(b.dataset.view)));

window.addEventListener('keydown', (ev) => {
  const typing = ev.target.matches && ev.target.matches('input, select, textarea');
  const mod = ev.ctrlKey || ev.metaKey;
  if (typing) return;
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
    else if (mode === 'project') cancelProject();
    else if (mode === 'place') cancelPlace();
    else if (mode === 'move') cancelMove();
    else if (mode === 'rotate') cancelRotate();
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
    else if (mode === 'project') { applyProject(); ev.preventDefault(); }
    else if (mode === 'place') { applyPlace(); ev.preventDefault(); }
    else if (mode === 'move') { applyMove(); ev.preventDefault(); }
    else if (mode === 'rotate') { applyRotate(); ev.preventDefault(); }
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
    else if (k === 'f') toggleFill();
    else if (k === 'g') toggleSnap();
    else if (ev.key === 'Delete' || ev.key === 'Backspace') deleteSelectedEntities();
  } else if (mode === 'idle') {
    if (k === 's') enterPickPlane();
    else if (k === 'e') openOp('extrude');
    else if (k === 'p') openProject();
    else if (k === 'l') openOp('loft');
    else if (k === 'o') openPlace('hole');
    else if (k === 't') openPlace('text');
    else if (k === 'm') openMove();
    else if (k === 'r') openRotate();
    else if (k === 'h') toggleHideSelected();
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

function saveFile() {
  const data = {};
  for (const [id, geometry] of imports) data[id] = { pos: Array.from(geometry.pos), nor: Array.from(geometry.nor) };
  download('design.tiara', new Blob([JSON.stringify({ ...doc, imports: data })], { type: 'application/json' }));
}

function exportStep() {
  const bodies = [];
  for (const mesh of bodyMeshes.values()) {
    if (mesh.visible && !mesh.userData.hole) bodies.push({ name: 'Body' + (bodies.length + 1), positions: mesh.geometry.attributes.position.array, planar: mesh.geometry.userData.planar });
  }
  if (!bodies.length) { alert('Nothing to export yet.'); return; }
  download('design.step', new Blob([buildStep(bodies)], { type: 'application/step' }));
}

let occtPromise = null;
function loadOcct() {
  if (!occtPromise) {
    occtPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = '/vendor/occt-import-js.js';
      s.onload = () => window.occtimportjs({ locateFile: (f) => '/vendor/' + f }).then(resolve, reject);
      s.onerror = () => reject(new Error('could not load the STEP reader'));
      document.head.appendChild(s);
    });
  }
  return occtPromise;
}

// Adds every solid in a STEP file as an imported body (meshed; the original B-rep is not kept).
async function importStep(file) {
  flash('Reading STEP file...');
  const occt = await loadOcct();
  const result = occt.ReadStepFile(new Uint8Array(await file.arrayBuffer()), null);
  if (!result.success || !result.meshes.length) throw new Error('no solids found in that file');
  // one body per node of the STEP product tree (a solid arrives as several face-group meshes)
  const nodes = [];
  const walk = (n) => {
    if (n.meshes && n.meshes.length) nodes.push(n);
    (n.children || []).forEach(walk);
  };
  walk(result.root);
  if (!nodes.length) nodes.push({ name: '', meshes: result.meshes.map((_, i) => i) });
  for (const node of nodes) {
    const parts = node.meshes.map((i) => result.meshes[i]);
    const total = parts.reduce((n, m) => n + m.index.array.length, 0);
    const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3);
    let o = 0;
    for (const m of parts) {
      const idx = m.index.array, P = m.attributes.position.array;
      const N = m.attributes.normal ? m.attributes.normal.array : null;
      // Z-up (CAD) -> Y-up (viewer): (x, y, z) -> (x, z, -y)
      for (let i = 0; i < idx.length; i++, o++) {
        const v = idx[i] * 3;
        pos.set([P[v], P[v + 2], -P[v + 1]], o * 3);
        if (N) nor.set([N[v], N[v + 2], -N[v + 1]], o * 3);
      }
      if (!N) {
        for (let t = o - idx.length; t < o; t += 3) {
          const a = new THREE.Vector3().fromArray(pos, t * 3), b = new THREE.Vector3().fromArray(pos, t * 3 + 3), c = new THREE.Vector3().fromArray(pos, t * 3 + 6);
          const n = b.sub(a).cross(c.sub(a)).normalize();
          for (let k = 0; k < 3; k++) n.toArray(nor, (t + k) * 3);
        }
      }
    }
    const dataId = newId();
    imports.set(dataId, { pos, nor });
    const f = { id: newId(), name: node.name || file.name.replace(/\.[^.]+$/, ''), type: 'import', dataId, profiles: [], hidden: false };
    doc.features.push(f);
    doc.timeline.push({ kind: 'feature', id: f.id });
    selected = { kind: 'feature', id: f.id };
  }
  commit();
  setView('home');
  flash(`Imported ${nodes.length} ${nodes.length === 1 ? 'body' : 'bodies'} from ${file.name}`);
}

async function importSTL(file) {
  flash('Reading STL file...');
  const geometry=stlGeometry(await file.arrayBuffer());
  const dataId=newId();
  imports.set(dataId,{pos:geometry.attributes.position.array.slice(),nor:geometry.attributes.normal.array.slice()});
  geometry.dispose();
  const f={id:newId(),name:file.name.replace(/\.stl$/i,''),type:'import',dataId,profiles:[],hidden:false};
  doc.features.push(f);doc.timeline.push({kind:'feature',id:f.id});
  selFeatures.clear();selected={kind:'feature',id:f.id};commit();setView('home');
  flash(`Imported ${file.name}`);
}

function exportSTL() {
  const tris = [];
  for (const mesh of bodyMeshes.values()) {
    if (!mesh.visible || mesh.userData.hole) continue;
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
$('#btn-step').onclick = exportStep;
$('#btn-open').onclick = () => $('#file-open').click();
$('#file-open').onchange = async (ev) => {
  const file = ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  if (mode !== 'idle') { alert('Finish the current command first.'); return; }
  if (/\.stl$/i.test(file.name)) {
    try {await importSTL(file);}catch(err){alert('Could not import STL file: '+err.message);flash('Ready');}
    return;
  }
  if (/\.(step|stp)$/i.test(file.name)) {
    try { await importStep(file); } catch (err) { alert('Could not import STEP file: ' + err.message); flash('Ready'); }
    return;
  }
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed.sketches || !parsed.features) throw new Error('not a TiaraCAD file');
    imports.clear();
    for (const [id, d] of Object.entries(parsed.imports || {})) imports.set(Number(id), { pos: Float32Array.from(d.pos), nor: Float32Array.from(d.nor) });
    delete parsed.imports;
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
  imports.clear();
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
    controls.target.lerpVectors(fly.t0v, fly.t1, s);
    const qs = new THREE.Quaternion().slerp(fly.q, s);
    const off = fly.o0.clone().normalize().applyQuaternion(qs).multiplyScalar(fly.l0 + (fly.l1 - fly.l0) * s);
    camera.position.copy(controls.target).add(off);
    if (t >= 1) fly = null;
  }
  controls.update();
  updateGrid();
  renderer.render(scene, camera);
  renderViewCube();
}

// ======================================================================
// ViewCube
// ======================================================================
const cubeCanvas = $('#viewcube');
const cubeRenderer = new THREE.WebGLRenderer({ canvas: cubeCanvas, antialias: true, alpha: true });
cubeRenderer.setPixelRatio(2);
cubeRenderer.setSize(120, 120, false);
const cubeScene = new THREE.Scene();
const cubeCamera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
cubeScene.add(new THREE.AmbientLight(0xffffff, 2.4));
const cubeLight = new THREE.DirectionalLight(0xffffff, 1.2);
cubeScene.add(cubeLight);

function faceTexture(label) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#f3f5f8';
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#3a4350';
  g.font = '600 24px -apple-system, Helvetica, Arial, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(label, 64, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
// BoxGeometry material order: +X, -X, +Y, -Y, +Z, -Z
const cubeMats = ['RIGHT', 'LEFT', 'TOP', 'BOTTOM', 'FRONT', 'BACK'].map((l) => new THREE.MeshBasicMaterial({ map: faceTexture(l) }));
const cube = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), cubeMats);
cubeScene.add(cube);
cubeScene.add(new THREE.LineSegments(new THREE.EdgesGeometry(cube.geometry), new THREE.LineBasicMaterial({ color: 0x6b7686 })));
let cubeHover = -1;

function renderViewCube() {
  const dir = camera.position.clone().sub(controls.target).normalize();
  cubeCamera.position.copy(dir).multiplyScalar(4.2);
  cubeCamera.up.set(0, 1, 0);
  cubeCamera.lookAt(0, 0, 0);
  cubeLight.position.copy(cubeCamera.position);
  cubeMats.forEach((m, i) => m.color.set(i === cubeHover ? 0x9cc7ff : 0xffffff));
  cubeRenderer.render(cubeScene, cubeCamera);
}

const cubeRay = new THREE.Raycaster();
function cubeHit(ev) {
  const r = cubeCanvas.getBoundingClientRect();
  cubeRay.setFromCamera(new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1), cubeCamera);
  return cubeRay.intersectObject(cube, false)[0] || null;
}
// Dragging the cube orbits the camera; a plain click snaps to the face, edge or corner.
let cubeDrag = null;
function orbitBy(dx, dy) {
  fly = null;
  const off = camera.position.clone().sub(controls.target);
  const s = new THREE.Spherical().setFromVector3(off);
  s.theta -= dx * 0.01;
  s.phi = Math.min(Math.max(s.phi - dy * 0.01, 0.02), Math.PI - 0.02);
  camera.position.copy(controls.target).add(off.setFromSpherical(s));
}
cubeCanvas.addEventListener('pointerdown', (ev) => {
  cubeDrag = { x: ev.clientX, y: ev.clientY, moved: false };
  cubeCanvas.setPointerCapture(ev.pointerId);
});
cubeCanvas.addEventListener('pointermove', (ev) => {
  if (cubeDrag && (ev.buttons & 1)) {
    if (!cubeDrag.moved && Math.hypot(ev.clientX - cubeDrag.x, ev.clientY - cubeDrag.y) < 4) return;
    cubeDrag.moved = true;
    orbitBy(ev.clientX - cubeDrag.x, ev.clientY - cubeDrag.y);
    cubeDrag.x = ev.clientX;
    cubeDrag.y = ev.clientY;
    return;
  }
  const h = cubeHit(ev);
  cubeHover = h ? h.face.materialIndex : -1;
});
cubeCanvas.addEventListener('pointerleave', () => (cubeHover = -1));
cubeCanvas.addEventListener('click', (ev) => {
  if (cubeDrag && cubeDrag.moved) { cubeDrag = null; return; }
  cubeDrag = null;
  const h = cubeHit(ev);
  if (!h) return;
  // near an edge or corner of the cube: look from that edge/corner instead of the face
  const dir = h.point.toArray().map((v) => (Math.abs(v) > 0.34 ? Math.sign(v) : 0));
  viewFromDir(dir);
});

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
window.tiara = {
  get doc() { return doc; },
  get mode() { return mode; },
  stats: () => ({ bodies: bodyMeshes.size, tris: [...bodyMeshes.values()].map((m) => m.geometry.attributes.position.count / 3), errors: Object.fromEntries(featureErrors) }),
  screen: (x, y, z) => {
    const v = new THREE.Vector3(x, y, z).project(camera);
    const r = canvas.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  },
  step: () => buildStep([...bodyMeshes.values()].map((m, i) => ({ name: 'Body' + (i + 1), positions: m.geometry.attributes.position.array, planar: m.geometry.userData.planar }))),
  cameraDir: () => camera.position.clone().sub(controls.target).normalize().toArray(),
  hoverNormal: () => (hoverPlane ? hoverPlane.frame.n : null),
  load: (text) => { loadDoc(text); },
  boxes: () => [...bodyMeshes.values()].map((m) => [m.geometry.boundingBox.min, m.geometry.boundingBox.max].map((v) => v.toArray().map((x) => +x.toFixed(2)))),
  volumes: () => [...bodyMeshes.values()].map((m) => {
    const p = m.geometry.attributes.position.array;
    let v = 0;
    for (let i = 0; i < p.length; i += 9) {
      v += (p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) - p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6]) + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6])) / 6;
    }
    return +v.toFixed(2);
  }),
};

mountStudio({ THREE, scene, camera, controls, canvas, ground, raycaster,
  featureGeometry,
  editFeature: id => editItem('feature', id),
  getDoc: () => doc, getMeshes: () => bodyMeshes, getMode: () => mode,
  ids: () => selFeatures.size ? [...selFeatures] : selected?.kind === 'feature' ? [selected.id] : [],
  select: ids => { selFeatures.clear(); ids.forEach(id => selFeatures.add(id)); selected = ids.length ? {kind:'feature', id:ids[0]} : null; refreshSelectionHighlight(); renderTree(); renderTimeline(); },
  thumbnail: () => {renderer.render(scene,camera); return canvas;},
  undo, redo,
  newId, commit, rebuild: afterDocChange, flash, setRay, setView,
  load: data => { if(mode !== 'idle') throw new Error('Finish the current command first.'); imports.clear(); for (const [id,d] of Object.entries(data.imports || {})) imports.set(Number(id), d); loadDoc(JSON.stringify(data)); setView('home'); },
  serialize: () => { const data = {}; for(const [id,d] of imports) data[id] = {pos:Array.from(d.pos),nor:Array.from(d.nor)}; return {...doc, imports:data}; },
  newDocument: () => { doc=emptyDoc(); imports.clear(); selected=null; selFeatures.clear(); setMode('idle'); commit(); setView('home'); },
});
