import * as THREE from "three";
const $ = (selector) => document.querySelector(selector);

export function mountShapePlacement(api) {
  const palette = $("#shape-palette"),
    canvas = api.canvas;
  let state = null,
    lastPointer = null;
  function cancel() {
    if (!state) return;
    const previousCursor = state.previousCursor;
    if (state) {
      api.scene.remove(state.ghost);
      state.ghost.traverse((object) => {
        object.geometry?.dispose();
        object.material?.dispose();
      });
    }
    state = null;
    lastPointer = null;
    canvas.classList.remove("placing-shape");
    if (api.getMode() === "idle") canvas.style.cursor = previousCursor;
    palette.querySelectorAll("[data-shape]").forEach((button) => {
      button.classList.remove("placing");
      button.setAttribute("aria-pressed", "false");
    });
  }
  function begin(shape, dragging = false) {
    if (!api.shapes.includes(shape)) return;
    if (api.getMode() !== "idle")
      return api.flash("Finish the current tool first.");
    cancel();
    api.prepare();
    const geometry = api.geometry({ type: "shape", shape }),
      ghost = new THREE.Group();
    ghost.name = "Shape placement ghost";
    ghost.add(
      new THREE.Mesh(
        geometry,
        new THREE.MeshStandardMaterial({
          color: api.colorFor(shape),
          transparent: true,
          opacity: 0.4,
          depthWrite: false,
          roughness: 0.65,
        }),
      ),
    );
    ghost.add(
      new THREE.LineSegments(
        new THREE.EdgesGeometry(geometry),
        new THREE.LineBasicMaterial({
          color: 0x258ca6,
          transparent: true,
          opacity: 0.75,
          depthWrite: false,
        }),
      ),
    );
    ghost.matrixAutoUpdate = false;
    ghost.visible = false;
    api.scene.add(ghost);
    state = {
      shape,
      ghost,
      dragging,
      matrix: null,
      previousCursor: canvas.style.cursor,
    };
    canvas.classList.add("placing-shape");
    canvas.style.cursor = "crosshair";
    api.select([]);
    const button = palette.querySelector(`[data-shape="${shape}"]`);
    button?.classList.add("placing");
    button?.setAttribute("aria-pressed", "true");
    api.flash(
      `Move the ${shape.toLowerCase()} ghost, then click to place. Escape cancels.`,
    );
  }
  function move(event) {
    if (!state) return;
    if (api.getMode() !== "idle" || !$("#home-page").hidden) {
      cancel();
      return;
    }
    lastPointer = { clientX: event.clientX, clientY: event.clientY };
    const rect = canvas.getBoundingClientRect(),
      inside =
        event.clientX >= rect.left &&
        event.clientX <= rect.left + rect.width &&
        event.clientY >= rect.top &&
        event.clientY <= rect.top + rect.height;
    const matrix = inside ? api.matrixAt(lastPointer) : null;
    state.matrix = matrix;
    state.ghost.visible = !!matrix;
    if (matrix) state.ghost.matrix.copy(matrix);
  }
  function place(event) {
    if (!state) return;
    move(event);
    if (!state?.matrix) return;
    const shape = state.shape,
      matrix = state.matrix.clone();
    cancel();
    api.add(shape, matrix);
    api.flash(`${shape} placed.`);
  }
  palette.addEventListener("click", (event) => {
    const button = event.target.closest("[data-shape]");
    if (button) begin(button.dataset.shape);
  });
  palette.addEventListener("dragstart", (event) => {
    const button = event.target.closest("[data-shape]");
    if (!button) return;
    begin(button.dataset.shape, true);
    event.dataTransfer.setData("application/tiara-shape", button.dataset.shape);
    event.dataTransfer.effectAllowed = "copy";
  });
  palette.addEventListener("dragend", () => {
    if (state?.dragging) cancel();
  });
  canvas.addEventListener("pointermove", move, true);
  canvas.addEventListener("pointerenter", move);
  function hide() {
    lastPointer = null;
    if (state) {
      state.matrix = null;
      state.ghost.visible = false;
    }
  }
  canvas.addEventListener("pointerleave", hide);
  canvas.addEventListener("dragleave", hide);
  canvas.addEventListener(
    "pointerdown",
    (event) => {
      if (!state || event.button !== 0 || event.ctrlKey || event.metaKey)
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      place(event);
    },
    true,
  );
  canvas.addEventListener("dragover", (event) => {
    if (!state?.dragging) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    move(event);
  });
  canvas.addEventListener("drop", (event) => {
    const shape = event.dataTransfer.getData("application/tiara-shape");
    if (!api.shapes.includes(shape)) return;
    event.preventDefault();
    if (!state || state.shape !== shape) begin(shape, true);
    place(event);
  });
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (
        state &&
        event.target !== canvas &&
        !event.target.closest("#shape-palette,#viewctl,.view-navigation")
      )
        cancel();
    },
    true,
  );
  window.addEventListener(
    "keydown",
    (event) => {
      if (state && event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        cancel();
        api.flash("Shape placement cancelled.");
      }
    },
    true,
  );
  window.addEventListener("tiara-change", cancel);
  function animate() {
    if (state && lastPointer) move(lastPointer);
    requestAnimationFrame(animate);
  }
  requestAnimationFrame(animate);
  return {
    begin,
    cancel,
    get active() {
      return state !== null;
    },
  };
}
