"use strict";

const { categories, localDay, asDate, validDay, parseAmount, validateLedger, timeline, atDay, monthly, dayOffset, monthOffset } = Ledger;
const $ = id => document.getElementById(id);
const today = () => localDay();

let personal = { version: 1, accounts: [] };
let storageBlocked = false;
let activeId = null;
let editingDay = null, editingIndex = -1;
let editorMode = "new";
let toastTimer;

let saving = false;
let foldOnOpen = true;
let showDelta = false, deltaPeriod = "month";
const prefs = () => ({masked,fold:foldOnOpen,showDelta,deltaPeriod});
function loadDeltaPrefs(options) {
  showDelta = options.showDelta ?? false;
  deltaPeriod = options.deltaPeriod ?? "month";
}
async function persist(next, options = prefs()) {
  const checked = validateLedger(next, today());
  if (storageBlocked || saving) throw new Error("暂时无法保存，请刷新后重试。");
  saving = true;
  try {
    await AssetDB.save(personal,checked,options);
    personal = checked;
  } finally { saving = false; }
}

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function message(node, content = "") {
  node.textContent = content;
  node.hidden = !content;
}

function notify(content) {
  message($("toast"), content);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => message($("toast")), 2600);
}


let masked = false;

let series = [];
const countedAccounts = () => personal.accounts.filter(account => account.included !== false);
let selectedProvider = "";
let pair = 0;
let range = 1;
const collapsed = new Set();
const labels = { net: "净资产", assets: "总资产", debt: "负债", cash: "流动资金", investment: "投资" };
const colors = { net: "#fff", debt: "#bbc9ed", cash: "#43d47c", investment: "#9584ff" };
const icons = {
  cash: "M3 7h18v13H3z M4 7V5l14-3v5 M21 12h-6v4h6",
  investment: "M3 20h18 M6 16v-5 M12 16V4 M18 16V8",
  property: "M3 11l9-8 9 8v10H3z M10 21v-7h4v7",
  receivable: "M5 4v16h14 M18 5L9 14 M9 7v7h7",
  debt: "M2 5h20v14H2z M2 10h20 M6 15h4",
  stats: "M4 20V10 M9 20V4 M14 20V7 M19 20V13",
  more: "M4 12h.5 M12 12h.5 M20 12h.5",
  journal: "M3 10a9 9 0 1 1 1 7 M3 4v6h6 M12 7v5l4 2",
  flows: "M6 4v16l-4-4 M6 20l4-4 M18 20V4l-4 4 M18 4l4 4",
  database: "M3 6a9 4 0 1 0 18 0a9 4 0 1 0-18 0v12a9 4 0 0 0 18 0V6M3 12a9 4 0 0 0 18 0",
  settings: "M4 6h7m4 0h5 M4 18h3m4 0h9 M15 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0 M11 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  trend: "M2 17l7-8 5 5 8-10",
  monthly: "M4 5h16v16H4z M8 3v4 M16 3v4 M4 10h16 M8 15h4",
  eye: "M2 12Q12 -2 22 12Q12 26 2 12Z M15 12a3 3 0 1 0-6 0 3 3 0 1 0 6 0",
};
function icon(key) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", icons[key] + (key === "eye" && masked ? " M3 3l18 18" : ""));
  svg.append(path);
  return svg;
}
function money(cents, precise = false) {
  if (masked) return "••••••";
  return (cents / 100).toLocaleString("zh-CN", { minimumFractionDigits: precise || cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
}
const formatMoney = cents => money(cents, true);
function change(start, end) {
  if (masked) return "已隐藏";
  if (start == null) return "缺少期初记录";
  const diff = end - start;
  const sign = diff > 0 ? "+" : "";
  const rate = start > 0 ? sign + (diff / start * 100).toFixed(1) + "%" : "比例不适用";
  return sign + money(diff) + "  /  " + rate;
}
function action(parent, label, fn, cls = "") {
  const button = element("button", cls, label);
  button.type = "button";
  button.onclick = fn;
  parent.append(button);
  return button;
}
// Keep rows mounted so rapid taps reverse the current transition in place.
function foldPanel(parent) {
  const panel = element("div","fold-panel");
  const content = element("div","fold-content");
  panel.inert = true;
  panel.append(content);
  parent.append(panel);
  return content;
}
function expandPanel(button, expanded) {
  button.setAttribute("aria-expanded",expanded);
  button.nextElementSibling.inert = !expanded;
}
function expandOnlyGroup(key) {
  for (const other of Object.keys(categories)) {
    if (other === key) collapsed.delete(other);
    else collapsed.add(other);
  }
}

function excludedBadge() {
  return element("small","excluded-badge","不统计");
}

function renderGroups() {
  const list = $("account-list");
  list.replaceChildren();
  const accounts = personal.accounts;
  if (!accounts.length) action(list, "＋ 添加第一个账户", openPicker, "empty");
  for (const [key, group] of Object.entries(categories)) {
    const items = accounts.filter(account => account.category === key);
    if (!items.length) continue;
    const block = element("section", "group");
    block.id = "group-" + key;
    block.style.setProperty("--color", group.color);
    const rail = action(block, "", () => revealAllocation(), "allocation-rail");
    rail.title = "查看资产分配比";
    rail.setAttribute("aria-label", group.label + "，查看资产分配比");
    rail.setAttribute("aria-haspopup", "dialog");
    const head = action(block, "", () => {
      if (collapsed.has(key)) {
        expandOnlyGroup(key);
        for (const button of list.querySelectorAll(".group-head")) {
          expandPanel(button,button === head);
        }
      } else {
        collapsed.add(key);
        expandPanel(head,false);
      }
    }, "group-head");
    const newest = items.map(a=>a.records.at(-1)).filter(Boolean).sort((a,b)=>a.day.localeCompare(b.day)).at(-1);
    const title = element("div","group-title");
    title.append(element("strong","",group.label),element("small","",items.length+" 个"),
      element("b","",money(series.at(-1)?.[key] ?? 0)));
    title.lastChild.dataset.amountKey = "group-"+key;
    const summary = element("div","group-summary");
    const meta = element("div");
    meta.append(element("small","",items.map(a=>a.name).join("、")),element("small","",when(newest)),element("span","dots","•••"));
    summary.append(meta);
    head.append(title,summary);
    const rows = foldPanel(block);
    expandPanel(head,!collapsed.has(key));
    for (const account of items) {
      const last = latestBalance(account);
      const row = action(rows, "", () => openDetail(account.id), "account-row");
      const info = element("div");
      const amount = element("div");
      const subtitle = holdingText(last) || (account.provider && account.provider !== account.name ? account.provider : account.subtype);
      info.append(element("strong", "", account.name), account.included === false
        ? excludedBadge()
        : element("small", "", [subtitle, account.schedule && "自动记"].filter(Boolean).join(" · ")));
      amount.append(element("b", "", formatMoney(last.cents)), element("small", "", when(last)));
      amount.firstChild.dataset.amountKey = "account-"+account.id;
      row.append(accountIcon(account), info, amount);
      bindAccountPress(row,account.id);
    }
    list.append(block);
  }
}
function renderAllocation(values) {
  const area = $("allocation-content");
  const stack = element("div","asset-stack");
  area.replaceChildren();
  const openCategory = key => {
    renderBreakdown(key);
    $("breakdown").showModal();
    $("breakdown").scrollTop = 0;
  };
  if (values.debt > 0) {
    const track = element("div","debt-track");
    const ratio = values.assets ? values.debt / values.assets * 100 : null;
    let label = "—";
    if (ratio !== null) {
      label = ratio < 1 ? "<1%" : ratio < 100 && ratio > 99 ? ">99%" :
        ratio > 100 && ratio < 101 ? ">100%" : Math.round(ratio).toLocaleString("zh-CN")+"%";
    }
    const bar = action(track,"",()=>openCategory("debt"),"debt-ratio");
    bar.dataset.category="debt";
    bar.style.setProperty("--ratio",Math.min(100,ratio ?? 0)+"%");
    bar.style.setProperty("--color",categories.debt.color);
    bar.classList.toggle("undefined-ratio",ratio===null);
    bar.setAttribute("aria-haspopup","dialog");
    bar.setAttribute("aria-label","资产负债比 "+(ratio===null?"暂无可计入资产":label)+"，查看负债详情");
    const info = element("span","debt-label");
    info.append(element("b","",label),element("span","","负债"));
    bar.append(info);
    area.append(track);
  }
  area.append(stack);
  if (!values.assets) return stack.append(element("p", "", values.debt ? "计入统计的资产为零，无法计算负债比" : "暂无可分配的资产"));

  for (const [key, group] of Object.entries(categories)) {
    if (group.kind === "debt" || !values[key]) continue;
    const percent = values[key] / values.assets * 100;

    const row = action(stack, "", () => openCategory(key), "share");
    row.setAttribute("aria-haspopup","dialog");
    row.style.setProperty("--color", group.color);
    row.dataset.category=key;
    row.style.flex = percent + " 1 0";
    row.classList.toggle("compact",percent < 16);
    row.append(element("b","", percent < 1 ? "<1%" : percent > 99 && values[key] !== values.assets ? ">99%" : Math.round(percent) + "%"),element("span","",group.label));
    row.title = group.label + " " + money(values[key]);
  }
}
const rankLabels = new ResizeObserver(entries => {
  for (const {target} of entries) {
    target.style.visibility = target.scrollWidth > target.clientWidth ? "hidden" : "";
  }
});
$("breakdown").addEventListener("close",()=>rankLabels.disconnect());
function renderBreakdown(key) {
  rankLabels.disconnect();
  const page = $("breakdown");
  const group = categories[key];
  const accounts = countedAccounts()
    .filter(a => a.category === key)
    .map(a => ({name:a.name, subtype:a.subtype, cents:latestBalance(a).cents}))
    .filter(a => a.cents > 0)
    .sort((a,b) => b.cents-a.cents);
  if (!accounts.length) return page.close();
  page.dataset.category = key;
  page.style.setProperty("--color",group.color);
  $("break-title").textContent = group.label;
  const [year,month] = today().split("-");
  $("break-month").textContent = year+"年"+Number(month)+"月";
  const total = accounts.reduce((sum,a)=>sum+a.cents,0);
  function percent(value) {
    const ratio = value/total*100;
    return ratio<1 ? "<1%" : ratio>99 && value<total ? ">99%" : Math.round(ratio)+"%";
  }
  const types = new Map();
  for (const a of accounts) types.set(a.subtype,(types.get(a.subtype)||0)+a.cents);
  const chart = $("type-chart");
  chart.replaceChildren();
  for (const [index,[name,cents]] of [...types].sort((a,b)=>b[1]-a[1]).entries()) {
    const slice = element("div","type-slice");
    slice.style.flex = cents+" 1 0";
    slice.style.background = "color-mix(in srgb, var(--color) "+Math.max(24,100-index*24)+"%, black)";
    slice.title = name+" "+percent(cents);
    slice.append(element("span","",name),element("span","",percent(cents)));
    chart.append(slice);
  }
  const info = $("rank-info"), bars = $("rank-bars");
  bars.replaceChildren();
  let selected = -1;
  function highlight(index) {
    selected = index;
    const account = accounts[Math.max(index,0)];
    const box = element("div", index<0 ? "rank-high" : "rank-selection");
    if (index<0) {
      box.append(element("div","","当前最高金额账户"),element("strong","",account.name+" "+percent(account.cents)));
    } else {
      box.append(element("strong","",account.name)," ¥"+money(account.cents),
        element("div","","在全部"+group.label+"中占比 "+percent(account.cents)));
    }
    info.replaceChildren(box);
    Array.from(bars.children).forEach((bar,i)=>bar.setAttribute("aria-pressed",index===i));
  }
  accounts.forEach((a,index)=>{
    const bar = action(bars,"",()=>highlight(selected===index ? -1 : index),"rank-bar");
    bar.setAttribute("aria-label",a.name+" "+money(a.cents)+"，占比 "+percent(a.cents));
    const fill = element("span","rank-fill");
    fill.style.width = a.cents/accounts[0].cents*100+"%";
    const amount = element("b","",money(a.cents));
    fill.append(amount);
    rankLabels.observe(amount);
    bar.append(fill);
  });
  highlight(-1);
}
const summaries = [
  { key:"net", label:"我的净资产" },
  { key:"assets", label:"我的资产" },
  { key:"debt", label:"我的负债" }
];
let summaryIndex = 0;
const periods = {
  month: {label:"本月", next:"year", start:day=>day.slice(0,7)+"-01"},
  year: {label:"本年", next:"day", start:day=>day.slice(0,4)+"-01-01"},
  day: {label:"今日", next:"month", start:day=>day}
};
function renderDelta() {
  const toggle = $("delta-toggle"), button = $("delta-period");
  toggle.setAttribute("aria-expanded",showDelta);
  $("delta-row").inert = !showDelta;
  button.replaceChildren();
  button.removeAttribute("aria-label");
  if (!showDelta) return;
  const {key} = summaries[summaryIndex];
  const {label,next,start} = periods[deltaPeriod];
  const baseline = atDay(series,dayOffset(start(today()),-1))?.[key];
  let text = "••••••";
  if (!masked) {
    text = "暂无期初记录";
    if (baseline != null) {
      const diff = series.at(-1)[key] - baseline;
      const sign = diff > 0 ? "+" : "";
      text = sign + money(diff);
      if (baseline > 0) text += "　" + sign + (diff / baseline * 100).toFixed(2) + "%";
    }
  }
  button.append(label,element("span","",text));
  button.setAttribute("aria-label",label+"变化 "+text+"，切换至"+periods[next].label);
}
$("delta-toggle").append(icon("trend"));
async function setDelta(visible,period) {
  const options = {...prefs(),showDelta:visible,deltaPeriod:period};
  if (await saveSetting(options)) {
    loadDeltaPrefs(options);
    renderDelta();
  }
}
$("delta-toggle").onclick = () => setDelta(!showDelta,deltaPeriod);
$("delta-period").onclick = () => setDelta(true,periods[deltaPeriod].next);
function renderSummary() {
  const { key, label } = summaries[summaryIndex];
  const next = summaries[(summaryIndex + 1) % summaries.length];
  $("summary-title").textContent = label;
  $("summary-switch").setAttribute("aria-label", label + " CNY，切换至" + next.label);
  $("summary-amount").textContent = money(series.at(-1)?.[key] ?? 0);
  renderDelta();
}
$("summary-switch").ondblclick = event => event.preventDefault();
$("summary-switch").onclick = () => {
  const amount = $("summary-amount");
  const previous = amount.textContent;
  summaryIndex = (summaryIndex + 1) % summaries.length;
  renderSummary();
  rollAmount(amount, previous);
};

function render() {
  const previous = captureAmounts();
  series = timeline(countedAccounts());
  message($("storage-error"), storageBlocked ? "本机账本读取失败，已暂停写入。请检查浏览器存储权限并刷新。" : "");
  $("privacy").replaceChildren(icon("eye"));
  $("privacy").setAttribute("aria-label", masked ? "显示金额" : "隐藏金额");
  renderSummary();
  renderAllocation(series.at(-1) || { assets: 0 });
  renderGroups();
  rollChanges(previous);
  if ($("breakdown").open) renderBreakdown($("breakdown").dataset.category);
  refreshCharts();
  $("mask-setting").checked = masked;
  if ($("database").open) refreshDatabase();
  if ($("journal").open) renderJournal();
  if ($("flows").open) renderFlows();
  if ($("monthly").open) showMonths($("month").value);
}
function draw(canvas, start, end, keys) {

  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const ctx = canvas.getContext("2d");
  ctx.scale(ratio, ratio);
  ctx.font = "12px sans-serif";
  ctx.fillStyle = "#a0a0ab";
  const first = atDay(series, start);
  const points = series.filter(p => p.day > start && p.day <= end);
  if (first) points.unshift({ ...first, day: start });
  if (!points.length || masked) {
    ctx.textAlign = "center";
    ctx.fillText(masked ? "金额已隐藏" : "暂无数据", width / 2, height / 2);
    return;
  }
  if (points.at(-1).day < end) points.push({ ...points.at(-1), day: end });
  let low = Infinity, high = -Infinity;
  for (const point of points) for (const key of keys) {
    low = Math.min(low, point[key]);
    high = Math.max(high, point[key]);
  }
  if (low === high) { low -= 100; high += 100; }
  const left = 64;
  const bottom = height - 30;
  const right = width - 6;
  const begin = +asDate(start);
  const duration = asDate(end) - begin;
  const x = day => duration ? left + (asDate(day) - begin) / duration * (right - left) : (left + right) / 2;
  const y = value => bottom - (bottom - 12) * (value - low) / (high - low);
  {
    for (let i = 0; i <= 4; i++) {
      const value = low + (high - low) * i / 4;
      ctx.fillText((value / 100).toLocaleString("zh-CN", { notation: "compact", maximumFractionDigits: 2 }), 0, y(value) + 4, left - 5);
      ctx.fillRect(left, y(value), right - left, .3);
    }
    ctx.fillText(start, left, height - 6);
    ctx.textAlign = "right";
    ctx.fillText(end, right, height - 6);
    canvas.onpointermove = event => {
      const fraction = Math.min(1, Math.max(0, (event.offsetX - left) / (right - left)));
      const day = dayOffset(start, Math.round(fraction * duration / 86400000));
      const value = atDay(series, day);
      $("readout").textContent = day + "　" + (value ? keys.map(k => labels[k] + " " + money(value[k])).join("　") : "暂无数据");
    };
  }
  keys.forEach((key, index) => {
    const color = colors[key];
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.4;
    ctx.setLineDash(index ? [5, 4] : []);
    ctx.beginPath();
    let last = points[0];
    ctx.moveTo(x(last.day), y(last[key]));
    for (const point of points) {
      ctx.lineTo(x(point.day), y(last[key]));
      ctx.lineTo(x(point.day), y(point[key]));
      last = point;
    }
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x(last.day), y(last[key]), 3.5, 0, Math.PI * 2);
    ctx.fill();
  });
}
function refreshCharts() {
  const day = today();
  const half = monthOffset(day, -6);
  if (!$("trend").open) return;
  const start = [dayOffset(day, -29), half, monthOffset(day, -12), day.slice(0, 4) + "-01-01", $("from").value][range];
  const end = range === 4 ? $("to").value : day;
  const keys = pair ? ["cash", "investment"] : ["net", "debt"];
  $("custom").hidden = range !== 4;
  $("comparison").replaceChildren();
  $("readout").textContent = "";
  $("chart").onpointermove = null;
  const valid = validDay(start, day) && validDay(end, day) && start <= end;
  $("chart").hidden = !valid;
  $("period").textContent = valid ? start + " 至 " + end : "请选择有效的起止日期，结束日期不能晚于今天。";
  if (!valid) return;
  const initial = atDay(series, start);
  const final = atDay(series, end);
  if (final) for (const key of keys) {
    const line = element("div", "row");
    line.style.color = colors[key];
    line.append(element("b", "", labels[key]), element("span", "", change(initial?.[key], final[key])));
    $("comparison").append(line);
  }
  transitionChart($("chart"),start+"|"+end+"|"+pair,()=>draw($("chart"), start, end, keys));
}
function showMonths(selected) {
  const first = today().slice(0, 7) + "-01";
  const last = monthOffset(first, -1).slice(0, 7);
  const earliest = series[0]?.day.slice(0, 7) || last;
  $("month").replaceChildren();
  let cursor = last;
  do {
    $("month").add(new Option(cursor.replace("-", " 年 ") + " 月", cursor));
    cursor = monthOffset(cursor + "-01", -1).slice(0, 7);
  } while (cursor >= earliest);
  if (selected && selected >= earliest && selected <= last) $("month").value = selected;
  renderReport();
}
function renderReport() {
  const { startValue, endValue, end } = monthly(series, $("month").value);
  const report = $("report");
  report.replaceChildren();
  if (endValue) {
    report.append(element("p", "", "截至 " + end + "，与上月末比较"));
    for (const key of ["net", "assets", "debt"]) {
      const card = element("section", "panel");
      card.append(element("strong", "", key === "debt" ? "总负债" : labels[key]),
        element("h2", "", money(endValue[key])), element("small", "", "环比　" + change(startValue?.[key], endValue[key])));
      report.append(card);
    }
  } else report.append(element("p", "", "该月暂无余额记录"));
  report.append(element("p", "", "本月月报可于 " + monthOffset(today().slice(0, 7) + "-01", 1) + " 查看。"));
}

const editor = $("editor");
const form = $("account-form");
const fields = form.elements;

function openEditor(mode, id = null, entry = null) {
  activeId = id;
  editorMode = mode;
  const account = personal.accounts.find(item => item.id === id);
  const useIdentity = mode !== "balance";
  const useBalance = mode !== "identity";
  const quickBalance = mode === "balance" && !entry;
  const balanceTitle = quickBalance ? "修改余额" : "更新余额";
  editor.classList.toggle("quick-balance",quickBalance);
  $("editor-title").textContent = mode === "new" ? "新建账户" : mode === "identity" ? "编辑账户" : balanceTitle + " · " + account.name;
  $("identity-fields").hidden = !useIdentity;
  $("balance-fields").hidden = !useBalance;
  $("entry-note").hidden = mode !== "balance";
  $("entry-memo").value = entry?.memo || "";
  editingDay = entry?.day ?? null;
  const balanceHelp = quickBalance ? "当前余额 ¥" + formatMoney(latestBalance(account).cents) :
    editingDay ? "正在更正 " + editingDay + " 的余额" : "";
  message($("balance-help"), balanceHelp);
  $("delete-account").hidden = mode !== "identity";
  editingIndex = entry ? account.records.indexOf(entry) : -1;
  for (const name of ["name", "category", "subtype"]) fields[name].disabled = !useIdentity;
  fields.amount.disabled = !useBalance;
  fields.name.value = account?.name ?? "";
  fields.category.value = account?.category ?? "cash";
  fields.subtype.value = account?.subtype ?? categories.cash.types[0];
  $("type-label").textContent = account ? categories[account.category].label + " · " + account.subtype : "";
  fields.amount.value = entry && !masked ? (entry.cents / 100).toFixed(2) : "";
  formatAmountInput(fields.amount);
  configureEditor(account, entry);
  updateAmountLabel();
  message($("form-error"));

  if (!editor.open) editor.showModal();
  editor.scrollTop = 0;
  if (mode === "balance" && !quickBalance) fields[fields.calculate.checked ? "quantity" : "amount"].focus();
}

function updateAmountLabel() {
  const debt = categories[fields.category.value]?.kind === "debt";
  $("amount-label").firstChild.textContent = editor.classList.contains("bank-form") ? "金额" : debt ? "未偿还金额 CNY" : "金额 CNY";
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  const next = structuredClone(personal);
  const name = fields.name.value.trim() || defaultName();
  let account = next.accounts.find(item => item.id === activeId);
  if (editorMode === "new") {
    const id = crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join("-");
    account = { id, name, category: fields.category.value, subtype: fields.subtype.value, records: [] };
    next.accounts.push(account);
  }
  if (editorMode !== "balance") {
    account.name = name;
    if (!savePreferences(account)) return;
  }
  if (editorMode !== "identity") {
    const day = editingDay ?? today();
    const priced = !$("valuation").hidden && fields.calculate.checked;
    const quantity = fields.quantity.value.trim();
    const price = fields.price.value.trim();
    const cents = priced ? Ledger.valuation(quantity, price) : parseAmount(ungroup(fields.amount.value));
    if (priced && cents === null) return message($("form-error"), "请填写数量和人民币单价，最多 8 位小数，估值须在限额内。");
    if (cents === null) {
      message($("form-error"), "请输入 0 至 9,999,999,999.99 元，最多两位小数。");
      return;
    }
    const record = priced ? { day, cents, quantity, price } : { day, cents };
    if (editorMode === "balance") record.memo = $("entry-memo").value.trim();
    if (editingIndex >= 0) {
      const old = account.records[editingIndex];
      account.records[editingIndex] = {...record, time:old.time, auto:old.auto};
    } else account.records.push({...record, time:clockTime()});
  }
  if (storageBlocked) {
    message($("form-error"), "本机账本读取失败，已暂停写入。请检查浏览器存储权限并刷新。");
    return;
  }
  try {
    await persist(next);
    expandOnlyGroup(account.category);
    editor.close();
    $("picker").close();
    $("provider-picker").close();
    render();
    if ($("detail").open) openDetail(activeId);
    notify("已保存");
  } catch (error) {
    message($("form-error"), error.message);
  }
});

