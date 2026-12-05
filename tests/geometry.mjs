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
  TextDecoder,
  TextEncoder,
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
const { planarFaceCenter } = (await cache.get(root + "/js/geometry.js"))
  .namespace;
const faceBox = shapeGeometry({ type: "shape", shape: "Box" });
const topTriangle = Array.from(
  { length: faceBox.attributes.position.count / 3 },
  (_, i) => i,
).find((i) => faceBox.attributes.normal.getY(i * 3) > 0.99);
const center = planarFaceCenter(faceBox, topTriangle);
assert.ok(center.distanceTo(new three.Vector3(0, 20, 0)) < 1e-6);
const rotatedMatrix = new three.Matrix4()
  .makeTranslation(5, 30, -7)
  .multiply(new three.Matrix4().makeRotationZ(Math.PI / 4));
const rotatedBox = shapeGeometry({
  type: "shape",
  shape: "Box",
  matrix: rotatedMatrix.toArray(),
});
const rotatedCenter = planarFaceCenter(rotatedBox, topTriangle);
assert.ok(
  rotatedCenter.distanceTo(
    new three.Vector3(0, 20, 0).applyMatrix4(rotatedMatrix),
  ) < 1e-5,
);
console.log(
  "PASS face centers follow planar faces in world space, including rotated faces",
);
// Two disconnected boxes in one body must not produce a midpoint between their top faces.
const otherBox = faceBox.clone().translate(100, 0, 0),
  disconnected = new three.BufferGeometry();
for (const name of ["position", "normal"])
  disconnected.setAttribute(
    name,
    new three.Float32BufferAttribute(
      [...faceBox.attributes[name].array, ...otherBox.attributes[name].array],
      3,
    ),
  );
disconnected.userData.planar = new Uint8Array(
  disconnected.attributes.position.count / 3,
).fill(1);
assert.ok(
  planarFaceCenter(disconnected, topTriangle).distanceTo(center) < 1e-6,
);
console.log("PASS face centering excludes disconnected coplanar surfaces");
const unequal = new three.BufferGeometry();
unequal.setAttribute(
  "position",
  new three.Float32BufferAttribute(
    [
      0, 0, 0, 0, 0, 10, 10, 0, 10, 0, 0, 0, 10, 0, 10, 9, 0, 1, 10, 0, 10, 10,
      0, 0, 9, 0, 1, 10, 0, 0, 0, 0, 0, 9, 0, 1,
    ],
    3,
  ),
);
unequal.computeVertexNormals();
unequal.userData.planar = new Uint8Array(4).fill(1);
assert.ok(
  planarFaceCenter(unequal, 0).distanceTo(new three.Vector3(5, 0, 5)) < 1e-6,
);
console.log(
  "PASS geometric face center is independent of unequal triangle tessellation",
);

const sharpBox = shapeGeometry({ type: "shape", shape: "Box" });
const roundedBox = shapeGeometry({
  type: "shape",
  shape: "Box",
  params: { radius: 3, steps: 8 },
});
assert.ok(volume(roundedBox) < volume(sharpBox));
for (const axis of ["x", "y", "z"])
  assert.ok(
    Math.abs(roundedBox.boundingBox.getSize(new three.Vector3())[axis] - 20) <
      1e-5,
  );
const rough = shapeGeometry({
    type: "shape",
    shape: "Cylinder",
    params: { steps: 6 },
  }),
  smooth = shapeGeometry({
    type: "shape",
    shape: "Cylinder",
    params: { steps: 48 },
  });
assert.ok(smooth.attributes.position.count > rough.attributes.position.count);
assert.ok(volume(smooth) > volume(rough));
assert.ok(
  volume(shapeGeometry({ type: "shape", shape: "Tube" })) <
    volume(shapeGeometry({ type: "shape", shape: "Cylinder" })),
);
console.log(
  "PASS radius rounds box geometry without changing bounds, steps changes actual mesh detail, and Tube has a bore",
);

const stlModule = await moduleAt(root + "/js/stl-import.js");
await stlModule.link(link);
await stlModule.evaluate();
const { stlGeometry } = stlModule.namespace;
// Use one closed tetrahedron in both encodings, including a deceptive binary "solid" header.
const triangles = [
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
const asciiSTL =
  "solid tetra\n" +
  triangles
    .map(
      (t) =>
        "facet normal 0 0 0\nouter loop\n" +
        t.map((v) => "vertex " + v.join(" ")).join("\n") +
        "\nendloop\nendfacet\n",
    )
    .join("") +
  "endsolid tetra\n";
const binarySTL = new ArrayBuffer(84 + 50 * triangles.length),
  viewSTL = new DataView(binarySTL);
new Uint8Array(binarySTL).set(new TextEncoder().encode("solid binary tetra"));
viewSTL.setUint32(80, triangles.length, true);
triangles.forEach((t, i) =>
  t.forEach((v, j) =>
    v.forEach((n, k) =>
      viewSTL.setFloat32(84 + i * 50 + 12 + j * 12 + k * 4, n, true),
    ),
  ),
);
for (const data of [new TextEncoder().encode(asciiSTL).buffer, binarySTL]) {
  const mesh = stlGeometry(data);
  assert.equal(mesh.attributes.position.count, 12);
  assert.ok(Math.abs(volume(mesh) - 1000 / 6) < 1e-4);
  assert.equal(mesh.boundingBox.max.y, 10);
  assert.equal(mesh.boundingBox.min.z, -10);
  assert.ok(mesh.attributes.normal.array.every(Number.isFinite));
}
assert.throws(() => stlGeometry(new ArrayBuffer(20)), /incomplete/);
assert.throws(
  () =>
    stlGeometry(
      new TextEncoder().encode(
        "solid empty\n" + " ".repeat(100) + "endsolid empty",
      ).buffer,
    ),
  /no valid triangles/,
);
const truncated = new ArrayBuffer(84);
new DataView(truncated).setUint32(80, 100000000, true);
assert.throws(() => stlGeometry(truncated), /truncated/);
console.log(
  "PASS ASCII and binary STL (including solid-prefixed binary), Z-up conversion, normals, volume, and malformed-file validation",
);

const guideModule = await cache.get(root + "/js/rotation-guides.js");
const { ROTATION_AXES, rotationPoint, rotationArc } = guideModule.namespace;
for (const { axis } of ROTATION_AXES) {
  const normal = new three.Vector3();
  normal[axis] = 1;
  const start = rotationPoint(axis, new three.Vector3(), 1, 0),
    expected = start.clone().applyAxisAngle(normal, 0.7),
    actual = rotationPoint(axis, new three.Vector3(), 1, 0.7);
  assert.ok(
    actual.distanceTo(expected) < 1e-10,
    `${axis} arrow follows positive rotation`,
  );
  const points = rotationArc(axis, new three.Vector3(2, 3, 4), 9);
  assert.equal(points.length, 81);
  assert.ok(
    points.every(
      (p) => Math.abs(p.distanceTo(new three.Vector3(2, 3, 4)) - 9) < 1e-9,
    ),
  );
}
console.log(
  "PASS every direction arrow follows the same positive rotation as the transformation engine",
);
