import * as THREE from "three";
import {
  ROTATION_AXES,
  rotationAxis,
  rotationArc,
  svgPath,
} from "../js/rotation-guides.js";
const $ = (s) => document.querySelector(s),
  host = $("#rotation-demo"),
  canvas = host.querySelector("canvas"),
  svg = host.querySelector("svg");
let axis = "y",
  angle = 0,
  renderer,
  scene,
  camera,
  model,
  drag = null;
const center = new THREE.Vector3(0, 10, 0),
  ray = new THREE.Raycaster();
svg.innerHTML =
  "<defs>" +
  ROTATION_AXES.map(
    (a) =>
      `<marker id="demo-arrow-${a.axis}" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L8 4L0 8Z" fill="${a.color}"/></marker>`,
  ).join("") +
  '</defs><path class="demo-axis"/><path class="demo-hit"/><path class="demo-arc" tabindex="0" role="slider" aria-valuemin="-180" aria-valuemax="180"/><text class="demo-label"/>';
function update() {
  const meta = rotationAxis(axis),
    value = `${meta.label} ${angle >= 0 ? "+" : ""}${angle}°`;
  $("#angle-output").textContent = value;
  $("#angle-output").style.color = meta.color;
  $("#demo-angle").value = angle;
  $("#demo-angle").style.accentColor = meta.color;
  for (const button of document.querySelectorAll("[data-axis]"))
    button.setAttribute("aria-pressed", String(button.dataset.axis === axis));
  const arc = svg.querySelector(".demo-arc");
  arc.setAttribute(
    "aria-label",
    `${meta.label} axis: ${meta.action}. Arrow shows positive rotation.`,
  );
  arc.setAttribute("aria-valuenow", String(angle));
  arc.setAttribute("aria-valuetext", value);
  if (!renderer) return;
  const normal = new THREE.Vector3();
  normal[axis] = 1;
  model.quaternion.setFromAxisAngle(normal, (angle * Math.PI) / 180);
  renderer.render(scene, camera);
  const w = host.clientWidth,
    h = host.clientHeight,
    project = (p) => {
      const q = p.clone().project(camera);
      return { x: ((q.x + 1) * w) / 2, y: ((1 - q.y) * h) / 2 };
    };
  const points = rotationArc(axis, center, 25).map(project),
    path = svgPath(points);
  for (const node of svg.querySelectorAll(".demo-hit,.demo-arc"))
    node.setAttribute("d", path);
  arc.setAttribute("stroke", meta.color);
  arc.setAttribute("marker-end", `url(#demo-arrow-${axis})`);
  const line = svg.querySelector(".demo-axis");
  line.setAttribute(
    "d",
    svgPath([
      project(center.clone().addScaledVector(normal, -28)),
      project(center.clone().addScaledVector(normal, 28)),
    ]),
  );
  line.setAttribute("stroke", meta.color);
  const label = svg.querySelector("text"),
    p = points.at(-1);
  label.textContent = `${meta.label} · + direction`;
  label.setAttribute("x", p.x - 12);
  label.setAttribute("y", p.y - 13);
  label.setAttribute("fill", meta.color);
}
function setAngle(value) {
  angle = Math.max(-180, Math.min(180, Math.round(value)));
  update();
}
for (const button of document.querySelectorAll("[data-axis]"))
  button.onclick = () => {
    axis = button.dataset.axis;
    setAngle(0);
  };
