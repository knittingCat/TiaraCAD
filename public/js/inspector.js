import { hasSteps } from "./primitives.js";
const glyph = (path) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
const chevron = glyph('<path d="m6 15 6-6 6 6"/>');
export function createInspector(panel, api) {
  let collapsed = false,
    propertiesOpen = true;
  function render(items, size, callbacks) {
    const first = items[0].f,
      primitive = items.length === 1 && first.type === "shape",
      locked = items.some((x) => x.f.locked);
    const color = /^#[0-9a-f]{6}$/i.test(first.color || "")
      ? first.color
      : "#ef6b62";
    const row = (key, label, value, min, max, step, kind = "parameter") => {
      const safe = Number.isFinite(value) ? value : min;
      const disabled = locked || (kind === "size" && api.readonlySize?.());
      const progress = Math.max(
        0,
        Math.min(100, ((safe - min) / (max - min)) * 100),
      );
      return `<label class="property-row"><span>${label}</span><div class="property-track" style="--progress:${progress}%"><div class="property-rail"></div><input class="property-thumb" type="number" role="slider" ${kind === "size" ? `data-size="${key}"` : `data-param="${key}"`} data-control="${key}" data-kind="${kind}" min="${min}" ${kind === "size" ? "" : `max="${max}"`} data-max="${max}" step="${step}" value="${Number(safe.toFixed(5))}" aria-valuemin="${min}" aria-valuemax="${max}" aria-valuenow="${safe}" aria-label="${label}${kind === "size" || key === "radius" ? " in mm" : ""}" ${disabled ? "disabled" : ""}></div></label>`;
    };
    const parameters = primitive
      ? [
          first.shape === "Box"
            ? row(
                "radius",
                "Radius",
                Number(first.params?.radius) || 0,
                0,
                9.99,
                0.00001,
              )
            : "",
          hasSteps(first.shape)
            ? row(
                "steps",
                "Steps",
                Number(first.params?.steps) ||
                  (first.shape === "Box" ? 10 : 32),
                1,
                first.shape === "Box" ? 20 : 64,
                1,
              )
            : "",
          first.shape === "Polygon"
            ? row("sides", "Sides", Number(first.params?.sides) || 6, 3, 12, 1)
            : "",
        ].join("")
      : "";
    panel.innerHTML = `<header class="inspector-heading"><button id="inspector-collapse" aria-label="${collapsed ? "Expand" : "Collapse"} shape properties" aria-expanded="${!collapsed}">${chevron}</button><h3>${items.length > 1 ? `${items.length} shapes` : first.children ? "Group" : first.shape || first.type[0].toUpperCase() + first.type.slice(1)}</h3><button id="shape-lock" aria-label="${locked ? "Unlock" : "Lock"} shape" aria-pressed="${locked}">${glyph(locked ? '<rect x="5" y="10" width="14" height="11" rx="1"/><path d="M8 10V6a4 4 0 0 1 8 0v4M12 14v3"/>' : '<rect x="5" y="10" width="14" height="11" rx="1"/><path d="M8 10V6a4 4 0 0 1 8 0M12 14v3"/>')}</button><button id="shape-hide" aria-label="Hide selected shapes">${glyph('<path d="m3 3 18 18M10 5c5-1 9 3 12 7l-4 5M14 19C8 21 4 17 1 12l4-5"/>')}</button></header><div class="inspector-content" ${collapsed ? "hidden" : ""}><div class="material-card"><div class="solid-choice"><button id="make-solid" aria-pressed="${items.every((x) => !x.f.hole)}" ${locked ? "disabled" : ""}><span class="material-swatch solid-swatch" style="background:${color}"></span><span>Solid</span></button><label class="color-picker" title="Change solid color"><input id="shape-color" type="color" value="${color}" aria-label="Solid color" ${locked ? "disabled" : ""}>Color</label></div><button id="make-hole" aria-pressed="${items.every((x) => x.f.hole)}" ${locked ? "disabled" : ""}><span class="material-swatch hole-swatch"></span><span>Hole</span></button></div><details class="properties-card" ${propertiesOpen ? "open" : ""}><summary>Properties ${chevron}</summary>${parameters}${row("x", "Length", size.x, 0.00001, Math.max(200, size.x), 0.00001, "size")}${row("z", "Width", size.z, 0.00001, Math.max(200, size.z), 0.00001, "size")}${row("y", "Height", size.y, 0.00001, Math.max(200, size.y), 0.00001, "size")}${!primitive && api.editFeature && items.length === 1 && !["solid", "import"].includes(first.type) ? '<button id="edit-operation">Edit operation</button>' : ""}<small>Dimensions in mm</small></details><p class="inspector-error" role="alert"></p></div>`;
    panel.querySelector("#inspector-collapse").onclick = () => {
      collapsed = !collapsed;
      render(items, size, callbacks);
    };
    panel.querySelector("details").ontoggle = (e) => {
      propertiesOpen = e.target.open;
    };
    panel.querySelector("#shape-lock").onclick = () => api.property("lock");
    panel.querySelector("#shape-hide").onclick = () => api.property("hide");
    panel.querySelector("#make-solid").onclick = () => api.property("solid");
    panel.querySelector("#make-hole").onclick = () => api.property("hole");
    panel
      .querySelector("#edit-operation")
      ?.addEventListener("click", () => api.editFeature(first.id));
    const colorInput = panel.querySelector("#shape-color");
    colorInput.oninput = () => {
      callbacks.color(colorInput.value, false);
      panel.querySelector(".solid-swatch").style.background = colorInput.value;
    };
    colorInput.onchange = () => callbacks.color(colorInput.value, true);
    for (const input of panel.querySelectorAll("[data-control]")) {
      const apply = (commit) => {
        const value = Number(input.value),
          key = input.dataset.control,
          kind = input.dataset.kind;
        const valid =
          Number.isFinite(value) &&
          value >= Number(input.min) &&
          (kind === "size" || value <= Number(input.max)) &&
          (!["steps", "sides"].includes(key) || Number.isInteger(value));
        if (!valid) {
          panel.querySelector(".inspector-error").textContent =
            "Enter a valid value within the control's limits.";
          return;
        }
        panel.querySelector(".inspector-error").textContent = "";
        const track = input.closest(".property-track");
        const min = Number(input.min),
          max = Number(input.dataset.max);
        input.setAttribute("aria-valuenow", String(value));
        input.setAttribute("aria-valuemax", String(Math.max(max, value)));
        track.style.setProperty(
          "--progress",
          `${Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100))}%`,
        );
        if (kind === "size") callbacks.resize(key, value, commit);
        else callbacks.parameter(key, value, commit);
      };
      const track = input.closest(".property-track"),
        min = Number(input.min),
        max = Number(input.dataset.max),
        step = Number(input.step);
      let drag = null;
      const setValue = (value) => {
        input.value = Number(
          Math.max(min, Math.min(max, Math.round(value / step) * step)).toFixed(
            5,
          ),
        );
      };
      input.onchange = () => apply(true);
      track.onpointerdown = (event) => {
        if (input.disabled || event.button !== 0) return;
        event.preventDefault();
        const rect = track.getBoundingClientRect(),
          travel = Math.max(1, rect.width);
        drag = {
          x: event.clientX,
          value: Number(input.value),
          travel,
          moved: event.target !== input,
        };
        track.setPointerCapture?.(event.pointerId);
        if (drag.moved) {
          setValue(min + ((event.clientX - rect.left) / travel) * (max - min));
          apply(false);
          drag.value = Number(input.value);
        }
      };
      track.onpointermove = (event) => {
        if (!drag) return;
        const dx = event.clientX - drag.x;
        if (!drag.moved && Math.abs(dx) < 3) return;
        drag.moved = true;
        setValue(drag.value + (dx / drag.travel) * (max - min));
        apply(false);
      };
      track.onpointerup = (event) => {
        if (!drag) return;
        const moved = drag.moved;
        drag = null;
        if (track.hasPointerCapture?.(event.pointerId))
          track.releasePointerCapture(event.pointerId);
        if (moved) apply(true);
        else {
          input.focus();
          input.select();
        }
      };
      track.onpointercancel = () => {
        if (drag?.moved) apply(true);
        drag = null;
      };
      input.onkeydown = (event) => {
        let value = Number(input.value),
          handled = true;
        if (["ArrowRight", "ArrowUp"].includes(event.key))
          value += step * (event.shiftKey ? 10 : 1);
        else if (["ArrowLeft", "ArrowDown"].includes(event.key))
          value -= step * (event.shiftKey ? 10 : 1);
        else if (event.key === "Home") value = min;
        else if (event.key === "End") value = max;
        else handled = false;
        if (handled) {
          event.preventDefault();
          setValue(value);
          apply(true);
        }
      };
    }
  }
  return { render };
}
