const $ = (s) => document.querySelector(s);
export function mountObjectTools(api) {
  let active = null;
  const panel = document.createElement("section");
  panel.id = "object-tool-panel";
  panel.hidden = true;
  panel.setAttribute("aria-live", "polite");
  $("#viewport").append(panel);
  function cancel() {
    if (active?.button) active.button.classList.remove("active");
    active = null;
    panel.hidden = true;
  }
  function begin(config) {
    if (api.getMode() !== "idle") {
      api.flash("Finish the current command first.");
      return;
    }
    cancel();
    api.cancelOtherTools?.();
    active = {
      ...config,
      ids: (config.initialIds || []).filter(
        (id) => api.getMeshes().get(id)?.visible,
      ),
    };
    active.button?.classList.add("active");
    panel.innerHTML = `<button class="close-tool" aria-label="Cancel tool">×</button><h3></h3><p class="pick-instruction"></p><div class="pick-settings">${config.settings || ""}</div><p class="pick-error" role="alert"></p>`;
    panel.querySelector("h3").textContent = config.name;
    panel.querySelector(".close-tool").onclick = cancel;
    panel.hidden = false;
    instruction();
  }
  function instruction() {
    if (!active) return;
    panel.querySelector(".pick-instruction").textContent = active.ids.length
      ? active.secondLabel || "Click the second shape."
      : active.firstLabel || "Click the first shape.";
  }
  function pick(id) {
    if (!active) return false;
    const f = api.getDoc().features.find((x) => x.id === id),
      m = api.getMeshes().get(id);
    if (!f || !m?.visible) return true;
    if (active.ids.includes(id)) {
      panel.querySelector(".pick-error").textContent =
        "Choose a different shape.";
      return true;
    }
    if (active.accept && !active.accept(f, active.ids.length)) {
      panel.querySelector(".pick-error").textContent =
        "Choose a valid shape for this tool.";
      return true;
    }
    active.ids.push(id);
    api.select(active.ids.slice());
    if (active.ids.length === active.count) {
      const task = active,
        data = new FormData();
      panel
        .querySelectorAll("input,select")
        .forEach((input) => data.set(input.name, input.value));
      try {
        task.complete(task.ids.slice(), data);
        cancel();
      } catch (e) {
        task.ids.pop();
        panel.querySelector(".pick-error").textContent = e.message;
        instruction();
      }
    } else instruction();
    return true;
  }
  function pointerDown(event) {
    if (!active) return false;
    api.setRay(event);
    const hit = api.raycaster.intersectObjects(
      [...api.getMeshes().values()].filter((m) => m.visible),
      false,
    )[0];
    if (hit) pick(hit.object.userData.featureId);
    return true;
  }
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") cancel();
    },
    true,
  );
  return {
    begin,
    cancel,
    pick,
    pointerDown,
    get active() {
      return active;
    },
  };
}
