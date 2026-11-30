const $ = (s) => document.querySelector(s);
const escape = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const KEY = "tiaracad-library-v1",
  ACTIVE = "tiaracad-active-design";
export function cloudPayload(entry) {
  const document = JSON.stringify(entry.data);
  if (new TextEncoder().encode(document).length > 800000) {
    const error = new Error(
      "This design is too large for cloud storage. Download a Tiara backup.",
    );
    error.code = "design-too-large";
    throw error;
  }
  const thumbnail =
    typeof entry.thumbnail === "string" && entry.thumbnail.length < 120000
      ? entry.thumbnail
      : null;
  return {
    name:
      String(entry.name || "Untitled design")
        .trim()
        .slice(0, 100) || "Untitled design",
    updatedAt: Number.isFinite(entry.updatedAt) ? entry.updatedAt : Date.now(),
    document,
    thumbnail,
  };
}
export function mountLibrary(api) {
  let library = [],
    active = null,
    user = null,
    cloud = null,
    loading = false,
    revision = 0,
    timer,
    syncing = false,
    retryTimer;
  const pending = new Map();
  try {
    library = JSON.parse(localStorage.getItem(KEY) || "[]");
    active = localStorage.getItem(ACTIVE);
  } catch {}
  if (!Array.isArray(library)) library = [];
  let lastSyncError = null;
  const status = (text) => {
    $("#save-status").textContent = text;
  };
  const syncDialog = document.createElement("dialog");
  syncDialog.id = "sync-details";
  syncDialog.innerHTML =
    '<form method="dialog"><button class="close-dialog" aria-label="Close">×</button><h2>Cloud save status</h2><p class="sync-message"></p><p class="sync-error"></p><div class="dialog-actions"><button type="button" id="sync-download">Download backup</button><button type="button" id="sync-retry">Retry now</button><button>Close</button></div></form>';
  document.body.append(syncDialog);
  $("#save-status").setAttribute("role", "button");
  $("#save-status").tabIndex = 0;
  $("#save-status").title = "Show cloud save details";
  function showSync() {
    syncDialog.querySelector(".sync-message").textContent =
      $("#save-status").textContent;
    syncDialog.querySelector(".sync-error").textContent = lastSyncError
      ? `${lastSyncError.code || "Error"}: ${lastSyncError.message || "The save could not complete."}`
      : "Your design is also saved on this device.";
    syncDialog.showModal();
  }
  $("#save-status").onclick = showSync;
  $("#save-status").onkeydown = (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      showSync();
    }
  };
  $("#sync-download").onclick = () => $("#btn-save").click();
  $("#sync-retry").onclick = () => {
    syncDialog.close();
    flush();
  };
  const notify = (text) => {
    $("#library-status").textContent = text;
    api.flash(text);
  };
  function persist() {
    try {
      localStorage.setItem(KEY, JSON.stringify(library));
      localStorage.setItem(ACTIVE, active || "");
      return true;
    } catch {
      status("Device storage full · download a backup");
      return false;
    }
  }
  function capture() {
    if (loading) return;
    if (!active) active = crypto.randomUUID();
    const existing = library.find((x) => x.id === active),
      entry = {
        id: active,
        name: $("#design-name").value.trim() || "Untitled design",
        updatedAt: Date.now(),
        data: api.serialize(),
        thumbnail: existing?.thumbnail || null,
        cloudOwner: existing?.cloudOwner || null,
        dirty: true,
        revision: revision + 1,
      };
    try {
      api.getMeshes();
      const canvas = api.thumbnail();
      const preview = document.createElement("canvas");
      preview.width = 480;
      preview.height = 300;
      preview.getContext("2d").drawImage(canvas, 0, 0, 480, 300);
      const thumbnail = preview.toDataURL("image/jpeg", 0.65);
      entry.thumbnail = thumbnail.length < 120000 ? thumbnail : null;
    } catch {}
    library = library.filter((x) => x.id !== active);
    library.unshift(entry);
    persist();
    revision++;
    enqueue(entry);
    return entry;
  }
  function schedule() {
    if (loading) return;
    clearTimeout(timer);
    status("Saving…");
    timer = setTimeout(() => {
      capture();
      if (!user) status("Saved on this device");
      if (!user) status("Saved on this device · log in for autosave");
      render();
    }, 650);
  }
  window.addEventListener("tiara-change", schedule);
  $("#design-name").addEventListener("input", schedule);
  function open(entry) {
    clearTimeout(timer);
    loading = true;
    try {
      api.load(entry.data);
      active = entry.id;
      $("#design-name").value = entry.name;
      persist();
      $("#home-page").hidden = true;
      status(
        entry.cloudOwner
          ? "Cloud design · saved locally"
          : "Saved on this device",
      );
    } catch (e) {
      notify(e.message);
    } finally {
      loading = false;
    }
  }
  function render() {
    const q = $("#design-search").value.toLowerCase();
    const entries = library
      .filter(
        (x) =>
          (!x.cloudOwner || x.cloudOwner === user?.uid) &&
          x.name.toLowerCase().includes(q),
      )
      .sort((a, b) => b.updatedAt - a.updatedAt);
    $("#design-library").innerHTML = entries.length
      ? entries
          .map(
            (x) =>
              `<article class="design-card"><button class="open-design" data-open="${escape(x.id)}"><div class="design-thumb">${x.thumbnail ? `<img src="${escape(x.thumbnail)}" alt="Preview of ${escape(x.name)}">` : '<img class="brandmark" src="/logo.svg" alt="">'}</div><div class="design-info"><h3>${escape(x.name)}</h3><p>${new Date(x.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })} · ${x.cloudOwner ? "Cloud" : "On this device"} · ${x.data.features.length} shapes</p></div></button><div class="design-actions"><button data-copy="${escape(x.id)}">Duplicate</button><button data-delete="${escape(x.id)}">Delete</button></div></article>`,
          )
          .join("")
      : `<div class="library-empty"><h3>${q ? "No matching designs" : "Room for your next idea."}</h3><p>${q ? "Try a different name." : "Create your first design. Your work will appear here."}</p></div>`;
    $("#resume-design").hidden =
      !api.getDoc().features.length && !api.getDoc().sketches.length;
  }
  $("#design-search").oninput = render;
  $("#design-library").onclick = async (e) => {
    const openButton = e.target.closest("[data-open]");
    if (openButton) {
      const x = library.find((x) => x.id === openButton.dataset.open);
      if (x) open(x);
      return;
    }
    const copy = e.target.closest("[data-copy]");
    if (copy) {
      const x = structuredClone(
        library.find((x) => x.id === copy.dataset.copy),
      );
      x.id = crypto.randomUUID();
      x.name += " copy";
      x.cloudOwner = null;
      x.updatedAt = Date.now();
      x.dirty = true;
      library.unshift(x);
      persist();
      enqueue(x);
      render();
      return;
    }
    const del = e.target.closest("[data-delete]");
    if (del) {
      const x = library.find((x) => x.id === del.dataset.delete);
      if (!confirm(`Delete “${x.name}”?`)) return;
      try {
        if (x.cloudOwner) {
          if (!cloud || user?.uid !== x.cloudOwner)
            throw new Error("Log in to delete this cloud design.");
          await cloud.deleteDoc(
            cloud.doc(cloud.db, "users", user.uid, "designs", x.id),
          );
        }
        library = library.filter((d) => d.id !== x.id);
        if (active === x.id) active = null;
        persist();
        render();
      } catch (err) {
        notify(`Could not delete: ${err.message}`);
      }
    }
  };
  function create() {
    clearTimeout(timer);
    if (api.getDoc().features.length || api.getDoc().sketches.length) capture();
    loading = true;
    active = crypto.randomUUID();
    $("#design-name").value = "Untitled design";
    api.newDocument();
    loading = false;
    $("#home-page").hidden = true;
    capture();
    render();
  }
  $("#create-design").onclick = create;
  $("#btn-new").onclick = create;
  $("#resume-design").onclick = () => ($("#home-page").hidden = true);
  $("#go-home").onclick = () => {
    clearTimeout(timer);
    if (api.getDoc().features.length || api.getDoc().sketches.length) capture();
    $("#home-page").hidden = false;
    render();
  };
  const saved = library.find((x) => x.id === active);
  if (saved) {
    loading = true;
    try {
      api.load(saved.data);
      $("#design-name").value = saved.name;
    } catch (e) {
      notify("Could not restore the last design: " + e.message);
    } finally {
      loading = false;
    }
  }
  function enqueue(entry) {
    if (
      !entry ||
      !user ||
      !cloud ||
      (entry.cloudOwner && entry.cloudOwner !== user.uid)
    )
      return;
    pending.set(entry.id, entry);
    flush();
  }
  async function flush() {
    if (syncing || !user || !cloud || !pending.size) return;
    syncing = true;
    const uid = user.uid;
    try {
      while (pending.size && user?.uid === uid) {
        const [id, entry] = pending.entries().next().value;
        pending.delete(id);
        status("Saving to cloud…");
        try {
          const payload = cloudPayload(entry);
          await cloud.setDoc(
            cloud.doc(cloud.db, "users", uid, "designs", id),
            payload,
          );
          lastSyncError = null;
          const latest = library.find((x) => x.id === id);
          if (latest) {
            latest.cloudOwner = uid;
            if (latest.revision === entry.revision) {
              latest.dirty = false;
              if (active === id) status("All changes saved");
            }
          }
          persist();
          render();
        } catch (error) {
          if (!pending.has(id)) pending.set(id, entry);
          lastSyncError = error;
          const code = String(error.code || "unknown").replace(
            "firestore/",
            "",
          );
          const permanent = [
            "permission-denied",
            "unauthenticated",
            "invalid-argument",
            "failed-precondition",
            "design-too-large",
            "resource-exhausted",
          ].includes(code);
          status(
            code === "permission-denied"
              ? "Cloud access denied · saved on device"
              : code === "unauthenticated"
                ? "Sign in again · saved on device"
                : code === "design-too-large"
                  ? "Design too large · saved on device"
                  : permanent
                    ? "Cloud save needs attention · saved on device"
                    : "Connection interrupted · saved on device",
          );
          $("#save-status").title = "Click for the error and recovery options";
          clearTimeout(retryTimer);
          if (!permanent) retryTimer = setTimeout(flush, 5000);
          break;
        }
      }
    } finally {
      syncing = false;
      if (user && user.uid !== uid && pending.size) flush();
    }
  }
  $("#cloud-save").hidden = true;
  window.addEventListener("online", flush);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && !$("#home-page").hidden) {
      clearTimeout(timer);
      capture();
    } else flush();
  });
  const authDialog = $("#account-dialog");
  authDialog.querySelector(".close-dialog").onclick = () => authDialog.close();
  $("#account-button").onclick = async () => {
    if (user) {
      try {
        await cloud.signOut(cloud.auth);
      } catch (e) {
        notify(e.message);
      }
    } else authDialog.showModal();
  };
  function authError(err) {
    $("#auth-error").textContent = err?.message || String(err);
  }
  async function authenticate(kind) {
    if (!cloud) {
      authError(
        "Cloud login is unavailable. Check your connection and try again.",
      );
      return;
    }
    $("#auth-error").textContent = "";
    try {
      const email = $("#login-email").value,
        password = $("#login-password").value;
      if (kind === "google")
        await cloud.signInWithPopup(cloud.auth, new cloud.GoogleAuthProvider());
      else if (kind === "signup")
        await cloud.createUserWithEmailAndPassword(cloud.auth, email, password);
      else await cloud.signInWithEmailAndPassword(cloud.auth, email, password);
      authDialog.close();
      $("#login-password").value = "";
    } catch (e) {
      authError(e);
    }
  }
  $("#login-form").onsubmit = (e) => {
    e.preventDefault();
    authenticate("login");
  };
  $("#signup").onclick = () => {
    if ($("#login-form").reportValidity()) authenticate("signup");
  };
  $("#google-login").hidden = true;
  async function connect() {
    try {
      const config = await fetch("/firebase-config.json").then((r) => {
        if (!r.ok) throw new Error("Firebase configuration missing");
        return r.json();
      });
      const base = "https://www.gstatic.com/firebasejs/12.6.0/";
      const [app, auth, db] = await Promise.all([
        import(base + "firebase-app.js"),
        import(base + "firebase-auth.js"),
        import(base + "firebase-firestore.js"),
      ]);
      const instance = app.initializeApp(config);
      cloud = {
        ...auth,
        ...db,
        auth: auth.getAuth(instance),
        db: (() => {
          try {
            return db.initializeFirestore(instance, {
              localCache: db.persistentLocalCache({
                tabManager: db.persistentMultipleTabManager(),
              }),
            });
          } catch {
            return db.getFirestore(instance);
          }
        })(),
      };
      auth.onAuthStateChanged(cloud.auth, async (current) => {
        pending.clear();
        user = current;
        const accountButton = $("#account-button"),
          label = user ? "Log out" : "Log in";
        accountButton.querySelector("span").textContent = label;
        accountButton.title = label;
        accountButton.setAttribute("aria-label", label);
        if (user) {
          notify("Loading your cloud designs…");
          try {
            const result = await db.getDocs(
              db.collection(cloud.db, "users", user.uid, "designs"),
            );
            for (const record of result.docs) {
              const d = record.data(),
                remote = {
                  id: record.id,
                  name: d.name,
                  updatedAt: d.updatedAt,
                  data: JSON.parse(d.document),
                  thumbnail: d.thumbnail,
                  cloudOwner: user.uid,
                  dirty: false,
                };
              const existing = library.find((x) => x.id === record.id);
              if (!existing || remote.updatedAt > existing.updatedAt) {
                library = library.filter((x) => x.id !== record.id);
                library.push(remote);
              }
            }
            persist();
            for (const entry of library)
              if (entry.dirty || !entry.cloudOwner) enqueue(entry);
            notify(
              `Signed in as ${user.email || "your account"}. Cloud autosave is on.`,
            );
          } catch (e) {
            notify(`Could not load cloud designs: ${e.message}`);
          }
        } else
          notify(
            "Designs save on this device. Log in to keep them in the cloud.",
          );
        render();
      });
    } catch (e) {
      notify("Designs save on this device. Cloud connection unavailable.");
      console.warn("TiaraCAD Firebase:", e);
    }
  }
  window.addEventListener("beforeunload", () => {
    clearTimeout(timer);
    if (!$("#home-page").hidden) capture();
  });
  render();
  connect();
}
