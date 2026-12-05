import { JSDOM } from "jsdom";
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";
const dom = new JSDOM(await readFile("public/index.html", "utf8"), {
  url: "http://localhost/",
});
const { window } = dom,
  { document } = window;
const uncaughtErrors = [];
window.addEventListener("error", (event) => uncaughtErrors.push(event.error));
window.HTMLCanvasElement.prototype.releasePointerCapture = () => {};
window.HTMLCanvasElement.prototype.setPointerCapture = () => {};
window.HTMLCanvasElement.prototype.hasPointerCapture = () => false;
window.HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
window.HTMLDialogElement.prototype.close = function () {
  this.open = false;
};
const paint = new Proxy(
  {},
  {
    get: (target, key) =>
      key === "measureText" ? () => ({ width: 80 }) : () => {},
  },
);
for (const el of [
  document.querySelector("#viewport"),
  document.querySelector("#view"),
]) {
  Object.defineProperty(el, "clientWidth", { value: 1000 });
  Object.defineProperty(el, "clientHeight", { value: 700 });
}
window.HTMLCanvasElement.prototype.getContext = () => paint;
window.HTMLCanvasElement.prototype.toDataURL = () =>
  "data:image/png;base64,iVBORw0KGgo=";
window.HTMLCanvasElement.prototype.getBoundingClientRect = () => ({
  left: 0,
  top: 0,
  width: 1000,
  height: 700,
});
const context = vm.createContext({
  window,
  document,
  console,
  TextDecoder,
  TextEncoder,
  DOMParser: window.DOMParser,
  localStorage: window.localStorage,
  Event: window.Event,
  FormData: window.FormData,
  crypto: globalThis.crypto,
  performance,
  ResizeObserver: class {
    observe() {}
  },
  requestAnimationFrame: () => {},
  setTimeout: () => 0,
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
  structuredClone,
});
const root = resolve("public"),
  cache = new Map();
const original = new vm.SourceTextModule(
  await readFile(root + "/vendor/three.module.js", "utf8"),
  { context },
);
await original.link(() => {});
await original.evaluate();
class Renderer {
  constructor(options = {}) {
    this.domElement = options.canvas || document.createElement("canvas");
  }
  setPixelRatio() {}
  setSize() {}
  setClearColor() {}
  render() {}
  dispose() {}
}
const three = new vm.SyntheticModule(
  Object.keys(original.namespace),
  function () {
    for (const key of Object.keys(original.namespace))
      this.setExport(
        key,
        key === "WebGLRenderer" ? Renderer : original.namespace[key],
      );
  },
  { context },
);
const aliases = {
  three,
  orbit: root + "/vendor/OrbitControls.js",
  "three-bvh-csg": root + "/vendor/three-bvh-csg.js",
  "three-mesh-bvh": root + "/vendor/three-mesh-bvh.js",
};
function load(path) {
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
    : load(
        aliases[name] ||
          (name.startsWith("/")
            ? root + name
            : resolve(dirname(parent.identifier), name)),
      );
}
const app = await load(root + "/js/app.js");
await app.link(link);
await app.evaluate();
assert.ok(window.tiara);
document.querySelector("#create-design").click();
window.tiara.addShape("Box");
window.tiara.addShape("Cylinder");
assert.equal(window.tiara.stats().bodies, 2);
assert.equal(Object.keys(window.tiara.stats().errors).length, 0);
const [a, b] = window.tiara.doc.features;
window.tiara.selectShapes([a.id, b.id]);
document.querySelector("#stack-shapes").click();
window.tiara.pickObject(a.id);
window.tiara.pickObject(b.id);
assert.equal(window.tiara.shapeBounds()[0].min[1], 20);
window.dispatchEvent(
  new window.KeyboardEvent("keydown", { key: "z", ctrlKey: true }),
);
assert.ok(Math.abs(window.tiara.shapeBounds()[0].min[1]) < 1e-6);
window.dispatchEvent(
  new window.KeyboardEvent("keydown", {
    key: "z",
    ctrlKey: true,
    shiftKey: true,
  }),
);
assert.equal(window.tiara.shapeBounds()[0].min[1], 20);
assert.equal(
  document.querySelector("#go-home img").getAttribute("alt"),
  "TiaraCAD cat logo",
);
assert.equal(
  document.querySelector("#main").querySelector("#tree").hidden,
  true,
);
assert.ok(window.tiara.step().includes("ISO-10303-21"));
console.log(
  "PASS full app startup, shape creation, stacking, undo/redo, STEP export, and cat logo",
);
const key = (value, options = {}) =>
  document.body.dispatchEvent(
    new window.KeyboardEvent("keydown", {
      key: value,
      bubbles: true,
      cancelable: true,
      ...options,
    }),
  );
const press = (value, shift = false) =>
  key(value, { ctrlKey: true, shiftKey: shift });
