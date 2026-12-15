"use strict";

async function pinHash(pin, salt) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin),
    "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({
    name:"PBKDF2", hash:"SHA-256", salt, iterations:600000
  }, key, 256);
  return btoa(String.fromCharCode(...new Uint8Array(bits)));
}

// Gate the initial ledger read. The PIN verifier is separate from exportable preferences.
function setupPin(saved) {
  const panel = $("pin-panel"), form = $("pin-form"), settings = $("pin-settings");
  const current = $("pin-current"), next = $("pin-new"), repeat = $("pin-repeat");
  const cancel = $("pin-cancel"), submit = $("pin-submit"), error = $("pin-error");
  let locked = !!saved, release;
  const ready = new Promise(resolve => { release = resolve; });
  const delay = $("auto-lock");
  let awaySince = null, lockPending = false;
  function lockSeconds() {
    return [...delay.options].some(option => Number(option.value) === saved?.autoLock)
      ? saved.autoLock : 30;
  }
  function updateTitle() {
    settings.firstElementChild.textContent = saved ? "修改密码" : "设置密码";
    $("auto-lock-row").hidden = !saved;
    delay.value = String(lockSeconds());
  }
  delay.onchange = async () => {
    const record = {...saved, autoLock:Number(delay.value)};
    delay.disabled = settings.disabled = true;
    message($("pin-status"));
    try {
      await AssetDB.savePin(saved,record);
      saved = record;
    } catch {
      message($("pin-status"),"自动锁定未保存，请刷新后重试。");
    } finally {
      updateTitle();
      delay.disabled = settings.disabled = false;
    }
  };

  // iOS can suspend timers in the background. Compare wall time on return.
  function leave() {
    if (!saved || awaySince !== null) return;
    awaySince = Date.now();
    document.documentElement.classList.add("ledger-covered");
  }
  function lockNow() {
    if (cancel.disabled) {
      lockPending = true;
      return;
    }
    locked = true;
    openPanel();
  }
  function resume() {
    if (document.hidden || awaySince === null) return;
    const elapsed = Date.now() - awaySince;
    awaySince = null;
    const seconds = lockSeconds();
    if (seconds >= 0 && (elapsed < 0 || elapsed >= seconds * 1000)) lockNow();
    if (!lockPending) document.documentElement.classList.remove("ledger-covered");
  }
  document.addEventListener("visibilitychange", () => document.hidden ? leave() : resume(), true);
  window.addEventListener("pagehide", leave);
  window.addEventListener("pageshow", resume);

  function updateSubmit() {
    submit.disabled = ![current,next,repeat].every(input => input.disabled || /^\d{6}$/.test(input.value));
  }
  function openPanel() {
    form.reset();
    message(error);
    message($("pin-status"));
    $("pin-title").textContent = locked ? "解锁资产簿" : settings.firstElementChild.textContent;
    submit.textContent = locked ? "解锁" : "保存";
    cancel.hidden = $("pin-note").hidden = locked;
    current.parentElement.hidden = current.disabled = !saved;
    for (const input of [next,repeat]) input.parentElement.hidden = input.disabled = locked;
    updateSubmit();
    panel.toggleAttribute("data-locked", locked);
    if (!panel.open) panel.showModal();
    (saved ? current : next).focus();
  }
  function closePanel() {
    form.reset();
    panel.close();
  }

  settings.onclick = openPanel;
  panel.oncancel = event => {
    event.preventDefault();
    if (!locked && !cancel.disabled) closePanel();
  };
  cancel.onclick = closePanel;
  form.oninput = event => {
    event.target.value = event.target.value.replace(/\D/g,"");
    message(error);
    updateSubmit();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled || cancel.disabled) return;
    if (!crypto.subtle) return message(error,"请使用 HTTPS 打开资产簿。");
    if (!locked && next.value !== repeat.value) {
      message(error,"两次输入的新密码不一致");
      repeat.select();
      return;
    }
    submit.disabled = cancel.disabled = true;
    for (const input of [current,next,repeat]) input.readOnly = true;
    try {
      if (saved && await pinHash(current.value,saved.salt) !== saved.hash) {
        current.value = "";
        message(error,"密码错误，请重新输入");
        return;
      }
      if (locked) {
        if ((await AssetDB.readPin())?.hash !== saved.hash) {
          location.reload();
          return;
        }
        locked = false;
        closePanel();
        release();
      } else {
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const record = {key:"pin", autoLock:lockSeconds(), salt, hash:await pinHash(next.value,salt)};
        await AssetDB.savePin(saved,record);
        message($("pin-status"),saved ? "密码已修改" : "密码已设置");
        saved = record;
        if (document.hidden) leave();
        updateTitle();
        closePanel();
      }
    } catch {
      message(error,"操作失败，请刷新页面后重试。");
    } finally {
      for (const input of [current,next,repeat]) input.readOnly = false;
      cancel.disabled = false;
      updateSubmit();
      if (lockPending) {
        lockPending = false;
        lockNow();
        if (!document.hidden) document.documentElement.classList.remove("ledger-covered");
      } else if (panel.open && saved && !current.value) current.focus();
    }
  };
  updateTitle();
  if (document.hidden) leave();
  if (locked) openPanel();
  else release();
  return ready;
}
