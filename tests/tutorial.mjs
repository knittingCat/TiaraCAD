import { JSDOM } from "jsdom";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { resolve, dirname } from "node:path";
import assert from "node:assert/strict";
const root = resolve("public"),
  dom = new JSDOM(await readFile("public/tutorial/index.html", "utf8"), {
    url: "https://tkstools.web.app/tiaracad/tutorial/",
  }),
  { window } = dom,
  { document } = window;
window.HTMLCanvasElement.prototype.getContext = () => null;
const context = vm.createContext({
  window,
  document,
  localStorage: window.localStorage,
  console,
  devicePixelRatio: 1,
  ResizeObserver: class {
    observe() {}
  },
  Float32Array,
  Float64Array,
  Uint8Array,
  Uint16Array,
  Uint32Array,
  Int32Array,
  ArrayBuffer,
  Map,
  Set,
  Math,
});
const cache = new Map();
async function load(path) {
  if (!cache.has(path))
    cache.set(
      path,
      new vm.SourceTextModule(await readFile(path, "utf8"), {
        context,
        identifier: path,
      }),
    );
  return cache.get(path);
}
const mod = await load(root + "/tutorial/tutorial.js");
await mod.link((name, parent) =>
  load(
    name === "three"
      ? root + "/vendor/three.module.js"
      : resolve(dirname(parent.identifier), name),
  ),
);
await mod.evaluate();
assert.equal(
  document.querySelector("#demo-error").hidden,
  false,
  "Readable fallback when WebGL is unavailable",
);
document.querySelector('[data-axis="x"]').click();
document.querySelector("#turn-forward").click();
assert.equal(document.querySelector("#angle-output").textContent, "X +15°");
document.querySelector("#turn-back").click();
document.querySelector("#turn-back").click();
assert.equal(document.querySelector("#angle-output").textContent, "X -15°");
document.querySelector('[data-axis="z"]').click();
assert.equal(document.querySelector("#angle-output").textContent, "Y +0°");
const slider = document.querySelector("#demo-angle");
slider.value = "75";
slider.dispatchEvent(new window.Event("input"));
assert.equal(document.querySelector("#angle-output").textContent, "Y +75°");
document.querySelector("#reset-demo").click();
assert.equal(slider.value, "0");
const check = document.querySelector("[data-lesson]");
check.checked = true;
check.dispatchEvent(new window.Event("change"));
assert.equal(
  document.querySelector("#lesson-progress").textContent,
  "1 of 8 complete",
);
assert.deepEqual(
  JSON.parse(window.localStorage.getItem("tiaracad-tutorial-progress-v1")),
  ["start"],
);
assert.equal(
  new URL(document.querySelector(".brand").href).pathname,
  "/tiaracad/",
);
assert.equal(document.querySelectorAll(".lessons article").length, 8);
console.log(
  "PASS tutorial controls, signed axis feedback, reset, lesson progress, nested-route navigation, and WebGL fallback",
);