$("delete-account").addEventListener("click", async () => {
  const account = personal.accounts.find(item => item.id === activeId);
  if (!confirm("删除「" + account.name + "」及其全部余额记录？历史净资产也会随之重新计算。")) return;
  const next = { version: 1, accounts: personal.accounts.filter(item => item.id !== activeId) };
  try {
    if (storageBlocked) throw new Error("本机账本读取失败，已暂停写入。请检查浏览器存储权限并刷新。");
    await persist(next);
    editor.close();
    render();
    $("detail").close();
    notify("账户已删除");
  } catch (error) {
    message($("form-error"), error.message);
  }
});

function openPicker() {
  $("choices").replaceChildren();
  for (const [key, group] of Object.entries(categories)) {
    const detail = element("div","picker-group");
    detail.style.setProperty("--color", group.color);
    const heading = action(detail,"",()=>expandPanel(heading,heading.getAttribute("aria-expanded")!=="true"),"group-head");
    heading.setAttribute("aria-expanded","false");
    heading.append(icon(key), element("strong", "", group.label), element("span", "arrow", "⌄"));
    const options = foldPanel(detail);
    for (const type of group.types) {
      const nested = ["网络账户","股票","其他投资"].includes(type);
      const button = action(options, type, () => {
        if (nested) chooseProvider(type, provider => beginAccount(key, type, provider));
        else beginAccount(key, type, "");
      }, "type");
      button.prepend(icon(key));
      if (nested) button.append(element("span", "more", "›"));
    }
    $("choices").append(detail);
  }
  $("picker").showModal();
}
$("add-account").onclick = openPicker;
$("edit-account").onclick = () => openEditor("identity", activeId);
$("editor-cancel").onclick = () => dismissSheet(editor);
$("editor-close").onclick = () => {
  editor.close();
  const type = fields.subtype.value;
  const key = fields.category.value;
  if (editorMode === "new" && ["网络账户", "股票", "其他投资"].includes(type)) {
    chooseProvider(type, provider => beginAccount(key, type, provider));
  }
};
$("privacy").onclick = async () => {
  const next = !masked;
  if (await saveSetting({...prefs(),masked:next})) masked = next;
  render();
};
// Safari versions without top-layer exit transitions need the dialog open during dismissal.
function dismissSheet(sheet) {
  if (sheet.dataset.closing) return;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches ||
      CSS.supports("(transition-behavior:allow-discrete) and (overlay:auto)")) {
    sheet.close();
    return;
  }
  sheet.dataset.closing = "true";
  const offset = getComputedStyle(sheet).getPropertyValue("--offset").trim() || "0 48px";
  const exit = sheet.animate([{opacity:0,translate:offset}],{duration:280,easing:"ease",fill:"forwards"});
  // A delayed WebKit animation callback must not leave the sheet inert.
  const timeout = setTimeout(finishExit, 420);
  sheet.addEventListener("close", cancelExit, {once:true});
  function cancelExit() {
    clearTimeout(timeout);
    exit.onfinish = null;
    sheet.removeEventListener("close", cancelExit);
    delete sheet.dataset.closing;
    exit.cancel();
  }
  function finishExit() {
    cancelExit();
    sheet.close();
  }
  exit.onfinish = finishExit;
}
for (const btn of document.querySelectorAll(".close")) btn.onclick = () => dismissSheet(btn.closest("dialog"));
for (const btn of document.querySelectorAll("nav button")) {
  const key = btn.id.split("-")[0];
  btn.prepend(icon(key));
}
$("monthly-open").onclick = () => { showMonths(); openSplitSheet("monthly"); };
$("month").onchange = renderReport;
$("trend-open").onclick = () => {
  $("from").max = $("to").max = today();
  if (!$("from").value) $("from").value = monthOffset(today(), -1);
  if (!$("to").value) $("to").value = today();
  openSplitSheet("trend");
  refreshCharts();
};
$("from").onchange = $("to").onchange = refreshCharts;
for (const id of ["pairs", "ranges"]) {
  const buttons = [...$(id).children];
  buttons.forEach((button, index) => button.onclick = () => {
    if (id === "pairs") pair = index;
    else range = index;
    buttons.forEach(other => other.setAttribute("aria-pressed", other === button));
    refreshCharts();
  });
}
new ResizeObserver(refreshCharts).observe($("chart"));
const bankAliases = {
  工商银行:"中国工商银行", 工行:"中国工商银行", 农业银行:"中国农业银行", 农行:"中国农业银行",
  建设银行:"中国建设银行", 建行:"中国建设银行", 中行:"中国银行", 交行:"交通银行", 招行:"招商银行",
  邮储银行:"中国邮政储蓄银行", 邮政储蓄银行:"中国邮政储蓄银行", 邮储:"中国邮政储蓄银行",
  浦发银行:"上海浦东发展银行", 浦发:"上海浦东发展银行", 民生银行:"中国民生银行", 光大银行:"中国光大银行",
  河南农商:"河南农商银行", 河南农商行:"河南农商银行", 河南农村商业银行:"河南农商银行",
  广东发展银行:"广发银行", 中信实业银行:"中信银行"
};
function walletIcon(name) {
  if (["微信钱包","微信","微信支付","WeChat"].includes(name)) return "wechat";
  if (["支付宝","Alipay"].includes(name)) return "alipay";
  if (/^apple ?pay$/i.test(name)) return "applepay";
  if (/^paypal$/i.test(name)) return "paypal";
}
function accountIcon(account) {
  if (account.subtype === "网络账户" && !walletIcon(account.provider) && walletIcon(account.name)) return badge(account.name);
  if (account.provider) return badge(account.provider);
  if (account.subtype === "储蓄卡") {
    const bank = Object.hasOwn(bankAliases,account.name) ? bankAliases[account.name] : account.name;
    return Object.hasOwn(bankIcons,bank) ? badge(bank) : icon("debt");
  }
  return icon(account.category);
}
function badge(provider) {
  const wallet = walletIcon(provider);
  if (wallet) {
    const image = element("img","wallet-icon "+wallet);
    image.src = "./"+wallet+".svg";
    image.alt = "";
    return image;
  }
  const bank = Object.hasOwn(bankAliases,provider) ? bankAliases[provider] : provider;
  if (Object.hasOwn(bankIcons,bank)) {
    const mark = element("span","bank-icon");
    mark.style.setProperty("--mark","url("+bankIcons[bank]+")");
    mark.setAttribute("role","img");
    mark.setAttribute("aria-label",provider);
    return mark;
  }
  const abbr = {
    中国工商银行: "工", 中国农业银行: "农", 中国建设银行: "建", 中国银行: "中", 中国邮政储蓄银行: "邮", 招商银行: "招",
    中华邮政: "邮", 中国信托银行: "信", 第一银行: "一", 台北富邦银行: "富", 沪深股市: "A", 美股: "US", 港股: "HK"
  };
  return element("span", "badge", abbr[provider] || provider.slice(0, 1));
}

