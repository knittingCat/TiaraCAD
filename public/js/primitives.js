import * as THREE from "three";
import { RoundedBoxGeometry } from "../vendor/RoundedBoxGeometry.js";
export const SHAPES = [
  "Box",
  "Cylinder",
  "Sphere",
  "Cone",
  "Roof",
  "Wedge",
  "Torus",
  "Pyramid",
  "Tube",
  "Half Sphere",
  "Round Roof",
  "Polygon",
  "Star",
  "Heart",
  "Diamond",
  "Paraboloid",
  "Capsule",
];
export const hasSteps = (shape) =>
  !["Roof", "Wedge", "Pyramid", "Diamond", "Polygon", "Star"].includes(shape);
export function primitiveGeometry(f) {
  const p = f.params || {},
    steps = Math.round(
      Math.max(
        1,
        Math.min(64, Number(p.steps) || (f.shape === "Box" ? 10 : 32)),
      ),
    ),
    sides = Math.max(3, steps);
  let g;
  const extrude = (s, depth = 20) => {
    const g = new THREE.ExtrudeGeometry(s, {
      depth,
      bevelEnabled: false,
      curveSegments: steps,
    });
    g.rotateX(-Math.PI / 2);
    return g;
  };
  switch (f.shape) {
    case "Box": {
      const r = Math.max(0, Math.min(9.99, Number(p.radius) || 0));
      g = r
        ? new RoundedBoxGeometry(20, 20, 20, Math.min(steps, 20), r)
        : new THREE.BoxGeometry(20, 20, 20);
      break;
    }
    case "Cylinder":
      g = new THREE.CylinderGeometry(10, 10, 20, sides);
      break;
    case "Sphere":
      g = new THREE.SphereGeometry(
        10,
        Math.max(4, sides),
        Math.max(3, Math.round(sides / 2)),
      );
      break;
    case "Cone":
      g = new THREE.ConeGeometry(10, 20, sides);
      break;
    case "Polygon":
      g = new THREE.CylinderGeometry(
        10,
        10,
        20,
        Math.round(Math.max(3, Math.min(12, Number(p.sides) || 6))),
      );
      break;
    case "Pyramid":
      g = new THREE.ConeGeometry(Math.SQRT2 * 10, 20, 4);
      g.rotateY(Math.PI / 4);
      break;
    case "Torus":
      g = new THREE.TorusGeometry(
        7,
        3,
        Math.max(4, Math.round(sides / 2)),
        sides,
      );
      g.rotateX(Math.PI / 2);
      break;
    case "Tube": {
      const s = new THREE.Shape();
      s.absarc(0, 0, 10, 0, Math.PI * 2, false);
      const h = new THREE.Path();
      h.absarc(0, 0, 6, 0, Math.PI * 2, true);
      s.holes.push(h);
      g = extrude(s);
      break;
    }
    case "Roof":
    case "Wedge": {
      const s = new THREE.Shape();
      s.moveTo(-10, -10);
      s.lineTo(10, -10);
      s.lineTo(f.shape === "Roof" ? 0 : -10, 10);
      s.closePath();
      g = new THREE.ExtrudeGeometry(s, { depth: 20, bevelEnabled: false });
      g.translate(0, 0, -10);
      break;
    }
    case "Round Roof": {
      const s = new THREE.Shape();
      s.moveTo(-10, 0);
      s.absarc(0, 0, 10, Math.PI, 0, true);
      s.lineTo(-10, 0);
      s.closePath();
      g = new THREE.ExtrudeGeometry(s, {
        depth: 20,
        bevelEnabled: false,
        curveSegments: steps,
      });
      g.translate(0, 0, -10);
      break;
    }
    case "Half Sphere": {
      const profile = [new THREE.Vector2(0, 0)];
      for (let i = 0; i <= sides; i++) {
        const a = ((i / sides) * Math.PI) / 2;
        profile.push(
          new THREE.Vector2(
            i === sides ? 0 : 10 * Math.cos(a),
            10 * Math.sin(a),
          ),
        );
      }
      g = new THREE.LatheGeometry(profile, sides);
      break;
    }
    case "Paraboloid": {
      const profile = [new THREE.Vector2(0, 0)];
      for (let i = 1; i <= sides; i++)
        profile.push(
          new THREE.Vector2(10 * Math.sqrt(i / sides), (20 * i) / sides),
        );
      profile.push(new THREE.Vector2(0, 20));
      g = new THREE.LatheGeometry(profile, sides);
      break;
    }
    case "Star": {
      const s = new THREE.Shape();
      for (let i = 0; i < 10; i++) {
        const a = (i * Math.PI) / 5 + Math.PI / 2,
          r = i % 2 ? 4.5 : 10;
        i
          ? s.lineTo(Math.cos(a) * r, Math.sin(a) * r)
          : s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      s.closePath();
      g = extrude(s, 5);
      break;
    }
    case "Heart": {
      const s = new THREE.Shape();
      s.moveTo(0, 5);
      s.bezierCurveTo(-12, 16, -16, 0, 0, -10);
      s.bezierCurveTo(16, 0, 12, 16, 0, 5);
      s.closePath();
      g = extrude(s, 5);
      break;
    }
    case "Diamond":
      g = new THREE.OctahedronGeometry(10);
      break;
    case "Capsule":
      g = new THREE.CapsuleGeometry(
        5,
        10,
        Math.max(2, Math.round(sides / 4)),
        sides,
      );
      break;
    default:
      throw new Error("Unknown shape: " + f.shape);
  }
  g.computeBoundingBox();
  g.translate(0, -g.boundingBox.min.y, 0);
  return g;
}