const select = (ids) => window.tiara.selectShapes(ids);
document.querySelector("#create-design").click();
window.tiara.addShape("Box");
window.tiara.addShape("Box");
window.tiara.doc.features.at(-1).matrix = new original.namespace.Matrix4()
  .makeScale(0.5, 1, 0.5)
  .toArray();
window.tiara.load(JSON.stringify(window.tiara.doc));
let [box, cylinder] = window.tiara.doc.features;
select([cylinder.id]);
key("h");
assert.equal(cylinder.hole, true);
press("a");
press("g");
assert.equal(window.tiara.doc.features.length, 1);
assert.ok(window.tiara.volumes()[0] > 0 && window.tiara.volumes()[0] < 8000);
press("g", true);
assert.equal(window.tiara.doc.features.length, 2);
cylinder = window.tiara.doc.features.find((f) => f.id === cylinder.id);
select([cylinder.id]);
key("s");
assert.equal(cylinder.hole, false);
key("t");
assert.equal(cylinder.transparent, true);
console.log(
  "PASS hole/solid, transparency, union subtraction, and ungroup shortcuts",
);
press("l");
const beforeLock = window.tiara.shapeBounds().find((x) => x.id === cylinder.id)
  .min[0];
key("ArrowRight");
assert.equal(
  window.tiara.shapeBounds().find((x) => x.id === cylinder.id).min[0],
  beforeLock,
);
press("l");
key("ArrowRight");
assert.equal(
  window.tiara.shapeBounds().find((x) => x.id === cylinder.id).min[0],
  beforeLock + 1,
);
key("ArrowUp", { ctrlKey: true });
assert.ok(
  Math.abs(
    window.tiara.shapeBounds().find((x) => x.id === cylinder.id).min[1] - 1,
  ) < 1e-6,
);
key("d");
assert.ok(
  Math.abs(
    window.tiara.shapeBounds().find((x) => x.id === cylinder.id).min[1],
  ) < 1e-6,
);
console.log("PASS lock/unlock, grid nudges, elevation, and drop shortcuts");
press("c");
press("v");
assert.equal(window.tiara.doc.features.length, 3);
press("x");
assert.equal(window.tiara.doc.features.length, 2);
press("v");
assert.equal(window.tiara.doc.features.length, 3);
key("Delete");
assert.equal(window.tiara.doc.features.length, 2);
select([cylinder.id]);
press("d");
const copied = window.tiara.doc.features.at(-1);
key("ArrowRight");
const firstX = window.tiara.shapeBounds().find((x) => x.id === copied.id)
  .min[0];
press("d");
const repeated = window.tiara.doc.features.at(-1);
assert.ok(
  Math.abs(
    window.tiara.shapeBounds().find((x) => x.id === repeated.id).min[0] -
      firstX -
      1,
  ) < 1e-6,
);
press("h");
assert.equal(repeated.hidden, true);
press("h", true);
assert.equal(repeated.hidden, false);
console.log("PASS copy/cut/paste, repeated duplicate, hide/show shortcuts");
select([box.id, cylinder.id]);
press("b");
assert.equal(window.tiara.doc.features.at(-1).name, "Bundle");
press("g", true);
select([box.id, cylinder.id]);
press("i");
assert.equal(window.tiara.doc.features.at(-1).name, "Intersection");
assert.ok(window.tiara.volumes().every((v) => v > 0));
console.log("PASS bundle and intersect grouping shortcuts");
key("m");
let form = document.querySelector("#tool-dialog form");
form.dispatchEvent(
  new window.Event("submit", { bubbles: true, cancelable: true }),
);
assert.ok(
  window.tiara.volumes().every((v) => v > 0),
  "mirroring preserves outward winding",
);
key("e");
key("w", { shiftKey: true });
assert.ok(window.tiara.doc.workplane);
key("d");
console.log("PASS mirror, shape workplane, and selected workplane shortcuts");
const pointer = (type, x = 500, y = 350) =>
  document.querySelector("#view").dispatchEvent(
    new window.MouseEvent(type, {
      clientX: x,
      clientY: y,
      button: 0,
      bubbles: true,
      cancelable: true,
    }),
  );
key("r");
pointer("pointerdown");
assert.ok(window.tiara.doc.ruler);
key("n");
pointer("pointerdown");
form = document.querySelector("#tool-dialog form");
form.querySelector("textarea").value = "Assembly note";
form.dispatchEvent(
  new window.Event("submit", { bubbles: true, cancelable: true }),
);
assert.equal(window.tiara.doc.notes[0].text, "Assembly note");
key("?");
assert.equal(document.querySelector("#shortcut-help").open, true);
console.log("PASS ruler, note, and shortcut help");
document.querySelector("#shortcut-help").close();
document.querySelector("#create-design").click();
window.tiara.addShape("Box");
window.tiara.addShape("Box");
let cruiseDoc = structuredClone(window.tiara.doc);
cruiseDoc.features[1].matrix = new original.namespace.Matrix4()
  .makeTranslation(40, 0, 0)
  .toArray();
