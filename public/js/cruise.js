import * as THREE from "three";
const $ = (s) => document.querySelector(s);
export function mountCruise(api) {
  let enabled = false,
    mode = "shape",
    custom = null,
    choosingFace = false,
    drag = null;
  const overlay = document.createElement("div");
  overlay.id = "cruise-controls";
  overlay.hidden = true;
  overlay.innerHTML =
    '<button class="cruise-grip" aria-label="Drag shape onto a surface" title="Drag onto a surface. Shift places below it."></button><section class="cruise-panel"><h3>Cruise</h3><p>Drag the white grip onto a surface.</p><label>Reference plane<select><option value="shape">Shape</option><option value="workplane">Workplane</option><option value="custom">Custom face</option></select></label><button class="cruise-done">Done</button></section>';
  $("#viewport").append(overlay);
  const grip = overlay.querySelector(".cruise-grip"),
    panel = overlay.querySelector(".cruise-panel");
  function selection() {
    return api
      .ids()
      .map((id) => ({
        f: api.getDoc().features.find((f) => f.id === id),
        m: api.getMeshes().get(id),
      }))
      .filter((x) => x.f && x.m);
  }
  function frame() {
    const items = selection();
    if (!items.length) return null;
    if (mode === "custom" && custom) return custom;
    let normal = new THREE.Vector3(...api.getPlane().n);
    if (mode === "shape") {
      const matrix = new THREE.Matrix4().fromArray(
        items[0].f.matrix || new THREE.Matrix4().toArray(),
      );
      normal = new THREE.Vector3(0, 1, 0).transformDirection(matrix);
    }
    const box = new THREE.Box3();
    items.forEach((x) => box.union(x.m.geometry.boundingBox));
    const point = box.getCenter(new THREE.Vector3());
    let min = Infinity;
    for (const { m } of items) {
      const p = m.geometry.attributes.position;
      for (let i = 0; i < p.count; i++)
        min = Math.min(
          min,
          new THREE.Vector3().fromBufferAttribute(p, i).dot(normal),
        );
    }
    point.addScaledVector(normal, min - point.dot(normal));
    return { point, normal };
  }
  function clearDrag() {
    if (!drag) return;
    for (const item of drag.items) item.m.visible = !item.f.hidden;
    api.scene.remove(drag.ghost);
    drag.ghost.traverse((o) => {
      o.geometry?.dispose();
      o.material?.dispose();
    });
    drag = null;
    api.controls.enabled = true;
  }
  function cancel() {
    clearDrag();
    enabled = false;
    custom = null;
    choosingFace = false;
    overlay.hidden = true;
    $("#cruise-tool").classList.remove("active");
  }
  function enable() {
    api.prepare();
    enabled = true;
    custom = null;
    mode = "shape";
    overlay.querySelector("select").value = mode;
    refresh();
  }
  function toggle() {
    if (enabled) {
      cancel();
      return;
    }
    if (selection().length) enable();
    else
      api.objectTools.begin({
        name: "Cruise",
        count: 1,
        button: $("#cruise-tool"),
        firstLabel: "Click the shape to cruise.",
        complete: (ids) => {
          api.select(ids);
          enable();
        },
      });
  }
  $("#cruise-tool").onclick = toggle;
  overlay.querySelector(".cruise-done").onclick = cancel;
  overlay.querySelector("select").onchange = (e) => {
    clearDrag();
    mode = e.target.value;
    custom = null;
    choosingFace = mode === "custom";
    panel.querySelector("p").textContent = choosingFace
      ? "Click the source face to use as its reference."
      : "Drag the white grip onto a surface.";
    refresh();
  };
  function refresh() {
    if (!enabled) return;
    const items = selection();
    if (!items.length || api.getMode() !== "idle" || !$("#home-page").hidden) {
      cancel();
      return;
    }
    overlay.hidden = false;
    $("#cruise-tool").classList.add("active");
    grip.hidden = choosingFace;
    const f = frame();
    if (!f) return;
    const point = f.point.clone().project(api.camera),
      rect = api.canvas.getBoundingClientRect();
    grip.style.left = `${((point.x + 1) * rect.width) / 2}px`;
    grip.style.top = `${((1 - point.y) * rect.height) / 2}px`;
    grip.hidden = choosingFace || point.z > 1;
  }
  function pointerDown(e) {
    if (!enabled || !choosingFace) return false;
    api.setRay(e);
    const hit = api.raycaster.intersectObjects(
      selection().map((x) => x.m),
      false,
    )[0];
    if (hit) {
      custom = {
        point: hit.point.clone(),
        normal: hit.face.normal.clone().negate(),
      };
      choosingFace = false;
      panel.querySelector("p").textContent =
        "Drag the white grip onto a surface.";
      refresh();
    }
    return true;
  }
  grip.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const items = selection();
    if (items.some((x) => x.f.locked))
      return api.flash("Unlock the shape before cruising.");
    const source = frame();
    if (!source) return;
    const ghost = new THREE.Group();
    ghost.name = "Cruise preview";
    for (const { f, m } of items) {
      ghost.add(
        new THREE.Mesh(
          m.geometry.clone(),
          new THREE.MeshStandardMaterial({
            color: f.color || "#7795ce",
            transparent: true,
            opacity: 0.7,
            depthWrite: false,
          }),
        ),
      );
      m.visible = false;
    }
    api.scene.add(ghost);
    drag = { items, source, ghost, matrix: null };
    api.controls.enabled = false;
    api.canvas.setPointerCapture(e.pointerId);
  });
  function move(e) {
    if (!drag) return false;
    api.setRay(e);
    const ids = drag.items.map((x) => x.f.id),
      targets = [...api.getMeshes()]
        .filter(([id, m]) => !ids.includes(id) && m.visible && !m.userData.hole)
        .map(([, m]) => m);
    const hit = api.raycaster.intersectObjects(targets, false)[0];
    let point, normal;
    if (hit) {
      point = hit.point;
      normal = (hit.normal || hit.face.normal).clone().normalize();
    } else {
      const plane = api.getPlane();
      normal = new THREE.Vector3(...plane.n);
      point = api.raycaster.ray.intersectPlane(
        new THREE.Plane().setFromNormalAndCoplanarPoint(
          normal,
          new THREE.Vector3(...plane.o),
        ),
        new THREE.Vector3(),
      );
    }
    if (!point) {
      drag.matrix = null;
      drag.ghost.visible = false;
      return true;
    }
    if (e.shiftKey) normal.negate();
    const rotation = new THREE.Matrix4().makeRotationFromQuaternion(
      new THREE.Quaternion().setFromUnitVectors(drag.source.normal, normal),
    );
    drag.matrix = new THREE.Matrix4()
      .makeTranslation(...point)
      .multiply(rotation)
      .multiply(
        new THREE.Matrix4().makeTranslation(
          ...drag.source.point.clone().negate(),
        ),
      );
    drag.ghost.matrixAutoUpdate = false;
    drag.ghost.matrix.copy(drag.matrix);
    drag.ghost.visible = true;
    return true;
  }
  api.canvas.addEventListener(
    "pointermove",
    (e) => {
      if (move(e)) e.stopImmediatePropagation();
    },
    true,
  );
  api.canvas.addEventListener(
    "pointerup",
    (e) => {
      if (!drag) return;
      e.stopImmediatePropagation();
      move(e);
      const { items, matrix } = drag;
      if (matrix && custom) {
        custom.point.applyMatrix4(matrix);
        custom.normal.transformDirection(matrix);
      }
      clearDrag();
      if (api.canvas.hasPointerCapture(e.pointerId))
        api.canvas.releasePointerCapture(e.pointerId);
      if (matrix) {
        api.transform(items, matrix);
        api.finish();
      }
      refresh();
    },
    true,
  );
  api.canvas.addEventListener(
    "pointercancel",
    () => {
      clearDrag();
      refresh();
    },
    true,
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") cancel();
    },
    true,
  );
  window.addEventListener("tiara-change", refresh);
  window.addEventListener("tiara-selection", refresh);
  function animate() {
    refresh();
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);
  return {
    toggle,
    cancel,
    pointerDown,
    get active() {
      return enabled;
    },
  };
}
