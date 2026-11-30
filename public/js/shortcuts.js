import * as THREE from "three";
import { frameFromNormal, frameMatrix } from "./geometry.js";
// Mappings follow Autodesk's 3D editor shortcut sheet. Ctrl also accepts Command.
export const SHORTCUTS = [
  ["View", "F", "Fit selection"],
  ["View", "+ / −", "Zoom"],
  ["View", "Right drag / Ctrl + left drag", "Orbit"],
  ["View", "Middle drag / Shift + right drag", "Pan"],
  ["Shapes", "Ctrl + G", "Union group"],
  ["Shapes", "Ctrl + Shift + G", "Ungroup"],
  ["Shapes", "Ctrl + B", "Bundle group"],
  ["Shapes", "Ctrl + I", "Intersect group"],
  ["Shapes", "H / S", "Hole / solid"],
  ["Shapes", "T", "Toggle transparency"],
  ["Shapes", "Ctrl + L", "Lock / unlock"],
  ["Shapes", "Ctrl + H", "Hide selection"],
  ["Shapes", "Ctrl + Shift + H", "Show all"],
  ["Helpers", "W", "Place workplane"],
  ["Helpers", "Shift + W", "Workplane at selected shape"],
  ["Helpers", "E", "Show shape workplane"],
  ["Helpers", "Shift while placing workplane", "Flip up direction"],
  ["Helpers", "R", "Place ruler"],
  ["Helpers", "N", "Place note"],
  ["Helpers", "C", "Cruise: mate two faces"],
  ["Transform", "D", "Drop to workplane"],
  ["Transform", "Arrow keys", "Move by grid step"],
  ["Transform", "Shift + arrow keys", "Move by 10 grid steps"],
  ["Transform", "Ctrl + Up / Down", "Raise / lower"],
  ["Transform", "L", "Align"],
  ["Transform", "M", "Mirror"],
  ["Transform", "Shift + rotation drag", "Snap rotation to 45°"],
  ["Transform", "Shift + resize drag", "Uniform scale"],
  ["Transform", "Alt + resize drag", "Scale about center"],
  ["Transform", "Shift + move drag", "Constrain to one axis"],
  ["Transform", "Alt + move / rotation drag", "Drag a copy"],
  ["Edit", "Ctrl + C / X / V", "Copy / cut / paste"],
  ["Edit", "Ctrl + D", "Duplicate and repeat transform"],
  ["Edit", "Ctrl + A", "Select all"],
  ["Edit", "Shift + click / marquee", "Add to selection"],
  ["Edit", "Delete / Backspace", "Delete"],
  ["Edit", "Ctrl + Z", "Undo"],
  ["Edit", "Ctrl + Y / Ctrl + Shift + Z", "Redo"],
  ["Edit", "Esc", "Cancel helper / clear selection"],
  ["Edit", "?", "Keyboard shortcuts"],
];
const $ = (s) => document.querySelector(s);
const identity = () => new THREE.Matrix4().toArray();
export function mountShortcuts(api) {
  const { camera, controls, canvas, scene } = api;
  let clipboard = [],
    repeat = null,
    helper = null,
    cruiseSource = null,
    showShapePlane = false;
  const helperLines = new THREE.Group();
  scene.add(helperLines);
  const shapePlane = new THREE.GridHelper(40, 8, 0xe9a846, 0xf3d295);
  shapePlane.visible = false;
  scene.add(shapePlane);
  const overlays = document.createElement("div");
  overlays.id = "helper-overlays";
  $("#viewport").append(overlays);
  const help = document.createElement("dialog");
  help.id = "shortcut-help";
  help.innerHTML =
    '<button class="close-dialog" aria-label="Close">✕</button><h2>Keyboard shortcuts</h2><p>Ctrl also works as Command on a Mac. Alt is Option.</p>' +
    ["View", "Shapes", "Helpers", "Transform", "Edit"]
      .map(
        (group) =>
          `<h3>${group}</h3><dl>${SHORTCUTS.filter((x) => x[0] === group)
            .map(
              ([, key, label]) =>
                `<div><dt>${label}</dt><dd><kbd>${key}</kbd></dd></div>`,
            )
            .join("")}</dl>`,
      )
      .join("");
  document.body.append(help);
  help.querySelector("button").onclick = () => help.close();
  const tools = [
    ["mirror-shapes", "Mirror", () => mirror()],
    ["ruler-tool", "Ruler", () => placeHelper("ruler")],
    ["note-tool", "Note", () => placeHelper("note")],
    ["cruise-tool", "Cruise", () => placeHelper("cruise")],
    ["show-hidden", "Show all", () => property("show")],
    ["keyboard-help", "Shortcuts", () => help.showModal()],
  ];
  for (const [id, label, action] of tools) {
    const b = document.createElement("button");
    b.id = id;
    b.textContent = label;
    b.onclick = action;
    $("#shape-toolbar").insertBefore(b, $("#advanced-toggle"));
  }
  function mutable() {
    const items = api.selected();
    if (!items.length) {
      api.flash("Select a shape first.");
      return null;
    }
    if (items.some((x) => x.f.locked)) {
      api.flash("Unlock the selection first (Ctrl/Command + L).");
      return null;
    }
    return items;
  }
  function property(kind) {
    const items = api.selected();
    if (kind === "show") {
      api.getDoc().features.forEach((f) => (f.hidden = false));
      api.finish();
      return;
    }
    if (!items.length) return api.flash("Select a shape first.");
    const locked = items.some((x) => x.f.locked);
    if (kind !== "lock" && locked)
      return api.flash("Unlock the selection first.");
    for (const { f } of items) {
      if (kind === "hole") f.hole = true;
      if (kind === "solid") {
        f.hole = false;
        f.transparent = false;
      }
      if (kind === "transparent") f.transparent = !f.transparent;
      if (kind === "lock") f.locked = !locked;
      if (kind === "hide") f.hidden = true;
    }
    if (kind === "hide") api.select([]);
    api.finish();
  }
  function snapshot() {
    return api.selected().map(({ f, m }) => {
      const copy = {
        ...structuredClone(f),
        type: "solid",
        positions: Array.from(m.geometry.attributes.position.array),
        normals: Array.from(m.geometry.attributes.normal.array),
        matrix: identity(),
      };
      if (copy.children && f.matrix)
        for (const child of copy.children)
          child.matrix = new THREE.Matrix4()
            .fromArray(f.matrix)
            .multiply(new THREE.Matrix4().fromArray(child.matrix || identity()))
            .toArray();
      return copy;
    });
  }
  function paste(features, delta = new THREE.Matrix4()) {
    if (!features.length) return [];
    const doc = api.getDoc(),
      ids = [];
    function renew(f) {
      f.id = api.newId();
      if (f.children) f.children.forEach(renew);
      return f;
    }
    for (const source of features) {
      const f = renew(structuredClone(source));
      f.locked = false;
      f.hidden = false;
      f.matrix = delta
        .clone()
        .multiply(new THREE.Matrix4().fromArray(f.matrix || identity()))
        .toArray();
      doc.features.push(f);
      doc.timeline.push({ kind: "feature", id: f.id });
      ids.push(f.id);
    }
    api.select(ids);
    api.finish();
    return ids;
  }
  function copySelection(duplicate = false) {
    const items = mutable();
    if (!items) return;
    if (duplicate) return paste(snapshot());
    clipboard = snapshot();
    api.flash(
      `${clipboard.length} shape${clipboard.length === 1 ? "" : "s"} copied.`,
    );
  }
  function duplicate() {
    const items = mutable();
    if (!items) return;
    let delta = new THREE.Matrix4();
    if (repeat && JSON.stringify(api.ids()) === JSON.stringify(repeat.ids))
      delta = new THREE.Matrix4()
        .fromArray(items[0].f.matrix || identity())
        .multiply(new THREE.Matrix4().fromArray(repeat.reference).invert());
    const current = items.map((x) => structuredClone(x.f)),
      reference = items[0].f.matrix?.slice() || identity();
    const ids = paste(current, delta);
    repeat = { ids, reference };
  }
  function mirror() {
    if (!mutable()) return;
    api.dialog(
      "Mirror shapes",
      '<p>Flip the selected shapes around their shared center.</p><label>Axis<select name="axis"><option value="x">X · left / right</option><option value="z">Y · front / back</option><option value="y">Z · height</option></select></label>',
      (data) => {
        const items = mutable();
        if (!items) return;
        const center = api.boxOf(items).getCenter(new THREE.Vector3()),
          s = new THREE.Vector3(1, 1, 1);
        s[data.get("axis")] = -1;
        api.transform(
          items,
          new THREE.Matrix4()
            .makeTranslation(...center)
            .multiply(new THREE.Matrix4().makeScale(...s))
            .multiply(
              new THREE.Matrix4().makeTranslation(...center.clone().negate()),
            ),
        );
        api.finish();
      },
    );
  }
  function fit() {
    const items = api.selected();
    if (!items.length) return api.setView("home");
    const box = api.boxOf(items),
      center = box.getCenter(new THREE.Vector3()),
      radius = box.getSize(new THREE.Vector3()).length() / 2;
    const direction = camera.position.clone().sub(controls.target).normalize();
    const dist = Math.max(
      20,
      (radius / Math.sin((camera.fov * Math.PI) / 360)) * 1.25,
    );
    controls.target.copy(center);
    camera.position.copy(center).addScaledVector(direction, dist);
    camera.updateProjectionMatrix();
  }
  function zoom(factor) {
    camera.position
      .sub(controls.target)
      .multiplyScalar(factor)
      .add(controls.target);
    camera.updateProjectionMatrix();
  }
  function nudge(e) {
    const items = mutable();
    if (!items) return;
    const amount = api.getSnap() * (e.shiftKey ? 10 : 1),
      plane = api.getPlane();
    let delta;
    if ((e.ctrlKey || e.metaKey) && ["ArrowUp", "ArrowDown"].includes(e.key))
      delta = new THREE.Vector3(...plane.n).multiplyScalar(
        e.key === "ArrowUp" ? amount : -amount,
      );
    else
      delta = new THREE.Vector3(
        ...(["ArrowLeft", "ArrowRight"].includes(e.key) ? plane.u : plane.v),
      ).multiplyScalar(
        ["ArrowRight", "ArrowUp"].includes(e.key) ? amount : -amount,
      );
    api.transform(items, new THREE.Matrix4().makeTranslation(...delta));
    api.finish();
  }
  function drop() {
    const items = mutable();
    if (!items) return;
    const plane = api.getPlane(),
      n = new THREE.Vector3(...plane.n),
      origin = new THREE.Vector3(...plane.o);
    for (const item of items) {
      const p = item.m.geometry.attributes.position;
      let nearest = Infinity;
      for (let i = 0; i < p.count; i++)
        nearest = Math.min(
          nearest,
          new THREE.Vector3().fromBufferAttribute(p, i).sub(origin).dot(n),
        );
      api.transform(
        [item],
        new THREE.Matrix4().makeTranslation(
          ...n.clone().multiplyScalar(-nearest),
        ),
      );
    }
    api.finish();
  }
  function shapeFrame() {
    const items = api.selected();
    if (!items.length) {
      api.flash("Select a shape first.");
      return null;
    }
    const { f, m } = items[0],
      matrix = new THREE.Matrix4().fromArray(f.matrix || identity()),
      normal = new THREE.Vector3(0, 1, 0).transformDirection(matrix);
    const point = m.geometry.boundingBox.getCenter(new THREE.Vector3());
    point.y = m.geometry.boundingBox.min.y;
    const frame = frameFromNormal(normal.toArray(), point.toArray());
    frame.o = point.toArray();
    return frame;
  }
  function placeHelper(kind) {
    if (kind === "cruise" && !mutable()) return;
    helper = helper === kind ? null : kind;
    cruiseSource = null;
    api.flash(
      helper === "ruler"
        ? "Click the workplane to place the ruler."
        : helper === "note"
          ? "Click the workplane to place a note."
          : helper === "cruise"
            ? "Click a face on your selected shape, then a target face to mate them."
            : "Helper cancelled.",
    );
  }
  function pointOnPlane(event) {
    api.setRay(event);
    const plane = api.getPlane();
    return api.raycaster.ray.intersectPlane(
      new THREE.Plane().setFromNormalAndCoplanarPoint(
        new THREE.Vector3(...plane.n),
        new THREE.Vector3(...plane.o),
      ),
      new THREE.Vector3(),
    );
  }
  function pointerDown(event) {
    controls.mouseButtons.LEFT =
      event.ctrlKey || event.metaKey ? THREE.MOUSE.ROTATE : -1;
    if (!helper) return false;
    if (helper === "cruise") {
      api.setRay(event);
      const hit = api.raycaster.intersectObjects(
        [...api.getMeshes().values()].filter((m) => m.visible),
        false,
      )[0];
      if (!hit) return true;
      if (!cruiseSource) {
        if (!api.ids().includes(hit.object.userData.featureId)) {
          api.flash("Choose a face on the selected shape first.");
          return true;
        }
        cruiseSource = {
          point: hit.point.clone(),
          normal: hit.face.normal.clone(),
          ids: api.ids().slice(),
        };
        api.flash("Now click a face on another shape.");
        return true;
      }
      if (cruiseSource.ids.includes(hit.object.userData.featureId)) {
        api.flash("Choose a different shape for the target face.");
        return true;
      }
      const items = mutable();
      if (!items) return true;
      const rotation = new THREE.Matrix4().makeRotationFromQuaternion(
        new THREE.Quaternion().setFromUnitVectors(
          cruiseSource.normal,
          hit.face.normal.clone().negate(),
        ),
      );
      api.transform(
        items,
        new THREE.Matrix4()
          .makeTranslation(...hit.point)
          .multiply(rotation)
          .multiply(
            new THREE.Matrix4().makeTranslation(
              ...cruiseSource.point.clone().negate(),
            ),
          ),
      );
      helper = null;
      cruiseSource = null;
      api.finish();
      return true;
    }
    const point = pointOnPlane(event);
    if (!point) return true;
    if (helper === "ruler") {
      api.getDoc().ruler = point.toArray();
      helper = null;
      api.finish();
    } else if (helper === "note") {
      helper = null;
      api.dialog(
        "Add note",
        '<label>Note<textarea name="note" rows="4" maxlength="500" required></textarea></label>',
        (data) => {
          const doc = api.getDoc();
          (doc.notes ||= []).push({
            id: api.newId(),
            point: point.toArray(),
            text: String(data.get("note")),
          });
          api.finish();
        },
      );
    }
    return true;
  }
  function updateHelpers() {
    helperLines.traverse((o) => {
      o.geometry?.dispose();
      o.material?.dispose();
    });
    helperLines.clear();
    const doc = api.getDoc();
    if (doc.ruler) {
      const p = new THREE.Vector3(...doc.ruler),
        points = [];
      for (let i = 0; i <= 100; i++) {
        points.push(
          p.clone().add(new THREE.Vector3(i, 0, 0)),
          p.clone().add(new THREE.Vector3(i, 0, i % 10 === 0 ? 3 : 1)),
          p.clone().add(new THREE.Vector3(0, 0, i)),
          p.clone().add(new THREE.Vector3(i % 10 === 0 ? 3 : 1, 0, i)),
        );
      }
      helperLines.add(
        new THREE.LineSegments(
          new THREE.BufferGeometry().setFromPoints(points),
          new THREE.LineBasicMaterial({ color: 0x2a9f91 }),
        ),
      );
    }
    overlays.replaceChildren();
    for (const note of doc.notes || []) {
      const button = document.createElement("button");
      button.className = "design-note";
      button.textContent = note.text;
      button.dataset.note = note.id;
      button.title = "Edit note";
      button.onclick = () => {
        api.dialog(
          "Edit note",
          '<label>Note<textarea name="note" rows="4" maxlength="500"></textarea></label><p>Clear the text to remove this note.</p>',
          (data) => {
            const text = String(data.get("note")).trim();
            if (text) note.text = text;
            else doc.notes = doc.notes.filter((n) => n.id !== note.id);
            api.finish();
          },
        );
        $("#tool-dialog textarea").value = note.text;
      };
      overlays.append(button);
    }
    if (doc.ruler) {
      const ruler = document.createElement("button");
      ruler.className = "ruler-readout";
      ruler.dataset.ruler = "true";
      ruler.title = "Click to remove ruler";
      const box = api.selected().length ? api.boxOf(api.selected()) : null;
      const position = box
        ? box.min.clone().sub(new THREE.Vector3(...doc.ruler))
        : new THREE.Vector3();
      ruler.textContent = `Ruler · X ${position.x.toFixed(1)} · Y ${position.z.toFixed(1)} · Z ${position.y.toFixed(1)} mm ×`;
      ruler.onclick = () => {
        delete doc.ruler;
        api.finish();
      };
      overlays.append(ruler);
    }
    if (showShapePlane) {
      const frame = shapeFrame();
      if (frame) {
        shapePlane.matrixAutoUpdate = false;
        shapePlane.matrix.copy(
          frameMatrix(frame).multiply(
            new THREE.Matrix4().makeRotationX(Math.PI / 2),
          ),
        );
      }
    }
    shapePlane.visible = showShapePlane && api.selected().length > 0;
  }
  function projectNotes() {
    const rect = canvas.getBoundingClientRect();
    for (const note of api.getDoc().notes || []) {
      const button = overlays.querySelector(`[data-note="${note.id}"]`);
      if (!button) continue;
      const p = new THREE.Vector3(...note.point).project(camera);
      button.style.left = `${((p.x + 1) * rect.width) / 2}px`;
      button.style.top = `${((1 - p.y) * rect.height) / 2}px`;
      button.hidden = p.z > 1;
    }
    requestAnimationFrame(projectNotes);
  }
  window.addEventListener("tiara-change", updateHelpers);
  window.addEventListener("tiara-selection", updateHelpers);
  window.addEventListener(
    "keydown",
    (e) => {
      if (
        api.getMode() !== "idle" ||
        !$("#home-page").hidden ||
        e.target.matches?.("input,select,textarea,[contenteditable=true]") ||
        document.querySelector("dialog[open]")
      )
        return;
      const key = e.key.toLowerCase(),
        mod = e.ctrlKey || e.metaKey;
      let action;
      if (mod) {
        action = {
          g: () => $(e.shiftKey ? "#ungroup-shapes" : "#group-shapes").click(),
          b: () => api.groupShapes("bundle"),
          i: () => api.groupShapes("intersect"),
          l: () => property("lock"),
          h: () => property(e.shiftKey ? "show" : "hide"),
          c: () => copySelection(),
          x: () => {
            if (mutable()) {
              copySelection();
              api.remove();
            }
          },
          v: () => paste(clipboard),
          d: duplicate,
          a: () =>
            api.select(
              api
                .getDoc()
                .features.filter((f) => !f.hidden)
                .map((f) => f.id),
            ),
          z: () => (e.shiftKey ? api.redo() : api.undo()),
          y: () => api.redo(),
        }[key];
      } else
        action = {
          h: () => property("hole"),
          s: () => property("solid"),
          t: () => property("transparent"),
          d: drop,
          l: () => $("#align-shapes").click(),
          m: mirror,
          w: () => {
            if (e.shiftKey) {
              const frame = shapeFrame();
              if (frame) api.setPlane(frame);
            } else $("#workplane-tool").click();
          },
          e: () => {
            showShapePlane = !showShapePlane;
            updateHelpers();
          },
          r: () => placeHelper("ruler"),
          n: () => placeHelper("note"),
          c: () => placeHelper("cruise"),
          f: fit,
          "+": () => zoom(0.8),
          "=": () => zoom(0.8),
          "-": () => zoom(1.25),
          "?": () => help.showModal(),
          delete: () => {
            if (mutable()) api.remove();
          },
          backspace: () => {
            if (mutable()) api.remove();
          },
          escape: () => {
            helper = null;
            cruiseSource = null;
            $("#workplane-tool").classList.remove("active");
            api.cancelPlane?.();
            api.select([]);
          },
        }[key];
      if (e.key.startsWith("Arrow")) action = () => nudge(e);
      if (action) {
        e.preventDefault();
        e.stopImmediatePropagation();
        action();
      }
    },
    true,
  );
  canvas.addEventListener(
    "pointerdown",
    (event) => {
      if (api.getMode() !== "idle") return;
      controls.enableRotate = true;
      controls.mouseButtons.LEFT =
        event.ctrlKey || event.metaKey ? THREE.MOUSE.ROTATE : -1;
    },
    true,
  );
  updateHelpers();
  projectNotes();
  return {
    property,
    copySelection,
    pointerDown,
    cancel: () => {
      helper = null;
      cruiseSource = null;
    },
  };
}