window.tiara.load(JSON.stringify(cruiseDoc));
select([cruiseDoc.features[0].id]);
key("c");
const source = window.tiara.screen(0, 0, 0),
  target = window.tiara.screen(40, 20, 0),
  beforeCruise = JSON.stringify(window.tiara.doc);
assert.equal(document.querySelector("#cruise-controls").hidden, false);
document.querySelector(".cruise-grip").dispatchEvent(
  new window.MouseEvent("pointerdown", {
    clientX: source[0],
    clientY: source[1],
    button: 0,
    bubbles: true,
    cancelable: true,
  }),
);
pointer("pointermove", ...target);
assert.equal(JSON.stringify(window.tiara.doc), beforeCruise);
pointer("pointerup", ...target);
assert.ok(Math.abs(window.tiara.shapeBounds()[0].min[1] - 20) < 0.01);
key("Escape");
console.log(
  "PASS Cruise white grip drags and snaps a live preview onto a surface without committing until release",
);
document.querySelector("#create-design").click();
window.tiara.addShape("Box");
window.tiara.addShape("Box");
const pivotDoc = structuredClone(window.tiara.doc);
pivotDoc.features[0].matrix = new original.namespace.Matrix4()
  .makeTranslation(30, 0, 0)
  .toArray();
window.tiara.load(JSON.stringify(pivotDoc));
window.tiara.selectShapes([]);
document.querySelector("#pivot-tool").click();
assert.equal(document.querySelector("#object-tool-panel").hidden, false);
window.tiara.pickObject(pivotDoc.features[0].id);
window.tiara.pickObject(pivotDoc.features[1].id);
assert.equal(document.querySelector("#object-tool-panel").hidden, true);
assert.equal(document.querySelector("dialog[open]"), null);
window.HTMLCanvasElement.prototype.setPointerCapture = () => {};
window.HTMLCanvasElement.prototype.hasPointerCapture = () => false;
window.tiara.refreshHandles();
assert.equal(document.querySelector(".orbit-arcs").hidden, false);
assert.equal(document.querySelectorAll(".orbit-arc[d]").length, 3);
const [cx, cy] = window.tiara.screen(20, 10, 0);
const [ex, ey] = window.tiara.screen(0, 10, -20);
const arc = document.querySelector('[data-rotation-axis="y"]');
arc.dispatchEvent(
  new window.MouseEvent("pointerdown", {
    clientX: cx,
    clientY: cy,
    button: 0,
    bubbles: true,
    cancelable: true,
  }),
);
pointer("pointermove", ex, ey);
pointer("pointerup", ex, ey);
let bound = window.tiara.shapeBounds()[0];
assert.ok(Math.abs((bound.min[0] + bound.max[0]) / 2) < 0.01);
assert.ok(Math.abs((bound.min[2] + bound.max[2]) / 2 + 30) < 0.01);
const targetBounds = window.tiara.shapeBounds()[1];
assert.ok(Math.abs(targetBounds.min[0] + 10) < 0.01);
press("z");
bound = window.tiara.shapeBounds()[0];
assert.ok(Math.abs((bound.min[0] + bound.max[0]) / 2 - 30) < 0.01);
console.log(
  "PASS tool-first picking and visual arc rotate shape one around shape two center, preserving target and undo",
);
for (const [axis, from, to, expected] of [
  ["x", [0, 30, 0], [0, 10, 20], [30, 0, 20]],
  ["z", [20, 10, 0], [0, 30, 0], [-20, 40, 10]],
]) {
  key("Escape");
  const next = structuredClone(pivotDoc);
  next.features[0].matrix = new original.namespace.Matrix4()
    .makeTranslation(30, 20, 10)
    .toArray();
  window.tiara.load(JSON.stringify(next));
  document.querySelector("#pivot-tool").click();
  next.features.forEach((f) => window.tiara.pickObject(f.id));
  const begin = window.tiara.screen(...from),
    end = window.tiara.screen(...to);
  document
    .querySelector(`.orbit-arc[data-rotation-axis="${axis}"]`)
    .dispatchEvent(
      new window.MouseEvent("pointerdown", {
        clientX: begin[0],
        clientY: begin[1],
        button: 0,
        bubbles: true,
        cancelable: true,
      }),
    );
  pointer("pointermove", ...end);
  pointer("pointerup", ...end);
  const bounds = window.tiara.shapeBounds()[0],
    center = bounds.min.map((v, i) => (v + bounds.max[i]) / 2);
  center.forEach((v, i) =>
    assert.ok(
      Math.abs(v - expected[i]) < 0.01,
      `${axis} arc rotates the correct world axis`,
    ),
  );
}
console.log("PASS all three visual pivot axes produce the correct rotation");
key("Escape");
document.querySelector("#create-design").click();
window.tiara.addShape("Box");
window.tiara.addShape("Box");
const alignDoc = structuredClone(window.tiara.doc);
alignDoc.features[1].matrix = new original.namespace.Matrix4()
  .makeTranslation(70, 30, 40)
  .toArray();
