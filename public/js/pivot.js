import * as THREE from "three";
const $ = (s) => document.querySelector(s);
export function mountPivot(api) {
  let state = null;
  const button = document.createElement("button");
  button.id = "pivot-tool";
  button.textContent = "Rotate around object";
  $("#shape-toolbar").insertBefore(button, $("#align-shapes"));
  function cancelPicking() {
    state = null;
    button.classList.remove("active");
  }
  function activate(ids) {
    api.cancelHelpers();
    api.cancelPlane();
    state = { source: ids[0], sources: ids.slice(0, -1), target: ids.at(-1) };
    api.select(state.sources);
    button.classList.add("active");
    api.flash(
      "Drag an axis arc to rotate the selection around the reference shape.",
    );
  }
  button.onclick = () => {
    if (state) {
      cancelPicking();
      return;
    }
    const ids = api.ids().filter((id) => api.getMeshes().get(id)?.visible);
    if (ids.length >= 2) {
      api.objectTools.cancel();
      activate(ids);
      return;
    }
    api.objectTools.begin({
      name: "Rotate around object",
      button,
      count: 2,
      initialIds: ids,
      firstLabel: "Click the shape to rotate.",
      secondLabel: "Click the shape whose center is the pivot.",
      complete: activate,
    });
  };
  function getState() {
    if (!state) return null;
    const source = api.getMeshes().get(state.source),
      target = api.getMeshes().get(state.target);
    if (
      !source?.visible ||
      !target?.visible ||
      state.sources.some((id) => !api.getMeshes().get(id)?.visible)
    ) {
      cancelPicking();
      return null;
    }
    button.classList.add("active");
    return {
      ...state,
      center: target.geometry.boundingBox.getCenter(new THREE.Vector3()),
      box: target.geometry.boundingBox,
    };
  }
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") cancelPicking();
    },
    true,
  );
  return { cancelPicking, getState, pointerDown: () => false };
}
