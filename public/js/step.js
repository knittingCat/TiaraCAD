// STEP (ISO 10303-21, AP203 config_control_design) writer.
// Bodies are written as MANIFOLD_SOLID_BREPs made of planar ADVANCED_FACEs. Coplanar flat triangles
// are merged into one face (so a box is 6 faces); curved surfaces stay as triangle facets.

const num = (x) => {
  const s = (Math.round(x * 1e6) / 1e6).toFixed(6);
  return s === '-0.000000' ? '0.000000' : s;
};
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

// Newell normal (unnormalized; length = 2 * area) of a loop of points.
function newell(pts) {
  let n = [0, 0, 0];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    n = [n[0] + (p[1] - q[1]) * (p[2] + q[2]), n[1] + (p[2] - q[2]) * (p[0] + q[0]), n[2] + (p[0] - q[0]) * (p[1] + q[1])];
  }
  return n;
}

// bodies: [{ name, positions: Float32Array (non-indexed triangles, Y-up, mm), planar?: Uint8Array }]
export function buildStep(bodies, fileName = 'design.step') {
  const lines = [];
  let id = 0;
  const add = (text) => {
    lines.push(`#${++id}=${text};`);
    return id;
  };
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
  const vec = (v) => `(${num(v[0])},${num(v[1])},${num(v[2])})`;

  const appCtx = add("APPLICATION_CONTEXT('configuration controlled 3d designs of mechanical parts and assemblies')");
  add(`APPLICATION_PROTOCOL_DEFINITION('international standard','config_control_design',1994,#${appCtx})`);
  const mechCtx = add(`MECHANICAL_CONTEXT('none',#${appCtx},'mechanical')`);
  const product = add(`PRODUCT('TiaraCAD design','TiaraCAD design','',(#${mechCtx}))`);
  const formation = add(`PRODUCT_DEFINITION_FORMATION_WITH_SPECIFIED_SOURCE('','',#${product},.NOT_KNOWN.)`);
  const designCtx = add(`DESIGN_CONTEXT('',#${appCtx},'design')`);
  const prodDef = add(`PRODUCT_DEFINITION('design','',#${formation},#${designCtx})`);
  const prodShape = add(`PRODUCT_DEFINITION_SHAPE('','',#${prodDef})`);
  add(`PRODUCT_RELATED_PRODUCT_CATEGORY('part','',(#${product}))`);

  const mm = add('(LENGTH_UNIT()NAMED_UNIT(*)SI_UNIT(.MILLI.,.METRE.))');
  const rad = add('(NAMED_UNIT(*)PLANE_ANGLE_UNIT()SI_UNIT($,.RADIAN.))');
  const sr = add('(NAMED_UNIT(*)SI_UNIT($,.STERADIAN.)SOLID_ANGLE_UNIT())');
  const unc = add(`UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-05),#${mm},'distance_accuracy_value','confusion accuracy')`);
  const ctx = add(`(GEOMETRIC_REPRESENTATION_CONTEXT(3)GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((#${unc}))GLOBAL_UNIT_ASSIGNED_CONTEXT((#${mm},#${rad},#${sr}))REPRESENTATION_CONTEXT('Context','3D'))`);

  const origin = add("CARTESIAN_POINT('',(0.,0.,0.))");
  const dirZ = add("DIRECTION('',(0.,0.,1.))");
  const dirX = add("DIRECTION('',(1.,0.,0.))");
  const axis = add(`AXIS2_PLACEMENT_3D('',#${origin},#${dirZ},#${dirX})`);

  const items = [axis];
  for (const body of bodies) {
    const pos = body.positions;
    // unique vertices (Y-up viewer -> Z-up CAD)
    const vIndex = new Map();
    const P = [];
    const vertexOf = (x, y, z) => {
      const p = [x, -z, y];
      const key = `${num(p[0])},${num(p[1])},${num(p[2])}`;
      if (!vIndex.has(key)) {
        vIndex.set(key, P.length);
        P.push(p);
      }
      return vIndex.get(key);
    };
    const tris = [];
    for (let i = 0; i < pos.length; i += 9) {
      const t = [vertexOf(pos[i], pos[i + 1], pos[i + 2]), vertexOf(pos[i + 3], pos[i + 4], pos[i + 5]), vertexOf(pos[i + 6], pos[i + 7], pos[i + 8])];
      if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) continue;
      const n = cross(sub(P[t[1]], P[t[0]]), sub(P[t[2]], P[t[0]]));
      if (Math.hypot(...n) < 1e-12) continue;
      tris.push({ v: t, n: unit(n), flat: !body.planar || body.planar[i / 9] === 1 });
    }

    // group coplanar flat triangles; everything else is its own face
    const groups = new Map();
    tris.forEach((t, k) => {
      const key = t.flat ? `${t.n.map((x) => Math.round(x * 1e4)).join(',')}|${Math.round(dot(t.n, P[t.v[0]]) * 1e3)}` : 'solo' + k;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    });

    // faces: { normal, loops: [outer, ...holes] } with loops as vertex-index arrays
    const faces = [];
    for (const g of groups.values()) {
      const normal = g[0].n;
      const directed = new Map(); // "a>b" -> [a, b]
      for (const t of g) for (let k = 0; k < 3; k++) directed.set(`${t.v[k]}>${t.v[(k + 1) % 3]}`, [t.v[k], t.v[(k + 1) % 3]]);
      const boundary = [...directed.values()].filter(([a, b]) => !directed.has(`${b}>${a}`));
      const out = new Map();
      for (const e of boundary) {
        if (!out.has(e[0])) out.set(e[0], []);
        out.get(e[0]).push(e);
      }
      const used = new Set();
      const loops = [];
      for (const e0 of boundary) {
        if (used.has(e0)) continue;
        const loop = [];
        let e = e0;
        while (e && !used.has(e)) {
          used.add(e);
          loop.push(e[0]);
          e = (out.get(e[1]) || []).find((x) => !used.has(x));
        }
        if (loop.length >= 3) loops.push(loop);
      }
      // outer loops turn the same way as the face normal; holes the opposite way
      const outers = [], holes = [];
      for (const l of loops) (dot(newell(l.map((i) => P[i])), normal) > 0 ? outers : holes).push(l);
      if (!outers.length) continue;
      // 2D basis for hole containment tests
      const ref = Math.abs(normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const bu = unit(cross(ref, normal)), bv = cross(normal, bu);
      const flat = (i) => [dot(P[i], bu), dot(P[i], bv)];
      const inside = (pt, loop) => {
        const poly = loop.map(flat);
        let c = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
          if (poly[i][1] > pt[1] !== poly[j][1] > pt[1] && pt[0] < ((poly[j][0] - poly[i][0]) * (pt[1] - poly[i][1])) / (poly[j][1] - poly[i][1]) + poly[i][0]) c = !c;
        }
        return c;
      };
      const faceLoops = outers.map((o) => [o]);
      for (const h of holes) {
        const pt = flat(h[0]);
        const host = faceLoops.find((fl) => inside(pt, fl[0]));
        if (host) host.push(h);
      }
      for (const fl of faceLoops) faces.push({ normal, loops: fl });
    }
    if (!faces.length) continue;

    // shared geometry
    const pointId = new Map(), vertexId = new Map(), edgeId = new Map();
    const cp = (i) => {
      if (!pointId.has(i)) pointId.set(i, add(`CARTESIAN_POINT('',${vec(P[i])})`));
      return pointId.get(i);
    };
    const vp = (i) => {
      if (!vertexId.has(i)) vertexId.set(i, add(`VERTEX_POINT('',#${cp(i)})`));
      return vertexId.get(i);
    };
    const edge = (a, b) => {
      const lo = Math.min(a, b), hi = Math.max(a, b);
      const key = `${lo}-${hi}`;
      if (!edgeId.has(key)) {
        const d = sub(P[hi], P[lo]);
        const dir = add(`DIRECTION('',${vec(unit(d))})`);
        const v = add(`VECTOR('',#${dir},${num(Math.hypot(...d))})`);
        const line = add(`LINE('',#${cp(lo)},#${v})`);
        edgeId.set(key, add(`EDGE_CURVE('',#${vp(lo)},#${vp(hi)},#${line},.T.)`));
      }
      return { id: edgeId.get(key), forward: a < b };
    };

    const faceIds = [];
    for (const f of faces) {
      const bounds = f.loops.map((loop, li) => {
        const oriented = loop.map((a, k) => {
          const b = loop[(k + 1) % loop.length];
          const e = edge(a, b);
          return add(`ORIENTED_EDGE('',*,*,#${e.id},${e.forward ? '.T.' : '.F.'})`);
        });
        const el = add(`EDGE_LOOP('',(${oriented.map((o) => '#' + o).join(',')}))`);
        return add(li === 0 ? `FACE_OUTER_BOUND('',#${el},.T.)` : `FACE_BOUND('',#${el},.T.)`);
      });
      const ref = Math.abs(f.normal[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const refDir = unit(cross(cross(f.normal, ref), f.normal));
      const nDir = add(`DIRECTION('',${vec(f.normal)})`);
      const rDir = add(`DIRECTION('',${vec(refDir)})`);
      const place = add(`AXIS2_PLACEMENT_3D('',#${cp(f.loops[0][0])},#${nDir},#${rDir})`);
      const plane = add(`PLANE('',#${place})`);
      faceIds.push(add(`ADVANCED_FACE('',(${bounds.map((b) => '#' + b).join(',')}),#${plane},.T.)`));
    }
    const shell = add(`CLOSED_SHELL('',(${faceIds.map((f) => '#' + f).join(',')}))`);
    items.push(add(`MANIFOLD_SOLID_BREP(${q(body.name)},#${shell})`));
  }

  const rep = add(`SHAPE_REPRESENTATION('',(${items.map((i) => '#' + i).join(',')}),#${ctx})`);
  add(`SHAPE_DEFINITION_REPRESENTATION(#${prodShape},#${rep})`);

  const stamp = new Date().toISOString().slice(0, 19);
  return [
    'ISO-10303-21;',
    'HEADER;',
    "FILE_DESCRIPTION(('TiaraCAD export'),'2;1');",
    `FILE_NAME(${q(fileName)},'${stamp}',(''),(''),'TiaraCAD','TiaraCAD','');`,
    "FILE_SCHEMA(('CONFIG_CONTROL_DESIGN'));",
    'ENDSEC;',
    'DATA;',
    ...lines,
    'ENDSEC;',
    'END-ISO-10303-21;',
    '',
  ].join('\n');
}