window.tiara.load(JSON.stringify(alignDoc));
window.tiara.selectShapes([]);
document.querySelector("#align-shapes").click();
alignDoc.features.forEach((f) => window.tiara.pickObject(f.id));
assert.equal(document.querySelectorAll(".alignment-dot").length, 9);
const beforeHover = JSON.stringify(window.tiara.doc);
const horizontalCenter = document.querySelector(
  '[data-align-axis="x"][data-align-anchor="center"]',
);
horizontalCenter.dispatchEvent(
  new window.MouseEvent("pointerover", { bubbles: true }),
);
assert.equal(JSON.stringify(window.tiara.doc), beforeHover);
horizontalCenter.click();
assert.ok(Math.abs(window.tiara.shapeBounds()[0].min[0] - 60) < 1e-5);
assert.ok(Math.abs(window.tiara.shapeBounds()[0].min[1]) < 1e-5);
press("z");
assert.ok(Math.abs(window.tiara.shapeBounds()[0].min[0] + 10) < 1e-5);
assert.equal(document.querySelector("#alignment-controls").hidden, false);
pointer("pointerdown", -10000, -10000);
assert.equal(document.querySelector("#alignment-controls").hidden, true);
console.log(
  "PASS alignment commits are undoable, hover does not commit, and clicking empty space exits",
);
key("Escape");
document.querySelector("#create-design").click();
window.tiara.addShape("Box");
document.querySelector("#t-hole").click();
let clickPoint = window.tiara.screen(7, 20, 4);
pointer("pointerdown", ...clickPoint);
pointer("pointerup", ...clickPoint);
assert.equal(document.querySelector("#p-thr").checked, true);
assert.ok(Math.abs(Number(document.querySelector("#p-x").value)) < 1e-5);
assert.ok(Math.abs(Number(document.querySelector("#p-y").value)) < 1e-5);
document.querySelector("#p-cancel").click();
document.querySelector("#t-screw").click();
clickPoint = window.tiara.screen(10, 14, 3);
pointer("pointerdown", ...clickPoint);
pointer("pointerup", ...clickPoint);
assert.ok(Math.abs(Number(document.querySelector("#p-x").value)) < 1e-5);
assert.ok(Math.abs(Number(document.querySelector("#p-y").value) - 10) < 1e-5);
document.querySelector("#p-ok").click();
const centeredScrew = window.tiara.doc.features.find((f) => f.type === "screw");
assert.ok(centeredScrew);
assert.ok(Math.abs(centeredScrew.frame.n[0] - 1) < 1e-5);
const installedCenter = new original.namespace.Vector3(...centeredScrew.frame.o)
  .addScaledVector(
    new original.namespace.Vector3(...centeredScrew.frame.u),
    centeredScrew.center[0],
  )
  .addScaledVector(
    new original.namespace.Vector3(...centeredScrew.frame.v),
    centeredScrew.center[1],
  );
assert.ok(
  installedCenter.distanceTo(new original.namespace.Vector3(10, 10, 0)) < 1e-5,
);
console.log(
  "PASS threaded Hole and Screw snap off-center clicks to the face center and follow its normal",
);

assert.equal(uncaughtErrors.length, 0, "No unhandled UI errors");
key("Escape");
document.querySelector("#create-design").click();
document.querySelector('[data-shape="Box"]').click();
assert.equal(window.tiara.doc.features.length, 0);
const ghostPoint = window.tiara.screen(19, 0, -12);
document.querySelector("#view").dispatchEvent(
  new window.MouseEvent("pointermove", {
    clientX: ghostPoint[0],
    clientY: ghostPoint[1],
    buttons: 0,
    bubbles: true,
  }),
);
assert.equal(window.tiara.doc.features.length, 0);
pointer("pointerdown", ...ghostPoint);
pointer("pointerup", ...ghostPoint);
assert.equal(window.tiara.stats().bodies, 1);
assert.ok(Math.abs(window.tiara.shapeBounds()[0].min[0] - 9) < 1e-5);
press("z");
assert.equal(window.tiara.stats().bodies, 0);
press("z", true);
assert.equal(window.tiara.stats().bodies, 1);
assert.equal(uncaughtErrors.length, 0);
console.log(
  "PASS free-mouse ghost placement integrates with the real editor and undo/redo",
);

