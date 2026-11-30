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
    doc.features.map((f) => [f.id, new T.Mesh(shapeGeometry(f))]),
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
document.querySelector("#object-tool-panel [name=height]").value = "8";
window.tiara.pickObject(a.id);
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
assert.equal(document.querySelectorAll(".shape-card").length, 8);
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
