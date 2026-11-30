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
  button.onclick = () => {
    if (state) {
      cancelPicking();
      return;
    }
    api.objectTools.begin({
      name: "Rotate around object",
      button,
      count: 2,
      firstLabel: "Click the shape to rotate.",
      secondLabel: "Click the shape whose center is the pivot.",
      complete: (ids) => {
        state = { source: ids[0], target: ids[1] };
        api.select([state.source]);
        button.classList.add("active");
        api.flash(
          "Drag a rotation arc around the second shape to choose an axis and rotate the first.",
        );
      },
    });
  };
  function getState() {
    if (!state) return null;
    const source = api.getMeshes().get(state.source),
      target = api.getMeshes().get(state.target);
    if (!source?.visible || !target?.visible) {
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