function chooseProvider(type, onSelect) {
  const bank = type === "储蓄卡";
  const picker = $("provider-picker");
  picker.classList.toggle("bank-menu",bank);
  if (bank) {
    const box = $("bank-button").getBoundingClientRect();
    const {offsetTop = 0, height = innerHeight} = window.visualViewport ?? {};
    const gap = 4;
    const viewportMargin = 12;
    const above = box.top - offsetTop - gap - viewportMargin;
    const below = offsetTop + height - box.bottom - gap - viewportMargin;
    const opensAbove = below < height * .54 && above > below;
    picker.style.setProperty("--left", box.left + "px");
    picker.style.setProperty("--top", opensAbove ? "auto" : box.bottom + gap + "px");
    picker.style.setProperty("--bottom", opensAbove ? innerHeight - box.top + gap + "px" : "auto");
    picker.style.setProperty("--menu-space", Math.max(22, opensAbove ? above : below) + "px");
  }
  $("provider-title").textContent = bank ? "选择银行" : type === "股票" ? "股票市场" : type;
  picker.style.setProperty("--color", categories[bank || type === "网络账户" ? "cash" : "investment"].color);
  const list = $("options");
  list.replaceChildren();

  function addOption(parent, name) {
    const button = action(parent, name || "通用储蓄卡", () => {
      picker.close();
      onSelect(name);
    }, "type");
    if (name) button.setAttribute("aria-label",name);
    button.prepend(name ? badge(name) : icon("debt"));
  }

  if (bank) {
    const { 中国大陆: mainland, ...regions } = Ledger.banks;
    addOption(list, "");
    list.append(element("h3", "bank-section", "中国大陆"));
    for (const name of mainland) addOption(list, name);
    const regionList = element("div", "bank-regions");
    for (const [region, names] of Object.entries(regions)) {
      const group = element("details", "bank-region");
      const heading = element("summary", "type", region);
      const arrow = element("span", "arrow", "⌄");
      arrow.setAttribute("aria-hidden", "true");
      heading.append(arrow);
      const options = element("div", "bank-region-options");
      for (const name of names) addOption(options, name);
      group.append(heading, options);
      group.addEventListener("toggle", () => {
        if (!group.open || !group.isConnected) return;
        list.scrollTo({
          top: heading.offsetTop,
          behavior: reduceMotion.matches ? "instant" : "smooth"
        });
      });
      regionList.append(group);
    }
    list.append(regionList);
  } else {
    for (const name of Ledger.providers[type]) addOption(list, name);
  }
  // The compact bank menu hides its heading.
  $("provider-title").autofocus = !bank;
  list.tabIndex = -1;
  list.autofocus = bank;
  picker.showModal();
  list.scrollTop = 0;
  picker.scrollTop = 0;
}

