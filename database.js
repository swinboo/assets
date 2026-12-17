"use strict";
const AssetDB = (() => {
  const tables = ["accounts","records","schedules","settings"];
  let db, revision = 0, busy = false;
  const request = req => new Promise((resolve,reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const done = tx => new Promise((resolve,reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new Error("事务已取消"));
  });

  // The position preserves insertion order for multiple snapshots in one minute.
  function rows(book) {
    const accounts = [], records = [], schedules = [];
    book.accounts.forEach(({records:list,schedule,...account},position) => {
      accounts.push({...account,position});
      list.forEach((entry,index) => records.push({...entry,accountId:account.id,index}));
      if (schedule) schedules.push({...schedule,accountId:account.id});
    });
    return {accounts,records,schedules};
  }
  function checkPrefs(prefs) {
    if (typeof prefs?.masked !== "boolean" || typeof prefs.fold !== "boolean")
      throw new Error("设置格式错误。");
    const result = {masked:prefs.masked,fold:prefs.fold};
    // Preserve the exact shape of older v1 backups during validation.
    if ("showDelta" in prefs || "deltaPeriod" in prefs) {
      if (typeof prefs.showDelta !== "boolean" || !["day","month","year"].includes(prefs.deltaPeriod))
        throw new Error("资产变化设置格式错误。");
      result.showDelta = prefs.showDelta;
      result.deltaPeriod = prefs.deltaPeriod;
    }
    return result;
  }
  async function connect() {
    const req = indexedDB.open("assets-ledger",1);
    req.onupgradeneeded = () => {
      const database = req.result;
      database.createObjectStore("accounts",{keyPath:"id"});
      const records = database.createObjectStore("records",{keyPath:["accountId","index"]});
      records.createIndex("day","day");
      records.createIndex("cents","cents");
      database.createObjectStore("schedules",{keyPath:"accountId"});
      database.createObjectStore("settings",{keyPath:"key"});
    };
    db = await request(req);
    db.onversionchange = () => db.close();
    return readPin();
  }

  function readPin() {
    return request(db.transaction("settings").objectStore("settings").get("pin"));
  }

  async function savePin(previous, next) {
    const tx = db.transaction("settings","readwrite");
    const store = tx.objectStore("settings");
    const finished = done(tx);
    const get = store.get("pin");
    get.onsuccess = () => {
      if (get.result?.hash !== previous?.hash) tx.abort();
      else if (next === null) store.delete("pin");
      else store.put(next);
    };
    await finished;
  }

  async function open() {
    const tx = db.transaction(tables);
    const [accounts,records,schedules,settings] = await Promise.all(
      tables.map(table => request(tx.objectStore(table).getAll())));
    const meta = settings.find(s=>s.key==="state");
    if (!meta && (accounts.length || records.length || schedules.length)) throw new Error("账本状态异常");
    const byId = new Map(accounts.sort((a,b)=>a.position-b.position)
      .map(({position,...a})=>[a.id,{...a,records:[]}]));
    for (const {accountId,index,...entry} of records) {
      const list = byId.get(accountId).records;
      if (list.length !== index) throw new Error("记录序号异常");
      list.push(entry);
    }
    for (const {accountId,...schedule} of schedules) byId.get(accountId).schedule = schedule;
    const book = Ledger.validateLedger({version:1,accounts:[...byId.values()]},Ledger.localDay());
    const prefs = meta ? checkPrefs(meta) : {masked:false,fold:true};
    // Older ledgers stored the previous default on every write.
    if (meta && !meta.foldConfigured) prefs.fold = true;
    revision = meta?.revision ?? 0;
    return {book,prefs};
  }

  // All writes, including restores, share one optimistic revision check and transaction.
  async function save(previous,next,prefs) {
    if (!db || busy) throw new Error("数据库尚未就绪或正在保存，请稍后重试。");
    busy = true;
    try {
      const tx = db.transaction(tables,"readwrite");
      const finished = done(tx);
      const settings = tx.objectStore("settings");
      let failure;
      const get = settings.get("state");
      get.onsuccess = () => {
        try {
          if ((get.result?.revision ?? 0) !== revision)
            throw new Error("账本已在其他窗口更新，请刷新后重试。");
          if (previous !== next) {
            const before = rows(previous), after = rows(next);
            for (const table of ["accounts","records","schedules"]) {
              const store = tx.objectStore(table);
              const key = row => table === "records" ? [row.accountId,row.index] : row.id ?? row.accountId;
              const old = new Map(before[table].map(row=>[String(key(row)),row]));
              for (const row of after[table]) {
                const id = String(key(row));
                if (JSON.stringify(old.get(id)) !== JSON.stringify(row)) store.put(row);
                old.delete(id);
              }
              for (const row of old.values()) store.delete(key(row));
            }
          }
          settings.put({key:"state",revision:revision+1,foldConfigured:true,...checkPrefs(prefs)});
        } catch (err) { failure = err; tx.abort(); }
      };
      try { await finished; }
      catch { throw failure || new Error("写入失败，请检查设备剩余空间。原数据未改动。"); }
      revision++;
      window.dispatchEvent(new Event("ledger-saved"));
    } finally { busy = false; }
  }

  async function isCurrent() {
    const tx = db.transaction("settings");
    const state = await request(tx.objectStore("settings").get("state"));
    return !busy && (state?.revision ?? 0) === revision;
  }
  function backup(book,prefs) {
    return {format:"assets-ledger",version:1,exportedAt:new Date().toISOString(),book,prefs:checkPrefs(prefs)};
  }
  function parseBackup(text) {
    const input = JSON.parse(text);
    if (input?.format !== "assets-ledger" || input.version !== 1 || !Number.isFinite(Date.parse(input.exportedAt)))
      throw new Error("请选择资产簿导出的 v1 备份。");
    const book = Ledger.validateLedger(input.book,Ledger.localDay());
    const prefs = checkPrefs(input.prefs);
    // Reject lossy normalization, even for optional fields. Object key order is immaterial.
    const same = (a,b) => a === b || (a && b && typeof a==="object" && typeof b==="object" &&
      Array.isArray(a)===Array.isArray(b) && Object.keys(a).length===Object.keys(b).length &&
      Object.keys(a).every(k=>Object.hasOwn(b,k) && same(a[k],b[k])));
    if (!same(book,input.book) || !same(prefs,input.prefs) ||
        book.accounts.some(a=>a.records.some(r=>r.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(r.time))))
      throw new Error("备份字段或记录顺序异常，未执行恢复。");
    return {book,prefs,exportedAt:input.exportedAt};
  }
  return {connect,readPin,savePin,open,save,backup,parseBackup,isCurrent,get busy() { return busy; }};
})();
