"use strict";
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
const settle = "cubic-bezier(.2,.74,.22,1)";
const amountSelector = "#summary-amount,[data-amount-key]";

function captureAmounts() {
  const values = new Map();
  if (!masked && !reduceMotion.matches) {
    for (const node of document.querySelectorAll(amountSelector))
      values.set(node.dataset.amountKey || node.id,node.textContent);
  }
  return values;
}
function rollChanges(previous) {
  if (!previous.size) return;
  for (const node of document.querySelectorAll(amountSelector))
    rollAmount(node,previous.get(node.dataset.amountKey || node.id));
}
function rollAmount(node,previous) {
  const next = node.textContent;
  if (!previous || previous===next || masked || previous.includes("•") || reduceMotion.matches) return;
  const numeric = text=>Number(text.replace(/[¥, ]/g,""));
  if (numeric(next)===numeric(previous)) return;
  const direction = numeric(next)>numeric(previous) ? 1 : -1;
  const digits = text => text.replace(/[^0-9.]/g,"").split(".");
  const [whole,fraction=""] = digits(previous);
  const [integer] = digits(next);
  let index = whole.length-integer.length, decimal = false;
  const fragment = document.createDocumentFragment();
  for (const char of next) {
    if (char===".") { decimal=true; index=0; }
    if (!/\d/.test(char)) { fragment.append(char); continue; }
    const old = (decimal?fraction:whole)[index++] || "0";
    if (old===char) { fragment.append(char); continue; }
    const box = element("span","digit-window");
    const digit = element("span","digit",char);
    digit.dataset.before = old;
    digit.style.setProperty("--direction",direction);
    box.append(digit);
    fragment.append(box);
  }
  node.replaceChildren(fragment);
  const first = node.firstChild;
  setTimeout(()=>{
    if (node.firstChild===first && !masked) node.textContent=next;
  },560);
}

// Map each chart segment to its own home rail. Taps and drags share one timeline.
function allocationMotion(page) {
  const returning=page.open;
  page.classList.add("swiping");
  if (!page.open) page.showModal();
  const tracks=[];
  const track=(node,frames)=>{
    const animation=node.animate(frames,{duration:1000,fill:"both"});
    animation.pause();
    tracks.push(animation);
  };
  const fadeIn=[{opacity:0},{opacity:0,offset:.56},{opacity:1}];
  const fadeOut=[{opacity:1},{opacity:0,offset:.16},{opacity:0}];
  const width=page.offsetWidth;
  track(page,[{backgroundColor:"transparent"},{backgroundColor:"#000"}]);
  track(page.querySelector(".dialog-heading"),fadeIn);
  for(const node of document.querySelectorAll("main header,.overview,main nav,.empty"))
    track(node,[{opacity:1,transform:"translateY(0)"},{opacity:0,transform:"translateY(-22px)",offset:.6},{opacity:0}]);
  for(const group of document.querySelectorAll("#account-list .group")) {
    track(group,[{transform:"translateX(0)"},{transform:"translateX("+width+"px)"}]);
    track(group.querySelector(".allocation-rail"),fadeOut);
  }
  for(const node of page.querySelectorAll(".share,.debt-ratio,#allocation-content p")) {
    const rail=document.querySelector("#group-"+node.dataset.category+" .allocation-rail");
    const box=node.getBoundingClientRect();
    if (!rail || !box.height || !box.width) {
      track(node,fadeIn);
      continue;
    }
    const from=rail.getBoundingClientRect();
    const transform="translate("+ (from.left-box.left)+"px,"+(from.top-box.top)+"px) scale("+
      from.width/box.width+"," +from.height/box.height+")";
    track(node,[{transform},{transform:"translate(0,0) scale(1,1)"}]);
    for(const label of node.children) track(label,fadeIn);
  }
  let progress=returning ? 1 : 0;
  function seek(value) {
    progress=value;
    for(const animation of tracks) animation.currentTime=value*1000;
  }
  function settleAt(end,dragged=false) {
    const start=progress;
    const duration=reduceMotion.matches ? 0 : dragged ? 170+230*Math.abs(end-start) : 440;
    const began=performance.now();
    function frame(now) {
      const t=duration ? Math.max(0,Math.min(1,(now-began)/duration)) : 1;
      const eased=dragged ? 1-(1-t)**3 : t*t*(3-2*t);
      seek(start+(end-start)*eased);
      if(t<1 && page.open) return requestAnimationFrame(frame);
      if(!end) page.close();
      for(const animation of tracks) animation.cancel();
      page.classList.remove("swiping");
    }
    frame(began);
  }
  seek(progress);
  return {seek,settleAt,width};
}