function beginAccount(key, type, provider) {
  openEditor("new");
  fields.category.value = key;
  fields.subtype.value = type;
  selectedProvider = provider;
  updateAccountOptions();
  updateAmountLabel();
}

function defaultName() {
  return (!$("instrument-field").hidden && fields.instrument.value.trim()) || selectedProvider || fields.subtype.value;
}

function configureEditor(account, entry) {
  selectedProvider = account?.provider || "";
  $("classification").hidden = editorMode === "new";
  $("preferences").hidden = editorMode === "balance";
  fields.instrument.value = account?.instrument || "";
  fields.included.checked = account?.included !== false;
  fields.note.value = account?.note || "";
  const schedule = account?.schedule;
  fields.repeat.checked = !!schedule;
  fields.direction.value = schedule?.delta < 0 ? "-1" : "1";
  fields.fixed.value = schedule ? (Math.abs(schedule.delta) / 100).toFixed(2) : "";
  fields.next.min = dayOffset(today(), 1);
  fields.next.value = schedule?.next || monthOffset(today(), 1);
  fields.next.max = "9999-12-31";
  const record = entry || account?.records.at(-1);
  fields.quantity.value = masked || (editorMode === "balance" && !entry) ? "" : record?.quantity || "";
  fields.price.value = masked ? "" : record?.price || "";
  fields.calculate.checked = record?.quantity !== undefined;
  formatAmountInput(fields.fixed);
  updateAccountOptions();
}

