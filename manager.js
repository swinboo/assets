"use strict";
const refreshDatabase = (() => {
  const page = $("database"), info = $("db-info"), list = $("db-list");
  const rangeForm = $("db-range"), controls = rangeForm.elements;
  const search = $("db-query"), sort = $("db-sort");
  const tabs = [...$("db-tabs").children];
  let tab = 0, filter = {};
  const raw = value => JSON.stringify(value,null,2);
  const count = book => book.accounts.length+" 个账户 · "+
    book.accounts.reduce((n,a)=>n+a.records.length,0)+" 条记录 · "+
    book.accounts.filter(a=>a.schedule).length+" 条自动记";
  const type = a => categories[a.category].label+" · "+a.subtype;
  const accountLabel = a => a.name+" · "+a.subtype;
  const rangeLabel = () => ["按记录日期和余额筛选","按最后更新日期和当前余额筛选","按下次执行日和有正负号的金额筛选"][tab];

  $("database-open").onclick = () => {
    if (storageBlocked) return alert("数据库不可用，请先刷新页面。");
    if (showingSample) return alert("请先切换至我的账本。数据库管理只操作个人数据。");
    if (masked) return alert("数据库管理会显示原始金额。请先在首页关闭隐藏金额。");
    page.showModal();
    choose(0);
  };
  function choose(index) {
    tab = index;
    tabs.forEach((button,i)=>button.setAttribute("aria-pressed",i===tab));
    sort.value = tab===2 ? "old" : "new";
    filter = {};
    search.value = "";
    page.scrollTop = 0;
    draw();
  }
  tabs.forEach((button,i)=>button.onclick=()=>choose(i));
  search.oninput = sort.onchange = draw;
  for (const [key,c] of Object.entries(categories)) controls.kind.add(new Option(c.label,key));
  $("db-filter").onclick = () => {
    controls.owner.replaceChildren(new Option("全部账户",""));
    for (const a of personal.accounts) controls.owner.add(new Option(accountLabel(a),a.id));
    for (const input of rangeForm.querySelectorAll("input,select")) input.value = filter[input.name] ?? "";
    $("db-rule").textContent = rangeLabel()+"，包含上下限。";
    $("db-limits").showModal();
  };
  $("db-reset").onclick = () => {
    filter = {};
    search.value = "";
    $("db-limits").close();
    draw();
  };
  const signed = s => {
    if (!s) return undefined;
    const n = parseAmount(s.replace(/^[+-]/,""));
    return n===null ? null : s.startsWith("-") ? -n : n;
  };
  rangeForm.onsubmit = e => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(rangeForm));
    const min = signed(f.min), max = signed(f.max);
    if (min===null || max===null || min>max || (f.from && f.to && f.from>f.to))
      return $("db-rule").textContent="请检查日期、金额格式和范围顺序。";
    filter = f;
    $("db-limits").close();
    draw();
  };

  function draw() {
    if (filter.owner && !personal.accounts.some(a=>a.id===filter.owner)) filter.owner="";
    $("db-filter").textContent = Object.values(filter).some(Boolean) ? "已筛选" : "筛选";
    const query = search.value.trim().toLowerCase();
    const min = signed(filter.min), max = signed(filter.max);
    const matches = [];
    for (const [position,a] of personal.accounts.entries()) {
      if ((filter.owner && filter.owner!==a.id) || (filter.kind && filter.kind!==a.category)) continue;
      const base = [a.name,type(a),a.provider,a.note,a.instrument,a.id].join(" ").toLowerCase();
      const add = (r,index,day,cents,label) => {
        if (cents<min || cents>max || (filter.from && day<filter.from) ||
            (filter.to && (!day || day>filter.to))) return;
        if (query && !base.includes(query) && ![day,label,r.memo,cents/100].join(" ").toLowerCase().includes(query)) return;
        matches.push({a,r,index,position,day,cents,label,stamp:day+(r.time||"")});
      };
      if (!tab) a.records.forEach((r,i)=>add(r,i,r.day,r.cents,
        r.auto ? "自动记" : r.action || (i ? "修改余额" : "初始余额")));
      if (tab===1) {
        const last = latestBalance(a);
        add(last,a.records.length-1,last.day||"",last.cents,a.subtype);
      }
      if (tab===2 && a.schedule) add(a.schedule,0,a.schedule.next,a.schedule.delta,"下次执行");
    }
    const byTime = (a,b)=>a.stamp.localeCompare(b.stamp) || a.index-b.index;
    const order = {new:(a,b)=>byTime(b,a),old:byTime,high:(a,b)=>b.cents-a.cents,
      low:(a,b)=>a.cents-b.cents,name:(a,b)=>a.a.name.localeCompare(b.a.name,"zh-CN")};
    matches.sort(order[sort.value]);
    $("db-count").textContent = "共 "+matches.length+" 条";
    list.replaceChildren();
    if (!matches.length) list.append(element("p","db-empty",query || Object.values(filter).some(Boolean)
      ? "没有匹配项，试试重置筛选" : ["暂无余额记录","暂无账户","暂无自动记规则"][tab]));
    let offset=0;
    function more() {
      for (const item of matches.slice(offset,offset+50)) {
        const {a,r,day,cents,label} = item;
        const row = action(list,"",()=>inspect(item),"db-item");
        row.style.setProperty("--category",categories[a.category].color);
        const first = element("span","row");
        first.append(element("strong","",a.name),element("b","",tab===2?signedMoney(cents):"¥"+formatMoney(cents)));
        row.append(first,element("small","",[label,day||"暂无记录",r.time,!tab?r.memo:""].filter(Boolean).join(" · ")));
      }
      offset+=50;
      if (offset<matches.length) {
        const button=action(list,"加载更多",()=>{button.remove();more();},"secondary");
      }
    }
    more();
  }

  function inspect({a,r,position,index,label}) {
    const {records,schedule,...account} = a;
    const json = [ {...r,accountId:a.id,index}, {...account,position}, {...schedule,accountId:a.id} ][tab];
    $("db-title").textContent=a.name;
    $("db-label").textContent=label+" · 原始 JSON（金额单位为分）";
    $("db-json").textContent=raw(json);
    $("db-edit").onclick=()=>{
      info.close();
      openEditor(tab?"identity":"balance",a.id,tab?null:r);
    };
    $("db-delete").onclick=async()=>{
      const warning = ["删除这笔余额记录？"+(records.length===1?"删除后账户余额归零。":"将重新计算变动额。"),
        "删除账户、全部余额记录和自动记规则？","删除自动记规则？已入账记录将保留。"][tab];
      if (!confirm("「"+a.name+"」"+warning)) return;
      const next=structuredClone(personal);
      const target=next.accounts[position];
      if (!tab) {
        target.records.splice(index,1);
        if (target.records[index]) delete target.records[index].action;
      } else if (tab===1) next.accounts.splice(position,1);
      else delete target.schedule;
      try { await persist(next); info.close(); render(); }
      catch(err) { alert(err.message); }
    };
    info.showModal();
  }
  $("db-add").onclick=()=>{
    if (tab===1) return openPicker();
    const owners=$("db-owners");
    owners.replaceChildren();
    for (const a of personal.accounts) {
      if (tab===2 && (a.schedule || !["cash","property"].includes(a.category))) continue;
      action(owners,accountLabel(a),()=>{
        $("db-pick").close();
        openEditor(tab===2?"identity":"balance",a.id);
        if (tab===2) { fields.repeat.checked=true; updateRule(); fields.fixed.focus(); }
      },"db-item");
    }
    if (!owners.childElementCount) owners.append(element("p","",tab?"需要未设置自动记的流动资金或固定资产账户。":"请先添加账户。"));
    action(owners,"＋ 添加账户",()=>{$("db-pick").close();openPicker();},"secondary");
    $("db-pick").showModal();
  };

  const file=$("db-file"), restore=$("db-restore"), preview=$("db-preview");
  const makeFile=()=>new File([JSON.stringify(AssetDB.backup(personal,prefs()))],
    "资产簿-"+today()+"-"+Date.now()+".json",{type:"application/json"});
  $("db-backup").onclick=async()=>{
    try {
      if (!await AssetDB.isCurrent()) return alert("账本正在保存或已在其他窗口更新，请刷新后再备份。");
    } catch { return alert("无法读取数据库，请重新打开应用。"); }
    if (!page.open) return;
    $("db-total").textContent=count(personal);
    $("db-prefs").textContent=raw(prefs());
    $("db-share").hidden=!navigator.canShare?.({files:[new File(["{}"],"test.json",{type:"application/json"})]});
    file.value="";
    restore.hidden=true;
    preview.textContent="";
    $("db-files").showModal();
  };
  $("db-download").onclick=()=>{
    const backup=makeFile(), a=document.createElement("a");
    a.download=backup.name;
    a.href=URL.createObjectURL(backup);
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  };
  $("db-share").onclick=async()=>{
    try { await navigator.share({files:[makeFile()]}); }
    catch(e) { if (e.name!=="AbortError") alert("无法分享，请使用下载备份。"); }
  };
  file.onchange=async()=>{
    const selected=file.files[0];
    restore.hidden=true;
    preview.textContent="";
    if (!selected) return;
    try {
      if (selected.size>128*1024*1024) throw new Error("文件超过 128 MB。");
      const data=AssetDB.parseBackup(await selected.text());
      if (file.files[0]!==selected) return;
      preview.textContent=new Date(data.exportedAt).toLocaleString("zh-CN")+" 导出 · "+count(data.book);
      restore.hidden=false;
      restore.onclick=async()=>{
        if (file.files[0]!==selected || !confirm("覆盖当前个人账本和设置？此操作无法撤销。")) return;
        restore.disabled=file.disabled=true;
        try {
          await persist(data.book,data.prefs);
          masked=data.prefs.masked;
          $("fold-setting").checked=data.prefs.fold;
          resetGroups();
          $("db-files").close();
          page.close();
          await catchUp();
          render();
          notify("已恢复个人账本");
        } catch(err) { preview.textContent=err.message; }
        finally { restore.disabled=file.disabled=false; }
      };
    } catch(err) {
      if (file.files[0]===selected) preview.textContent=err instanceof SyntaxError?"JSON 文件无法解析，原账本未改动。":err.message;
    }
  };
  if ("BroadcastChannel" in window) {
    const changes = new BroadcastChannel("assets-ledger-updates");
    changes.onmessage = async () => {
      if (await AssetDB.isCurrent()) return;
      if ($("db-files").open) $("db-files").close();
      if (!document.querySelector("dialog[open]") && !showingSample && !saving) location.reload();
      else notify("其他窗口已更新账本，请刷新页面。");
    };
    window.addEventListener("ledger-saved",()=>changes.postMessage("updated"));
  }
  $("db-files").onclose=()=>{file.value="";restore.onclick=null;};
  page.onclose=()=>{list.replaceChildren();$("db-json").textContent="";};
  return draw;
})();