function revealAllocation() {
  const page=$("allocation");
  if (reduceMotion.matches) return page.showModal();
  allocationMotion(page).settleAt(1);
}

function setupAllocationSwipe() {
  const page=$("allocation");
  let gesture;
  page.querySelector(".close").onclick=()=>{
    if(page.classList.contains("swiping")) return;
    if(reduceMotion.matches) page.close();
    else allocationMotion(page).settleAt(0);
  };
  function finish(cancel, time) {
    const g=gesture;
    gesture=null;
    if (!g?.active) return;
    const velocity=time-g.time<100 ? g.velocity : 0;
    const complete=!cancel && velocity>-.5 &&
      (g.dx>=g.width*.35 || (g.dx>=48 && velocity>.5));
    const end=Number(complete ? !g.returning : g.returning);
    g.motion.settleAt(end,true);
  }
  document.addEventListener("touchstart",e=>{
    if (e.touches.length!==1) return finish(true);
    const returning=page.open;
    if (page.classList.contains("swiping") || page.dataset.closing ||
        document.querySelector("dialog[open]:not(#allocation),.quick-menu:popover-open") ||
        e.target.closest("nav,.quick-menu,input,select,textarea") ||
        (returning && !page.contains(e.target))) return;
    const t=e.touches[0];
    gesture={x:t.clientX,y:t.clientY,dx:0,time:e.timeStamp,returning};
  },{passive:true});
  document.addEventListener("touchmove",e=>{
    const g=gesture;
    if (!g) return;
    if (e.touches.length!==1 || !e.cancelable) return finish(true);
    const t=e.touches[0], dx=g.returning ? g.x-t.clientX : t.clientX-g.x, dy=t.clientY-g.y;
    if (!g.active) {
      if (Math.hypot(dx,dy)<10) return;
      if (dx<=Math.abs(dy)*1.4 || page.open!==g.returning ||
          document.querySelector("dialog[open]:not(#allocation)")) return finish(true);
      g.active=true;
      g.motion=allocationMotion(page);
      g.width=g.motion.width;
    }
    e.preventDefault();
    const speed=(dx-g.dx)/Math.max(e.timeStamp-g.time,1);
    g.velocity=g.velocity==null || speed*g.velocity<0 || e.timeStamp-g.time>100
      ? speed : .6*g.velocity+.4*speed;
    g.time=e.timeStamp;
    g.dx=dx;
    const distance=Math.min(1,Math.max(0,dx/g.width));
    g.motion.seek(g.returning ? 1-distance : distance);
  },{passive:false});
  document.addEventListener("touchend",e=>{
    if (gesture?.active && e.cancelable) e.preventDefault();
    finish(false,e.timeStamp);
  },{passive:false});
  document.addEventListener("touchcancel",()=>finish(true));
}

function transitionChart(canvas,key,paint) {
  const previous=canvas.dataset.period;
  canvas.dataset.period=key;
  const animate=previous && previous!==key && !masked && !reduceMotion.matches && canvas.clientWidth;
  let old;
  if (animate) {
    old=document.createElement("canvas");
    old.width=canvas.width;
    old.height=canvas.height;
    old.getContext("2d").drawImage(canvas,0,0);
  }
  paint();
  const host=canvas.parentElement;
  host.querySelector(".chart-old")?.remove();
  if (!old) return;
  old.className="chart-old";
  old.setAttribute("aria-hidden","true");
  old.style.top=canvas.offsetTop+"px";
  old.style.left=canvas.offsetLeft+"px";
  old.style.width=canvas.offsetWidth+"px";
  host.append(old);
  const fade=old.animate([{opacity:1},{opacity:0}],{duration:360,easing:"ease",fill:"forwards"});
  fade.onfinish=()=>old.remove();
  canvas.animate([{opacity:0,translate:"0 7px"},{opacity:1,translate:"0 0"}],{duration:410,easing:settle});
}
function animateFlows() {
  if (reduceMotion.matches) return;
  $("flow-summary").animate([{opacity:.35,translate:"0 10px"},{opacity:1,translate:"0 0"}],{duration:380,easing:settle});
  for(const bar of document.querySelectorAll(".flow-line i"))
    bar.animate([{scale:"0 1"},{scale:"1 1"}],{duration:480,easing:settle});
}