function updateAccountOptions() {
  const type = fields.subtype.value;
  const key = fields.category.value;
  const investment = Ledger.holdings.includes(type);
  const bank = type === "储蓄卡" && editorMode !== "balance";
  editor.classList.toggle("bank-form",bank);
  $("bank-button").hidden = $("auto-tip").hidden = !bank;
  $("classification").hidden = !bank && editorMode === "new";
  if (bank) {
    $("type-label").replaceChildren(selectedProvider ? badge(selectedProvider) : icon("debt"),document.createTextNode("储蓄卡"));
    $("bank-button").textContent = (selectedProvider || "选择银行") + " ⌄";
    $("amount-label").firstChild.textContent = "金额";
  }
  $("provider").hidden = bank || !Ledger.providers[type];
  $("provider").replaceChildren(walletIcon(selectedProvider) ? badge(selectedProvider) : icon(key), element("strong", "", selectedProvider || (type === "储蓄卡" ? "选择银行（可选）" : "选择" + type)), element("span", "more", "›"));
  $("editor").style.setProperty("--color", categories[key].color);
  $("instrument-field").hidden = !investment;
  fields.name.placeholder = "默认使用" + defaultName();
  if (editorMode === "new") $("editor-title").textContent = selectedProvider || type;
  $("valuation").hidden = !investment || editorMode === "identity";
  $("quantity-label").firstChild.textContent = type === "投资基金" ? "持有份额" : type === "贵金属" ? "持有量（克）" : "持有数量";
  $("recurring").hidden = !["cash", "property"].includes(key);
  updateRule();
  updateValue();
}
function updateRule() {
  const enabled = !$("preferences").hidden && !$("recurring").hidden && fields.repeat.checked;
  $("rule").hidden = !enabled;
  fields.next.disabled = fields.fixed.disabled = !enabled;
}
function updateValue() {
  const calculated = !$("valuation").hidden && fields.calculate.checked;
  $("holding").hidden = !calculated;
  fields.amount.readOnly = calculated;
  if (calculated) {
    const cents = Ledger.valuation(fields.quantity.value.trim(), fields.price.value.trim());
    fields.amount.value = cents === null ? "" : (cents / 100).toFixed(2);
    formatAmountInput(fields.amount);
  }
}
function savePreferences(account) {
  account.provider = selectedProvider;
  account.instrument = $("instrument-field").hidden ? "" : fields.instrument.value.trim();
  account.note = fields.note.value.trim();
  account.included = fields.included.checked;
  if ($("rule").hidden) delete account.schedule;
  else {
    const cents = parseAmount(ungroup(fields.fixed.value));
    const next = fields.next.value;
    if (!cents || !validDay(next, "9999-12-31") || next <= today()) {
      message($("form-error"), "请填写大于零的固定金额，并选择今天之后的执行日期。");
      return false;
    }
    const anchor = next === account.schedule?.next ? account.schedule.anchor : next;
    account.schedule = { anchor, next, delta: cents * Number(fields.direction.value) };
  }
  return true;
}
$("bank-button").onclick = () => chooseProvider("储蓄卡", name => {
  const previousName = fields.name.value.trim();
  if (!previousName || previousName === selectedProvider || previousName === "储蓄卡") fields.name.value = name;
  selectedProvider = name;
  updateAccountOptions();
});
$("provider").onclick = () => chooseProvider(fields.subtype.value, name => {
  selectedProvider = name;
  updateAccountOptions();
});

fields.instrument.oninput = () => { fields.name.placeholder = "默认使用" + defaultName(); };
fields.calculate.onchange = fields.price.oninput = fields.quantity.oninput = updateValue;
fields.repeat.onchange = updateRule;
async function catchUp() {
  if (storageBlocked) return;
  const next = structuredClone(personal);
  const result = Ledger.applyRecurring(next, today());
  if (!result.changed) return;
  try {
    await persist(next);
    if (result.skipped) message($("auto-warning"), "因余额不足或超出限额，已跳过 " + result.skipped + " 笔自动记。");
  } catch (error) {
    message($("auto-warning"), error.message);
  }
}
document.addEventListener("visibilitychange", async () => {
  if (!document.querySelector("main").inert && !document.hidden && !saving && !document.querySelector("dialog[open]")) {
    await catchUp();
    render();
  }
});


function clockTime() { return new Date().toTimeString().slice(0,5); }
// 空账户按零显示，不向历史中插入占位记录。
function latestBalance(account) {
  return account.records.at(-1) ?? { cents: 0 };
}
function when(record) {
  if (!record?.day) return "暂无记录";
  if (record.day === today()) return record.time === clockTime() ? "刚刚更新" : (record.time || "今天") + " 更新";
  return record.day.slice(5).replace("-","月") + "日 更新";
}
function holdingText(record) {
  return !masked && record.quantity != null ? "持有 " + record.quantity + "，¥" + record.price : "";
}
const detail = $("detail");
let historyFilter = null, adjusting = false, negative = false, units = false;
function selectedAccount() { return personal.accounts.find(a => a.id === activeId); }
function openDetail(id) {
  if (!detail.open || activeId !== id) historyFilter = null;
  const previous = detail.open && activeId===id ? $("current").textContent : "";
  activeId = id;
  const account = selectedAccount();
  const last = latestBalance(account);
  detail.style.setProperty("--color", categories[account.category].color);
  $("account-title").replaceChildren(accountIcon(account),document.createTextNode(account.name));
  if (account.included === false) $("account-title").append(excludedBadge());
  $("current").textContent = "¥ " + formatMoney(last.cents);
  rollAmount($("current"),previous);
  $("adjust").textContent = last.quantity != null ? "增减份额" : "增减金额";
  $("keypad").hidden = true;
  $("change-form").hidden = $("cancel-tools").hidden = $("detail-options").hidden = true;
  $("summary").hidden = $("tools").hidden = $("history").hidden = false;
  message($("detail-error"));
  showHistory();
  if (!detail.open) detail.showModal();
  detail.scrollTop = 0;
}
async function removeEntry(account, index) {
  const record = account.records[index];
  if (account !== selectedAccount()) return;
  const effect = account.records.length === 1
    ? "这是最后一笔记录。删除后保留账户，余额归零。"
    : index === account.records.length - 1
    ? "余额将回到上一笔的 " + formatMoney(account.records[index - 1].cents) + " 元。"
    : "后续余额保持不变，变动额会重新计算。";
  if (!confirm("删除「" + account.name + "」" + record.day + " " + (record.time || "") + " 的这笔记录？\n" + effect)) return;
  const next = structuredClone(personal);
  const records = next.accounts.find(a => a.id === account.id).records;
  records.splice(index,1);
  // The next snapshot now compares with a different baseline.
  if (records[index]) delete records[index].action;
  try {
    if (storageBlocked) throw new Error("本机账本读取失败，已暂停写入。");
    await persist(next);
  } catch (error) { alert(error.message); return; }
  const offset = detail.scrollTop;
  if (!records.length) historyFilter = null;
  render();
  openDetail(account.id);
  detail.scrollTop = offset;
}

