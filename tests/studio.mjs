import { JSDOM } from "jsdom";
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";
const dom = new JSDOM(await readFile("public/index.html", "utf8"), {
    url: "http://localhost/",
  }),
  window = dom.window,
  document = window.document;
window.HTMLCanvasElement.prototype.getContext = () => null;
window.HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
window.HTMLDialogElement.prototype.close = function () {
  this.open = false;
};
const root = resolve("public"),
  cache = new Map(),
  timers = [];
const context = vm.createContext({
  console,
  DOMParser: window.DOMParser,
  window,
  document,
  localStorage: window.localStorage,
  Event: window.Event,
  FormData: window.FormData,
  crypto: globalThis.crypto,
  requestAnimationFrame: () => {},
  setTimeout: (fn) => {
    timers.push(fn);
    return timers.length;
  },
  clearTimeout: () => {},
  fetch: () => new Promise(() => {}),
  confirm: () => true,
  Float32Array,
  Float64Array,
  Uint8Array,
  Uint16Array,
  Uint32Array,
  Int32Array,
  ArrayBuffer,
  SharedArrayBuffer,
  Map,
  Set,
  Math,
  performance,
  structuredClone,
});
const aliases = {
  three: root + "/vendor/three.module.js",
  "three-bvh-csg": root + "/vendor/three-bvh-csg.js",
  "three-mesh-bvh": root + "/vendor/three-mesh-bvh.js",
};
function getModule(path) {
  if (!cache.has(path))
    cache.set(
      path,
      readFile(path, "utf8").then(
        (source) =>
          new vm.SourceTextModule(source, { context, identifier: path }),
      ),
    );
  return cache.get(path);
}
function link(name, parent) {
  return typeof aliases[name] === "object"
    ? aliases[name]
    : getModule(
        aliases[name] ||
          (name.startsWith("/")
            ? root + name
            : resolve(dirname(parent.identifier), name)),
      );
}
const mod = await getModule(root + "/js/studio.js");
await mod.link(link);
await mod.evaluate();
const { mountStudio, shapeGeometry } = mod.namespace,
  T = (await cache.get(aliases.three)).namespace;
let doc = { nextId: 1, sketches: [], features: [], timeline: [] },
  ids = [],
  meshes = new Map(),
  message = "",
  commits = 0;
const canvas = document.querySelector("#view");
canvas.setPointerCapture = () => {};
canvas.hasPointerCapture = () => false;
canvas.getBoundingClientRect = () => ({
  left: 0,
  top: 0,
  width: 1000,
  height: 700,
});
window.tiara = {};
const api = {
  scene: new T.Scene(),
  camera: new T.PerspectiveCamera(),
  canvas,
  controls: { target: new T.Vector3(), enabled: true, mouseButtons: {} },
  ground: new T.GridHelper(),
  raycaster: new T.Raycaster(),
  getDoc: () => doc,
  getMeshes: () => meshes,
  getMode: () => "idle",
  ids: () => ids,
  newId: () => doc.nextId++,
  select: (next) => {
    ids = next;
    window.dispatchEvent(new window.Event("tiara-selection"));
  },
  flash: (s) => (message = s),
  setRay: (e) => {
    api.raycaster.setFromCamera(
      new T.Vector2(e.clientX / 500 - 1, 1 - e.clientY / 350),
      api.camera,
    );
  },
  setView: () => {},
  thumbnail: () => canvas,
  serialize: () => doc,
  load: (d) => {
    doc = structuredClone(d);
    ids = [];
    rebuild();
  },
  newDocument: () => {
    doc = { nextId: 1, sketches: [], features: [], timeline: [] };
    ids = [];
    rebuild();
  },
  commit: () => {
    commits++;
    rebuild();
  },
  rebuild,
};
function rebuild() {
  meshes = new Map(
    doc.features.map((f) => {
      const m = new T.Mesh(shapeGeometry(f));
      m.userData.featureId = f.id;
      return [f.id, m];
    }),
  );
  window.dispatchEvent(new window.Event("tiara-change"));
}
api.camera.aspect = 1000 / 700;
api.camera.position.set(80, 70, 100);
api.camera.lookAt(0, 10, 0);
api.camera.updateProjectionMatrix();
api.camera.updateMatrixWorld();
mountStudio(api);
function screen(x, y, z) {
  const p = new T.Vector3(x, y, z).project(api.camera);
  return [(p.x + 1) * 500, (1 - p.y) * 350];
}
function tool(id, picks) {
  click(id);
  picks.forEach(window.tiara.pickObject);
}
const click = (id) => document.getElementById(id).click(),
  add = (name) => {
    window.tiara.addShape(name);
    return doc.features.at(-1);
  },
  bounds = (id) => meshes.get(id).geometry.boundingBox;
