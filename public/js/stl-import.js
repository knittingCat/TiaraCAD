import { STLLoader } from "../vendor/STLLoader.js";
import { computePlanarFlags } from "./geometry.js";
// Match STEP import and STL export: file coordinates are Z-up, viewer is Y-up.
export function stlGeometry(data) {
  if (!(data instanceof ArrayBuffer))
    throw new Error("STL data must be a file buffer.");
  if (data.byteLength < 84)
    throw new Error("The STL file is empty or incomplete.");
  const reader = new DataView(data),
    expected = 84 + reader.getUint32(80, true) * 50;
  const ascii = /^\s*solid\b/.test(
    new TextDecoder().decode(new Uint8Array(data, 0, 80)),
  );
  if (!ascii && expected > data.byteLength)
    throw new Error("The binary STL is truncated.");
  let geometry;
  try {
    geometry = new STLLoader().parse(data);
  } catch {
    throw new Error("The STL file is malformed or incomplete.");
  }
  const p = geometry.attributes.position;
  if (!p || !p.count || p.count % 3 || !p.array.every(Number.isFinite)) {
    geometry.dispose();
    throw new Error("The STL file contains no valid triangles.");
  }
  geometry.rotateX(-Math.PI / 2);
  // Derive facet normals from winding rather than trusting missing/zero STL normals.
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return computePlanarFlags(geometry);
}
