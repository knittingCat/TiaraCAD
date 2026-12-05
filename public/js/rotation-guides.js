import * as THREE from "three";
// Viewer Y is CAD Z; viewer Z is the editor's CAD Y direction.
export const ROTATION_AXES = [
  {
    axis: "x",
    label: "X",
    kind: "rotate-x",
    color: "#ce554d",
    action: "tilt up and down",
  },
  {
    axis: "z",
    label: "Y",
    kind: "rotate-z",
    color: "#298b72",
    action: "tilt side to side",
  },
  {
    axis: "y",
    label: "Z",
    kind: "rotate",
    color: "#487bc8",
    action: "spin on the workplane",
  },
];
export const rotationAxis = (kind) =>
  ROTATION_AXES.find((a) => a.kind === kind || a.axis === kind);
// Increasing t is exactly the positive makeRotationAxis direction, for every axis.
export function rotationPoint(axis, center, radius, t) {
  const point = center.clone(),
    c = Math.cos(t) * radius,
    s = Math.sin(t) * radius;
  if (axis === "x") {
    point.y += c;
    point.z += s;
  } else if (axis === "y") {
    point.x += c;
    point.z -= s;
  } else {
    point.x += c;
    point.y += s;
  }
  return point;
}
export function rotationArc(
  axis,
  center,
  radius,
  start = 0.12 * Math.PI,
  sweep = 1.7 * Math.PI,
) {
  return Array.from({ length: 81 }, (_, i) =>
    rotationPoint(axis, center, radius, start + (i / 80) * sweep),
  );
}
export const svgPath = (points) =>
  points
    .map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(3)},${p.y.toFixed(3)}`)
    .join(" ");
export function miniRotationPath(axis, camera) {
  return svgPath(
    rotationArc(axis, new THREE.Vector3(), 1).map((p) => {
      p.transformDirection(camera.matrixWorldInverse);
      return { x: 16 + p.x * 11, y: 16 - p.y * 11 };
    }),
  );
}
