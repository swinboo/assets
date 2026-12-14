"use strict";
(async () => {
  if (location.protocol === "file:") return;
  document.getElementById("install-info").hidden = false;
  const state = document.getElementById("offline-state");
  document.getElementById("install-help").hidden =
    matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  try {
    const registration = await navigator.serviceWorker.register("./sw.js", {updateViaCache:"none"});
    const showUpdate = () => {
      state.textContent = "新版本已就绪。请保存输入，关闭所有资产簿窗口后重新打开。";
    };
    const watch = worker => {
      if (!worker) return;
      worker.addEventListener("statechange", () => {
        if (worker.state === "installed" && registration.active) showUpdate();
        if (worker.state === "redundant" && !registration.active)
          state.textContent = "离线资源加载失败，请联网刷新重试。";
      });
    };
    watch(registration.installing);
    registration.onupdatefound = () => watch(registration.installing);
    await navigator.serviceWorker.ready;
    if (registration.waiting) showUpdate();
    else state.textContent = "离线资源已就绪";
  } catch {
    state.textContent = "离线功能不可用，请在支持的浏览器中通过 HTTPS 打开。";
  }
})();
