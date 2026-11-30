import { JSDOM } from "jsdom";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import assert from "node:assert/strict";
const dom = new JSDOM(await readFile("public/index.html", "utf8"), {
    url: "http://localhost/",
  }),
  { window } = dom,
  { document } = window;
document.querySelector("#account-button").innerHTML = "<span>Log in</span>";
window.HTMLCanvasElement.prototype.getContext = () => null;
window.HTMLDialogElement.prototype.showModal = function () {
  this.open = true;
};
window.HTMLDialogElement.prototype.close = function () {
  this.open = false;
};
let current = { nextId: 1, features: [], sketches: [], timeline: [] },
  writes = [],
  fail = false,
  hold = null;
const timers = new Map();
let timerId = 0;
const context = vm.createContext({
  window,
  document,
  localStorage: window.localStorage,
  console,
  crypto: globalThis.crypto,
  TextEncoder,
  structuredClone,
  fetch: async () => ({ ok: true, json: async () => ({ projectId: "test" }) }),
  setTimeout: (fn, ms) => {
    const id = ++timerId;
    timers.set(id, { fn, ms });
    return id;
  },
  clearTimeout: (id) => timers.delete(id),
});
const firestore = {
  initializeFirestore: () => ({}),
  getFirestore: () => ({}),
  persistentLocalCache: () => ({}),
  persistentMultipleTabManager: () => ({}),
  collection: (...args) => args.slice(1).join("/"),
  doc: (...args) => args.slice(1).join("/"),
  getDocs: async () => ({ docs: [] }),
  setDoc: async (path, value) => {
    writes.push({ path, value });
    if (fail) {
      const error = fail === true ? new Error("offline") : fail;
      fail = false;
      throw error;
    }
    if (hold) await hold;
  },
};
const modules = {
  "firebase-app.js": { initializeApp: () => ({}) },
  "firebase-auth.js": {
    getAuth: () => ({}),
    onAuthStateChanged: (auth, callback) =>
      callback({ uid: "owner", email: "owner@example.invalid" }),
    signOut: async () => {},
  },
  "firebase-firestore.js": firestore,
};
const sdk = new Map();
for (const [name, exports] of Object.entries(modules)) {
  const m = new vm.SyntheticModule(
    Object.keys(exports),
    function () {
      for (const [key, value] of Object.entries(exports))
        this.setExport(key, value);
    },
    { context },
  );
  await m.link(() => {});
  await m.evaluate();
  sdk.set(name, m);
}
const source = new vm.SourceTextModule(
  await readFile("public/js/library.js", "utf8"),
  {
    context,
    importModuleDynamically: (specifier) =>
      sdk.get(specifier.split("/").at(-1)),
  },
);
await source.link(() => {});
await source.evaluate();
source.namespace.mountLibrary({
  getDoc: () => current,
  getMeshes: () => new Map(),
  serialize: () => structuredClone(current),
  thumbnail: () => document.querySelector("#view"),
  flash: () => {},
  newDocument: () => {
    current = { nextId: 1, features: [], sketches: [], timeline: [] };
    window.dispatchEvent(new window.Event("tiara-change"));
  },
  load: (data) => (current = structuredClone(data)),
});
const tick = async () => {
  for (let i = 0; i < 8; i++)
    await new Promise((resolve) => setImmediate(resolve));
};
function runTimer(ms) {
  for (const [id, item] of timers)
    if (item.ms === ms) {
      timers.delete(id);
      item.fn();
    }
}
await tick();
document.querySelector("#create-design").click();
await tick();
assert.equal(writes.length, 1, "new designs save without pressing Save");
assert.equal(document.querySelector("#cloud-save").hidden, true);
current.features.push({ id: 1, type: "shape", shape: "Box" });
window.dispatchEvent(new window.Event("tiara-change"));
runTimer(650);
await tick();
assert.equal(JSON.parse(writes.at(-1).value.document).features.length, 1);
assert.equal(
  document.querySelector("#save-status").textContent,
  "All changes saved",
);
console.log(
  "PASS automatic cloud save for new designs and edits, without a Save action",
);
fail = true;
current.features.push({ id: 2, type: "shape", shape: "Sphere" });
window.dispatchEvent(new window.Event("tiara-change"));
runTimer(650);
await tick();
assert.ok([...timers.values()].some((t) => t.ms === 5000));
assert.ok(
  JSON.parse(window.localStorage.getItem("tiaracad-library-v1"))[0].dirty,
);
runTimer(5000);
await tick();
assert.equal(JSON.parse(writes.at(-1).value.document).features.length, 2);
assert.equal(
  JSON.parse(window.localStorage.getItem("tiaracad-library-v1"))[0].dirty,
  false,
);
console.log(
  "PASS failed cloud saves retain local data and retry automatically",
);
let release;
hold = new Promise((resolve) => (release = resolve));
current.features.push({ id: 3, type: "shape", shape: "Cone" });
window.dispatchEvent(new window.Event("tiara-change"));
runTimer(650);
await tick();
current.features.push({ id: 4, type: "shape", shape: "Torus" });
window.dispatchEvent(new window.Event("tiara-change"));
runTimer(650);
hold = null;
release();
await tick();
assert.equal(JSON.parse(writes.at(-1).value.document).features.length, 4);
assert.equal(
  document.querySelector("#save-status").textContent,
  "All changes saved",
);
console.log(
  "PASS in-flight saves are serialized and finish with the latest edit",
);

const payload = source.namespace.cloudPayload({
  name: "x".repeat(140),
  data: current,
  updatedAt: 10,
  thumbnail: "x".repeat(160000),
});
assert.equal(payload.name.length, 100);
assert.equal(payload.thumbnail, null);
assert.equal(JSON.parse(payload.document).features.length, 4);
assert.throws(
  () => source.namespace.cloudPayload({ data: { text: "x".repeat(800001) } }),
  { code: "design-too-large" },
);
fail = Object.assign(new Error("Missing or insufficient permissions."), {
  code: "permission-denied",
});
window.dispatchEvent(new window.Event("tiara-change"));
runTimer(650);
await tick();
assert.match(
  document.querySelector("#save-status").textContent,
  /Cloud access denied/,
);
assert.equal(
  [...timers.values()].some((t) => t.ms === 5000),
  false,
);
assert.ok(
  JSON.parse(window.localStorage.getItem("tiaracad-library-v1"))[0].dirty,
);
document.querySelector("#save-status").click();
assert.equal(document.querySelector("#sync-details").open, true);
assert.match(
  document.querySelector(".sync-error").textContent,
  /permission-denied/,
);
document.querySelector("#sync-retry").click();
await tick();
assert.equal(
  document.querySelector("#save-status").textContent,
  "All changes saved",
);
console.log(
  "PASS oversized thumbnails are omitted, oversized models explain limits, and denied saves retain data with error details and an explicit retry",
);