click("create-design");
const a = add("Box"),
  b = add("Cylinder");
assert.equal(doc.features.length, 2);
api.select([a.id, b.id]);
tool("stack-shapes", [a.id, b.id]);
assert.equal(bounds(a.id).min.y, bounds(b.id).max.y);
console.log("PASS bottom to top: first shape rests on second");
// Offset a shape and ensure XY alignment preserves its elevation.
a.matrix = new T.Matrix4().makeTranslation(35, 40, 21).toArray();
rebuild();
api.select([a.id, b.id]);
tool("align-xy", [a.id, b.id]);
assert.equal(bounds(a.id).getCenter(new T.Vector3()).x, 0);
assert.equal(bounds(a.id).getCenter(new T.Vector3()).z, 0);
assert.equal(bounds(a.id).min.y, 40);
console.log("PASS XY alignment preserves height");
a.matrix = new T.Matrix4().makeTranslation(0, 0, 0).toArray();
b.matrix = new T.Matrix4().makeTranslation(10, 0, 0).toArray();
rebuild();
api.select([a.id, b.id]);
tool("group-shapes", [a.id, b.id]);
assert.equal(doc.features.length, 1);
assert.equal(doc.features[0].children.length, 2);
assert.ok(meshes.values().next().value.geometry.attributes.position.count > 0);
tool("ungroup-shapes", ids.slice());
assert.equal(doc.features.length, 2);
console.log("PASS boolean grouping and ungrouping");
api.select([a.id]);
click("slice-shape");
document.querySelector("#tool-dialog [name=height]").value = "8";
document
  .querySelector("#tool-dialog form")
  .dispatchEvent(
    new window.Event("submit", { bubbles: true, cancelable: true }),
  );
assert.equal(doc.features.find((x) => x.id === a.id).type, "solid");
assert.ok(Math.abs(bounds(a.id).max.y - 8) < 0.001);
const g = meshes.get(a.id).geometry,
  p = g.attributes.position,
  n = g.attributes.normal;
let cap = 0;
for (let i = 0; i < p.count; i++)
  if (Math.abs(p.getY(i) - 8) < 1e-5 && n.getY(i) > 0.99) cap++;
assert.ok(cap >= 3, "slice has an upward-facing flat cap");
console.log("PASS slicing produces a capped flat top");
function pointer(target, type, x, y) {
  target.dispatchEvent(
    new window.MouseEvent(type, {
      clientX: x,
      clientY: y,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
      bubbles: true,
      cancelable: true,
    }),
  );
}
function dragHandle(kind, unused, dy) {
  const box = bounds(a.id),
    c = box.getCenter(new T.Vector3());
  let start, end;
  if (kind === "rotate") {
    start = screen(c.x + 20, c.y, c.z);
    end = screen(c.x, c.y, c.z - 20);
  } else {
    const p = c.clone();
    p.y = box.max.y;
    start = screen(...p);
    p.y += kind === "lift" ? 10 : box.max.y - box.min.y;
    end = screen(...p);
  }
  pointer(
    document.querySelector(`[data-handle="${kind}"]`),
    "pointerdown",
    ...start,
  );
  pointer(canvas, "pointermove", ...end);
  pointer(canvas, "pointerup", ...end);
}
api.select([a.id]);
dragHandle("scale-height", 0, -120);
assert.ok(Math.abs(bounds(a.id).max.y - 16) < 0.01);
assert.ok(Math.abs(bounds(a.id).min.y) < 0.01);
console.log("PASS on-shape height drag keeps the base on the workplane");
const resizeBox = bounds(a.id).clone(),
  resizeCenter = resizeBox.getCenter(new T.Vector3());