// Inspector controls preview live, commit once, and survive undo and JSON reload.
key("Escape");
document.querySelector("#create-design").click();
window.tiara.addShape("Box");
const editableBox = window.tiara.doc.features[0].id;
let radius = document.querySelector('[data-param="radius"]');
radius.value = "3";
radius.dispatchEvent(new window.Event("change", { bubbles: true }));
assert.equal(window.tiara.doc.features[0].params.radius, 3);
assert.ok(window.tiara.volumes()[0] < 8000);
press("z");
assert.equal(window.tiara.doc.features[0].params?.radius, undefined);
press("z", true);
assert.equal(window.tiara.doc.features[0].params.radius, 3);
let slider = document.querySelector('[role="slider"][data-control="steps"]');
const stepsTrack = slider.closest(".property-track");
stepsTrack.getBoundingClientRect = () => ({ left: 0, width: 200 });
stepsTrack.dispatchEvent(
  new window.MouseEvent("pointerdown", {
    clientX: 52.63,
    button: 0,
    bubbles: true,
    cancelable: true,
  }),
);
assert.equal(
  document.querySelector('[role="slider"][data-control="steps"]'),
  slider,
  "Preview must retain the active slider",
);
assert.equal(window.tiara.doc.features[0].params.steps, 6);
stepsTrack.dispatchEvent(
  new window.MouseEvent("pointerup", {
    clientX: 52.63,
    button: 0,
    bubbles: true,
    cancelable: true,
  }),
);
let length = document.querySelector('[data-size="x"]');
length.value = "35";
length.dispatchEvent(new window.Event("change", { bubbles: true }));
assert.ok(
  Math.abs(
    window.tiara.shapeBounds()[0].max[0] -
      window.tiara.shapeBounds()[0].min[0] -
      35,
  ) < 1e-4,
);
document.querySelector("#shape-lock").click();
assert.equal(document.querySelector('[data-param="radius"]').disabled, true);
document.querySelector("#shape-lock").click();
document.querySelector("#make-hole").click();
assert.equal(window.tiara.doc.features[0].hole, true);
document.querySelector("#make-solid").click();
assert.equal(!!window.tiara.doc.features[0].hole, false);
const radiusBubble = document.querySelector('[data-param="radius"]');
radiusBubble.closest(".property-track").getBoundingClientRect = () => ({
  left: 0,
  width: 200,
});
for (const [type, x] of [
  ["pointerdown", 100],
  ["pointermove", 120],
  ["pointerup", 120],
])
  radiusBubble.dispatchEvent(
    new window.MouseEvent(type, {
      clientX: x,
      button: 0,
      bubbles: true,
      cancelable: true,
    }),
  );
assert.equal(window.tiara.doc.features[0].params.radius, 3.999);
press("z");
assert.equal(window.tiara.doc.features[0].params.radius, 3);
const savedProperties = JSON.stringify(window.tiara.doc);
window.tiara.load(savedProperties);
select([editableBox]);
assert.equal(Number(document.querySelector('[data-param="radius"]').value), 3);
assert.equal(Number(document.querySelector('[data-param="steps"]').value), 6);
console.log(
  "PASS inspector radius, live steps, dimensions, lock, solid/hole, undo/redo, and serialized parameters",
);

const clickTool = (id) => document.getElementById(id).click();
const clickTimeline = (id, kind = "sketch", twice = false) => {
  const chip = document.querySelector(
    `#tl-items [data-kind="${kind}"][data-id="${id}"]`,
  );
  assert.ok(chip);
  chip.dispatchEvent(
    new window.MouseEvent(twice ? "dblclick" : "click", { bubbles: true }),
  );
};
const frame = { o: [30, 12, -7], u: [1, 0, 0], v: [0, 0, -1], n: [0, 1, 0] };
const makeSketch = (id, y) => ({
  id,
  name: "Sketch" + id,
  frame: { ...frame, o: [30, y, -7] },
  hidden: false,
  entities: [{ id: id + 10, type: "circle", c: [8, 0], r: 3 }],
});
const model = {
  nextId: 100,
  counters: { sketch: 2, extrude: 0, revolve: 0 },
  workplane: frame,
  features: [],
  sketches: [makeSketch(1, 12), makeSketch(2, 32)],
  timeline: [
    { kind: "sketch", id: 1 },
    { kind: "sketch", id: 2 },
  ],
};
window.tiara.load(JSON.stringify(model));
assert.equal(document.querySelector("#timeline").hidden, false);
for (const id of [
  "t-sketch",
  "t-extrude",
  "t-revolve",
  "t-loft",
  "t-text",
  "t-project",
  "t-hole",
  "t-screw",
])
  assert.ok(document.getElementById(id).closest("#shape-toolbar"));
