import * as THREE from "three";
const $ = (s) => document.querySelector(s);
export function mountPivot(api) {
  let picking = false;
  const button = document.createElement("button");
  button.id = "pivot-tool";
  button.textContent = "Pivot rotate";
  $("#shape-toolbar").insertBefore(button, $("#align-shapes"));
  const marker = new THREE.Group();
  marker.add(new THREE.AxesHelper(15));
  const dot = new THREE.Mesh(
    new THREE.SphereGeometry(1.3, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0xf29c38, depthTest: false }),
  );
  dot.renderOrder = 20;
  marker.add(dot);
  api.scene.add(marker);
  function update() {
    const point = api.getDoc().pivot;
    marker.visible = Array.isArray(point) && point.length === 3;
    if (marker.visible) marker.position.fromArray(point);
    button.classList.toggle("active", picking || marker.visible);
  }
  function cancelPicking() {
    picking = false;
    update();
  }
  function configure() {
    const point = api.getDoc().pivot;
    if (!point) return beginPicking();
    api.dialog(
      "Rotate around pivot",
      `<p>Pick a point or enter its coordinates. The rotation handles also use this pivot.</p><div class="pivot-fields"><label>X (mm)<input name="x" type="number" step="any" value="${point[0]}" required></label><label>Y (mm)<input name="z" type="number" step="any" value="${point[2]}" required></label><label>Z (mm)<input name="y" type="number" step="any" value="${point[1]}" required></label></div><label>Axis<select name="axis"><option value="y">Z · vertical</option><option value="x">X · left / right</option><option value="z">Y · front / back</option></select></label><label>Angle (degrees)<input name="angle" type="number" step="any" value="90" required></label><div class="dialog-actions"><button id="pivot-pick" type="button">Pick another point</button><button id="pivot-reset" type="button">Use shape center</button></div>`,
      (data) => {
        const items = api.requireItems();
        if (!items) return;
        const pivot = new THREE.Vector3(
            Number(data.get("x")),
            Number(data.get("y")),
            Number(data.get("z")),
          ),
          angle = Number(data.get("angle"));
        if (![...pivot, angle].every(Number.isFinite))
          throw new Error("Enter finite coordinates and an angle.");
        const axis = new THREE.Vector3();
        axis[String(data.get("axis"))] = 1;
        const matrix = new THREE.Matrix4()
          .makeTranslation(...pivot)
          .multiply(
            new THREE.Matrix4().makeRotationAxis(axis, (angle * Math.PI) / 180),
          )
          .multiply(
            new THREE.Matrix4().makeTranslation(...pivot.clone().negate()),
          );
        api.getDoc().pivot = pivot.toArray();
        api.transform(items, matrix);
        api.finish();
      },
    );
    $("#pivot-pick").onclick = () => {
      $("#tool-dialog").close();
      beginPicking();
    };
    $("#pivot-reset").onclick = () => {
      delete api.getDoc().pivot;
      picking = false;
      $("#tool-dialog").close();
      api.finish();
    };
  }
  function beginPicking() {
    if (!api.requireItems()) return;
    api.cancelHelpers();
    api.cancelPlane();
    picking = true;
    update();
    api.flash("Pick the rotation pivot on a shape or the workplane.");
  }
  button.onclick = () => {
    if (!api.requireItems()) return;
    if (picking) cancelPicking();
    else if (api.getDoc().pivot) configure();
    else beginPicking();
  };
  function pointerDown(event) {
    if (!picking) return false;
    api.setRay(event);
    const hit = api.raycaster.intersectObjects(
      [...api.getMeshes().values()].filter((m) => m.visible),
      false,
    )[0];
    let point = hit?.point.clone();
    if (!point) {
      const plane = api.getPlane();
      point = api.raycaster.ray.intersectPlane(
        new THREE.Plane().setFromNormalAndCoplanarPoint(
          new THREE.Vector3(...plane.n),
          new THREE.Vector3(...plane.o),
        ),
        new THREE.Vector3(),
      );
    }
    if (point) {
      api.getDoc().pivot = point.toArray();
      picking = false;
      api.finish();
      configure();
    }
    return true;
  }
  window.addEventListener("tiara-change", update);
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") cancelPicking();
  });
  update();
  return { pointerDown, cancelPicking };
}