function bindAccountPress(row,id) {
  let timer,down,suppress=false;
  const stop=()=>{clearTimeout(timer);down=null;};
  function show() {
    stop();
    if (!row.isConnected || $("account-actions").open) return;
    suppress=true;
    const account=personal.accounts.find(a=>a.id===id);
    const menu=$("account-actions");
    $("quick-title").replaceChildren(accountIcon(account),document.createTextNode(account.name));
    menu.style.setProperty("--color",categories[account.category].color);
    function run(fn) {
      return ()=>{ menu.close(); fn(); };
    }
    $("quick-amount").onclick=run(()=>openEditor("balance",id));
    $("quick-edit").onclick=run(()=>openEditor("identity",id));
    $("quick-sort").onclick=run(()=>openOrder(account));
    menu.showModal();
  }
  row.setAttribute("aria-haspopup","dialog");
  row.setAttribute("aria-keyshortcuts","Shift+F10");
  row.addEventListener("pointerdown",e=>{
    if (!e.isPrimary || e.button!==0) return;
    suppress=false;
    down={x:e.clientX,y:e.clientY};
    timer=setTimeout(show,480);
  });
  row.onpointermove=e=>{
    if(down && Math.hypot(e.clientX-down.x,e.clientY-down.y)>9) stop();
  };
  row.onpointerleave=row.onpointerup=row.onpointercancel=stop;
  row.oncontextmenu=e=>{e.preventDefault();if(!suppress || e.pointerType==="mouse") show();};
  row.onkeydown=e=>{
    if (e.key==="ContextMenu" || (e.shiftKey && e.key==="F10")) {e.preventDefault();show();}
  };
  row.addEventListener("click",e=>{
    if (suppress && e.detail) { e.preventDefault();e.stopImmediatePropagation(); }
    suppress=false;
  },true);
}