assert.equal(document.querySelector("#advanced-toggle"), null);
clickTimeline(1);
clickTool("t-extrude");
assert.equal(window.tiara.mode, "op");
assert.equal(
  document.querySelector("#d-ok").disabled,
  false,
  "Selected sketch provides its profile",
);
clickTool("d-ok");
assert.equal(window.tiara.doc.features[0].type, "extrude");
const extrudedId = window.tiara.doc.features[0].id;
select([extrudedId]);
key("ArrowRight");
assert.equal(
  window.tiara.doc.features[0].type,
  "extrude",
  "Moving must retain editable operations",
);
const movedBounds = JSON.stringify(window.tiara.shapeBounds());
clickTimeline(extrudedId, "feature", true);
assert.match(document.querySelector("#dialog h3").textContent, /EDIT/);
const distance = document.querySelector("#d-dist");
distance.value = "15";
distance.dispatchEvent(new window.Event("input", { bubbles: true }));
clickTool("d-ok");
assert.equal(window.tiara.doc.features[0].distance, 15);
assert.equal(window.tiara.doc.features[0].type, "extrude");
assert.notEqual(JSON.stringify(window.tiara.shapeBounds()), movedBounds);
assert.ok(window.tiara.doc.features[0].matrix);
press("z");
assert.notEqual(window.tiara.doc.features[0].distance, 15);
press("z", true);
assert.equal(window.tiara.doc.features[0].distance, 15);
clickTimeline(1);
clickTool("t-revolve");
assert.equal(
  document.querySelector("#d-ok").disabled,
  false,
  "Revolve supports an offset workplane",
);
assert.ok(["u", "v"].includes(document.querySelector("#d-axis").value));
clickTool("d-ok");
assert.equal(window.tiara.doc.features.at(-1).type, "revolve");
assert.deepEqual(JSON.parse(JSON.stringify(window.tiara.stats().errors)), {});
clickTimeline(1);
clickTool("t-loft");
clickTimeline(2);
assert.equal(
  document.querySelector("#d-ok").disabled,
  false,
  "Timeline picks second loft profile",
);
clickTool("d-ok");
assert.equal(window.tiara.doc.features.at(-1).type, "loft");
assert.deepEqual(JSON.parse(JSON.stringify(window.tiara.stats().errors)), {});
clickTool("t-sketch");
assert.equal(window.tiara.mode, "sketch");
assert.deepEqual(
  JSON.parse(JSON.stringify(window.tiara.doc.sketches.at(-1).frame)),
  frame,
);
assert.ok(document.querySelector("#s-rect").closest("#shape-toolbar"));
clickTool("s-rect");
assert.equal(
  document.querySelector("#s-rect").classList.contains("active"),
  true,
);
clickTool("s-finish");
assert.equal(window.tiara.mode, "idle");
assert.equal(uncaughtErrors.length, 0);
console.log(
  "PASS restored timeline and top-bar tools create, move, re-edit, undo extrusions, revolve on offset planes, loft using timeline profiles, and sketch on the active workplane",
);

clickTimeline(1, "sketch", true);
clickTool("s-finish");
clickTool("t-extrude");
assert.equal(
  document.querySelector("#d-ok").disabled,
  false,
  "Finishing a sketch keeps it selected for the next operation",
);
clickTool("d-cancel");
assert.equal(uncaughtErrors.length, 0);
console.log(
  "PASS numbered property knobs drag and undo, and Finish Sketch feeds the next modeling tool",
);

// Five-decimal dimensions and radius survive regeneration and direct typing.
document.querySelector("#create-design").click();
window.tiara.addShape("Box");
let precise = document.querySelector('[data-size="x"]');
precise.value = "0.12345";
precise.dispatchEvent(new window.Event("change", { bubbles: true }));
assert.equal(document.querySelector('[data-size="x"]').value, "0.12345");
assert.ok(
  Math.abs(
    window.tiara.shapeBounds()[0].max[0] -
      window.tiara.shapeBounds()[0].min[0] -
      0.12345,
  ) < 0.000001,
);
precise = document.querySelector('[data-param="radius"]');
precise.value = "0.12345";
precise.dispatchEvent(new window.Event("change", { bubbles: true }));
assert.equal(window.tiara.doc.features[0].params.radius, 0.12345);
assert.equal(document.querySelector('[data-param="radius"]').value, "0.12345");
const preciseThumb = document.querySelector('[data-param="radius"]');
preciseThumb.dispatchEvent(
  new window.KeyboardEvent("keydown", {
    key: "ArrowRight",
    bubbles: true,
    cancelable: true,
  }),
);
assert.equal(window.tiara.doc.features[0].params.radius, 0.12346);
press("z");
assert.equal(window.tiara.doc.features[0].params.radius, 0.12345);
console.log(
  "PASS five-decimal dimensions, radius, and slider keyboard steps remain precise",
);

key("Escape");
document.querySelector("#create-design").click();
for (let i = 0; i < 3; i++) window.tiara.addShape("Box");
let trailDoc = structuredClone(window.tiara.doc);
trailDoc.features.forEach(
  (f, i) =>
    (f.matrix = new original.namespace.Matrix4()
      .makeTranslation([-30, 10, 100][i], 0, i === 2 ? 40 : 0)
      .toArray()),
);
window.tiara.load(JSON.stringify(trailDoc));
select(trailDoc.features.slice(0, 2).map((f) => f.id));
clickTool("group-shapes");
const trailingGroup = window.tiara.doc.features.find((f) => f.children),
  referenceId = trailDoc.features[2].id;
const childrenBefore = JSON.stringify(trailingGroup.children),
  targetBefore = JSON.stringify(
    window.tiara.doc.features.find((f) => f.id === referenceId),
  );