$("#demo-angle").oninput = (e) => setAngle(Number(e.target.value));
$("#turn-back").onclick = () => setAngle(angle - 15);
$("#turn-forward").onclick = () => setAngle(angle + 15);
$("#reset-demo").onclick = () => setAngle(0);
function vectorAt(e) {
  const rect = host.getBoundingClientRect();
  ray.setFromCamera(
    new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      1 - ((e.clientY - rect.top) / rect.height) * 2,
    ),
    camera,
  );
  const normal = new THREE.Vector3();
  normal[axis] = 1;
  const point = ray.ray.intersectPlane(
    new THREE.Plane().setFromNormalAndCoplanarPoint(normal, center),
    new THREE.Vector3(),
  );
  return point?.sub(center).normalize();
}
svg.addEventListener("pointerdown", (e) => {
  if (!renderer || e.button !== 0 || !e.target.closest(".demo-hit,.demo-arc"))
    return;
  const vector = vectorAt(e);
  if (!vector) return;
  e.preventDefault();
  drag = { vector, angle };
  svg.setPointerCapture(e.pointerId);
});
svg.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const next = vectorAt(e);
  if (!next) return;
  const normal = new THREE.Vector3();
  normal[axis] = 1;
  setAngle(
    drag.angle +
      (Math.atan2(
        normal.dot(drag.vector.clone().cross(next)),
        drag.vector.dot(next),
      ) *
        180) /
        Math.PI,
  );
});
for (const type of ["pointerup", "pointercancel"])
  svg.addEventListener(type, (e) => {
    drag = null;
    if (svg.hasPointerCapture(e.pointerId))
      svg.releasePointerCapture(e.pointerId);
  });
svg.querySelector(".demo-arc").addEventListener("keydown", (e) => {
  if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key))
    return;
  e.preventDefault();
  setAngle(
    angle +
      (["ArrowRight", "ArrowUp"].includes(e.key) ? 1 : -1) *
        (e.shiftKey ? 45 : 1),
  );
});
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(38, 1, 0.1, 1000);
  camera.position.set(49, 42, 57);
  camera.lookAt(center);
  camera.updateMatrixWorld();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a97aa, 2.5));
  const light = new THREE.DirectionalLight(0xffffff, 2);
  light.position.set(-30, 50, 50);
  scene.add(light);
  const grid = new THREE.GridHelper(80, 16, 0xb3cdd7, 0xd6e5eb);
  scene.add(grid);
  model = new THREE.Group();
  model.position.copy(center);
  scene.add(model);
  const colors = [
    "#e79779",
    "#dfbc7a",
    "#baa4ec",
    "#83c6ba",
    "#769edc",
    "#d895b6",
  ];
  const materials = colors.map((color, i) => {
    const label = document.createElement("canvas");
    label.width = label.height = 128;
    const ctx = label.getContext("2d");
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 48px system-ui";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(i === 2 ? "TOP" : i === 4 ? "F" : "•", 64, 64);
    return new THREE.MeshStandardMaterial({
      map: new THREE.CanvasTexture(label),
      roughness: 0.75,
    });
  });
  const box = new THREE.BoxGeometry(20, 16, 12);
  model.add(new THREE.Mesh(box, materials));
  model.add(
    new THREE.LineSegments(
      new THREE.EdgesGeometry(box),
      new THREE.LineBasicMaterial({ color: 0x4d5f7a }),
    ),
  );
  const resize = () => {
    const w = Math.max(1, host.clientWidth),
      h = Math.max(1, host.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    update();
  };
  new ResizeObserver(resize).observe(host);
  resize();
} catch {
  renderer = null;
  $("#demo-error").hidden = false;
  canvas.hidden = true;
  svg.hidden = true;
}
update();
const checks = [...document.querySelectorAll("[data-lesson]")],
  progress = $("#lesson-progress"),
  key = "tiaracad-tutorial-progress-v1";
let completed = [];
try {
  const saved = JSON.parse(localStorage.getItem(key) || "[]");
  if (Array.isArray(saved)) completed = saved;
} catch {}
function showProgress() {
  progress.textContent = `${checks.filter((c) => c.checked).length} of ${checks.length} complete`;
}
for (const check of checks) {
  check.checked = completed.includes(check.dataset.lesson);
  check.onchange = () => {
    try {
      localStorage.setItem(
        key,
        JSON.stringify(
          checks.filter((c) => c.checked).map((c) => c.dataset.lesson),
        ),
      );
    } catch {}
    showProgress();
  };
}
showProgress();