let from = screen(resizeBox.min.x, resizeBox.min.y, resizeCenter.z),
  to = screen(resizeBox.min.x - 5, resizeBox.min.y, resizeCenter.z);
pointer(
  document.querySelector('[data-handle="scale-west"]'),
  "pointerdown",
  ...from,
);
pointer(canvas, "pointermove", ...to);
pointer(canvas, "pointerup", ...to);
assert.ok(Math.abs(bounds(a.id).min.x - resizeBox.min.x + 5) < 0.01);
assert.ok(Math.abs(bounds(a.id).max.x - resizeBox.max.x) < 0.01);
assert.ok(Math.abs(bounds(a.id).max.z - resizeBox.max.z) < 0.01);
assert.equal(document.querySelectorAll(".shape-handle.corner").length, 4);
assert.equal(document.querySelectorAll(".shape-handle.edge").length, 4);
assert.equal(document.querySelector('[data-handle="lift"]').textContent, "");
console.log(
  "PASS black edge handles resize a single axis from the opposite edge; four white corner handles and lift cone have no icon-button labels",
);

let input = document.querySelector('[data-size="x"]');
input.value = "36";
input.dispatchEvent(new window.Event("change"));
assert.ok(Math.abs(bounds(a.id).max.x - bounds(a.id).min.x - 36) < 0.01);
dragHandle("rotate", 270, 0);
assert.ok(Math.abs(bounds(a.id).max.z - bounds(a.id).min.z - 36) < 0.01);
console.log("PASS numeric sizing and on-shape 90 degree rotation");
dragHandle("lift", 0, -50);
assert.ok(Math.abs(bounds(a.id).min.y - 10) < 0.01);
console.log("PASS on-shape lift handle");
const oldTop = bounds(a.id).max.y;
click("workplane-tool");
pointer(canvas, "pointerdown", ...screen(0, oldTop, 0));
assert.ok(Math.abs(doc.workplane.o[1] - oldTop) < 0.01);
const placed = add("Box");
assert.ok(Math.abs(bounds(placed.id).min.y - oldTop) < 0.01);
tool("delete-shapes", ids.slice());
click("reset-workplane");
assert.equal(doc.workplane.o[1], 0);
console.log("PASS face workplane placement, grounded shapes, and reset");
api.select([a.id]);
tool("duplicate-shapes", [a.id]);
assert.equal(doc.features.length, 3);
const duplicate = ids[0];
assert.notEqual(duplicate, a.id);
tool("delete-shapes", ids.slice());
assert.equal(doc.features.length, 2);
console.log("PASS duplicate and delete");
assert.equal(document.querySelector("#tree").hidden, true);
assert.equal(
  document.querySelectorAll(".shape-card").length,
  mod.namespace.SHAPES.length,
);
assert.equal(
  document.querySelectorAll("#shape-toolbar button:not(:has(svg))").length,
  0,
);
console.log("PASS palette, removed browser, SVG tool icons");
click("go-home");
assert.equal(document.querySelector("#home-page").hidden, false);
assert.ok(document.querySelector("[data-open]"));
click("create-design");
assert.equal(doc.features.length, 0);
[...document.querySelectorAll("[data-open]")]
  .find((b) => b.textContent.includes("2 shapes"))
  .click();