const historyList = $("history-list");
let drag = null;
function foldEntry() {
  historyList.querySelector(".revealed")?.classList.remove("revealed");
}
detail.addEventListener("pointerdown", event => {
  if (!event.isPrimary || event.button !== 0) return;
  const item = event.target.closest(".entry-item");
  if (!item?.classList.contains("revealed")) foldEntry();
  const row = event.target.closest("#history-list .history-row");
  if (!row) return;
  drag = {row, item, id:event.pointerId, x:event.clientX, y:event.clientY,
    start:item.classList.contains("revealed") ? 82 : 0, moved:false};
  row.setPointerCapture(event.pointerId);
});
historyList.addEventListener("pointermove", event => {
  if (!drag || event.pointerId !== drag.id) return;
  const dx = drag.x-event.clientX;
  if (!drag.moved) {
    if (Math.abs(dx)<7) return;
    if (Math.abs(event.clientY-drag.y)>Math.abs(dx)) { drag=null; return; }
    drag.moved=true;
    drag.row.classList.add("dragging");
  }
  const travel = Math.max(0,drag.start+dx);
  // Resistance increases near the end of the track. Only the label stretches past it.
  drag.distance = drag.start ? Math.min(82,travel) : travel<=56 ? travel : 56 + 26*(1-Math.exp(-(travel-56)/26));
  drag.item.style.setProperty("--pull",Math.min(12,Math.max(0,travel-82)*.14)+"px");
  drag.row.style.setProperty("--swipe",drag.distance+"px");
});
function endSwipe(event) {
  if (!drag || drag.id !== event.pointerId) return;
  const {row,item,moved,distance}=drag;
  drag=null;
  if (!moved) return;
  row.classList.remove("dragging");
  row.style.removeProperty("--swipe");
  item.style.removeProperty("--pull");
  if (event.type==="pointerup") {
    item.classList.toggle("revealed",distance>=36);
    row.dataset.swiped="1";
  }
}
for (const type of ["pointerup","pointercancel","lostpointercapture"]) historyList.addEventListener(type,endSwipe);
historyList.addEventListener("pointerdown",event=>{
  const row=event.target.closest(".history-row");
  if (row) delete row.dataset.swiped;
});
historyList.addEventListener("keydown",event=>{
  const item=event.target.closest(".entry-item");
  if (!item || !["ArrowLeft","ArrowRight","Delete"].includes(event.key)) return;
  event.preventDefault();
  foldEntry();
  if (event.key!=="ArrowRight") item.classList.add("revealed");
  else item.querySelector(".history-row").focus();
});
function showHistory() {
  const account = selectedAccount();
  const list = $("history-list");
  list.replaceChildren();
  $("filter").classList.toggle("filtered",!!historyFilter);
  $("filter").setAttribute("aria-label",historyFilter ? "变动记录，已筛选" : "变动记录");
  for (let i=account.records.length-1; i>=0; i--) {
    const record = account.records[i];
    const delta = record.cents - (account.records[i-1]?.cents || 0);
    if (historyFilter) {
      const {start,end,low,high} = historyFilter;
      if ((start && record.day < start) || (end && record.day > end) ||
          (low !== null && delta < low) || (high !== null && delta > high)) continue;
    }
    const item = element("div","entry-item");
    list.append(item);
    const row = action(item,"",event=>{
      if (event.detail && row.dataset.swiped) return;
      if (item.classList.contains("revealed")) return foldEntry();
      openEditor("balance",account.id,record);
    },"history-row");
    row.setAttribute("aria-keyshortcuts","ArrowLeft Delete");
    action(item,"删除",()=>{foldEntry(); removeEntry(account,i);},"entry-delete");
    const left = element("div"), right = element("div");
    left.append(element("span","",record.auto ? "自动记" : !i ? "新建账户" : record.action || "修改余额"));
    if (holdingText(record)) left.append(element("small","",holdingText(record)));
    if (record.memo && !masked) left.append(element("small","",record.memo));
    left.append(element("small","",record.day + " " + (record.time || "")));
    right.append(element("span","",(masked ? "" : delta<0 ? "−" : "+")+"¥"+formatMoney(Math.abs(delta))),element("small","","余额 ¥"+formatMoney(record.cents)));
    row.append(left,right);
  }
  if (!list.childElementCount) list.append(element("p","",account.records.length ? "暂无对应记录" : "暂无变动记录"));
}
const filterSheet = $("history-filter");
const limits = $("filter-form").elements;
function setLimitSign(name,minus) {
  const button = $(name+"-sign");
  button.textContent = minus ? "−" : "+";
  button.setAttribute("aria-pressed",String(minus));
}
for (const name of ["low","high"]) {
  const button = $(name+"-sign");
  button.onclick = () => {
    setLimitSign(name,button.textContent === "+");
    message($("filter-error"));
    limits[name].focus();
  };
}
function signedLimit(name) {
  const cents = parseAmount(limits[name].value);
  return cents === null ? null : $(name+"-sign").textContent === "+" ? cents : -cents;
}
function fillFilter(saved) {
  for (const name of ["start","end"]) {
    limits[name].max = today();
    limits[name].value = saved?.[name] || "";
  }
  for (const name of ["low","high"]) {
    setLimitSign(name,saved?.[name] < 0);
    limits[name].value = saved?.[name] == null ? "" : String(Math.abs(saved[name])/100);
  }
  message($("filter-error"));
}
$("filter").onclick = () => {
  fillFilter(historyFilter);
  filterSheet.showModal();
};
$("clear-filter").onclick = () => fillFilter(null);
$("filter-form").oninput = () => message($("filter-error"));
$("filter-form").onsubmit = event => {
  event.preventDefault();
  const start = limits.start.value, end = limits.end.value;
  const low = limits.low.value.trim(), high = limits.high.value.trim();
  const min = signedLimit("low"), max = signedLimit("high");
  const error = $("filter-error");
  if (start && end && start>end) return message(error,"开始日期不能晚于结束日期");
  if ((low && min===null) || (high && max===null)) return message(error,"请输入有效金额，最多两位小数");
  if (min!==null && max!==null && min>max) return message(error,"最低金额不能大于最高金额");
  historyFilter = start || end || low || high
    ? {start,end,low:min,high:max} : null;
  filterSheet.close();
  showHistory();
};
$("more-account").onclick = () => $("detail-options").hidden = !$("detail-options").hidden;
$("remove").onclick = () => $("delete-account").click();
const amountUnits = ["", "", "", "千", "万", "十万", "百万", "千万", "亿", "十亿"];
const ungroup = value => value.replace(/[,，]/g, "");
function formatAmountInput(input) {
  const hint = input.previousElementSibling;
  const value = input.value;
  const raw = ungroup(value);
  const money = input !== $("entry") || !units;
  const valid = money && /^\d{1,10}(?:\.\d{0,2})?$/.test(raw);
  const whole = raw.split(".")[0].replace(/^0+/, "");
  hint.textContent = valid ? amountUnits[whole.length - 1] || "" : "";
  hint.hidden = !hint.textContent;
  const grouped = !money ? value : raw.replace(/^\d+/, n => n.replace(/\B(?=(\d{3})+(?!\d))/g, ","));
  if (input === $("entry")) {
    input.style.fontSize = money && grouped.length > 9 ? "clamp(16px, 5vw, 22px)" : "";
  }
  if (grouped === value) return;
  // Map the caret by digit count so editing in the middle survives regrouping.
  const offset = pos => {
    const count = ungroup(value.slice(0,pos)).length;
    let i = 0, seen = 0;
    while (seen < count && i < grouped.length) {
      if (grouped[i++] !== ",") seen++;
    }
    return i;
  };
  const start = offset(input.selectionStart), end = offset(input.selectionEnd);
  input.value = grouped;
  input.setSelectionRange(start,end);
}
for (const input of [fields.amount, fields.fixed, $("entry")]) {
  const hint = element("small", "amount-unit", "");
  hint.hidden = true;
  hint.setAttribute("aria-live","polite");
  const box = element("span", "amount-input", "");
  input.before(box);
  box.append(hint, input);
}

