import * as THREE from "three";
import {
  Brush,
  Evaluator,
  ADDITION,
  INTERSECTION,
  SUBTRACTION,
} from "three-bvh-csg";
import {
  computePlanarFlags,
  frameFromNormal,
  frameMatrix,
} from "./geometry.js";
import { mountShapePlacement } from "./shape-placement.js";
import { mountAlign } from "./align.js";
import { mountObjectTools } from "./object-tools.js";
import { mountPivot } from "./pivot.js";
import { mountShortcuts } from "./shortcuts.js";
import { svgGeometry } from "./svg-import.js";
import { mountCruise } from "./cruise.js";
import { mountEditorChrome } from "./editor-chrome.js";
import { decorateTools } from "./icons.js";
import {
  ROTATION_AXES,
  rotationAxis,
  rotationArc,
  miniRotationPath,
  svgPath,
} from "./rotation-guides.js";
import { mountTrailingGroup } from "./trailing-group.js";
import { createInspector } from "./inspector.js";
import { mountLibrary } from "./library.js";

const $ = (s) => document.querySelector(s);
const colors = [
  "#ef6b62",
  "#f4b64d",
  "#56bca1",
  "#6488ed",
  "#a27be5",
  "#ed87b4",
];
import { SHAPES, primitiveGeometry } from "./primitives.js";
export { SHAPES };
const clean = (g) => {
  const n = g.index ? g.toNonIndexed() : g;
  n.computeBoundingBox();
  n.computeBoundingSphere();
  return computePlanarFlags(n);
};
function boolean(a, b, op) {
  const evaluator = new Evaluator();
  evaluator.attributes = ["position", "normal"];
  evaluator.useGroups = false;
  const A = new Brush(a.clone()),
    B = new Brush(b.clone());
  A.updateMatrixWorld();
  B.updateMatrixWorld();
  return clean(evaluator.evaluate(A, B, op).geometry);
}
export function shapeGeometry(f) {
  let g;
  if (f.type === "solid") {
    g = new THREE.BufferGeometry();
    g.setAttribute(
      "position",
      new THREE.Float32BufferAttribute(f.positions, 3),
    );
    if (f.normals)
      g.setAttribute("normal", new THREE.Float32BufferAttribute(f.normals, 3));
    else g.computeVertexNormals();
  } else {
    g = primitiveGeometry(f);
  }
  if (f.matrix) {
    const matrix = new THREE.Matrix4().fromArray(f.matrix);
    g.applyMatrix4(matrix);
    if (matrix.determinant() < 0) {
      if (g.index) g = g.toNonIndexed();
      for (const attribute of Object.values(g.attributes)) {
        const n = attribute.itemSize;
        for (let i = 0; i < attribute.count; i += 3)
          for (let k = 0; k < n; k++) {
            const a = (i + 1) * n + k,
              b = (i + 2) * n + k,
              value = attribute.array[a];
            attribute.array[a] = attribute.array[b];
            attribute.array[b] = value;
          }
      }
    }
  }
  return clean(g);
}