assert.equal(doc.features.length, 2);
console.log("PASS design library creates, saves, and reopens designs");
console.log(`PASS ${commits} editor commits without errors`);
click("create-design");
const first = add("Box"),
  reference = add("Box");
first.name = "Moving shape";
reference.name = "Reference shape";
reference.matrix = new T.Matrix4().makeTranslation(50, 40, 30).toArray();
rebuild();
api.select([]);
const unchanged = JSON.stringify(doc);
tool("align-shapes", [first.id, reference.id]);
assert.equal(
  JSON.stringify(doc),
  unchanged,
  "choosing objects must not immediately align",
);
assert.equal(document.querySelectorAll(".alignment-dot").length, 9);
assert.equal(document.querySelector("#alignment-panel").hidden, false);
assert.equal(document.querySelector("#alignment-panel select"), null);
window.tiara.refreshHandles();
assert.equal(document.querySelector("#shape-handles").hidden, true);
const dot = (axis, anchor) =>
  document.querySelector(
    `[data-align-axis="${axis}"][data-align-anchor="${anchor}"]`,
  );
const preview = api.scene.children.find((x) => x.name === "Alignment preview"),
  beforePreview = commits;
dot("x", "center").dispatchEvent(
  new window.MouseEvent("pointerover", { bubbles: true }),
);
assert.ok(preview.children.length > 0);
assert.equal(JSON.stringify(doc), unchanged);
assert.equal(commits, beforePreview);
dot("x", "center").dispatchEvent(
  new window.MouseEvent("pointerout", { bubbles: true }),
);
assert.equal(preview.children.length, 0);
console.log(
  "PASS Align reveals nine dots and hover previews without moving shapes or saving history",
);
const fixed = JSON.stringify(reference);
dot("x", "center").click();
assert.equal(bounds(first.id).getCenter(new T.Vector3()).x, 50);
assert.ok(Math.abs(bounds(first.id).min.y) < 1e-5);
assert.ok(Math.abs(bounds(first.id).getCenter(new T.Vector3()).z) < 1e-5);
assert.equal(JSON.stringify(reference), fixed);
assert.equal(document.querySelector("#alignment-panel").hidden, false);
assert.equal(dot("x", "center").getAttribute("aria-pressed"), "true");
console.log(
  "PASS a dot aligns only its axis and preserves the chosen reference",
);
const fixedFirst = JSON.stringify(first);
pointer(canvas, "pointerdown", ...screen(50, 20, 0));
assert.ok(
  document
    .querySelector(".align-reference")
    .textContent.startsWith("Moving shape stays fixed"),
);
dot("z", "max").click();
assert.equal(bounds(reference.id).max.z, bounds(first.id).max.z);
assert.equal(JSON.stringify(first), fixedFirst);
assert.equal(document.querySelector("#alignment-panel").hidden, false);
console.log(
  "PASS clicking a selected shape changes the stationary reference and permits another axis",
);
document.querySelector(".align-bounds").click();
dot("y", "center").click();
assert.equal(bounds(first.id).getCenter(new T.Vector3()).y, 30);
assert.equal(bounds(reference.id).getCenter(new T.Vector3()).y, 30);
assert.equal(doc.features.length, 2);
const alreadyAligned = commits;
dot("y", "center").click();
assert.equal(commits, alreadyAligned);
document.querySelector(".align-done").click();
assert.equal(document.querySelector("#alignment-controls").hidden, true);
console.log(
  "PASS selection-bounds alignment can move both shapes and aligned dots do not add redundant history",
);
for (const axis of ["x", "y", "z"])
  for (const anchor of ["min", "center", "max"]) {
    first.matrix = new T.Matrix4()
      .makeTranslation(-30, 10, -40)
      .multiply(new T.Matrix4().makeScale(1, 2, 1))
      .toArray();
    reference.matrix = new T.Matrix4()
      .makeTranslation(30, 50, 20)
      .multiply(new T.Matrix4().makeScale(2, 1, 3))
      .toArray();
    rebuild();
    const before = new Map(
        [first, reference].map((f) => [f.id, bounds(f.id).clone()]),
      ),
      all = before.get(first.id).clone().union(before.get(reference.id)),
      target =
        anchor === "center"
          ? all.getCenter(new T.Vector3())[axis]
          : all[anchor][axis];
    api.select([first.id, reference.id]);
    document.body.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key: "l",
        bubbles: true,
        cancelable: true,
      }),
    );
    assert.equal(document.querySelector("#alignment-controls").hidden, false);
    dot(axis, anchor).click();
    for (const f of [first, reference]) {
      const b = bounds(f.id),
        actual =
          anchor === "center"
            ? b.getCenter(new T.Vector3())[axis]
            : b[anchor][axis];
      assert.ok(Math.abs(actual - target) < 1e-5);
      for (const other of ["x", "y", "z"].filter((x) => x !== axis))
        assert.equal(b.min[other], before.get(f.id).min[other]);
    }
    document.querySelector(".align-done").click();
  }