// An unfinished decimal is valid while typing. Saving still requires complete cents.
function acceptsNumber(input, raw) {
  const precise = input === fields.quantity || input === fields.price ||
    input === $("unit-price") || (input === $("entry") && units);
  return (precise ? /^\d{0,10}(?:\.\d{0,8})?$/ : /^\d{0,10}(?:\.\d{0,2})?$/).test(raw);
}

function restrictNumber(input) {
  const amount = [fields.amount, fields.fixed, $("entry")].includes(input);
  const limit = input === limits.low || input === limits.high;
  const signed = /^[+＋−－-]/;
  const grouped = () => amount && (input !== $("entry") || !units);
  let previous, start, end;
  function remember() {
    previous = input.value;
    start = input.selectionStart;
    end = input.selectionEnd;
  }
  remember();
  input.addEventListener("focus", remember);
  input.addEventListener("drop", event => event.preventDefault());
  input.addEventListener("paste", event => {
    const text = event.clipboardData?.getData("text");
    if (text == null) return;
    const digits = limit ? text.replace(signed, "") : text;
    if (!/^(?:\d+|\d{1,3}(?:[,，]\d{3})+)?(?:\.\d*)?$/.test(digits) ||
        (!grouped() && /[,，]/.test(digits))) event.preventDefault();
  });
  input.addEventListener("beforeinput", event => {
    if (event.isComposing) return;
    remember();
    if (!event.cancelable) return;
    if (event.inputType === "insertText" && event.data != null) {
      const text = event.data;
      const next = previous.slice(0,start) + text + previous.slice(end);
      if (/[,，]/.test(text) || !acceptsNumber(input, ungroup(limit ? next.replace(signed, "") : next)))
        event.preventDefault();
    }
    if (start !== end) return;
    if (event.inputType === "deleteContentBackward" && previous[start-1] === ",")
      input.setSelectionRange(start-2,start);
    if (event.inputType === "deleteContentForward" && previous[start] === ",")
      input.setSelectionRange(start,start+2);
  });
  function validate(event) {
    if (event.isComposing) return;
    const sign = limit && input.value.match(signed)?.[0];
    const value = sign ? input.value.slice(1) : input.value;
    const raw = grouped() ? ungroup(value) : value;
    if (!acceptsNumber(input,raw)) {
      input.value = previous;
      input.setSelectionRange(start,end);
      return;
    }
    if (sign) setLimitSign(input.name,!/^[+＋]/.test(sign));
    if (sign || value.startsWith(".")) {
      const caret = input.selectionStart - (sign ? 1 : 0) + (value.startsWith(".") ? 1 : 0);
      input.value = value.startsWith(".") ? "0"+value : value;
      input.setSelectionRange(caret,caret);
    }
    if (amount) formatAmountInput(input);
    remember();
  }
  // Catch composition, paste and browsers that don't expose cancelable beforeinput.
  input.addEventListener("input", validate, true);
  input.addEventListener("compositionend", validate);
}
[fields.amount, fields.fixed, $("entry"), fields.quantity, fields.price, $("unit-price"),
  limits.low, limits.high].forEach(restrictNumber);

const nativePad = matchMedia("(any-pointer: coarse)").matches || navigator.maxTouchPoints > 0;
let numericField = $("entry");
function showPad(show) {
  $("keypad").hidden = nativePad || !show;
  $("dismiss").setAttribute("aria-expanded",String(show));
  $("dismiss").setAttribute("aria-label",show ? "收起键盘" : "展开数字键盘");
}
for (const input of [$("entry"),$("unit-price")]) {
  if (!nativePad) input.inputMode = "none";
  input.onfocus = input.onclick = () => { numericField = input; showPad(true); };
}
$("memo").onfocus = () => showPad(false);
$("dismiss").onclick = () => {
  if ($("dismiss").getAttribute("aria-expanded") !== "true") numericField.focus();
  else { numericField.blur(); showPad(false); }
};
function typeNumber(key) {
  const input = numericField;
  let start = input.selectionStart, end = input.selectionEnd;
  if (key === "⌫" && start === end) start = Math.max(0,start-(input.value[start-1] === "," ? 2 : 1));
  const digits = key === "⌫" ? "" : key === "." && !start ? "0." : key;
  const next = ungroup(input.value.slice(0,start)+digits+input.value.slice(end));
  if (!acceptsNumber(input,next)) return;
  input.focus({preventScroll:true});
  input.setRangeText(digits,start,end,"end");
  input.dispatchEvent(new Event("input",{bubbles:true}));
}
["1","2","3","4","5","6","7","8","9",".","0","⌫"].forEach((key,index)=>{
  const button = action($("keypad"),key,()=>typeNumber(key));
  button.setAttribute("aria-label",key==="⌫" ? "退格" : key==="." ? "小数点" : key);
  button.onpointerdown = event => event.preventDefault();
  if (index<9) button.append(element("span","",["","ABC","DEF","GHI","JKL","MNO","PQRS","TUV","WXYZ"][index]));
});
$("back-detail").onclick = () => openDetail(activeId);
$("adjust").onclick = () => beginChange(true);
$("replace").onclick = () => beginChange(false);
function beginChange(relative, useUnits = latestBalance(selectedAccount()).quantity != null) {
  adjusting = relative;
  negative = false;
  const last = latestBalance(selectedAccount());
  units = useUnits;
  $("switch-units").hidden = relative || !Ledger.holdings.includes(selectedAccount().subtype);
  $("switch-units").textContent = units ? "切换为直接填金额" : "切换为份额 × 单价";
  $("switch-units").onclick = () => {
    const memo = $("memo").value;
    beginChange(false,!units);
    $("memo").value = memo;
  };
  $("change-form").reset();
  $("summary").hidden = $("tools").hidden = $("history").hidden = $("detail-options").hidden = true;
  $("change-form").hidden = $("cancel-tools").hidden = false;
  $("prior").textContent = "¥"+formatMoney(last.cents);
  $("price-line").hidden = !units;
  $("unit-price").value = units && !masked ? last.price || "" : "";
  $("unit").textContent = units ? "份" : "¥";
  $("entry").placeholder = units ? relative ? "变动份额" : "最新份额" : "0";
  formatAmountInput($("entry"));
  $("sign").hidden = units && !relative;
  message($("detail-error"));
  previewChange();
  detail.scrollTop = 0;
  $("entry").focus();
}
$("sign").onclick = () => {
  if (!adjusting) { adjusting = true; negative = true; }
  else negative = !negative;
  previewChange();
};
$("change-form").oninput = previewChange;
function previewChange() {
  const last = latestBalance(selectedAccount());
  const actionName = adjusting ? (negative ? "减少" : "增加") + (units ? "份额" : "金额") : "修改余额";
  $("operation").textContent = actionName;
  $("unit").textContent = (adjusting ? negative ? "−" : "+" : "") + (units ? "份" : "¥");
  const raw = units ? $("entry").value.trim() : ungroup($("entry").value).trim();
  const record = {day:today(),time:clockTime(),memo:$("memo").value.trim()};
  if (adjusting) record.action = actionName;
  if (units && /^\d{1,10}(?:\.\d{1,8})?$/.test(raw)) {
    const scale = value => {
      const [whole,frac=""] = value.split(".");
      return BigInt(whole+frac.padEnd(8,"0"));
    };
    const total = adjusting ? scale(last.quantity)+(negative ? -1n : 1n)*scale(raw) : scale(raw);
    record.quantity = (total/100000000n)+"."+String(total%100000000n).padStart(8,"0");
    record.quantity = record.quantity.replace(/\.?0+$/,"");
    record.price = $("unit-price").value.trim();
    if (total>=0n) record.cents = Ledger.valuation(record.quantity,record.price);
  } else if (!units) {
    const amount = parseAmount(raw);
    if (amount != null) record.cents = adjusting ? last.cents + (negative ? -amount : amount) : amount;
  }
  const valid = Number.isSafeInteger(record.cents) && record.cents>=0 && record.cents<=999999999999;
  $("finish").disabled = !valid;
  $("preview").textContent = !raw || raw.endsWith(".") ? "" : valid ? "修改后 ¥"+formatMoney(record.cents) : "请检查输入，余额和份额不能为负或超出限额。";
  return valid ? record : null;
}
$("change-form").onsubmit = async event => {
  event.preventDefault();
  const record = previewChange();
  if (!record) return;
  const next = structuredClone(personal);
  next.accounts.find(a=>a.id===activeId).records.push(record);
  try {
    if (storageBlocked) throw new Error("本机账本读取失败，已暂停写入。");
    await persist(next);
    render();
    openDetail(activeId);
  } catch(error) { message($("detail-error"),error.message); }
};


