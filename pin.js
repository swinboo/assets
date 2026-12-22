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
function setupPin(saved, onUnlock) {
  const panel = $("pin-panel"), form = $("pin-form"), settings = $("pin-settings");
  const input = $("pin-entry"), cancel = $("pin-cancel"), error = $("pin-error");
  let locked = !!saved, release;
  const ready = new Promise(resolve => { release = resolve; });
  const delay = $("auto-lock"), enabled = $("pin-enabled");
  const note = $("pin-note"), defaultNote = note.textContent;
  let awaySince = null, lockPending = false;
  function lockSeconds() {
    return [...delay.options].some(option => Number(option.value) === saved?.autoLock)
      ? saved.autoLock : 30;
  }
  function updateTitle() {
    enabled.checked = !!saved;
    settings.hidden = $("auto-lock-row").hidden = !saved;
    delay.value = String(lockSeconds());
  }
  delay.onchange = async () => {
    const record = {...saved, autoLock:Number(delay.value)};
    delay.disabled = settings.disabled = enabled.disabled = true;
    message($("pin-status"));
    try {
      await AssetDB.savePin(saved,record);
      saved = record;
    } catch {
      message($("pin-status"),"自动锁定未保存，请刷新后重试。");
    } finally {
      updateTitle();
      delay.disabled = settings.disabled = enabled.disabled = false;
    }
  };

  // iOS can suspend timers in the background. Compare wall time on return.
  const root = document.documentElement;
  function cover() {
    root.classList.add("ledger-covered");
  }
  function leave() {
    cover();
    if (!saved || awaySince !== null) return;
    awaySince = Date.now();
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
    if (document.hidden) return;
    if (awaySince !== null) {
      const elapsed = Date.now() - awaySince;
      awaySince = null;
      const seconds = lockSeconds();
      if (seconds >= 0 && (elapsed < 0 || elapsed >= seconds * 1000)) lockNow();
    }
    if (!lockPending) root.classList.remove("ledger-covered");
  }
  document.addEventListener("visibilitychange", () => document.hidden ? leave() : resume(), true);
  window.addEventListener("pagehide", leave);
  window.addEventListener("pageshow", resume);
  // Cover early in standalone mode, without starting the lock timer on focus loss.
  if (navigator.standalone || matchMedia("(display-mode: standalone)").matches) {
    window.addEventListener("blur", cover);
    window.addEventListener("focus", resume);
  }

  const digits = () => saved?.digits === 4 ? 4 : 6;
  let step, newPin = "", disabling = false;
  function promptPin(mode, warning="") {
    step = mode;
    input.value = "";
    input.maxLength = mode === "current" ? digits() : 4;
    input.placeholder = input.maxLength + " 位数字";
    $("pin-prompt").textContent = mode === "current"
      ? (input.maxLength === 6 ? "请输入原 6 位密码" : "请输入当前密码")
      : mode === "new" ? "请输入新的 4 位密码" : "请再次输入新密码";
    message(error,warning);
    input.focus({preventScroll:true});
  }
  function openPanel(remove = false) {
    disabling = remove && !locked;
    newPin = "";
    message($("pin-status"));
    $("pin-title").textContent = locked ? "解锁资产簿" : disabling ? "关闭密码保护" : saved ? "修改密码" : "设置密码";
    note.textContent = disabling ? "验证成功后将删除本机密码，再次开启需重新设置。" : defaultNote;
    cancel.hidden = note.hidden = locked;
    panel.toggleAttribute("data-locked", locked);
    if (!panel.open) panel.showModal();
    promptPin(saved ? "current" : "new");
  }
  function closePanel() {
    newPin = input.value = "";
    panel.close();
  }
  settings.onclick = () => openPanel();
  enabled.onchange = () => {
    enabled.checked = !!saved;
    openPanel(!!saved);
  };
  panel.oncancel = event => {
    event.preventDefault();
    if (!locked && !cancel.disabled) closePanel();
  };
  cancel.onclick = closePanel;
  form.onsubmit = event => event.preventDefault();

  // A visible keypad works even when the OS won't show a keyboard on launch.
  const pad = $("pin-pad");
  for (const key of "1234567890⌫") {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = key;
    if (key === "⌫") button.setAttribute("aria-label","退格");
    button.onmousedown = event => event.preventDefault();
    button.onclick = () => {
      if (cancel.disabled) return;
      input.value = key === "⌫" ? input.value.slice(0,-1) : input.value + key;
      input.focus({preventScroll:true});
      handleInput();
    };
    pad.append(button);
  }
  input.oninput = handleInput;
  async function handleInput() {
    if (cancel.disabled || !panel.open) return;
    input.value = input.value.replace(/\D/g,"").slice(0,input.maxLength);
    message(error);
    if (input.value.length !== input.maxLength) return;
    if (!crypto.subtle) return promptPin(step,"请使用 HTTPS 打开资产簿。");
    if (step === "new") {
      newPin = input.value;
      return promptPin("repeat");
    }
    if (step === "repeat" && input.value !== newPin) {
      newPin = "";
      return promptPin("new","两次输入不一致，请重新设置");
    }
    cancel.disabled = input.readOnly = true;
    try {
      if (step === "current") {
        if (await pinHash(input.value,saved.salt) !== saved.hash)
          return promptPin("current","密码错误，请重新输入");
        if ((await AssetDB.readPin())?.hash !== saved.hash) {
          location.reload();
          return;
        }
        if (lockPending) return;
        if (disabling) {
          await AssetDB.savePin(saved,null);
          saved = null;
          awaySince = null;
          updateTitle();
          closePanel();
          message($("pin-status"),"密码保护已关闭");
          return;
        }
        if (!locked) return promptPin("new");
        onUnlock();
        locked = false;
        closePanel();
        release();
      } else {
        const salt = crypto.getRandomValues(new Uint8Array(16));
        const record = {key:"pin", digits:4, autoLock:lockSeconds(), salt, hash:await pinHash(newPin,salt)};
        await AssetDB.savePin(saved,record);
        message($("pin-status"),saved ? "密码已修改" : "密码已设置");
        saved = record;
        if (document.hidden) leave();
        updateTitle();
        closePanel();
      }
    } catch {
      promptPin(step,"操作失败，请重试。");
    } finally {
      cancel.disabled = input.readOnly = false;
      if (lockPending) {
        lockPending = false;
        if (saved) lockNow();
        if (!document.hidden) root.classList.remove("ledger-covered");
      } else if (panel.open) input.focus({preventScroll:true});
    }
  }
  updateTitle();
  if (document.hidden) leave();
  if (locked) openPanel();
  else release();
  return ready;
}