select([trailingGroup.id]);
clickTool("trailing-group-tool");
let memberSelect = document.querySelector("#trailing-group-panel select");
assert.equal(memberSelect.options.length, 3);
memberSelect.value = String(trailingGroup.children[0].id);
memberSelect.dispatchEvent(new window.Event("change", { bubbles: true }));
assert.equal(
  document.querySelector('[data-size="x"]').disabled,
  true,
  "Trailing movement must not rescale the assembly",
);
select([trailingGroup.id, referenceId]);
clickTool("align-xy");
let movedGroup = window.tiara.doc.features.find(
  (f) => f.id === trailingGroup.id,
);
assert.equal(
  JSON.stringify(movedGroup.children),
  childrenBefore,
  "Member-local coordinates remain unchanged",
);
assert.equal(
  JSON.stringify(window.tiara.doc.features.find((f) => f.id === referenceId)),
  targetBefore,
);
assert.ok(Math.abs(movedGroup.matrix[12] - 130) < 1e-5);
assert.ok(Math.abs(movedGroup.matrix[14] - 40) < 1e-5);
press("z");
assert.equal(
  window.tiara.doc.features.find((f) => f.id === trailingGroup.id).matrix,
  undefined,
);
press("z", true);
assert.ok(
  Math.abs(
    window.tiara.doc.features.find((f) => f.id === trailingGroup.id)
      .matrix[12] - 130,
  ) < 1e-5,
);
select([trailingGroup.id]);
key("ArrowRight");
assert.ok(
  Math.abs(
    window.tiara.doc.features.find((f) => f.id === trailingGroup.id)
      .matrix[12] - 131,
  ) < 1e-5,
);
select([trailingGroup.id, referenceId]);
clickTool("align-shapes");
const stationaryPoint = window.tiara.screen(90.1, 20, 40);
pointer("pointerdown", ...stationaryPoint);
pointer("pointerup", ...stationaryPoint);
document
  .querySelector('[data-align-axis="x"][data-align-anchor="center"]')
  .click();
assert.ok(
  Math.abs(
    window.tiara.doc.features.find((f) => f.id === trailingGroup.id)
      .matrix[12] - 130,
  ) < 1e-5,
  "Alignment dots align the chosen member, not group center",
);
clickTool("align-shapes");
document.querySelector(".done-trailing").click();
select([trailingGroup.id]);
clickTool("ungroup-shapes");
const finalChildren = window.tiara.doc.features.filter(
  (f) => f.id !== referenceId,
);
assert.ok(Math.abs(finalChildren[0].matrix[12] - 100) < 1e-5);
assert.ok(Math.abs(finalChildren[1].matrix[12] - 140) < 1e-5);
assert.ok(finalChildren.every((f) => Math.abs(f.matrix[14] - 40) < 1e-5));
assert.equal(uncaughtErrors.length, 0);
console.log(
  "PASS trailing member alignment, nudging, undo/redo, and ungroup preserve member offsets and the stationary target",
);

// A member inside a nested, translated group remains the placement reference.
select(finalChildren.map((f) => f.id));
clickTool("group-shapes");
let innerGroup = window.tiara.doc.features.find((f) => f.children);
select([innerGroup.id, referenceId]);
clickTool("group-shapes");
let outerGroup = window.tiara.doc.features[0];
window.tiara.addShape("Box");
const supportId = window.tiara.doc.features.at(-1).id;
select([outerGroup.id]);
clickTool("trailing-group-tool");
memberSelect = document.querySelector("#trailing-group-panel select");
assert.equal(memberSelect.options.length, 4);
memberSelect.value = memberSelect.options[1].value;
memberSelect.dispatchEvent(new window.Event("change", { bubbles: true }));
const nestedBefore = JSON.stringify(outerGroup.children);
select([outerGroup.id, supportId]);
clickTool("stack-shapes");
outerGroup = window.tiara.doc.features.find((f) => f.id === outerGroup.id);
assert.equal(JSON.stringify(outerGroup.children), nestedBefore);
assert.equal(outerGroup.matrix[13], 20);
assert.ok(Math.abs(outerGroup.matrix[12] + 100) < 1e-5);
assert.ok(Math.abs(outerGroup.matrix[14] + 40) < 1e-5);
document.querySelector(".done-trailing").click();
assert.equal(uncaughtErrors.length, 0);
console.log(
  "PASS nested group member drives bottom-to-top placement while all child transforms stay fixed",
);

// Real file-input workflow appends both STL encodings, selects them, and supports undo.
document.querySelector("#create-design").click();
window.tiara.addShape("Box");
const importTriangles = [
  [
    [0, 0, 0],
    [0, 10, 0],
    [10, 0, 0],
  ],
  [
    [0, 0, 0],
    [10, 0, 0],
    [0, 0, 10],
  ],
  [
    [0, 0, 0],
    [0, 0, 10],
    [0, 10, 0],
  ],
  [
    [10, 0, 0],
    [0, 10, 0],
    [0, 0, 10],
  ],
];
const asciiFile =
  "solid tetra\n" +
  importTriangles
    .map(
      (t) =>
        "facet normal 0 0 0\nouter loop\n" +
        t.map((v) => "vertex " + v.join(" ")).join("\n") +
        "\nendloop\nendfacet\n",
    )
    .join("") +
  "endsolid tetra\n";