console.log(
  "PASS all nine edge/center dots and L shortcut use selection bounds without altering unrelated axes",
);
click("create-design");
const emptyBeforeGhost = JSON.stringify(doc),
  commitsBeforeGhost = commits;
document.querySelector('[data-shape="Box"]').click();
let ghost = api.scene.children.find((x) => x.name === "Shape placement ghost");
assert.ok(ghost);
assert.equal(doc.features.length, 0);
assert.equal(commits, commitsBeforeGhost);
function hover(world) {
  const point = screen(...world);
  canvas.dispatchEvent(
    new window.MouseEvent("pointermove", {
      clientX: point[0],
      clientY: point[1],
      buttons: 0,
      bubbles: true,
    }),
  );
  return point;
}
hover([13.3, 0, -17.8]);
assert.equal(ghost.visible, true);
let ghostPosition = new T.Vector3().setFromMatrixPosition(ghost.matrix);
assert.ok(ghostPosition.distanceTo(new T.Vector3(13, 0, -18)) < 1e-5);
const placeAt = hover([-22.2, 0, 9.7]);
assert.equal(JSON.stringify(doc), emptyBeforeGhost);
assert.equal(commits, commitsBeforeGhost);
const ghostMatrix = ghost.matrix.toArray();
pointer(canvas, "pointerdown", ...placeAt);
pointer(canvas, "pointerup", ...placeAt);
assert.equal(doc.features.length, 1);
assert.equal(commits, commitsBeforeGhost + 1);
assert.deepEqual(Array.from(doc.features[0].matrix), Array.from(ghostMatrix));
assert.equal(
  api.scene.children.some((x) => x.name === "Shape placement ghost"),
  false,
);
console.log(
  "PASS palette click arms a freely moving, snapped ghost; only the placement click creates one shape and one undo step",
);
const cancelBefore = JSON.stringify(doc);
document.querySelector('[data-shape="Sphere"]').click();
ghost = api.scene.children.find((x) => x.name === "Shape placement ghost");
let disposed = 0;
ghost.children[0].geometry.addEventListener("dispose", () => disposed++);
hover([5, 0, 5]);
document.body.dispatchEvent(
  new window.KeyboardEvent("keydown", {
    key: "Escape",
    bubbles: true,
    cancelable: true,
  }),
);
assert.equal(JSON.stringify(doc), cancelBefore);
assert.equal(disposed, 1);
assert.equal(
  api.scene.children.some((x) => x.name === "Shape placement ghost"),
  false,
);
console.log(
  "PASS Escape cancels placement, frees ghost geometry, and leaves the design untouched",
);
document.querySelector('[data-shape="Box"]').click();
hover([7, 0, 9]);
canvas.dispatchEvent(new window.MouseEvent("pointerleave"));
ghost = api.scene.children.find((x) => x.name === "Shape placement ghost");
assert.equal(ghost.visible, false);
hover([8, 0, 10]);
assert.equal(ghost.visible, true);
document.querySelector('[data-shape="Cylinder"]').click();
assert.equal(
  api.scene.children.filter((x) => x.name === "Shape placement ghost").length,
  1,
);
assert.equal(JSON.stringify(doc), cancelBefore);
tool("delete-shapes", [doc.features[0].id]);
assert.equal(
  api.scene.children.some((x) => x.name === "Shape placement ghost"),
  false,
);
console.log(
  "PASS ghost hides outside the canvas, returns on movement, switches shapes, and cancels when another tool starts",
);
// Preview and placement share the same matrix on a vertical face workplane.
doc.workplane = { o: [30, 0, 0], u: [0, 0, -1], v: [0, 1, 0], n: [1, 0, 0] };
api.commit();
document.querySelector('[data-shape="Box"]').click();
const facePoint = hover([30, 15.3, -8.2]);
ghost = api.scene.children.find((x) => x.name === "Shape placement ghost");
assert.ok(
  new T.Vector3()
    .setFromMatrixPosition(ghost.matrix)
    .distanceTo(new T.Vector3(30, 15, -8)) < 1e-5,
);
pointer(canvas, "pointerdown", ...facePoint);
pointer(canvas, "pointerup", ...facePoint);
assert.ok(Math.abs(bounds(doc.features[0].id).min.x - 30) < 1e-5);
console.log(
  "PASS ghost and final shape stay grounded on the selected face workplane",
);
click("reset-workplane");
const dragStore = new Map(),
  transfer = {
    setData: (k, v) => dragStore.set(k, v),
    getData: (k) => dragStore.get(k) || "",
    effectAllowed: "",
    dropEffect: "",
  };
