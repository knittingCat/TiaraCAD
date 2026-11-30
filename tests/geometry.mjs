// Tests run against the exact vendored engine used by the browser.
import { JSDOM } from "jsdom";
import { readFile } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";
const cache = new Map();
const context = vm.createContext({
  DOMParser: new JSDOM().window.DOMParser,
  console,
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
const root = resolve("public");
const aliases = {
  three: root + "/vendor/three.module.js",
  "three-bvh-csg": root + "/vendor/three-bvh-csg.js",
  "three-mesh-bvh": root + "/vendor/three-mesh-bvh.js",
};
function moduleAt(path) {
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
    : moduleAt(
        aliases[name] ||
          (name.startsWith("/")
            ? root + name
            : resolve(dirname(parent.identifier), name)),
      );
}
const mod = await moduleAt(root + "/js/studio.js");
await mod.link(link);
await mod.evaluate();
const { shapeGeometry, SHAPES } = mod.namespace;
const three = (await cache.get(aliases.three)).namespace;
function volume(g) {
  const p = g.attributes.position.array;
  let v = 0;
  for (let i = 0; i < p.length; i += 9)
    v +=
      (p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) -
        p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6]) +
        p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6])) /
      6;
  return v;
}
for (const shape of SHAPES) {
  const g = shapeGeometry({ type: "shape", shape });
  assert.ok(g.attributes.position.count > 0);
  assert.ok(Math.abs(g.boundingBox.min.y) < 1e-5, `${shape} sits on workplane`);
  assert.ok(volume(g) > 0, `${shape} has outward faces and positive volume`);
  assert.equal(g.userData.planar.length, g.attributes.position.count / 3);
  console.log(`PASS ${shape}: grounded, outward normals, planar face metadata`);
}
const matrix = new three.Matrix4()
  .makeTranslation(15, 30, -7)
  .multiply(new three.Matrix4().makeScale(2, 3, 1));
const g = shapeGeometry({
  type: "shape",
  shape: "Box",
  matrix: matrix.toArray(),
});
assert.equal(g.boundingBox.min.y, 30);
assert.equal(g.boundingBox.max.y, 90);
assert.equal(g.boundingBox.max.x - g.boundingBox.min.x, 40);
assert.ok(Math.abs(volume(g) - 48000) < 0.01);
const saved = JSON.parse(
  JSON.stringify({
    type: "solid",
    positions: Array.from(g.attributes.position.array),
    normals: Array.from(g.attributes.normal.array),
  }),
);
const restored = shapeGeometry(saved);
assert.equal(volume(restored), volume(g));
console.log("PASS transformations and solid JSON round trip");

const svgModule = await cache.get(root + "/js/svg-import.js");
const { svgGeometry } = svgModule.namespace;
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg"><path fill-rule="evenodd" d="M0 0H20V20H0Z M5 5H15V15H5Z"/></svg>';
const imported = svgGeometry(svg, 40, 3);
assert.ok(Math.abs(imported.boundingBox.min.y) < 1e-5);
assert.ok(Math.abs(imported.boundingBox.max.y - 3) < 1e-5);
assert.ok(Math.abs(volume(imported) - 3600) < 0.1);
console.log("PASS SVG size, thickness, closed extrusion, and preserved hole");
assert.throws(() => svgGeometry("<svg><bad></svg>", 40, 3));
assert.throws(() =>
  svgGeometry(
    '<svg xmlns="http://www.w3.org/2000/svg"><path fill="none" stroke="black" d="M0 0L10 10"/></svg>',
    40,
    3,
  ),
);
assert.throws(() => svgGeometry(svg, -1, 3));
console.log(
  "PASS SVG validation rejects malformed, stroke-only, and invalid dimensions",
);