function openOrder(account) {
  const sheet=$("order-sheet"), list=$("order-list"), save=$("order-save");
  const group=categories[account.category];
  const items=personal.accounts.filter(a=>a.category===account.category);
  sheet.style.setProperty("--color",group.color);
  $("order-help").textContent=group.label+" · "+(items.length===1?"此分类只有一个账户":"拖动右侧手柄，或用箭头调整顺序");
  message($("order-error"));
  list.replaceChildren();
  function update() {
    Array.from(list.children).forEach((row,i)=>{
      row.querySelector(".up").disabled=i===0;
      row.querySelector(".down").disabled=i===items.length-1;
    });
    save.disabled=Array.from(list.children).every((r,i)=>r.dataset.id===items[i].id);
  }
  function move(row,index) {
    const rows=[...list.children], before=rows.indexOf(row);
    if(before===index || !rows[index]) return;
    const height=row.offsetHeight;
    list.insertBefore(row,index<before?rows[index]:rows[index].nextSibling);
    if (!reduceMotion.matches) {
      for (const other of rows.slice(Math.min(before,index),Math.max(before,index)+1)) {
        if (other===row && row.classList.contains("moving")) continue;
        const distance=other===row ? before-index : Math.sign(index-before);
        other.animate([{translate:"0 "+distance*height+"px"},{translate:"0 0"}],{duration:230,easing:settle});
      }
    }
    update();
  }
  for (const a of items) {
    const row=element("div","order-item");
    row.dataset.id=a.id;
    row.classList.toggle("chosen",a.id===account.id);
    row.append(accountIcon(a),element("strong","",a.name));
    for (const [delta,key,label] of [[-1,"up","上移"],[1,"down","下移"]]) {
      const btn=action(row,delta<0?"↑":"↓",()=>{
        move(row,[...list.children].indexOf(row)+delta);
        row.scrollIntoView({block:"nearest"});
      },key);
      btn.setAttribute("aria-label",label+a.name);
    }
    const handle=element("span","grip","≡");
    handle.setAttribute("aria-hidden","true");
    row.append(handle);
    list.append(row);
  }
  let moving;
  list.onpointerdown=e=>{
    if(!e.target.closest(".grip") || !e.isPrimary || e.button!==0 || items.length<2) return;
    const row=e.target.closest(".order-item");
    moving={row,id:e.pointerId,y:e.clientY,origin:[...list.children].indexOf(row),scroll:list.scrollTop};
    list.setPointerCapture(e.pointerId);
    row.classList.add("moving");
  };
  list.onpointermove=e=>{
    if (!moving || e.pointerId!==moving.id) return;
    const {row,y,origin,scroll}=moving;
    const rect=list.getBoundingClientRect();
    if (e.clientY>rect.bottom-32) list.scrollTop+=10;
    if (e.clientY<rect.top+32) list.scrollTop-=10;
    const height=row.offsetHeight;
    const target=Math.max(0,Math.min(items.length-1,origin+(e.clientY-y+list.scrollTop-scroll)/height));
    const index=Math.round(target);
    move(row,index);
    row.style.translate="0 "+(target-index)*height+"px";
  };
  list.onpointerup=list.onpointercancel=list.onlostpointercapture=e=>{
    if (!moving || e.pointerId!==moving.id) return;
    const {row,origin}=moving;
    moving=null;
    if(e.type==="pointercancel") move(row,origin);
    row.classList.remove("moving");
    row.style.removeProperty("translate");
  };
  save.onclick=async()=>{
    const ordered=[...list.children].map(r=>items.find(a=>a.id===r.dataset.id));
    let index=0;
    const accounts=personal.accounts.map(a=>a.category===account.category?ordered[index++]:a);
    save.disabled=true;
    try { await persist({version:1,accounts});sheet.close();render(); }
    catch(err) { message($("order-error"),err.message);update(); }
  };
  update();
  sheet.showModal();
  list.querySelector(".chosen").scrollIntoView({block:"nearest"});
}

