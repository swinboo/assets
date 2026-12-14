(function (root) {
  "use strict";

  const categories = {
    cash: { label: "流动资金", color: "#34c759", kind: "asset", types: ["现金", "网络账户", "储蓄卡", "其他"] },
    investment: { label: "投资", color: "#6964ed", kind: "asset", types: ["投资基金", "股票", "加密货币", "贵金属", "其他投资"] },
    property: { label: "固定资产", color: "#538aff", kind: "asset", types: ["房产", "汽车", "其他固定资产"] },
    receivable: { label: "应收款", color: "#9db7ff", kind: "asset", types: ["一般应收款"] },
    debt: { label: "负债", color: "#ccd9f6", kind: "debt", types: ["信用卡", "贷款", "其他负债"] }
  };
  const maxBalance = 999999999999;
  const maxAccounts = 1000;
  const maxRecords = 50000;
  const providers = {
    网络账户: ["微信钱包","支付宝","LINE Pay","Apple Pay","街口支付","众安银行","PayPal","其他网络账户"],
    股票: ["沪深股市","港股","美股","台股","台股兴柜","日本","伦敦","越南","澳大利亚","韩国","印尼","其他市场"],
    其他投资: ["保险","银行理财","券商资金","其他"],
    贵金属: ["黄金","白银","铂金","钯金","其他贵金属"]
  };
  const banks = {
    中国大陆: "中国工商银行 招商银行 中国农业银行 中国建设银行 中国银行 中国邮政储蓄银行 交通银行 中信银行 兴业银行 上海浦东发展银行 中国民生银行 中国光大银行 平安银行 北京银行 广发银行 华夏银行 恒丰银行 渤海银行 浙商银行 上海银行 江苏银行 宁波银行 杭州银行 南京银行 广州银行 成都银行 长沙银行 上海农商银行 盛京银行 吉林银行 微众银行 大连银行 农村信用社 广东发展银行 广州市商业银行 深圳发展银行 中信实业银行 中国农业发展银行 中国人民银行",
    中国台湾: "台湾银行 中国信托银行 玉山银行 国泰世华银行",
    中国香港: "汇丰银行 恒生银行 中银香港 渣打银行 众安银行",
    美国: "美国银行 花旗银行 摩根大通 富国银行",
    日本: "三菱日联银行 瑞穗银行 三井住友银行",
    马来西亚: "马来亚银行 大众银行 联昌国际银行",
    国际: "汇丰银行 花旗银行 渣打银行 星展银行"
  };
  providers.储蓄卡 = [...new Set(Object.values(banks).join(" ").split(" "))];
  const holdings = ["投资基金","股票","加密货币","贵金属"];

  function valuation(quantity, price) {
    const decimal = /^\d{1,10}(?:\.\d{1,8})?$/;
    if (![quantity,price].every(v => typeof v === "string" && decimal.test(v))) return null;
    function scaled(v) {
      const [units, fraction = ""] = v.split(".");
      return BigInt(units + fraction.padEnd(8, "0"));
    }
    const cents = Number((scaled(quantity) * scaled(price) + 50000000000000n) / 100000000000000n);
    return cents <= maxBalance ? cents : null;
  }

  function applyRecurring(book, today) {
    let skipped = 0;
    let changed = false;
    for (const { records, schedule } of book.accounts) {
      if (!schedule) continue;
      while (schedule.next <= today) {
        const previous = records.at(-1);
        if (!previous || schedule.next > previous.day) {
          const cents = (previous?.cents ?? 0) + schedule.delta;
          if (cents >= 0 && cents <= maxBalance) records.push({ day: schedule.next, cents, auto: true });
          else skipped++;
        }
        changed = true;
        const month = monthOffset(schedule.next.slice(0,7) + "-01", 1);
        schedule.next = monthOffset(schedule.anchor, (Number(month.slice(0,4)) - Number(schedule.anchor.slice(0,4))) * 12
          + Number(month.slice(5,7)) - Number(schedule.anchor.slice(5,7)));
      }
    }
    return { changed, skipped };
  }

  function localDay(date = new Date()) {
    return [String(date.getFullYear()).padStart(4, "0"), date.getMonth() + 1, date.getDate()]
      .map(part => String(part).padStart(2, "0")).join("-");
  }

  function asDate(day) {
    return new Date(day + "T12:00:00Z");
  }

  function monthOffset(day, months) {
    const date = asDate(day);
    const originalDay = date.getUTCDate();
    date.setUTCDate(1);
    date.setUTCMonth(date.getUTCMonth() + months);
    const lastDay = new Date(date);
    lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
    date.setUTCDate(Math.min(originalDay, lastDay.getUTCDate()));
    return date.toISOString().slice(0, 10);
  }

  function validDay(day, today) {
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day < "1900-01-01" || day > today) return false;
    const date = asDate(day);
    return Number.isFinite(+date) && date.toISOString().slice(0, 10) === day;
  }

  function parseAmount(value) {
    const cleaned = value.trim();
    if (!/^\d{1,10}(?:\.\d{1,2})?$/.test(cleaned)) return null;
    const [whole, fractional = ""] = cleaned.split(".");
    return Number(whole) * 100 + Number(fractional.padEnd(2, "0"));
  }

  function validateLedger(value, today) {
    if (value?.version !== 1 || !Array.isArray(value.accounts) || value.accounts.length > maxAccounts) {
      throw new Error("本机账本格式无效。");
    }
    const ids = new Set();
    let recordCount = 0;
    const accounts = value.accounts.map(account => {
      const legacyDebt = account?.category === "credit" || account?.category === "loan";
      const category = legacyDebt ? "debt" : account?.category;
      if (!account || typeof account.id !== "string" || !/^[a-zA-Z0-9-]{1,80}$/.test(account.id) ||
          ids.has(account.id) || typeof account.name !== "string" || !account.name.trim() ||
          account.name.length > 60 || typeof category !== "string" || !Object.hasOwn(categories, category) ||
          !Array.isArray(account.records)) {
        throw new Error("账本中包含无效账户。");
      }
      ids.add(account.id);
      recordCount += account.records.length;
      if (recordCount > maxRecords) throw new Error("账本中的记录过多。");
  
      const records = account.records.map(record => {
        if (!record || !validDay(record.day, today) || 
            !Number.isSafeInteger(record.cents) || record.cents < 0 || record.cents > maxBalance) {
          throw new Error("账本中包含无效的余额记录。");
        }

        const entry = { day: record.day, cents: record.cents };
        if (typeof record.time === "string" && /^\d\d:\d\d$/.test(record.time)) entry.time = record.time;
        if (typeof record.memo === "string") entry.memo = record.memo.slice(0,300);
        if (["增加份额","减少份额","增加金额","减少金额"].includes(record.action)) entry.action = record.action;
        if (record.auto === true) entry.auto = true;
        if (record.quantity !== undefined || record.price !== undefined) {
          if (valuation(record.quantity, record.price) !== record.cents) throw new Error("持仓估值不一致。");
          entry.quantity = record.quantity;
          entry.price = record.price;
        }
        return entry;
      }).sort((a, b) => a.day.localeCompare(b.day));
      const types = categories[category].types;
      const fallback = legacyDebt ? types[account.category === "credit" ? 0 : 1] : types.at(-1);
      const subtype = account.subtype === undefined ? fallback : account.subtype;
      if (!types.includes(subtype)) throw new Error("账户子类与大类不匹配。");
      const { provider = "", note = "", included = true, instrument = "", schedule } = account;
      if (typeof note !== "string" || note.length > 300 || typeof included !== "boolean" ||
          typeof instrument !== "string" || instrument.length > 60 || typeof provider !== "string" ||
          (provider && !providers[subtype]?.includes(provider))) throw new Error("账户信息无效。");
      const result = { id: account.id, name: account.name.trim(), category, subtype, records, provider, note, included, instrument };
      if (schedule !== undefined) {
        if (!schedule || !["cash","property"].includes(category) ||
            !validDay(schedule.anchor, "9999-12-31") || !validDay(schedule.next, "9999-12-31") ||
            schedule.next < schedule.anchor || !Number.isSafeInteger(schedule.delta) ||
            !schedule.delta || Math.abs(schedule.delta) > maxBalance) throw new Error("自动记设置无效。");
        result.schedule = { anchor: schedule.anchor, next: schedule.next, delta: schedule.delta };
      }
      return result;
    });
    return { version: 1, accounts };
  }

  function dayOffset(day, offset) {
    const date = asDate(day);
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  }

  // 每笔余额只贡献与上次的差额，同一日的多个账户一起结算。
  function timeline(accounts) {
    const changes = new Map();
    for (const { category, records } of accounts) {
      let previous = 0;
      for (const { day, cents } of records) {
        const row = changes.get(day) || {};
        row[category] = (row[category] || 0) + cents - previous;
        changes.set(day, row);
        previous = cents;
      }
    }
    const totals = { cash: 0, investment: 0, property: 0, receivable: 0, debt: 0 };
    return [...changes.keys()].sort().map(day => {
      for (const [key, delta] of Object.entries(changes.get(day))) totals[key] += delta;
      const assets = totals.cash + totals.investment + totals.property + totals.receivable;
      return { ...totals, day, assets, net: assets - totals.debt };
    });
  }

  function atDay(series, day) {
    return series.findLast(point => point.day <= day);
  }

  function monthly(series, month) {
    const first = month + "-01";
    const end = dayOffset(monthOffset(first, 1), -1);
    return { startValue: atDay(series, dayOffset(first, -1)), endValue: atDay(series, end), end };
  }

  function sampleLedger(today) {
    const dates = [-6, -5, -4, -3, -2, -1, 0].map(offset => monthOffset(today, offset));
    const examples = [
      ["工资卡", "cash", [30500, 33200, 30200, 41000, 37200, 45600]],
      ["备用金", "cash", [28000, 30000, 32000, 32400, 35000, 40000]],
      ["指数基金", "investment", [105000, 111000, 132000, 119000, 149000, 168800]],
      ["车辆估值", "property", [82000, 81500, 81000, 80100, 79000, 78800]],
      ["信用卡", "debt", [3900, 3400, 5600, 7600, 5200, 4550]],
      ["车贷", "debt", [31700, 30000, 28100, 26300, 24100, 22000]]
    ];
    return {
      version: 1,
      accounts: examples.map(([name, category, amounts], index) => ({
        id: "demo-" + index,
        provider: index === 0 ? "招商银行" : "",
        name,
        category,
        subtype: ["储蓄卡", "现金", "投资基金", "汽车", "信用卡", "贷款"][index],
        records: [Math.round(amounts[0] * 0.96), ...amounts].map((amount, month) => ({
          day: dates[month], cents: amount * 100
        }))
      }))
    };
  }

  const ledger = { categories, localDay, asDate, validDay, parseAmount, validateLedger, timeline, atDay, monthly, dayOffset, monthOffset, sampleLedger, banks, providers, holdings, valuation, applyRecurring };
  if (typeof module === "object" && module.exports) module.exports = ledger;
  else root.Ledger = ledger;
})(globalThis);