export function mountStudio(api) {
  const { scene, camera, canvas, controls, ground } = api;
  let trailingTool = null;
  const referenceMeshes = () => trailingTool?.getMeshes() || api.getMeshes();
  for (const id of [
    "btn-redo",
    "btn-undo",
    "delete-shapes",
    "duplicate-shapes",
  ])
    $("#shape-toolbar").prepend($("#" + id));
  for (const id of ["btn-open", "btn-save", "btn-stl", "btn-step"])
    $("#shape-toolbar").append($("#" + id));
  $("#btn-open").textContent = "Import";
  $("#btn-save").textContent = "Download";
  $("#btn-stl").textContent = "Export STL";
  const nav = document.createElement("div");
  nav.className = "view-navigation";
  nav.innerHTML =
    '<button data-nav="home" title="Fit design" aria-label="Fit design">⌂</button><button data-nav="in" title="Zoom in" aria-label="Zoom in">+</button><button data-nav="out" title="Zoom out" aria-label="Zoom out">−</button><button data-nav="top" title="Top view" aria-label="Top view">▱</button>';
  $("#viewport").append(nav);
  nav.onclick = (e) => {
    const kind = e.target.closest("[data-nav]")?.dataset.nav;
    if (kind === "home" || kind === "top") api.setView(kind);
    else if (kind) {
      camera.position
        .sub(controls.target)
        .multiplyScalar(kind === "in" ? 0.8 : 1.25)
        .add(controls.target);
      camera.updateProjectionMatrix();
    }
  };

  let plane = frameFromNormal([0, 1, 0]),
    pickingPlane = false,
    gesture = null;
  let snap = 1;
  const planeGrid = new THREE.GridHelper(200, 200, 0x9d83e4, 0xcac1e9);
  planeGrid.material.transparent = true;
  planeGrid.material.opacity = 0.55;
  planeGrid.visible = false;
  scene.add(planeGrid);
  const board = new THREE.Mesh(
    new THREE.PlaneGeometry(200, 200),
    new THREE.MeshBasicMaterial({
      color: 0xc7eaf4,
      transparent: true,
      opacity: 0.5,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  board.rotation.x = -Math.PI / 2;
  board.position.y = -0.02;
  scene.add(board);
  ground.geometry.dispose();
  ground.geometry = new THREE.GridHelper(200, 200, 0x8bb9cf, 0xc5deea).geometry;
  ground.material.opacity = 0.65;
  const labelCanvas = document.createElement("canvas");
  labelCanvas.width = 1024;
  labelCanvas.height = 128;
  const labelContext = labelCanvas.getContext("2d");
  if (labelContext) {
    labelContext.font = "bold 88px sans-serif";
    labelContext.fillStyle = "#75b4ca";
    labelContext.fillText("Workplane", 0, 100);
    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(70, 9),
      new THREE.MeshBasicMaterial({
        map: new THREE.CanvasTexture(labelCanvas),
        transparent: true,
        depthWrite: false,
      }),
    );
    label.rotation.x = -Math.PI / 2;
    label.position.set(-60, 0.03, 82);
    scene.add(label);
  }
  const outline = new THREE.Box3Helper(new THREE.Box3(), 0x00a8c5);
  outline.visible = false;
  scene.add(outline);
  const selected = () =>
    api
      .ids()
      .map((id) => ({
        f: api.getDoc().features.find((f) => f.id === id),
        m: referenceMeshes().get(id),
      }))
      .filter((x) => x.f && x.m && x.m.visible);
  const boxOf = (items) =>
    items.reduce(
      (box, x) => box.union(x.m.geometry.boundingBox),
      new THREE.Box3(),
    );
  const serializeGeometry = (g) => ({
    positions: Array.from(g.attributes.position.array),
    normals: Array.from(g.attributes.normal.array),
  });
  function transform(items, matrix) {
    editable(items);
    for (const { f } of items)
      f.matrix = new THREE.Matrix4()
        .multiplyMatrices(
          matrix,
          new THREE.Matrix4().fromArray(
            f.matrix || new THREE.Matrix4().toArray(),
          ),
        )
        .toArray();
    api.rebuild();
  }
  function editable(items) {
    // Keep sketch operations parametric; the engine applies their transform.
    return items;
  }
  function requireItems(n = 1) {
    const items = selected();
    if (items.some((x) => x.f.locked)) {
      api.flash("Unlock the selected shapes first (Ctrl/Command + L).");
      return null;
    }
    if (items.length < n) {
      api.flash(
        `Select ${n === 1 ? "a shape" : `at least ${n} shapes`}. Shift-click to select in order.`,
      );
      return null;
    }
    return items;
  }
  function finish() {
    api.commit();
    update();
  }
  function placementMatrix(event) {
    let point = new THREE.Vector3(...plane.o);
    if (event) {
      api.setRay(event);
      const hit = api.raycaster.ray.intersectPlane(
        new THREE.Plane().setFromNormalAndCoplanarPoint(
          new THREE.Vector3(...plane.n),
          point,
        ),
        point,
      );
      if (!hit) return null;
    }
    const local = point.clone().sub(new THREE.Vector3(...plane.o));
    const u = new THREE.Vector3(...plane.u),
      v = new THREE.Vector3(...plane.v);
    const x = Math.round(local.dot(u) / snap) * snap,
      z = Math.round(local.dot(v) / snap) * snap;
    const matrix = frameMatrix(plane).multiply(
      new THREE.Matrix4().makeRotationX(Math.PI / 2),
    );
    matrix.setPosition(
      new THREE.Vector3(...plane.o).addScaledVector(u, x).addScaledVector(v, z),
    );
    return matrix;
  }
  function addShape(shape, event, placedMatrix) {
    if (api.getMode() !== "idle")
      return api.flash("Finish the current tool first.");
    const matrix = placedMatrix || placementMatrix(event);
    if (!matrix) return;
    const id = api.newId(),
      f = {
        id,
        type: "shape",
        name: shape,
        shape,
        color: colors[SHAPES.indexOf(shape) % colors.length],
        matrix: matrix.toArray(),
      };
    const doc = api.getDoc();
    doc.features.push(f);
    doc.timeline.push({ kind: "feature", id });
    api.select([id]);
    finish();
  }
  const icons = {
    Box: '<path d="m16 9 17 9v20L16 48 0 38V18Z"/>',
    Cylinder:
      '<path d="M0 16v25c0 12 34 12 34 0V16Z"/><ellipse cx="17" cy="16" rx="17" ry="8"/>',
    Sphere: '<circle cx="18" cy="28" r="18"/>',
    Cone: '<path d="m18 7 18 36c-9 11-27 11-36 0Z"/>',
    Roof: '<path d="m0 36 16-26 20 12v24L16 54Z"/>',
    Wedge: '<path d="m0 43 0-31 34 31-17 10Z"/>',
    Torus:
      '<ellipse cx="18" cy="30" rx="19" ry="13"/><ellipse cx="18" cy="27" rx="8" ry="4" fill="#fff"/>',
    Pyramid: '<path d="m18 6 19 39-20 10L0 44Z"/>',
    Tube: '<path d="M0 18v26c0 12 36 12 36 0V18Z"/><ellipse cx="18" cy="18" rx="18" ry="9"/><ellipse cx="18" cy="18" rx="10" ry="4" fill="white"/>',
    "Half Sphere": '<path d="M0 40a18 25 0 0 1 36 0Z"/>',
    "Round Roof": '<path d="M0 42V26a16 16 0 0 1 32 0v16Z"/>',
    Polygon:
      '<path d="m0 18 18-9 18 9v24l-18 9L0 42Z"/><path d="m0 18 18 9 18-9M18 27v24" fill="none"/>',
    Star: '<path d="m18 7 5 14 15 1-12 10 4 15-12-9-13 9 5-15L-2 22l15-1Z"/>',
    Heart: '<path d="M18 49C-16 27 3 6 18 20c15-14 34 7 0 29Z"/>',
    Diamond:
      '<path d="m18 7 20 22-20 23L-2 29Z"/><path d="m-2 29 20 5 20-5M18 7v45" fill="none"/>',
    Paraboloid:
      '<path d="M0 12c0 24 9 39 18 39s18-15 18-39Z"/><ellipse cx="18" cy="12" rx="18" ry="7"/>',
    Capsule: '<rect x="5" y="7" width="26" height="46" rx="13"/>',
  };
  $("#shape-palette").innerHTML =
    SHAPES.map(
      (s, i) =>
        `<button class="shape-card" draggable="true" data-shape="${s}" title="Choose ${s.toLowerCase()}, then click the workplane to place it"><svg viewBox="-10 0 56 64" style="color:${colors[i % colors.length]}"><g fill="currentColor" stroke="rgba(0,0,0,.15)" stroke-width="1.5" stroke-linejoin="round">${icons[s] || icons.Sphere}</g></svg><span>${s}</span></button>`,
    ).join("") +
    '<p class="palette-tip">Choose a shape, move its ghost, then click to place.<br>Escape cancels.</p><label class="snap-control">Snap grid<select id="shape-snap"><option value="1">1 mm</option><option value="0.5">0.5 mm</option><option value="0.1">0.1 mm</option><option value="0.01">0.01 mm</option><option value="0.001">0.001 mm</option><option value="0.00001">0.00001 mm</option><option value="5">5 mm</option></select></label>';
  try {
    if (!canvas.ownerDocument.defaultView.WebGLRenderingContext)
      throw new Error("Use vector previews when WebGL is unavailable");
    const preview = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    preview.setSize(160, 150);
    preview.setClearColor(0xffffff, 0);
    const ps = new THREE.Scene(),
      pc = new THREE.PerspectiveCamera(34, 160 / 150, 0.1, 1000);
    pc.position.set(43, 37, 53);
    pc.lookAt(0, 9, 0);
    ps.add(new THREE.HemisphereLight(0xffffff, 0x64728c, 2));
    const light = new THREE.DirectionalLight(0xffffff, 2.6);
    light.position.set(-30, 60, 40);
    ps.add(light);
    for (const [i, shape] of SHAPES.entries()) {
      const g = shapeGeometry({ type: "shape", shape }),
        mesh = new THREE.Mesh(
          g,
          new THREE.MeshStandardMaterial({
            color: colors[i % colors.length],
            roughness: 0.55,
          }),
        );
      ps.add(mesh);
      preview.render(ps, pc);
      const img = document.createElement("img");
      img.src = preview.domElement.toDataURL();
      img.alt = "";
      const card = $(`[data-shape="${shape}"]`);
      card.querySelector("svg").replaceWith(img);
      ps.remove(mesh);
      g.dispose();
      mesh.material.dispose();
    }
    preview.dispose();
  } catch {
    /* Vector previews remain available when WebGL contexts are limited. */
  }
  $("#shape-snap").onchange = (e) => (snap = Number(e.target.value));
  const placement = mountShapePlacement({
    ...api,
    shapes: SHAPES,
    geometry: shapeGeometry,
    matrixAt: placementMatrix,
    colorFor: (shape) => colors[SHAPES.indexOf(shape) % colors.length],
    add: (shape, matrix) => addShape(shape, null, matrix),
    prepare: () => {
      cruiseTool.cancel();
      objectTools.cancel();
      alignTool.cancel();
      shortcuts.cancel();
      pivotTool.cancelPicking();
      pickingPlane = false;
      $("#workplane-tool").classList.remove("active");
    },
  });
  const svgButton = document.createElement("button");
  svgButton.id = "import-svg";
  svgButton.textContent = "Import SVG";
  $("#shape-toolbar").append(svgButton);
  const svgInput = document.createElement("input");
  svgInput.type = "file";
  svgInput.accept = ".svg,image/svg+xml";
  svgInput.hidden = true;
  document.body.append(svgInput);
  svgButton.onclick = () => svgInput.click();
  svgInput.onchange = async () => {
    const file = svgInput.files[0];
    svgInput.value = "";
    if (!file) return;
    if (api.getMode() !== "idle")
      return api.flash("Finish the current tool first.");
    if (file.size > 2000000)
      return api.flash("Choose an SVG smaller than 2 MB.");
    try {
      const source = await file.text();
      svgGeometry(source, 40, 3).dispose();
      dialog(
        "Import SVG",
        '<p>Import the filled paths as a 3D shape on the current workplane. SVG holes are preserved.</p><label>Width (mm)<input name="width" type="number" min="0.01" step="any" value="40" required></label><label>Thickness (mm)<input name="thickness" type="number" min="0.01" step="any" value="3" required></label>',
        (data) => {
          const g = svgGeometry(
            source,
            Number(data.get("width")),
            Number(data.get("thickness")),
          );
          const id = api.newId(),
            f = {
              id,
              type: "solid",
              name: file.name.replace(/\.svg$/i, ""),
              color: colors[3],
              ...serializeGeometry(g),
              matrix: frameMatrix(plane)
                .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2))
                .toArray(),
            };
          const doc = api.getDoc();
          doc.features.push(f);
          doc.timeline.push({ kind: "feature", id });
          api.select([id]);
          finish();
          api.setView("home");
        },
      );
    } catch (e) {
      api.flash("Could not import SVG: " + e.message);
    }
  };

  function dialog(title, content, apply) {
    const d = $("#tool-dialog");
    d.innerHTML = `<form><button type="button" class="close-dialog" aria-label="Close">✕</button><h2>${title}</h2>${content}<p class="tool-error" role="alert"></p><div class="dialog-actions"><button type="button" class="cancel">Cancel</button><button type="submit" class="primary">Apply</button></div></form>`;
    d.querySelector(".close-dialog").onclick = d.querySelector(
      ".cancel",
    ).onclick = () => d.close();
    d.querySelector("form").onsubmit = (e) => {
      e.preventDefault();
      try {
        apply(new FormData(e.target));
        d.close();
      } catch (err) {
        d.querySelector(".tool-error").textContent = err.message;
      }
    };
    d.showModal();
  }
  function align(axes, anchor = "center") {
    const items = requireItems(2);
    if (!items) return;
    const ref = items[items.length - 1].m.geometry.boundingBox;
    const value = (b) =>
      anchor === "min"
        ? b.min
        : anchor === "max"
          ? b.max
          : b.getCenter(new THREE.Vector3());
    for (const item of items.slice(0, -1)) {
      const delta = new THREE.Vector3();
      for (const ax of axes)
        delta[ax] = value(ref)[ax] - value(item.m.geometry.boundingBox)[ax];
      transform([item], new THREE.Matrix4().makeTranslation(...delta));
    }
    finish();
  }
  $("#align-xy").onclick = () => align(["x", "z"]);
  $("#stack-shapes").onclick = () => {
    const items = requireItems(2);
    if (!items) return;
    const support = items.at(-1).m.geometry.boundingBox;
    for (const item of items.slice(0, -1)) {
      const delta = support
        .getCenter(new THREE.Vector3())
        .sub(item.m.geometry.boundingBox.getCenter(new THREE.Vector3()));
      delta.y = support.max.y - item.m.geometry.boundingBox.min.y;
      transform([item], new THREE.Matrix4().makeTranslation(...delta));
    }
    finish();
  };
  function sliceAtHeight(height) {
    trailingTool?.cancel();
    const items = requireItems();
    if (!items) return;
    if (
      !Number.isFinite(height) ||
      items.some(
        (x) =>
          height <= x.m.geometry.boundingBox.min.y ||
          height >= x.m.geometry.boundingBox.max.y,
      )
    )
      throw new Error("Choose a height inside every selected shape.");
    const results = items.map(({ f, m }) => {
      const b = m.geometry.boundingBox,
        s = b.getSize(new THREE.Vector3());
      const tool = new THREE.BoxGeometry(
        s.x + 2,
        height - b.min.y + 1,
        s.z + 2,
      ).toNonIndexed();
      tool.translate(
        (b.min.x + b.max.x) / 2,
        (height + b.min.y - 1) / 2,
        (b.min.z + b.max.z) / 2,
      );
      return { f, g: boolean(m.geometry, tool, INTERSECTION) };
    });
    for (const { f, g } of results) {
      Object.assign(f, { type: "solid", ...serializeGeometry(g) });
      delete f.matrix;
      delete f.children;
    }
    finish();
  }
  $("#slice-shape").onclick = () => {};
  function groupShapes(mode = "union") {
    trailingTool?.cancel();
    const items = requireItems(2);
    if (!items) return;
    try {
      const solids = items.filter((x) => !x.f.hole),
        holes = items.filter((x) => x.f.hole);
      if (!solids.length)
        return api.flash("Include at least one solid shape in the group.");
      let g = solids[0].m.geometry.clone();
      if (mode === "bundle") {
        const all = items.map((x) => x.m.geometry);
        g = new THREE.BufferGeometry();
        for (const name of ["position", "normal"])
          g.setAttribute(
            name,
            new THREE.Float32BufferAttribute(
              all.flatMap((x) => Array.from(x.attributes[name].array)),
              3,
            ),
          );
      } else {
        for (const x of solids.slice(1))
          g = boolean(
            g,
            x.m.geometry,
            mode === "intersect" ? INTERSECTION : ADDITION,
          );
        for (const x of holes) g = boolean(g, x.m.geometry, SUBTRACTION);
      }
      if (!g.attributes.position.count)
        return api.flash("The shapes have no remaining volume.");
      const id = api.newId(),
        f = {
          id,
          type: "solid",
          name:
            mode === "bundle"
              ? "Bundle"
              : mode === "intersect"
                ? "Intersection"
                : "Group",
          color: solids[0].f.color || colors[0],
          children: items.map((x) => structuredClone(x.f)),
          ...serializeGeometry(g),
        };
      const doc = api.getDoc(),
        ids = items.map((x) => x.f.id);
      doc.features = doc.features.filter((f) => !ids.includes(f.id));
      doc.timeline = doc.timeline.filter(
        (t) => t.kind !== "feature" || !ids.includes(t.id),
      );
      doc.features.push(f);
      doc.timeline.push({ kind: "feature", id });
      api.select([id]);
      finish();
    } catch (e) {
      api.flash(`Could not group: ${e.message}`);
    }
  }
  $("#group-shapes").onclick = () => groupShapes();
  $("#ungroup-shapes").onclick = () => {
    trailingTool?.cancel();
    const items = requireItems();
    if (!items) return;
    const groups = items.filter((x) => x.f.children);
    if (!groups.length) return api.flash("Select a group to ungroup.");
    const doc = api.getDoc(),
      ids = [];
    for (const { f } of groups) {
      doc.features = doc.features.filter((x) => x.id !== f.id);
      doc.timeline = doc.timeline.filter(
        (t) => t.kind !== "feature" || t.id !== f.id,
      );
      for (const child of structuredClone(f.children)) {
        if (f.matrix)
          child.matrix = new THREE.Matrix4()
            .multiplyMatrices(
              new THREE.Matrix4().fromArray(f.matrix),
              new THREE.Matrix4().fromArray(
                child.matrix || new THREE.Matrix4().toArray(),
              ),
            )
            .toArray();
        doc.features.push(child);
        doc.timeline.push({ kind: "feature", id: child.id });
        ids.push(child.id);
      }
    }
    api.select(ids);
    finish();
  };
  $("#duplicate-shapes").onclick = () => {
    const items = requireItems();
    if (!items) return;
    const doc = api.getDoc(),
      ids = [];
    function renew(f) {
      f.id = api.newId();
      if (f.children) f.children.forEach(renew);
      return f;
    }
    for (const x of items) {
      const f = renew(structuredClone(x.f));
      f.name += " copy";
      f.matrix = new THREE.Matrix4()
        .multiplyMatrices(
          new THREE.Matrix4().makeTranslation(10, 0, 10),
          new THREE.Matrix4().fromArray(
            f.matrix || new THREE.Matrix4().toArray(),
          ),
        )
        .toArray();
      doc.features.push(f);
      doc.timeline.push({ kind: "feature", id: f.id });
      ids.push(f.id);
    }
    api.select(ids);
    finish();
  };
  function remove() {
    if (selected().some((x) => x.f.locked))
      return api.flash("Unlock the selection first.");
    const ids = api.ids();
    const d = api.getDoc();
    d.features = d.features.filter((f) => !ids.includes(f.id));
    d.timeline = d.timeline.filter(
      (t) => t.kind !== "feature" || !ids.includes(t.id),
    );
    api.select([]);
    finish();
  }
  $("#delete-shapes").onclick = remove;
  function syncPlane(next) {
    plane = next;
    pickingPlane = false;
    $("#workplane-tool").classList.remove("active");
    const mat = frameMatrix(plane).multiply(
      new THREE.Matrix4().makeRotationX(Math.PI / 2),
    );
    planeGrid.matrixAutoUpdate = false;
    planeGrid.matrix.copy(mat);
    planeGrid.visible =
      plane.o.some((v) => Math.abs(v) > 1e-5) ||
      Math.abs(plane.n[1] - 1) > 1e-5;
    board.matrixAutoUpdate = false;
    board.matrix.copy(frameMatrix(plane));
    $("#plane-label").textContent = planeGrid.visible
      ? "Custom workplane · click Reset plane to return"
      : "Workplane · 0 mm";
  }
  function setPlane(next) {
    placement.cancel();
    syncPlane(next);
    api.getDoc().workplane = plane;
    api.commit();
  }
  $("#workplane-tool").onclick = () => {
    placement.cancel();
    objectTools.cancel();
    alignTool.cancel();
    pivotTool.cancelPicking();
    shortcuts.cancel();
    cruiseTool.cancel();
    pickingPlane = !pickingPlane;
    $("#workplane-tool").classList.toggle("active", pickingPlane);
    api.flash(
      "Click a flat face to set the workplane. New shapes will sit on that face.",
    );
  };
  $("#reset-workplane").onclick = () => setPlane(frameFromNormal([0, 1, 0]));
  canvas.addEventListener(
    "pointerdown",
    (e) => {
      if (api.getMode() !== "idle" || e.button !== 0) return;
      if (e.ctrlKey || e.metaKey) return;
      if (alignTool?.pointerDown(e)) {
        e.stopImmediatePropagation();
        return;
      }
      if (objectTools?.pointerDown(e)) {
        e.stopImmediatePropagation();
        return;
      }
      if (trailingTool?.pointerDown(e)) {
        e.stopImmediatePropagation();
        return;
      }
      if (cruiseTool?.pointerDown(e)) {
        e.stopImmediatePropagation();
        return;
      }
      if (shortcuts?.pointerDown(e)) {
        e.stopImmediatePropagation();
        return;
      }
      if (pickingPlane) {
        e.stopImmediatePropagation();
        api.setRay(e);
        const hit = api.raycaster.intersectObjects(
          [...api.getMeshes().values()].filter((m) => m.visible),
          false,
        )[0];
        if (hit) {
          const g = hit.object.geometry,
            flags = g.userData.planar;
          if (flags && !flags[hit.faceIndex])
            return api.flash("Choose a flat face.");
          setPlane(
            frameFromNormal(
              hit.face.normal
                .clone()
                .multiplyScalar(e.shiftKey ? -1 : 1)
                .toArray(),
              hit.point.toArray(),
            ),
          );
        } else setPlane(frameFromNormal([0, 1, 0]));
        return;
      }
      api.setRay(e);
      const hit = api.raycaster.intersectObjects(
        [...api.getMeshes().values()].filter((m) => m.visible),
        false,
      )[0];
      if (hit && !e.shiftKey) {
        e.stopImmediatePropagation();
        const id = hit.object.userData.featureId;
        if (!api.ids().includes(id)) api.select([id]);
        startGesture(e, "move");
      }
    },
    true,
  );
  function startGesture(e, kind) {
    if (trailingTool?.active && kind.startsWith("scale"))
      return api.flash("Finish Trailing group move before resizing the group.");
    if (e.altKey && (kind === "move" || kind.startsWith("rotate")))
      shortcuts.copySelection(true);
    const items = requireItems();
    if (!items) return;
    editable(items);
    e.preventDefault();
    const box = boxOf(items),
      center = box.getCenter(new THREE.Vector3());
    const orbit = pivotTool.getState();
    if (kind.startsWith("rotate") && orbit) center.copy(orbit.center);
    const horizontal = new THREE.Plane(new THREE.Vector3(0, 1, 0), -box.min.y);
    api.setRay(e);
    const start = api.raycaster.ray.intersectPlane(
      horizontal,
      new THREE.Vector3(),
    );
    const definition = handleDefs.find((d) => d.id === kind);
    const scaleAxes = definition?.axes || [],
      at = definition?.at || [0, 0, 0];
    const handleWorld = new THREE.Vector3(
      ...at.map((sign, i) =>
        sign < 0
          ? box.min.getComponent(i)
          : sign > 0
            ? box.max.getComponent(i)
            : box.getCenter(new THREE.Vector3()).getComponent(i),
      ),
    );
    if (kind === "scale-height") handleWorld.y = box.max.y;
    const verticalNormal = camera.position.clone().sub(center);
    verticalNormal.y = 0;
    if (verticalNormal.lengthSq() < 1e-8) verticalNormal.set(0, 0, 1);
    verticalNormal.normalize();
    const dragPlane =
      kind === "scale-height" || kind === "lift"
        ? new THREE.Plane().setFromNormalAndCoplanarPoint(
            verticalNormal,
            handleWorld,
          )
        : horizontal;
    const dragStart = api.raycaster.ray.intersectPlane(
      dragPlane,
      new THREE.Vector3(),
    );
    const screenCenter = projectPoint(center);
    const rotationNormal = new THREE.Vector3(
      kind === "rotate-x" ? 1 : 0,
      kind === "rotate" ? 1 : 0,
      kind === "rotate-z" ? 1 : 0,
    );
    const rotationPlane = rotationNormal.lengthSq()
      ? new THREE.Plane().setFromNormalAndCoplanarPoint(rotationNormal, center)
      : null;
    const rotationPoint = rotationPlane
      ? api.raycaster.ray.intersectPlane(rotationPlane, new THREE.Vector3())
      : null;
    const rotationVector = rotationPoint?.sub(center).normalize();
    gesture = {
      kind,
      rotationNormal,
      rotationPlane,
      rotationVector,
      definition,
      scaleAxes,
      at,
      handleWorld,
      dragPlane,
      dragStart,
      screenCenter,
      startAngle: Math.atan2(
        e.clientY - screenCenter.y,
        e.clientX - screenCenter.x,
      ),
      items,
      center,
      box,
      start,
      x: e.clientX,
      y: e.clientY,
      matrices: items.map((x) =>
        x.f.matrix ? x.f.matrix.slice() : new THREE.Matrix4().toArray(),
      ),
      moved: false,
      horizontal,
    };
    controls.enabled = false;
    canvas.setPointerCapture(e.pointerId);
  }
  canvas.addEventListener(
    "pointermove",
    (e) => {
      if (!gesture) return;
      e.stopImmediatePropagation();
      const g = gesture,
        dx = e.clientX - g.x,
        dy = e.clientY - g.y;
      if (Math.hypot(dx, dy) < 3 && !g.moved) return;
      g.moved = true;
      let mat = new THREE.Matrix4();
      if (g.kind === "move") {
        api.setRay(e);
        const point = api.raycaster.ray.intersectPlane(
          g.horizontal,
          new THREE.Vector3(),
        );
        if (!point || !g.start) return;
        const delta = point.sub(g.start);
        if (e.shiftKey) {
          if (Math.abs(delta.x) > Math.abs(delta.z)) delta.z = 0;
          else delta.x = 0;
        }
        mat.makeTranslation(
          Math.round(delta.x / snap) * snap,
          0,
          Math.round(delta.z / snap) * snap,
        );
      } else if (g.kind === "lift") {
        api.setRay(e);
        const point = api.raycaster.ray.intersectPlane(
          g.dragPlane,
          new THREE.Vector3(),
        );
        if (!point || !g.dragStart) return;
        const height = Math.round((point.y - g.dragStart.y) / snap) * snap;
        mat.makeTranslation(0, height, 0);
        feedback.textContent = `${height.toFixed(5)} mm`;
      } else {
        let change,
          pivot = g.center.clone();
        if (g.kind.startsWith("rotate")) {
          const axis =
            g.kind === "rotate-x" ? "x" : g.kind === "rotate-z" ? "z" : "y";
          const normal = new THREE.Vector3();
          normal[axis] = 1;
          let angle =
            -(
              Math.atan2(
                e.clientY - g.screenCenter.y,
                e.clientX - g.screenCenter.x,
              ) - g.startAngle
            ) *
            (Math.sign(normal.dot(camera.position.clone().sub(g.center))) || 1);
          if (g.rotationPlane && g.rotationVector) {
            api.setRay(e);
            const point = api.raycaster.ray.intersectPlane(
              g.rotationPlane,
              new THREE.Vector3(),
            );
            if (point) {
              const vector = point.sub(g.center).normalize();
              angle = Math.atan2(
                g.rotationNormal.dot(g.rotationVector.clone().cross(vector)),
                g.rotationVector.dot(vector),
              );
            }
          }
          angle = Math.atan2(Math.sin(angle), Math.cos(angle));
          const step = ((e.shiftKey ? 45 : 1) * Math.PI) / 180;
          angle = Math.round(angle / step) * step;
          change = new THREE.Matrix4().makeRotationAxis(normal, angle);
          g.angle = angle;
          const label = rotationAxis(g.kind).label;
          const degrees = Math.round((angle * 180) / Math.PI);
          feedback.textContent = `${label} ${degrees > 0 ? "+" : ""}${degrees}°`;
          feedback.style.borderColor = rotationAxis(g.kind).color;
        } else {
          api.setRay(e);
          const point = api.raycaster.ray.intersectPlane(
            g.dragPlane,
            new THREE.Vector3(),
          );
          if (!point || !g.dragStart) return;
          const delta = point.sub(g.dragStart),
            scale = new THREE.Vector3(1, 1, 1),
            center = g.box.getCenter(new THREE.Vector3());
          pivot.copy(center);
          for (const axis of g.scaleAxes) {
            const i = ["x", "y", "z"].indexOf(axis),
              sign = g.at[i] || 1;
            const edge = sign > 0 ? g.box.max[axis] : g.box.min[axis];
            pivot[axis] = e.altKey
              ? center[axis]
              : sign > 0
                ? g.box.min[axis]
                : g.box.max[axis];
            const span = edge - pivot[axis];
            const movement = Math.round(delta[axis] / snap) * snap;
            scale[axis] = Math.max(0.001, (span + movement) / span);
          }
          if (!e.altKey) {
            pivot.y = g.box.min.y;
          }
          if (e.shiftKey) {
            const factors = g.scaleAxes.map((axis) => scale[axis]);
            const k = factors.reduce(
              (a, b) => (Math.abs(b - 1) > Math.abs(a - 1) ? b : a),
              1,
            );
            scale.set(k, k, k);
          }
          change = new THREE.Matrix4().makeScale(...scale);
          const size = g.box.getSize(new THREE.Vector3()).multiply(scale);
          feedback.textContent = g.scaleAxes
            .map((axis) => `${size[axis].toFixed(5)} mm`)
            .join(" × ");
        }
        mat
          .makeTranslation(...pivot)
          .multiply(change)
          .multiply(
            new THREE.Matrix4().makeTranslation(...pivot.clone().negate()),
          );
      }
      feedback.hidden = false;
      feedback.style.left = `${e.clientX - canvas.getBoundingClientRect().left + 18}px`;
      feedback.style.top = `${e.clientY - canvas.getBoundingClientRect().top + 18}px`;
      g.items.forEach(
        (x, i) =>
          (x.f.matrix = new THREE.Matrix4()
            .multiplyMatrices(mat, new THREE.Matrix4().fromArray(g.matrices[i]))
            .toArray()),
      );
      api.rebuild();
    },
    true,
  );
  canvas.addEventListener(
    "pointerup",
    (e) => {
      if (!gesture) return;
      e.stopImmediatePropagation();
      const moved = gesture.moved;
      gesture = null;
      feedback.hidden = true;
      protractor.hidden = true;
      controls.enabled = true;
      if (canvas.hasPointerCapture(e.pointerId))
        canvas.releasePointerCapture(e.pointerId);
      if (moved) finish();
    },
    true,
  );
  canvas.addEventListener(
    "pointercancel",
    () => {
      if (!gesture) return;
      gesture.items.forEach((x, i) => (x.f.matrix = gesture.matrices[i]));
      gesture = null;
      feedback.hidden = true;
      protractor.hidden = true;
      controls.enabled = true;
      api.rebuild();
    },
    true,
  );
  const handles = $("#shape-handles");
  const handleDefs = [
    {
      id: "scale",
      title: "Resize width and depth",
      axes: ["x", "z"],
      at: [1, -1, 1],
      style: "corner",
    },
    {
      id: "scale-nw",
      title: "Resize width and depth",
      axes: ["x", "z"],
      at: [-1, -1, -1],
      style: "corner",
    },
    {
      id: "scale-ne",
      title: "Resize width and depth",
      axes: ["x", "z"],
      at: [1, -1, -1],
      style: "corner",
    },
    {
      id: "scale-sw",
      title: "Resize width and depth",
      axes: ["x", "z"],
      at: [-1, -1, 1],
      style: "corner",
    },
    {
      id: "scale-base",
      title: "Resize width",
      axes: ["x"],
      at: [1, -1, 0],
      style: "edge",
    },
    {
      id: "scale-west",
      title: "Resize width",
      axes: ["x"],
      at: [-1, -1, 0],
      style: "edge",
    },
    {
      id: "scale-depth",
      title: "Resize depth",
      axes: ["z"],
      at: [0, -1, 1],
      style: "edge",
    },
    {
      id: "scale-back",
      title: "Resize depth",
      axes: ["z"],
      at: [0, -1, -1],
      style: "edge",
    },
    {
      id: "scale-height",
      title: "Resize height",
      axes: ["y"],
      at: [0, 1, 0],
      style: "height",
    },
    { id: "lift", title: "Lift shape", at: [0, 1, 0], style: "lift" },
    { id: "rotate", title: "Rotate on workplane", style: "rotation" },
    { id: "rotate-x", title: "Rotate around X", style: "rotation" },
    { id: "rotate-z", title: "Rotate around Y", style: "rotation" },
  ];
  let hoveredRotation = null;
  const miniArrow = (axis) =>
    `<svg viewBox="0 0 32 32" aria-hidden="true"><defs><marker id="mini-turn-${axis}" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L8 4L0 8Z" fill="currentColor"/></marker></defs><path class="handle-turn-path" fill="none" stroke="currentColor" stroke-width="2" marker-end="url(#mini-turn-${axis})"/></svg><span class="rotation-axis-badge">${rotationAxis(axis).label}</span>`;
  handles.innerHTML =
    '<svg class="selection-guides"><polygon class="selection-footprint"/><line class="height-guide"/></svg>' +
    handleDefs
      .map(
        (d) =>
          `<button class="shape-handle ${d.style}" data-handle="${d.id}" title="${d.style === "rotation" ? `${rotationAxis(d.id).label} axis: ${rotationAxis(d.id).action}. Arrow shows positive rotation; drag either way.` : d.title}" aria-label="${d.title}">${d.style === "rotation" ? miniArrow(rotationAxis(d.id).axis) : ""}</button>`,
      )
      .join("") +
    '<svg class="orbit-arcs" aria-label="Rotation direction guides">' +
    ROTATION_AXES.map(
      ({ axis, label, color, action }) =>
        `<defs><marker id="turn-arrow-${axis}" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L8 4L0 8Z" fill="${color}"/></marker></defs><g class="rotation-guide" data-guide-axis="${axis}" style="--axis-color:${color}"><path class="rotation-axis-line"/><path class="orbit-hit" data-rotation-axis="${axis}"/><path class="orbit-arc axis-${axis}" data-rotation-axis="${axis}" tabindex="0" role="button" aria-label="${label} axis: ${action}; arrow shows positive rotation" marker-end="url(#turn-arrow-${axis})"><title>${label} axis · ${action} · arrow is positive rotation</title></path><text class="rotation-guide-label">${label} · + direction</text></g>`,
    ).join("") +
    '<path class="rotation-sweep"/>' +
    '</svg><svg class="rotation-protractor" hidden viewBox="0 0 180 180"><circle cx="90" cy="90" r="78"/>' +
    Array.from(
      { length: 72 },
      (_, i) =>
        `<line x1="90" y1="${i % 9 === 0 ? 5 : 10}" x2="90" y2="${i % 9 === 0 ? 21 : 15}" transform="rotate(${i * 5} 90 90)"/>`,
    ).join("") +
    '</svg><output class="handle-feedback" hidden></output>';
  const feedback = handles.querySelector(".handle-feedback"),
    protractor = handles.querySelector(".rotation-protractor");
  const hoverRotation = (e) => {
    const target = e.target.closest("[data-handle], [data-rotation-axis]");
    const axis =
      target &&
      (rotationAxis(target.dataset.handle) ||
        rotationAxis(target.dataset.rotationAxis));
    if (axis) {
      hoveredRotation = axis.axis;
      positionHandles(false);
    }
  };
  handles.addEventListener("pointerover", hoverRotation);
  handles.addEventListener("focusin", hoverRotation);
  for (const type of ["pointerout", "focusout"])
    handles.addEventListener(type, (e) => {
      if (
        !e.target
          .closest("[data-handle], [data-rotation-axis]")
          ?.contains(e.relatedTarget)
      ) {
        hoveredRotation = null;
        positionHandles(false);
      }
    });
  handles.addEventListener("pointerdown", (e) => {
    const arc = e.target.closest("[data-rotation-axis]"),
      button = e.target.closest("[data-handle]");
    if (arc || button) {
      e.stopPropagation();
      const kind = arc
        ? arc.dataset.rotationAxis === "y"
          ? "rotate"
          : `rotate-${arc.dataset.rotationAxis}`
        : button.dataset.handle;
      startGesture(e, kind);
      if (kind.startsWith("rotate")) {
        protractor.hidden = false;
        const point = gesture?.screenCenter;
        if (point) {
          const rect = canvas.getBoundingClientRect();
          protractor.style.left = `${point.x - rect.left}px`;
          protractor.style.top = `${point.y - rect.top}px`;
        }
      }
    }
  });
  handles.addEventListener("keydown", (e) => {
    const control = e.target.closest("[data-handle], [data-rotation-axis]"),
      axis =
        control &&
        (rotationAxis(control.dataset.handle) ||
          rotationAxis(control.dataset.rotationAxis));
    if (!axis || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const items = requireItems();
    if (!items) return;
    const center =
      pivotTool.getState()?.center ||
      boxOf(items).getCenter(new THREE.Vector3());
    const amount =
        ((e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 45 : 1) * Math.PI) /
        180,
      normal = new THREE.Vector3();
    normal[axis.axis] = 1;
    transform(
      items,
      new THREE.Matrix4()
        .makeTranslation(...center)
        .multiply(new THREE.Matrix4().makeRotationAxis(normal, amount))
        .multiply(
          new THREE.Matrix4().makeTranslation(...center.clone().negate()),
        ),
    );
    finish();
    hoveredRotation = axis.axis;
    api.flash(
      `${axis.label} ${amount > 0 ? "+" : ""}${Math.round((amount * 180) / Math.PI)}° · arrow shows positive rotation`,
    );
  });
  let editingProperties = false;
  const inspector = createInspector($("#shape-inspector"), {
    readonlySize: () => trailingTool?.active,
    property: (action) => shortcuts.property(action),
    editFeature: api.editFeature
      ? (id) => {
          cancelWorkspaceTools();
          api.editFeature(id);
        }
      : null,
  });
  function cancelWorkspaceTools() {
    placement.cancel();
    objectTools.cancel();
    alignTool.cancel();
    pivotTool.cancelPicking();
    cruiseTool.cancel();
    shortcuts.cancel();
    pickingPlane = false;
    $("#workplane-tool").classList.remove("active");
  }
  document.addEventListener(
    "click",
    (event) => {
      if (event.target.closest(".modeling-actions button, #tl-items .tl-chip"))
        cancelWorkspaceTools();
    },
    true,
  );
  function update() {
    const items = selected(),
      panel = $("#shape-inspector");
    panel.hidden = !items.length || api.getMode() !== "idle";
    outline.visible = false;
    handles.hidden = !items.length;
    const available = [...api.getMeshes().values()].filter(
      (m) => m.visible,
    ).length;
    for (const [id, enabled] of [
      ["group-shapes", available > 1],
      ["ungroup-shapes", api.getDoc().features.some((f) => f.children)],
      ["align-shapes", available > 1],
      ["align-xy", available > 1],
      ["stack-shapes", available > 1],
      ["slice-shape", available > 0],
      ["duplicate-shapes", available > 0],
      ["delete-shapes", available > 0],
    ])
      $("#" + id).disabled = !enabled;
    if (!items.length) return;
    const box = boxOf(items);
    outline.box.copy(box);
    positionHandles(false);
    if (gesture || editingProperties) return;
    const size = box.getSize(new THREE.Vector3());
    const originals = items.map(({ f }) => ({
      f,
      matrix: f.matrix ? f.matrix.slice() : new THREE.Matrix4().toArray(),
    }));
    function change(apply, commit) {
      editingProperties = true;
      apply();
      api.rebuild();
      if (commit) {
        editingProperties = false;
        finish();
      }
    }
    inspector.render(items, size, {
      color: (value, commit) =>
        change(() => items.forEach(({ f }) => (f.color = value)), commit),
      parameter: (key, value, commit) =>
        change(() => {
          const f = items[0].f;
          f.params = { ...f.params, [key]: value };
        }, commit),
      resize: (axis, value, commit) =>
        trailingTool?.active
          ? api.flash("Finish Trailing group move before resizing the group.")
          : change(() => {
              const scale = new THREE.Vector3(1, 1, 1);
              scale[axis] = value / size[axis];
              const center = box.getCenter(new THREE.Vector3());
              center.y = box.min.y;
              const delta = new THREE.Matrix4()
                .makeTranslation(...center)
                .multiply(new THREE.Matrix4().makeScale(...scale))
                .multiply(
                  new THREE.Matrix4().makeTranslation(
                    ...center.clone().negate(),
                  ),
                );
              for (const { f, matrix } of originals)
                f.matrix = delta
                  .clone()
                  .multiply(new THREE.Matrix4().fromArray(matrix))
                  .toArray();
            }, commit),
    });
  }

  function projectPoint(point) {
    const p = point.clone().project(camera),
      rect = canvas.getBoundingClientRect();
    return {
      x: rect.left + ((p.x + 1) * rect.width) / 2,
      y: rect.top + ((1 - p.y) * rect.height) / 2,
      z: p.z,
    };
  }
  const handleRay = new THREE.Raycaster();
  function positionHandles(schedule = true) {
    camera.updateMatrixWorld();
    if (api.getMode() !== "idle" || alignTool.active || cruiseTool.active) {
      handles.hidden = true;
      if (schedule) requestAnimationFrame(() => positionHandles());
      return;
    }
    const items = selected(),
      rect = canvas.getBoundingClientRect();
    if (
      items.length &&
      !items.some((x) => x.f.locked) &&
      api.getMode() === "idle"
    ) {
      handles.hidden = false;
      const box = boxOf(items),
        center = box.getCenter(new THREE.Vector3()),
        screenCenter = projectPoint(center),
        orbit = pivotTool.getState();
      const base = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ].map(([x, z]) =>
        projectPoint(
          new THREE.Vector3(
            x < 0 ? box.min.x : box.max.x,
            box.min.y,
            z < 0 ? box.min.z : box.max.z,
          ),
        ),
      );
      handles
        .querySelector(".selection-footprint")
        .setAttribute(
          "points",
          base.map((p) => `${p.x - rect.left},${p.y - rect.top}`).join(" "),
        );
      const top = projectPoint(
          new THREE.Vector3(center.x, box.max.y, center.z),
        ),
        bottom = projectPoint(new THREE.Vector3(center.x, box.min.y, center.z)),
        line = handles.querySelector(".height-guide");
      for (const [k, v] of Object.entries({
        x1: bottom.x - rect.left,
        y1: bottom.y - rect.top,
        x2: top.x - rect.left,
        y2: top.y - rect.top - 36,
      }))
        line.setAttribute(k, v);
      for (const def of handleDefs) {
        let p,
          occluded = false;
        if (def.style === "rotation") {
          const axis = rotationAxis(def.id);
          const control = handles.querySelector(`[data-handle="${def.id}"]`);
          control.style.color = axis.color;
          control
            .querySelector(".handle-turn-path")
            .setAttribute("d", miniRotationPath(axis.axis, camera));
          const point =
            def.id === "rotate"
              ? new THREE.Vector3(center.x, box.min.y, box.max.z)
              : def.id === "rotate-x"
                ? new THREE.Vector3(box.max.x, center.y, center.z)
                : new THREE.Vector3(center.x, center.y, box.max.z);
          p = projectPoint(point);
          const d = new THREE.Vector2(
            p.x - screenCenter.x,
            p.y - screenCenter.y,
          ).normalize();
          p.x += d.x * 24;
          p.y += d.y * 24;
        } else {
          const world = new THREE.Vector3(
            ...def.at.map((sign, i) =>
              sign < 0
                ? box.min.getComponent(i)
                : sign > 0
                  ? box.max.getComponent(i)
                  : center.getComponent(i),
            ),
          );
          p = projectPoint(world);
          if (def.style === "edge" || def.style === "corner") {
            const direction = world.clone().sub(camera.position),
              distance = direction.length();
            handleRay.set(camera.position, direction.normalize());
            const hit = handleRay.intersectObjects(
              items.map((x) => x.m),
              false,
            )[0];
            occluded = !!hit && hit.distance < distance - 0.01;
          }
        }
        if (def.id === "lift") p.y -= 38;
        const el = handles.querySelector(`[data-handle="${def.id}"]`);
        el.style.left = `${p.x - rect.left}px`;
        el.style.top = `${p.y - rect.top}px`;
        el.hidden = p.z > 1 || !!orbit || occluded;
      }
      const arcs = handles.querySelector(".orbit-arcs");
      const rotating = gesture?.kind.startsWith("rotate")
        ? rotationAxis(gesture.kind).axis
        : null;
      const activeAxis = rotating || hoveredRotation;
      arcs.hidden = !(orbit || activeAxis);
      const guideCenter = gesture?.center || orbit?.center || center;
      const guideBox = gesture?.box || orbit?.box || box;
      const radius = Math.max(
        guideBox.getSize(new THREE.Vector3()).length() * 0.62,
        12,
      );
      const local = (p) => {
        const q = projectPoint(p);
        return { x: q.x - rect.left, y: q.y - rect.top };
      };
      for (const { axis } of ROTATION_AXES) {
        const group = arcs.querySelector(`[data-guide-axis="${axis}"]`);
        group.style.display = orbit || activeAxis === axis ? "" : "none";
        group.classList.toggle("highlighted", activeAxis === axis);
        const points = rotationArc(axis, guideCenter, radius).map(local);
        group
          .querySelectorAll("path[data-rotation-axis]")
          .forEach((path) => path.setAttribute("d", svgPath(points)));
        const normal = new THREE.Vector3();
        normal[axis] = 1;
        group
          .querySelector(".rotation-axis-line")
          .setAttribute(
            "d",
            svgPath([
              local(
                guideCenter.clone().addScaledVector(normal, -radius * 0.85),
              ),
              local(guideCenter.clone().addScaledVector(normal, radius * 0.85)),
            ]),
          );
        const label = group.querySelector("text"),
          point = points[points.length - 1];
        label.setAttribute("x", point.x + 12);
        label.setAttribute("y", point.y - 10);
      }
      const sweep = arcs.querySelector(".rotation-sweep");
      sweep.style.display =
        rotating && gesture.rotationVector && gesture.angle ? "" : "none";
      if (rotating && gesture.rotationVector && gesture.angle) {
        const points = Array.from({ length: 49 }, (_, i) =>
          local(
            gesture.rotationVector
              .clone()
              .applyAxisAngle(gesture.rotationNormal, (gesture.angle * i) / 48)
              .multiplyScalar(radius)
              .add(guideCenter),
          ),
        );
        sweep.setAttribute("d", svgPath(points));
        sweep.style.stroke = rotationAxis(rotating).color;
        sweep.setAttribute("marker-end", `url(#turn-arrow-${rotating})`);
      }
    } else handles.hidden = true;
    if (schedule) requestAnimationFrame(() => positionHandles());
  }
  let inspectorSelection = "";
  window.addEventListener("tiara-selection", () => {
    const key = api.ids().join(",");
    if (key !== inspectorSelection) editingProperties = false;
    inspectorSelection = key;
    update();
  });
  window.addEventListener("tiara-mode", () => {
    editingProperties = false;
    update();
  });
  window.addEventListener("tiara-change", () => {
    update();
    const saved = api.getDoc().workplane || frameFromNormal([0, 1, 0]);
    if (JSON.stringify(saved) !== JSON.stringify(plane)) syncPlane(saved);
  });
  syncPlane(api.getDoc().workplane || frameFromNormal([0, 1, 0]));
  const objectTools = mountObjectTools({
    ...api,
    cancelOtherTools: () => {
      placement.cancel();
      pickingPlane = false;
      shortcuts.cancel();
      pivotTool.cancelPicking();
      alignTool.cancel();
      cruiseTool.cancel();
    },
  });
  const alignTool = mountAlign({
    ...api,
    getMeshes: referenceMeshes,
    previewMesh: (id) => api.getMeshes().get(id),
    transform,
    finish,
    prepare: () => {
      placement.cancel();
      objectTools.cancel();
      shortcuts.cancel();
      pivotTool.cancelPicking();
      pickingPlane = false;
      cruiseTool.cancel();
    },
  });
  const directUngroup = $("#ungroup-shapes").onclick;
  const directGroup = $("#group-shapes").onclick;
  for (const [id, name, count, firstLabel, secondLabel] of [
    [
      "group-shapes",
      "Group",
      2,
      "Click the first shape.",
      "Click the shape to group it with.",
    ],
    ["ungroup-shapes", "Ungroup", 1, "Click the group to ungroup."],
    [
      "align-xy",
      "Align XY",
      2,
      "Click the shape to move.",
      "Click the reference shape.",
    ],
    [
      "stack-shapes",
      "Bottom to top",
      2,
      "Click the shape to place on top.",
      "Click the supporting shape.",
    ],
    ["duplicate-shapes", "Duplicate", 1, "Click the shape to duplicate."],
    ["delete-shapes", "Delete", 1, "Click the shape to delete."],
  ]) {
    const button = $("#" + id),
      apply = button.onclick;
    button.onclick = () => {
      if (selected().length >= count) {
        objectTools.cancel();
        alignTool.cancel();
        cruiseTool.cancel();
        pivotTool.cancelPicking();
        shortcuts.cancel();
        placement.cancel();
        apply();
        return;
      }
      objectTools.begin({
        name,
        count,
        button,
        initialIds: selected().map((x) => x.f.id),
        firstLabel,
        secondLabel,
        complete: (ids) => {
          api.select(ids);
          apply();
        },
      });
    };
  }
  $("#align-shapes").onclick = () => {
    if (alignTool.active) {
      alignTool.cancel();
      return;
    }
    if (selected().length >= 2) {
      alignTool.open(api.ids());
      return;
    }
    objectTools.begin({
      initialIds: selected().map((x) => x.f.id),
      name: "Align",
      count: 2,
      button: $("#align-shapes"),
      firstLabel: "Click the first shape.",
      secondLabel:
        "Click the stationary reference shape. Then choose an alignment dot.",
      complete: (ids) => alignTool.open(ids, ids[1]),
    });
  };
  $("#slice-shape").onclick = () => {
    if (selected().length) {
      objectTools.cancel();
      alignTool.cancel();
      pivotTool.cancelPicking();
      shortcuts.cancel();
      cruiseTool.cancel();
      placement.cancel();
      const box = boxOf(selected());
      dialog(
        "Slice at height",
        `<label>Cut height on Y (mm)<input name="height" type="number" step="any" value="${(box.min.y + box.max.y) / 2}" required></label>`,
        (data) => sliceAtHeight(Number(data.get("height"))),
      );
      return;
    }
    objectTools.begin({
      name: "Slice at height",
      count: 1,
      button: $("#slice-shape"),
      firstLabel: "Set the cut height, then click the shape.",
      settings:
        '<label>Cut height on Y (mm)<input name="height" type="number" step="any" value="10" required></label>',
      complete: (ids, data) => {
        api.select(ids);
        sliceAtHeight(Number(data.get("height")));
      },
    });
  };
  const shortcuts = mountShortcuts({
    startCruise: () => cruiseTool.toggle(),
    startAlignSelection: () => {
      const ids = api.ids();
      if (ids.length >= 2) alignTool.open(ids);
      else $("#align-shapes").click();
    },
    directUngroup,
    directGroup,
    ...api,
    selected,
    getMeshes: referenceMeshes,
    boxOf,
    transform,
    editable,
    finish,
    remove,
    groupShapes,
    dialog,
    setPlane,
    cancelPlane: () => {
      placement.cancel();
      pickingPlane = false;
      pivotTool.cancelPicking();
      alignTool.cancel();
      cruiseTool.cancel();
    },
    getPlane: () => plane,
    getSnap: () => snap,
  });
  const pivotTool = mountPivot({
    ...api,
    objectTools,
    requireItems,
    transform,
    finish,
    dialog,
    getPlane: () => plane,
    cancelHelpers: () => {
      shortcuts.cancel();
      alignTool.cancel();
      cruiseTool.cancel();
      placement.cancel();
    },
    cancelPlane: () => {
      placement.cancel();
      pickingPlane = false;
      $("#workplane-tool").classList.remove("active");
    },
  });
  const cruiseTool = mountCruise({
    ...api,
    objectTools,
    editable,
    transform,
    finish,
    getPlane: () => plane,
    prepare: () => {
      placement.cancel();
      objectTools.cancel();
      alignTool.cancel();
      shortcuts.cancel();
      pivotTool.cancelPicking();
      pickingPlane = false;
    },
  });
  trailingTool = mountTrailingGroup({
    ...api,
    objectTools,
    geometry: (f) =>
      api.featureGeometry ? api.featureGeometry(f) : shapeGeometry(f),
    prepare: cancelWorkspaceTools,
    refresh: update,
  });
  decorateTools();
  mountEditorChrome();
  mountLibrary(api);
  update();
  positionHandles();
  Object.assign(window.tiara, {
    addShape,
    refreshHandles: () => {
      positionHandles(false);
      alignTool.refresh();
    },
    pickObject: objectTools.pick,
    selectShapes: (ids) => api.select(ids),
    shapeBounds: () =>
      [...api.getMeshes()].map(([id, m]) => ({
        id,
        min: m.geometry.boundingBox.min.toArray(),
        max: m.geometry.boundingBox.max.toArray(),
      })),
  });
}
