import * as THREE from "three";
export function mountTrailingGroup(api) {
  let session = null,
    cacheKey = "",
    cacheOwner = null,
    cacheChildren = null,
    members = [];
  const button = document.createElement("button");
  button.id = "trailing-group-tool";
  button.textContent = "Trailing group move";
  document.querySelector("#shape-toolbar").append(button);
  const panel = document.createElement("section");
  panel.id = "trailing-group-panel";
  panel.hidden = true;
  panel.innerHTML =
    '<h3>Trailing group move</h3><p>Choose the member that leads the group.</p><label>Reference member<select aria-label="Trailing group reference"><option value="">Pick a member…</option></select></label><div><button class="pick-member">Pick member</button><button class="done-trailing">Done</button></div>';
  document.querySelector("#viewport").append(panel);
  const layer = new THREE.Group();
  layer.name = "Trailing group members";
  api.scene.add(layer);
  const outline = new THREE.Box3Helper(new THREE.Box3(), 0xf0a43a);
  outline.visible = false;
  api.scene.add(outline);
  function dispose() {
    for (const { mesh } of members) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    members = [];
    layer.clear();
    cacheKey = "";
    cacheOwner = null;
    cacheChildren = null;
  }
  function cancel() {
    session = null;
    dispose();
    outline.visible = false;
    panel.hidden = true;
    button.classList.remove("active");
    api.refresh?.();
  }
  function build() {
    if (!session) return;
    const owner = api.getDoc().features.find((f) => f.id === session.owner),
      original = api.getMeshes().get(session.owner);
    if (!owner?.children || !original?.visible) {
      cancel();
      return;
    }
    const key = owner.matrix?.join(",") || "identity";
    if (
      cacheOwner === owner &&
      cacheChildren === owner.children &&
      cacheKey === key
    )
      return;
    dispose();
    cacheKey = key;
    cacheOwner = owner;
    cacheChildren = owner.children;
    function visit(children, parent, path = []) {
      for (const child of children) {
        const next = [...path, child.id],
          name = [
            ...(path.length ? ["Nested group"] : []),
            child.name || child.shape || child.type,
          ].join(" / ");
        if (child.children) {
          visit(
            child.children,
            parent
              .clone()
              .multiply(
                new THREE.Matrix4().fromArray(
                  child.matrix || new THREE.Matrix4().toArray(),
                ),
              ),
            next,
          );
          continue;
        }
        try {
          const g = api.geometry(child);
          g.applyMatrix4(parent);
          g.computeBoundingBox();
          g.computeBoundingSphere();
          const mesh = new THREE.Mesh(
            g,
            new THREE.MeshBasicMaterial({
              color: 0xf0a43a,
              transparent: true,
              opacity: 0.2,
              depthTest: false,
              depthWrite: false,
            }),
          );
          mesh.userData.featureId = owner.id;
          mesh.userData.memberKey = next.join("/");
          members.push({ key: next.join("/"), name, mesh });
          layer.add(mesh);
        } catch {
          /* Unavailable imported data cannot serve as a reference. */
        }
      }
    }
    visit(
      owner.children,
      new THREE.Matrix4().fromArray(
        owner.matrix || new THREE.Matrix4().toArray(),
      ),
    );
    const select = panel.querySelector("select");
    select.innerHTML = '<option value="">Pick a member…</option>';
    for (const [index, member] of members.entries()) {
      const option = document.createElement("option");
      option.value = member.key;
      option.textContent = `${index + 1}. ${member.name}`;
      select.append(option);
    }
    select.value = session.member || "";
    if (session.member && !members.some((m) => m.key === session.member)) {
      session.member = null;
      session.choosing = true;
    }
  }
  function refresh() {
    if (!session) return;
    build();
    if (!session) return;
    layer.visible = session.choosing;
    const member = members.find((m) => m.key === session.member);
    outline.visible = !!member && api.getMode() === "idle";
    if (member) outline.box.copy(member.mesh.geometry.boundingBox);
    panel.hidden = api.getMode() !== "idle";
    button.classList.add("active");
    panel.querySelector("p").textContent = session.choosing
      ? "Click a group member, or choose one below."
      : "Move, lift, drop or align this member. Its entire group follows without changing the spacing.";
  }
  function choose(key) {
    if (!members.some((m) => m.key === key)) return;
    session.member = key;
    session.choosing = false;
    refresh();
    api.refresh?.();
  }
  function activate(id) {
    const f = api.getDoc().features.find((f) => f.id === id);
    if (!f?.children) return api.flash("Choose a group first.");
    if (f.locked) return api.flash("Unlock the group first.");
    api.prepare();
    session = { owner: id, member: null, choosing: true };
    api.select([id]);
    refresh();
    if (!members.length) {
      cancel();
      api.flash("This group has no available member geometry.");
    }
  }
  button.onclick = () => {
    if (session) {
      cancel();
      return;
    }
    const groups = api
      .ids()
      .filter((id) =>
        api.getDoc().features.some((f) => f.id === id && f.children),
      );
    if (groups.length === 1) activate(groups[0]);
    else
      api.objectTools.begin({
        name: "Trailing group move",
        count: 1,
        button,
        firstLabel: "Click the group to move.",
        accept: (f) => !!f.children,
        complete: (ids) => activate(ids[0]),
      });
  };
  panel.querySelector("select").onchange = (e) => choose(e.target.value);
  panel.querySelector(".pick-member").onclick = () => {
    if (session) {
      session.choosing = true;
      refresh();
    }
  };
  panel.querySelector(".done-trailing").onclick = cancel;
  function pointerDown(event) {
    if (!session?.choosing) return false;
    refresh();
    if (!session) return false;
    api.setRay(event);
    const hit = api.raycaster.intersectObjects(
      members.map((m) => m.mesh),
      false,
    )[0];
    if (hit) choose(hit.object.userData.memberKey);
    return true;
  }
  function getMeshes() {
    if (!session?.member) return api.getMeshes();
    build();
    const selected = members.find((m) => m.key === session?.member);
    if (!selected) return api.getMeshes();
    const meshes = new Map(api.getMeshes());
    meshes.set(session.owner, selected.mesh);
    return meshes;
  }
  window.addEventListener("tiara-change", refresh);
  window.addEventListener("tiara-selection", () => {
    if (session && !api.ids().length) cancel();
  });
  window.addEventListener("tiara-mode", () => {
    if (session && api.getMode() !== "idle") cancel();
  });
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") cancel();
    },
    true,
  );
  return {
    getMeshes,
    pointerDown,
    cancel,
    refresh,
    get active() {
      return !!session?.member;
    },
    get owner() {
      return session?.owner;
    },
  };
}