function dragEvent(target, type, world) {
  const e = new window.Event(type, { bubbles: true, cancelable: true }),
    point = screen(...world);
  Object.assign(e, {
    dataTransfer: transfer,
    clientX: point[0],
    clientY: point[1],
  });
  target.dispatchEvent(e);
  return e;
}
const beforeDrop = doc.features.length;
dragEvent(
  document.querySelector('[data-shape="Cone"]'),
  "dragstart",
  [0, 0, 0],
);
assert.equal(
  dragEvent(canvas, "dragover", [24, 0, -15]).defaultPrevented,
  true,
);
assert.equal(doc.features.length, beforeDrop);
dragEvent(canvas, "drop", [24, 0, -15]);
dragEvent(
  document.querySelector('[data-shape="Cone"]'),
  "dragend",
  [24, 0, -15],
);
assert.equal(doc.features.length, beforeDrop + 1);
assert.equal(doc.features.at(-1).shape, "Cone");
assert.equal(
  api.scene.children.some((x) => x.name === "Shape placement ghost"),
  false,
);
console.log(
  "PASS drag-and-drop keeps a live ghost and creates exactly one shape on drop",
);

// Selection-first tools must use every selected object without asking for it again.
click("create-design");
const selectionSet = [add("Box"), add("Cylinder"), add("Sphere")];
api.select(selectionSet.map((f) => f.id));
const beforeGroup = commits;
click("group-shapes");
assert.equal(doc.features.length, 1);
assert.equal(doc.features[0].children.length, 3);
assert.equal(commits, beforeGroup + 1);
assert.equal(document.querySelector("#object-tool-panel").hidden, true);
click("ungroup-shapes");
assert.equal(doc.features.length, 3);
api.select(doc.features.map((f) => f.id));
click("duplicate-shapes");
assert.equal(doc.features.length, 6);
assert.equal(ids.length, 3);
click("delete-shapes");
assert.equal(doc.features.length, 3);
assert.equal(document.querySelector("#object-tool-panel").hidden, true);
console.log(
  "PASS select three shapes then Group, Ungroup, Duplicate, or Delete applies immediately to the selection",
);

