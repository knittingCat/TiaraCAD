const paths = {
  "trailing-group-tool":
    '<rect x="2" y="6" width="9" height="12" rx="2"/><rect x="15" y="9" width="7" height="7" rx="1"/><path d="M11 12h6m-3-3 3 3-3 3M5 3h14" stroke-dasharray="2 2"/>',
  "pivot-tool":
    '<circle cx="12" cy="13" r="3"/><path d="M12 5V2m0 22v-3M4 13H1m22 0h-3M6 5a10 10 0 0 1 15 6m0-6v6h-6"/>',
  "mirror-shapes":
    '<path d="M12 2v22" stroke-dasharray="2 2"/><path d="m3 6 6 14H3Zm18 0-6 14h6Z"/>',
  "ruler-tool": '<path d="M3 3h5v14h14v5H3Z M3 7h3m-3 5h3m6 5v3m5-3v3"/>',
  "note-tool": '<path d="M3 3h18v14l-5 5H3Zm13 19v-5h5M7 8h10M7 12h10"/>',
  "cruise-tool":
    '<path d="M5 3v10a7 7 0 0 0 14 0V3h-5v10a2 2 0 0 1-4 0V3ZM5 7h5m4 0h5"/>',
  "show-hidden":
    '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  "keyboard-help":
    '<rect x="2" y="5" width="20" height="15" rx="2"/><path d="M6 9h1m4 0h1m4 0h1M6 13h1m4 0h1m4 0h1M7 17h10"/>',

  "group-shapes":
    '<rect x="3" y="3" width="18" height="18" rx="2" stroke-dasharray="3 2"/><rect x="6" y="6" width="8" height="8"/><circle cx="15" cy="15" r="4"/>',
  "ungroup-shapes":
    '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/><rect x="6" y="6" width="7" height="7"/><circle cx="16" cy="16" r="4"/>',
  "align-shapes":
    '<path d="M5 2v20M2 19h20"/><rect x="8" y="4" width="12" height="5" rx="1"/><rect x="8" y="12" width="7" height="4" rx="1"/>',
  "align-xy":
    '<path d="M12 2v20M2 12h20" stroke-dasharray="2 2"/><rect x="5" y="5" width="14" height="14" rx="2"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
  "stack-shapes":
    '<path d="m4 17 8-4 8 4-8 4Zm0 0v4l8 3 8-3v-4M12 1v9m-3-3 3 3 3-3"/><path d="m7 4 5-2 5 2v5l-5 2-5-2Z"/>',
  "slice-shape":
    '<path d="m5 5 7-3 7 3v14l-7 3-7-3Z"/><path d="m2 13 10-4 10 4-10 4Z" fill="var(--panel)"/>',
  "workplane-tool":
    '<path d="m3 6 14-3v17L3 23Z"/><path d="m7 6 0 15m5-16v15M3 11l14-3M3 16l14-3"/>',
  "reset-workplane":
    '<path d="m3 15 9-5 9 5-9 6Z"/><path d="M5 8a8 8 0 0 1 14-2M5 3v5h5"/>',
  "duplicate-shapes":
    '<rect x="7" y="7" width="14" height="14" rx="2"/><path d="M16 3H5a2 2 0 0 0-2 2v11M14 10v8m-4-4h8"/>',
  "delete-shapes":
    '<path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>',
  "advanced-toggle": '<path d="M4 7h16M4 17h16M8 4v6m8 4v6"/>',
  "btn-undo": '<path d="m8 5-6 6 6 6M3 11h11a7 7 0 0 1 7 7"/>',
  "btn-redo": '<path d="m16 5 6 6-6 6m5-6H10a7 7 0 0 0-7 7"/>',
  "btn-new": '<path d="M14 2H5v20h14V7Z M14 2v6h5M12 12v7m-3-3h6"/>',
  "btn-open": '<path d="M3 19V5h7l3 3h8v3M3 19l4-8h15l-4 8Z"/>',
  "btn-save": '<path d="M4 3h14l3 3v15H3V3Zm3 0v7h10V3M7 21v-7h10v7"/>',
  "btn-stl": '<path d="M12 2v13m-5-5 5 5 5-5M3 16v5h18v-5"/>',
  "btn-step": '<path d="M12 2v13m-5-5 5 5 5-5M3 16v5h18v-5"/>',
  "cloud-save":
    '<path d="M7 18H5a4 4 0 0 1 0-8 7 7 0 0 1 13-2 5 5 0 0 1 1 10h-2M12 12v10m-3-7 3-3 3 3"/>',
  "account-button":
    '<circle cx="12" cy="7" r="4"/><path d="M4 22v-3a8 8 0 0 1 16 0v3"/>',
  "import-svg": '<path d="M14 2H4v20h16V8Zm0 0v6h6M7 17l3-5 3 5 3-4 2 4"/>',
};
export function decorateTools() {
  for (const [id, path] of Object.entries(paths)) {
    const b = document.getElementById(id);
    if (!b) continue;
    const label = b.textContent.trim();
    b.title = b.title || label;
    b.setAttribute("aria-label", label);
    b.innerHTML = `<svg class="tool-icon" viewBox="0 0 24 26" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round">${path}</svg><span>${label}</span>`;
  }
}
