"use strict";
(async () => {
  if (location.protocol === "file:") return;
  document.getElementById("install-info").hidden = false;
  const state = document.getElementById("offline-state");
  const check = document.getElementById("check-update");
  const refresh = document.getElementById("reload-app");
  document.getElementById("install-help").hidden =
    matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

  const sw = navigator.serviceWorker;
  if (!sw) {
    state.textContent = "离线功能不可用，请通过 HTTPS 打开。";
    check.hidden = true;
    return;
  }
  let controller = sw.controller;
  let pending = false;
  let reloading = false;
  function reloadIfSafe(manual = false) {
    if (!pending || reloading || document.hidden) return;
    // Editors and restores live in dialogs. Never interrupt an open form or write.
    const dialog = document.querySelector(manual ? "dialog[open]:not(#settings)" : "dialog[open]");
    if (dialog || document.querySelector("main").inert || AssetDB.busy) return;
    reloading = true;
    location.reload();
  }
  function controllerChanged() {
    const previous = controller;
    controller = sw.controller;
    // The first claim just enables offline use for the existing page.
    if (!previous || !controller || previous === controller) return;
    pending = true;
    refresh.hidden = false;
    state.textContent = "新版已就绪，保存当前操作后即可刷新。";
    check.disabled = false;
    check.textContent = "刷新到新版";
    reloadIfSafe();
  }
  sw.addEventListener("controllerchange", controllerChanged);
  refresh.onclick = () => reloadIfSafe(true);

  try {
    const registration = await sw.register("./sw.js", {updateViaCache:"none"});
    const report = text => { if (!pending) state.textContent = text; };
    const watch = worker => {
      if (!worker) return;
      if (registration.active) report("正在下载新版…");
      worker.addEventListener("statechange", () => {
        if (worker.state === "activated") report("离线资源已就绪");
        if (worker.state === "redundant") report(registration.active
          ? "更新下载失败，已保留原版。请稍后重试。" : "离线资源加载失败，请联网重试。");
      });
    };
    if (registration.active) report("离线资源已就绪");
    watch(registration.installing);
    registration.onupdatefound = () => watch(registration.installing);

    async function checkUpdate(manual = false) {
      if (pending) return reloadIfSafe(manual);
      if (check.disabled || registration.installing) return;
      check.disabled = true;
      if (manual) report("正在检查更新…");
      try {
        await registration.update();
        if (manual && !registration.installing && !registration.waiting)
          report("已是最新版本，离线资源已就绪。");
      } catch {
        if (manual) report("暂时无法检查更新，请联网后重试。");
      } finally {
        check.disabled = false;
      }
    }
    check.disabled = false;
    check.onclick = () => checkUpdate(true);
    function resume() {
      if (document.hidden) return;
      if (sw.controller !== controller) controllerChanged();
      checkUpdate();
    }
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", event => { if (event.persisted) resume(); });
    window.addEventListener("online", resume);
    setInterval(() => { if (!document.hidden && !pending) checkUpdate(); }, 30 * 60 * 1000);
    // A standalone launch can load directly from the previous offline cache.
    if (registration.active) checkUpdate();
  } catch {
    state.textContent = "离线功能暂时不可用，请联网后重新打开。";
    check.hidden = true;
  }
})();
