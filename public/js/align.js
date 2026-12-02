import * as THREE from "three";
const $ = (selector) => document.querySelector(selector);
const AXES = [
  ["x", "X", ["Left", "Center X", "Right"]],
  ["z", "Y", ["Front", "Center Y", "Back"]],
  ["y", "Z", ["Bottom", "Middle Z", "Top"]],
];
const ANCHORS = ["min", "center", "max"];
const value = (box, axis, anchor) =>
  anchor === "center" ? (box.min[axis] + box.max[axis]) / 2 : box[anchor][axis];

export function mountAlign(api) {
  let session = null;
  const preview = new THREE.Group();
  preview.name = "Alignment preview";
  api.scene.add(preview);
  const referenceOutline = new THREE.Box3Helper(new THREE.Box3(), 0x00a7bd);
  referenceOutline.visible = false;
  api.scene.add(referenceOutline);
  const layer = document.createElement("div");
  layer.id = "alignment-controls";
  layer.hidden = true;
  layer.innerHTML =
    '<svg class="alignment-guides"></svg>' +
    AXES.map(([axis, label, names]) =>
      ANCHORS.map(
        (anchor, i) =>
          `<button class="alignment-dot" data-align-axis="${axis}" data-align-anchor="${anchor}" aria-label="${names[i]}" title="${names[i]}"></button>`,
      ).join(""),
    ).join("");
  $("#viewport").append(layer);
  const panel = document.createElement("section");
  panel.id = "alignment-panel";
  panel.hidden = true;
  panel.innerHTML =
    '<h3>Align</h3><p>Hover a dot to preview. Click a dot to align that axis.</p><p class="align-reference"></p><div><button class="align-bounds">Use selection bounds</button><button class="align-done">Done</button></div>';
  $("#viewport").append(panel);
  panel.querySelector(".align-done").onclick = cancel;
  panel.querySelector(".align-bounds").onclick = () => {
    if (session) {
      session.reference = null;
      clearPreview();
      refresh();
    }
  };
  function items() {
    if (!session) return [];
    return session.ids
      .map((id) => ({
        f: api.getDoc().features.find((f) => f.id === id),
        m: api.getMeshes().get(id),
      }))
      .filter((x) => x.f && x.m?.visible);
  }
  function bounds(list) {
    return list.reduce(
      (box, item) => box.union(item.m.geometry.boundingBox),
      new THREE.Box3(),
    );
  }
  function referenceBox(list) {
    return session.reference !== null
      ? list.find((x) => x.f.id === session.reference)?.m.geometry.boundingBox
      : bounds(list);
  }
  function clearPreview() {
    preview.traverse((object) => {
      object.geometry?.dispose();
      object.material?.dispose();
    });
    preview.clear();
  }
  function cancel() {
    session = null;
    clearPreview();
    referenceOutline.visible = false;
    layer.hidden = true;
    panel.hidden = true;
    $("#align-shapes").classList.remove("active");
  }
  function open(ids, reference = null) {
    const valid = ids.filter((id) => api.getMeshes().get(id)?.visible);
    if (valid.length < 2)
      return api.flash("Choose at least two shapes to align.");
    api.prepare();
    clearPreview();
    session = {
      ids: [...new Set(valid)],
      reference: valid.includes(reference) ? reference : null,
    };
    layer.hidden = false;
    panel.hidden = false;
    $("#shape-handles").hidden = true;
    api.select(session.ids);
    refresh();
  }
  function deltas(axis, anchor) {
    const list = items(),
      box = referenceBox(list);
    if (!box) return [];
    const target = value(box, axis, anchor);
    return list
      .filter((x) => x.f.id !== session.reference)
      .map((item) => {
        const delta = new THREE.Vector3();
        delta[axis] = target - value(item.m.geometry.boundingBox, axis, anchor);
        return { ...item, delta };
      });
  }
  function showPreview(axis, anchor) {
    clearPreview();
    if (!session) return;
    for (const { f, m, delta } of deltas(axis, anchor)) {
      if (f.locked || delta.lengthSq() < 1e-12) continue;
      const ghost = new THREE.Mesh(
        (api.previewMesh?.(f.id) || m).geometry.clone(),
        new THREE.MeshBasicMaterial({
          color: 0xf5a044,
          transparent: true,
          opacity: 0.24,
          depthWrite: false,
        }),
      );
      ghost.position.copy(delta);
      ghost.add(
        new THREE.LineSegments(
          new THREE.EdgesGeometry((api.previewMesh?.(f.id) || m).geometry),
          new THREE.LineBasicMaterial({
            color: 0xd48126,
            transparent: true,
            opacity: 0.8,
          }),
        ),
      );
      preview.add(ghost);
    }
  }
  function apply(axis, anchor) {
    if (!session) return;
    const moves = deltas(axis, anchor).filter(
      (x) => x.delta.lengthSq() > 1e-12,
    );
    if (moves.some((x) => x.f.locked))
      return api.flash(
        "Click the locked shape to use it as the stationary reference.",
      );
    clearPreview();
    for (const item of moves)
      api.transform([item], new THREE.Matrix4().makeTranslation(...item.delta));
    if (moves.length) api.finish();
    refresh();
  }
  layer.addEventListener("pointerdown", (event) => event.stopPropagation());
  layer.addEventListener("click", (event) => {
    const dot = event.target.closest("[data-align-axis]");
    if (dot) apply(dot.dataset.alignAxis, dot.dataset.alignAnchor);
  });
  for (const eventName of ["pointerover", "focusin"])
    layer.addEventListener(eventName, (event) => {
      const dot = event.target.closest("[data-align-axis]");
      if (dot) showPreview(dot.dataset.alignAxis, dot.dataset.alignAnchor);
    });
  for (const eventName of ["pointerout", "focusout"])
    layer.addEventListener(eventName, (event) => {
      const dot = event.target.closest("[data-align-axis]");
      if (dot && !dot.contains(event.relatedTarget)) clearPreview();
    });
  function project(point) {
    const p = point.clone().project(api.camera),
      rect = api.canvas.getBoundingClientRect();
    return {
      x: ((p.x + 1) * rect.width) / 2,
      y: ((1 - p.y) * rect.height) / 2,
      z: p.z,
    };
  }
  function refresh() {
    if (!session) return;
    const list = items();
    if (
      list.length !== session.ids.length ||
      api.getMode() !== "idle" ||
      !$("#home-page").hidden
    ) {
      cancel();
      return;
    }
    const box = referenceBox(list);
    if (!box) {
      cancel();
      return;
    }
    const center = box.getCenter(new THREE.Vector3()),
      rect = api.canvas.getBoundingClientRect();
    const unitsPerPixel =
        (2 *
          api.camera.position.distanceTo(center) *
          Math.tan((api.camera.fov * Math.PI) / 360)) /
        Math.max(rect.height, 1),
      offset = unitsPerPixel * 25;
    const sideX =
        api.camera.position.x >= center.x
          ? box.max.x + offset
          : box.min.x - offset,
      sideZ =
        api.camera.position.z >= center.z
          ? box.max.z + offset
          : box.min.z - offset;
    const verticalX =
      api.camera.position.x >= center.x
        ? box.min.x - offset
        : box.max.x + offset;
    const guides = [];
    for (const [axis, label, names] of AXES) {
      const points = ANCHORS.map((anchor) => {
        const point = new THREE.Vector3(sideX, box.min.y, sideZ);
        if (axis === "x") point.x = value(box, axis, anchor);
        else if (axis === "z") point.z = value(box, axis, anchor);
        else {
          point.x = verticalX;
          point.y = value(box, axis, anchor);
        }
        return project(point);
      });
      // Keep the three choices reachable when an axis points straight into the camera.
      if (
        Math.hypot(points[2].x - points[0].x, points[2].y - points[0].y) < 40
      ) {
        const middle = points[1];
        for (let i = 0; i < 3; i++) {
          points[i] = {
            ...middle,
            x: middle.x + (axis === "y" ? 0 : (i - 1) * 22),
            y: middle.y + (axis === "y" ? (1 - i) * 22 : 0),
          };
        }
      }
      guides.push(
        `<line x1="${points[0].x}" y1="${points[0].y}" x2="${points[2].x}" y2="${points[2].y}"/>`,
      );
      ANCHORS.forEach((anchor, i) => {
        const dot = layer.querySelector(
            `[data-align-axis="${axis}"][data-align-anchor="${anchor}"]`,
          ),
          aligned = deltas(axis, anchor).every(
            (x) => Math.abs(x.delta[axis]) < 1e-5,
          );
        dot.style.left = `${points[i].x}px`;
        dot.style.top = `${points[i].y}px`;
        dot.hidden = points[i].z > 1;
        dot.classList.toggle("aligned", aligned);
        dot.title = aligned ? `${names[i]} · Aligned` : names[i];
        dot.setAttribute("aria-pressed", String(aligned));
      });
    }
    layer.querySelector("svg").innerHTML = guides.join("");
    $("#align-shapes").classList.add("active");
    referenceOutline.visible = session.reference !== null;
    if (referenceOutline.visible) referenceOutline.box.copy(box);
    const reference = list.find((x) => x.f.id === session.reference);
    panel.querySelector(".align-reference").textContent = reference
      ? `${reference.f.name || "Shape"} stays fixed. Click another selected shape to change the reference.`
      : "Using the whole selection. Click a selected shape to keep it fixed.";
    panel.querySelector(".align-bounds").disabled = session.reference === null;
  }
  function pointerDown(event) {
    if (!session) return false;
    api.setRay(event);
    const hit = api.raycaster.intersectObjects(
      [...api.getMeshes().values()].filter((m) => m.visible),
      false,
    )[0];
    if (!hit) {
      cancel();
      return true;
    }
    const id = hit.object.userData.featureId;
    if (!session.ids.includes(id)) {
      cancel();
      return false;
    }
    session.reference = id;
    clearPreview();
    refresh();
    return true;
  }
  window.addEventListener("tiara-selection", () => {
    if (!session) return;
    const ids = api.ids().filter((id) => api.getMeshes().get(id)?.visible);
    if (ids.length < 2) {
      cancel();
      return;
    }
    if (
      ids.length !== session.ids.length ||
      ids.some((id) => !session.ids.includes(id))
    ) {
      session.ids = ids;
      if (!ids.includes(session.reference)) session.reference = null;
      clearPreview();
      refresh();
    }
  });
  window.addEventListener("tiara-change", () => {
    clearPreview();
    refresh();
  });
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") cancel();
    },
    true,
  );
  function animate() {
    refresh();
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);
  return {
    open,
    cancel,
    pointerDown,
    refresh,
    get active() {
      return session !== null;
    },
  };
}