async function saveSetting(options) {
  try {
    if (storageBlocked) throw new Error("数据库不可用");
    await AssetDB.save(personal,personal,options);
    message($("settings-error"));
    return true;
  } catch (err) { message($("settings-error"),err.message); notify(err.message); return false; }
}
function resetGroups(fold = foldOnOpen) {
  foldOnOpen = fold;
  $("fold-setting").checked = fold;
  collapsed.clear();
  if (fold) for (const key of Object.keys(categories)) collapsed.add(key);
}
function foldRestoredGroups() {
  $("fold-setting").checked = foldOnOpen;
  if (!foldOnOpen || document.querySelector("main").hidden || collapsed.size === Object.keys(categories).length) return;
  resetGroups();
  renderGroups();
}
// A visibility change alone is a normal app switch. Only reset on page
// presentation or a successful unlock, including when iOS reuses this page.
window.addEventListener("pageshow", event => {
  if (event.persisted || navigator.standalone || matchMedia("(display-mode: standalone)").matches)
    foldRestoredGroups();
});
$("fold-setting").onchange = async () => {
  const fold = $("fold-setting").checked;
  if (!await saveSetting({...prefs(),fold})) {
    $("fold-setting").checked = foldOnOpen;
    return;
  }
  resetGroups(fold);
  renderGroups();
};
$("mask-setting").onchange = () => $("privacy").click();
for (const button of document.querySelectorAll(".quick-menu button")) {
  button.prepend(icon(button.id.split("-")[0]));
  button.setAttribute("aria-haspopup","dialog");
  button.addEventListener("click",()=>button.parentElement.hidePopover());
}
function openSplitSheet(id) {
  const sheet = $(id);
  sheet.showModal();
  sheet.querySelector(".sheet-body").scrollTop = 0;
}
$("settings-open").onclick = () => openSplitSheet("settings");
$("journal-open").onclick = () => {
  $("journal-search").value = "";
  renderJournal();
  openSplitSheet("journal");
};
$("journal-search").oninput = renderJournal;
function signedMoney(cents) {
  return masked ? money(0) : (cents < 0 ? "−" : cents > 0 ? "+" : "") + "¥" + formatMoney(Math.abs(cents));
}
function renderJournal() {
  const list = $("journal-rows");
  list.replaceChildren();
  const query = $("journal-search").value.trim().toLowerCase();
  const entries = [];
  for (const account of personal.accounts) {
    if (!account.name.toLowerCase().includes(query)) continue;
    account.records.forEach((record,index) => entries.push({account,record,index}));
  }
  entries.sort((a,b)=>b.record.day.localeCompare(a.record.day) ||
    (b.record.time || "").localeCompare(a.record.time || "") || b.index-a.index);
  if (!entries.length) list.append(element("p","",query ? "未找到匹配的账户" : "暂无历史记录"));
  let offset = 0;
  function more() {
    for (const {account,record,index} of entries.slice(offset,offset+50)) {
      const row = action(list,"",()=>openDetail(account.id),"history-row");
      const label = !index ? "新建账户" : record.auto ? "自动记" : record.action || "修改余额";
      const left = element("div"), right = element("div");
      left.append(element("strong","",account.name),element("small","",label),element("small","",record.day+" "+(record.time||"")));
      if (!masked && record.memo) left.append(element("small","",record.memo));
      right.append(element("b","",signedMoney(record.cents-(account.records[index-1]?.cents||0))),element("small","","余额 ¥"+formatMoney(record.cents)));
      row.append(left,right);
    }
    offset += 50;
    if (offset<entries.length) {
      const next = action(list,"加载更多",()=>{next.remove();more();},"secondary");
    }
  }
  more();
}
let flowKind = 0, flowRange = 1;
$("flows-open").onclick = () => {
  renderFlows();
  openSplitSheet("flows");
};
for (const id of ["flow-kind","flow-range"]) {
  const buttons = [...$(id).children];
  buttons.forEach((button,index)=>button.onclick=()=>{
    if (id==="flow-kind") flowKind=index;
    else flowRange=index;
    buttons.forEach(other=>other.setAttribute("aria-pressed",other===button));
    renderFlows();
    animateFlows();
  });
}
function renderFlows() {
  const end = today(), month = end.slice(0,7)+"-01";
  const weeks = flowRange===0;
  const count = [5,6,12,Number(end.slice(5,7)),48][flowRange];
  const buckets = Array.from({length:count},(_,i)=>{
    const start = weeks ? dayOffset(end,-7*i-6) : monthOffset(month,-i);
    return { start, label:weeks ? start.slice(5)+" 至 "+dayOffset(start,6).slice(5) : start.slice(0,7), up:0, down:0 };
  });
  const kind = flowKind ? "investment" : "cash";
  let up=0, down=0;
  for (const account of countedAccounts()) {
    if (account.category !== kind) continue;
    const records = account.records;
    for (let i=records.length-1;i>0;i--) {
      const bucket = buckets.find(item=>item.start<=records[i].day);
      if (!bucket) break;
      const delta = records[i].cents-records[i-1].cents;
      if (delta>0) { bucket.up+=delta; up+=delta; }
      else { bucket.down-=delta; down-=delta; }
    }
  }
  const area = $("flow-summary");
  area.replaceChildren(element("p","",buckets.at(-1).start+" 至 "+end));
  const explanation = element("p","",flowKind ? "按投资账户余额变化汇总，不含初始余额。包含本金变动和估值变化，不能直接视为盈亏。" : "按流动资金账户余额变化汇总，不含初始余额。转账也可能计入增加和减少。");
  if (!up && !down) {
    area.append(element("p","","这段时间暂无余额变动"),explanation);
    return;
  }
  const card = element("div","panel");
  card.append(element("strong","",labels[kind]+"净变动"),element("h2","",signedMoney(up-down)));
  const totals = element("div","row");
  totals.append(element("span","","增加 ¥"+formatMoney(up)),element("span","","减少 ¥"+formatMoney(down)));
  card.append(totals);
  area.append(card,explanation);
  const peak = Math.max(...buckets.map(item=>Math.max(item.up,item.down)));
  for (const item of buckets) {
    const block = element("div","flow-line"), title = element("div","row");
    title.append(element("span","",item.label),element("b","",signedMoney(item.up-item.down)));
    block.append(title,element("small","","增加 ¥"+formatMoney(item.up)+"　减少 ¥"+formatMoney(item.down)));
    if (!masked) for (const value of ["up","down"]) {
      const bar = element("i");
      bar.style.width = item[value]/peak*100+"%";
      bar.style.background = value==="up" ? categories[kind].color : "#a6a6b5";
      block.append(bar);
    }
    area.append(block);
  }
}
async function initialize() {
  try {
    const pin = await AssetDB.connect();
    await setupPin(pin, foldRestoredGroups);
    const data = await AssetDB.open();
    personal = data.book;
    masked = data.prefs.masked;
    foldOnOpen = data.prefs.fold;
    loadDeltaPrefs(data.prefs);
    await catchUp();
  } catch {
    $("pin-enabled").disabled = $("pin-settings").disabled = true;
    storageBlocked = true;
  }
  resetGroups();
  render();
  document.querySelector("main").hidden = false;
  document.querySelector("main").inert = false;
}
setupSheets();
initialize();
