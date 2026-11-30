import * as THREE from "three";
import { SVGLoader } from "../vendor/SVGLoader.js";

// SVG is parsed as geometry, never inserted into the document or executed.
export function svgGeometry(source, width, thickness) {
  if (!(width > 0 && thickness > 0) || !Number.isFinite(width + thickness))
    throw new Error("Width and thickness must be positive numbers.");
  const xml = new DOMParser().parseFromString(source, "image/svg+xml");
  if (
    xml.querySelector("parsererror") ||
    xml.documentElement.localName !== "svg"
  )
    throw new Error("Choose a valid SVG file.");
  if (source.length > 2_000_000)
    throw new Error("Choose an SVG smaller than 2 MB.");
  const { paths } = new SVGLoader().parse(source);
  const shapes = paths
    .filter(
      (path) =>
        path.userData.style.fill !== "none" &&
        Number(path.userData.style.fillOpacity ?? 1) > 0,
    )
    .flatMap((path) => SVGLoader.createShapes(path));
  if (!shapes.length)
    throw new Error(
      "No filled shapes found. Convert text and strokes to outlined paths in your SVG editor first.",
    );
  const geometry = new THREE.ExtrudeGeometry(shapes, {
    depth: 1,
    bevelEnabled: false,
    curveSegments: 24,
  });
  geometry.computeBoundingBox();
  const box = geometry.boundingBox,
    size = box.getSize(new THREE.Vector3());
  if (size.x < 1e-8 || size.y < 1e-8)
    throw new Error("The SVG has no usable area.");
  const scale = width / size.x;
  geometry.translate(
    -(box.min.x + box.max.x) / 2,
    -(box.min.y + box.max.y) / 2,
    0,
  );
  geometry.scale(scale, scale, thickness);
  geometry.rotateX(-Math.PI / 2);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