const binaryFile = new ArrayBuffer(284),
  binaryView = new DataView(binaryFile);
new Uint8Array(binaryFile).set(new TextEncoder().encode("solid binary"));
binaryView.setUint32(80, 4, true);
importTriangles.forEach((t, i) =>
  t.forEach((v, j) =>
    v.forEach((n, k) =>
      binaryView.setFloat32(84 + i * 50 + 12 + j * 12 + k * 4, n, true),
    ),
  ),
);
const inputSTL = document.querySelector("#file-open");
assert.match(inputSTL.accept, /stl/);
for (const [name, bytes] of [
  ["ascii.stl", new TextEncoder().encode(asciiFile).buffer],
  ["binary.STL", binaryFile],
]) {
  Object.defineProperty(inputSTL, "files", {
    configurable: true,
    value: [{ name, arrayBuffer: async () => bytes }],
  });
  await inputSTL.onchange({ target: inputSTL });
  assert.equal(window.tiara.doc.features.at(-1).type, "import");
  assert.equal(
    window.tiara.doc.features.at(-1).name,
    name.replace(/\.stl$/i, ""),
  );
  assert.ok(Math.abs(window.tiara.volumes().at(-1) - 166.67) < 0.01);
}
assert.equal(window.tiara.stats().bodies, 3);
press("z");
assert.equal(window.tiara.stats().bodies, 2);
press("z", true);
assert.equal(window.tiara.stats().bodies, 3);
select([window.tiara.doc.features.at(-1).id]);
key("ArrowRight");
assert.equal(window.tiara.doc.features.at(-1).type, "import");
assert.ok(window.tiara.doc.features.at(-1).matrix);
assert.equal(uncaughtErrors.length, 0);
console.log(
  "PASS binary and ASCII STL import through the file input, append, selection, undo/redo, and imported-body movement",
);

// Axis labels, projected arrows, signed sweeps, and keyboard turns agree.
key("Escape");
document.querySelector("#create-design").click();
window.tiara.addShape("Box");
const beforeRotationHover = JSON.stringify(window.tiara.doc);
const turnHandle = document.querySelector('[data-handle="rotate"]');
assert.ok(
  Number.parseFloat(turnHandle.style.left) > 100,
  "Selection positions the handles without waiting for an animation frame",
);
turnHandle.dispatchEvent(
  new window.MouseEvent("pointerover", { bubbles: true }),
);
assert.equal(document.querySelector(".orbit-arcs").hidden, false);
assert.equal(document.querySelector('[data-guide-axis="y"]').style.display, "");
assert.equal(
  document.querySelector('[data-guide-axis="x"]').style.display,
  "none",
);
assert.match(turnHandle.textContent, /Z/);
assert.ok(
  turnHandle
    .querySelector(".handle-turn-path")
    .getAttribute("d")
    .startsWith("M"),
);
assert.equal(JSON.stringify(window.tiara.doc), beforeRotationHover);
turnHandle.dispatchEvent(
  new window.KeyboardEvent("keydown", {
    key: "ArrowRight",
    shiftKey: true,
    bubbles: true,
    cancelable: true,
  }),
);
assert.ok(
  Math.abs(window.tiara.doc.features[0].matrix[0] - Math.cos(Math.PI / 4)) <
    1e-9,
);
assert.ok(
  Math.abs(window.tiara.doc.features[0].matrix[2] + Math.sin(Math.PI / 4)) <
    1e-9,
);
press("z");
assert.equal(JSON.stringify(window.tiara.doc), beforeRotationHover);
const rotationStart = window.tiara.screen(20, 10, 0),
  rotationEnd = window.tiara.screen(0, 10, -20);
turnHandle.dispatchEvent(
  new window.MouseEvent("pointerdown", {
    clientX: rotationStart[0],
    clientY: rotationStart[1],
    button: 0,
    bubbles: true,
    cancelable: true,
  }),
);
pointer("pointermove", ...rotationEnd);
window.tiara.refreshHandles();
assert.match(document.querySelector(".handle-feedback").textContent, /Z \+90°/);
assert.equal(document.querySelector(".rotation-sweep").style.display, "");
assert.ok(
  document.querySelector(".rotation-sweep").getAttribute("d").startsWith("M"),
);
pointer("pointerup", ...rotationEnd);
assert.equal(uncaughtErrors.length, 0);
assert.equal(
  new URL(document.querySelector(".tutorial-link").href).pathname,
  "/tutorial/",
);
console.log(
  "PASS rotation handles reveal labeled directional guides without edits, turn by keyboard with undo, and show a signed live sweep",
);