function setupSheets() {
  setupAllocationSwipe();
  // Start on a non-interactive heading. Tab still reaches the first action.
  for (const title of document.querySelectorAll("dialog .dialog-heading h2, #account-title")) {
    title.tabIndex = -1;
    title.autofocus = true;
  }
  const accountActions = $("account-actions");
  let menuPointerDown = false;
  accountActions.addEventListener("pointerdown", () => { menuPointerDown = true; });
  accountActions.addEventListener("close", () => { menuPointerDown = false; });
  accountActions.addEventListener("click", event => {
    // Releasing the long press can send a click to the newly opened menu.
    if (event.detail && !menuPointerDown) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    menuPointerDown = false;
  }, true);

  for (const sheet of document.querySelectorAll("dialog:not(#allocation):not(#pin-panel)")) {
    const panel = sheet.querySelector(".sheet-panel") || sheet;
    const scroller = panel.querySelector(".sheet-body") || panel;
    const outside = (x,y) => {
      const rect = panel.getBoundingClientRect();
      return x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom;
    };
    let backdropStart;
    const resetTap = () => { backdropStart = null; };
    const sameTap = point => backdropStart && point &&
      Math.hypot(point.clientX-backdropStart.clientX,point.clientY-backdropStart.clientY) <= 10;
    function endTap(event, point) {
      const tapped = sameTap(point) && event.target === sheet && outside(point.clientX,point.clientY);
      resetTap();
      if (!tapped || !sheet.open || saving || sheet.dataset.closing) return;
      // Suppress the compatibility click before revealing the underlying sheet.
      if (event.cancelable) event.preventDefault();
      dismissSheet(sheet);
    }
    sheet.addEventListener("pointerdown", event => {
      if (event.pointerType === "touch") return;
      backdropStart = event.isPrimary && event.button === 0 && event.target === sheet &&
        outside(event.clientX,event.clientY) ? event : null;
    });
    sheet.addEventListener("pointercancel", event => {
      if (event.pointerType !== "touch") resetTap();
    });
    sheet.addEventListener("close", resetTap);
    sheet.addEventListener("click", event => endTap(event,event));
    let pull,animation;
    const start=(x,y,target)=>{
      if (outside(x,y) || sheet.classList.contains("bank-menu") || sheet.dataset.closing ||
          target.closest("input,textarea,select,button,canvas,.grip,a,summary,[contenteditable]")) return;
      const header=target.closest(".dialog-heading,.detail-top") || y-panel.getBoundingClientRect().top<42;
      if (!header && (scroller.scrollTop>0 || target.closest("#order-list,#options"))) return;
      if (target.closest(".detail-top")?.scrollTop>0) return;
      pull={x,y,dy:0,last:y,time:performance.now(),velocity:0};
    };
    const move=(x,y,event)=>{
      if (!pull || !sheet.open) return;
      const delta=y-pull.y;
      if (!pull.dy) {
        if (Math.abs(delta)<5 && Math.abs(x-pull.x)<5) return;
        if (event.cancelable && x-pull.x>Math.abs(delta)*1.4) {
          event.preventDefault();
          pull=null;
          return;
        }
        if (delta<=0 || Math.abs(x-pull.x)>delta || !event.cancelable) {pull=null;return;}
        animation?.cancel();
        sheet.classList.add("pulling");
      }
      event.preventDefault();
      const now=performance.now();
      pull.velocity=(y-pull.last)/Math.max(1,now-pull.time);
      pull.last=y;
      pull.time=now;
      pull.dy=Math.max(0,delta)*.9;
      sheet.style.transform="translate3d(0,"+pull.dy+"px,0)";
    };
    function finish(cancel) {
      const state=pull;
      pull=null;
      if (!state?.dy && !sheet.classList.contains("pulling")) return;
      const close=!cancel && (state.dy>Math.min(130,panel.offsetHeight*.26) ||
        (state.dy>36 && state.velocity>.65 && performance.now()-state.time<100));
      const start=sheet.style.transform;
      sheet.style.removeProperty("transform");
      sheet.classList.remove("pulling");
      if (reduceMotion.matches || !sheet.open) { if(close) sheet.close(); return; }
      if(close) sheet.dataset.closing="true";
      animation=sheet.animate([{transform:start},{transform:close?"translateY(105%)":"translateY(0)"}],
        {duration:close?260:330,easing:close?"cubic-bezier(.4,0,.8,.6)":settle,fill:"forwards"});
      animation.onfinish=()=>{
        if(close) { sheet.classList.add("drag-exit");sheet.close();delete sheet.dataset.closing; }
        animation.cancel();
      };
    }
    sheet.addEventListener("touchstart",e=>{
      resetTap();
      if(e.touches.length!==1) return finish(true);
      const touch=e.touches[0];
      if(e.target===sheet && outside(touch.clientX,touch.clientY)) {
        backdropStart=touch;
        return;
      }
      start(touch.clientX,touch.clientY,e.target);
    },{passive:true});
    sheet.addEventListener("touchmove",e=>{
      if(e.touches.length!==1 || !sameTap(e.touches[0])) resetTap();
      if(pull && e.touches.length===1) move(e.touches[0].clientX,e.touches[0].clientY,e);
    },{passive:false});
    sheet.addEventListener("touchend",e=>{
      if(backdropStart && !e.touches.length && e.changedTouches[0]?.identifier===backdropStart.identifier)
        endTap(e,e.changedTouches[0]);
      else resetTap();
      finish(false);
    },{passive:false});
    sheet.addEventListener("touchcancel",()=>{ resetTap(); finish(true); });
    sheet.addEventListener("pointerdown",e=>{
      if(e.pointerType==="touch" || e.button!==0) return;
      start(e.clientX,e.clientY,e.target);
      if(pull) sheet.setPointerCapture(e.pointerId);
    });
    sheet.addEventListener("pointermove",e=>{if(e.pointerType!=="touch") move(e.clientX,e.clientY,e);});
    sheet.addEventListener("pointerup",e=>{if(e.pointerType!=="touch") finish(false);});
    sheet.addEventListener("pointercancel",e=>{if(e.pointerType!=="touch") finish(true);});
    sheet.addEventListener("close",()=>{
      pull=null;
      animation?.cancel();
      sheet.classList.remove("pulling","drag-exit");
      delete sheet.dataset.closing;
      sheet.style.removeProperty("transform");
    });
  }
}
