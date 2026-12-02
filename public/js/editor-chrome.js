const $ = (selector) => document.querySelector(selector);
const icon = (path) =>
  `<svg class="tool-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
export function mountEditorChrome() {
  const toolbar = $("#shape-toolbar");
  const settings = document.createElement("dialog");
  settings.id = "workplane-settings";
  settings.innerHTML =
    '<form method="dialog"><button class="close-dialog" aria-label="Close settings">×</button><h2>Workplane settings</h2><p>Choose how distances are shown and how shapes snap.</p><div class="workplane-settings-fields"></div><button class="primary">Done</button></form>';
  document.body.append(settings);
  const fields = settings.querySelector(".workplane-settings-fields");
  fields.append($("#unit").closest("label"), $("#shape-snap").closest("label"));
  fields.querySelector(".unit").firstChild.textContent = "Display units";
  fields.querySelector(".snap-control").firstChild.textContent = "Snap spacing";
  const settingsButton = document.createElement("button");
  settingsButton.id = "workplane-settings-button";
  settingsButton.innerHTML =
    icon(
      '<path d="m9 3 1-2h4l1 2 3 2 2 0 2 4-1 2v3l1 2-2 4h-2l-3 2h-4l-1-2-3-2H4l-2-4 1-2v-3L2 9l2-4h2Z"/><circle cx="12" cy="12" r="3"/>',
    ) + "<span>Settings</span>";
  settingsButton.title = "Workplane settings";
  settingsButton.onclick = () => settings.showModal();
  toolbar.append(settingsButton);
  function menu(id, label, buttons) {
    const detail = document.createElement("details");
    detail.id = id;
    detail.className = "file-menu";
    const summary = document.createElement("summary");
    summary.innerHTML =
      icon(
        label === "Import"
          ? '<path d="M3 18V5h7l3 3h8v3M3 18l4-7h15l-4 7Z"/>'
          : '<path d="M12 2v12m-4-4 4 4 4-4M3 16v5h18v-5"/>',
      ) + `<span>${label}</span>`;
    detail.append(summary);
    const content = document.createElement("div");
    content.className = "file-menu-items";
    for (const [buttonId, text] of buttons) {
      const b = $("#" + buttonId);
      b.querySelector("span").textContent = text;
      b.title = text;
      content.append(b);
      b.addEventListener("click", () => (detail.open = false));
    }
    detail.append(content);
    detail.addEventListener("toggle", () => {
      if (!detail.open) return;
      for (const other of toolbar.querySelectorAll(".file-menu"))
        if (other !== detail) other.open = false;
      const rect = summary.getBoundingClientRect();
      content.style.top = `${rect.bottom + 6}px`;
      content.style.left = `${Math.max(8, Math.min(rect.right - 246, window.innerWidth - 254))}px`;
    });
    return detail;
  }
  const imports = menu("import-menu", "Import", [
    ["btn-open", "Tiara / STEP / STL design"],
    ["import-svg", "SVG shape"],
  ]);
  const exports = menu("export-menu", "Export", [
    ["btn-save", "Tiara design (.tiara)"],
    ["btn-stl", "STL for printing (.stl)"],
    ["btn-step", "STEP model (.step)"],
  ]);
  const groups = [
    ["Edit", ["btn-undo", "btn-redo", "duplicate-shapes", "delete-shapes"]],
    [
      "Shapes",
      [
        "group-shapes",
        "ungroup-shapes",
        "align-shapes",
        "mirror-shapes",
        "pivot-tool",
        "trailing-group-tool",
      ],
    ],
    [
      "Modeling",
      [
        "t-sketch",
        "t-extrude",
        "t-revolve",
        "t-loft",
        "t-text",
        "t-project",
        "t-hole",
        "t-screw",
        "t-hide",
      ],
    ],
    [
      "Sketch",
      [
        "s-select",
        "s-line",
        "s-rect",
        "s-circle",
        "s-construction",
        "s-delete",
        "s-snap",
        "s-finish",
      ],
    ],
    ["Position", ["align-xy", "stack-shapes", "slice-shape"]],
    [
      "Workplane",
      ["workplane-tool", "reset-workplane", "workplane-settings-button"],
    ],
    [
      "Helpers",
      [
        "ruler-tool",
        "note-tool",
        "cruise-tool",
        "show-hidden",
        "keyboard-help",
      ],
    ],
  ];
  for (const [name, ids] of groups) {
    const group = document.createElement("div");
    group.className = "toolbar-group";
    if (name === "Sketch") group.classList.add("sketch-actions");
    if (name === "Modeling") group.classList.add("modeling-actions");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", name);
    for (const id of ids) {
      const b = $("#" + id);
      if (b) {
        if (name === "Modeling") b.title = b.title.replace(/\s*\([A-Z]\)$/, "");
        b.querySelector("svg")?.classList.add("tool-icon");
        group.append(b);
      }
    }
    toolbar.append(group);
  }
  const files = document.createElement("div");
  files.className = "toolbar-group file-tools";
  files.setAttribute("role", "group");
  files.setAttribute("aria-label", "Files");
  files.append(imports, exports);
  toolbar.append(files);
  $("#advanced-toggle").remove();
  $("#toolbar").hidden = true;
  $("#timeline").hidden = false;
  toolbar.querySelectorAll(":scope > .sep").forEach((x) => x.remove());
  const tooltip = document.createElement("div");
  tooltip.id = "tool-tooltip";
  tooltip.setAttribute("role", "tooltip");
  tooltip.hidden = true;
  document.body.append(tooltip);
  for (const button of toolbar.querySelectorAll(".toolbar-group > button")) {
    const label = button.title || button.textContent.trim();
    button.setAttribute("aria-label", label);
    button.removeAttribute("title");
    button.dataset.tooltip = label;
  }
  let tooltipOwner = null;
  function hideTooltip() {
    tooltipOwner?.removeAttribute("aria-describedby");
    tooltipOwner = null;
    tooltip.hidden = true;
  }
  function showTooltip(event) {
    const button = event.target.closest("[data-tooltip]");
    if (!button) return;
    hideTooltip();
    tooltipOwner = button;
    tooltip.textContent = button.dataset.tooltip;
    button.setAttribute("aria-describedby", tooltip.id);
    tooltip.hidden = false;
    const rect = button.getBoundingClientRect();
    tooltip.style.top = `${rect.bottom + 7}px`;
    tooltip.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - tooltip.offsetWidth - 8))}px`;
  }
  toolbar.addEventListener("pointerover", showTooltip);
  toolbar.addEventListener("focusin", showTooltip);
  toolbar.addEventListener("pointerout", hideTooltip);
  toolbar.addEventListener("focusout", hideTooltip);
  toolbar.addEventListener("pointerdown", hideTooltip);
  toolbar.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hideTooltip();
  });
  function closeMenus() {
    hideTooltip();
    imports.open = exports.open = false;
  }
  toolbar.addEventListener("scroll", closeMenus);
  window.addEventListener("resize", closeMenus);
  document.addEventListener("pointerdown", (event) => {
    for (const detail of [imports, exports])
      if (!detail.contains(event.target)) detail.open = false;
  });
  const nav = document.querySelector(".view-navigation");
  nav.innerHTML = [
    ["home", "Fit", '<path d="m3 11 9-8 9 8M6 10v11h12V10m-9 11v-7h6v7"/>'],
    ["in", "Zoom in", '<path d="M4 12h16M12 4v16"/>'],
    ["out", "Zoom out", '<path d="M4 12h16"/>'],
    [
      "top",
      "Top view",
      '<path d="m3 7 9-4 9 4-9 5Z" fill="#c1e6f5"/><path d="M3 7v10l9 4 9-4V7m-9 5v9"/>',
    ],
  ]
    .map(
      ([kind, label, path]) =>
        `<button data-nav="${kind}" title="${label}" aria-label="${label}">${icon(path)}<span class="nav-label">${label}</span></button>`,
    )
    .join("");
}