api.select([doc.features[0].id]);
click("stack-shapes");
assert.equal(document.querySelector("#object-tool-panel").hidden, false);
assert.match(
  document.querySelector(".pick-instruction").textContent,
  /supporting/,
);
window.tiara.pickObject(doc.features[2].id);
assert.equal(document.querySelector("#object-tool-panel").hidden, true);
assert.equal(
  bounds(doc.features[0].id).min.y,
  bounds(doc.features[2].id).max.y,
);
api.select(doc.features.map((f) => f.id));
click("align-shapes");
assert.equal(document.querySelector("#alignment-controls").hidden, false);
assert.equal(document.querySelector("#object-tool-panel").hidden, true);
click("align-shapes");
click("pivot-tool");
assert.deepEqual(
  Array.from(ids),
  doc.features.slice(0, -1).map((f) => f.id),
);
window.tiara.refreshHandles();
assert.equal(document.querySelector(".orbit-arcs").hidden, false);
assert.equal(document.querySelector("#object-tool-panel").hidden, true);
click("pivot-tool");
console.log(
  "PASS one preselected source needs only its target; preselected Align and Pivot open their visual controls immediately",
);

for (const id of [
  "ruler-tool",
  "note-tool",
  "cruise-tool",
  "show-hidden",
  "keyboard-help",
]) {
  const button = document.getElementById(id);
  assert.ok(button.querySelector("svg"));
  assert.ok(button.querySelector("span").textContent.trim());
  assert.ok(button.closest('[aria-label="Helpers"]'));
}
click("workplane-settings-button");
assert.equal(document.querySelector("#workplane-settings").open, true);
assert.ok(document.querySelector("#workplane-settings #unit"));
assert.ok(document.querySelector("#workplane-settings #shape-snap"));
assert.match(
  document.querySelector('[data-nav="top"]').textContent,
  /Top view/,
);
assert.equal(document.querySelectorAll("#import-menu button").length, 2);
assert.equal(document.querySelectorAll("#export-menu button").length, 3);
console.log(
  "PASS helpers have icons and labels, file actions are organized, and units and snap share Workplane settings",
);

const toolbarStyle = document.createElement("style");
toolbarStyle.textContent = await readFile("public/studio.css", "utf8");
document.head.append(toolbarStyle);
const compactToolbar = document.querySelector("#shape-toolbar"),
  compactButton = document.querySelector("#pivot-tool");
assert.equal(window.getComputedStyle(compactToolbar).height, "48px");
assert.equal(window.getComputedStyle(compactToolbar).flexWrap, "nowrap");
assert.equal(window.getComputedStyle(compactButton).height, "36px");
assert.equal(window.getComputedStyle(compactButton).width, "36px");
assert.equal(
  window.getComputedStyle(compactButton.querySelector("span")).display,
  "none",
);
compactButton.dispatchEvent(
  new window.FocusEvent("focusin", { bubbles: true }),
);
const tooltip = document.querySelector("#tool-tooltip");
assert.equal(tooltip.hidden, false);
assert.match(tooltip.textContent, /Rotate around object/);
assert.equal(compactButton.getAttribute("aria-describedby"), tooltip.id);
compactButton.dispatchEvent(
  new window.FocusEvent("focusout", { bubbles: true }),
);
assert.equal(tooltip.hidden, true);
const fileMenu = document.querySelector("#export-menu");
fileMenu.open = true;
fileMenu.dispatchEvent(new window.Event("toggle"));
assert.equal(
  window.getComputedStyle(fileMenu.querySelector(".file-menu-items")).position,
  "fixed",
);
compactToolbar.dispatchEvent(new window.Event("scroll"));
assert.equal(fileMenu.open, false);
console.log(
  "PASS toolbar stays one 48px row with 36px controls, focus reveals tool names, and file menus escape the scroll area",
);
