const $ = (id) => document.getElementById(id);
const CFG = globalThis.AutoLikeConfig;
const { SITE_NAMES, RULE_KEYS, RULE_DEFAULTS, TIPS, DEFAULTS, siteFromHost } = CFG;
const HOUR = 3600 * 1000, DAY = 24 * HOUR;

let currentTab = null;
let currentSite = null;
let ruleSite = "tiktok"; // "Site-এর নিয়ম" কার্ডে যে site দেখানো হচ্ছে

function fmtLeft(ms) {
  const m = Math.max(1, Math.ceil(ms / 60000));
  return m >= 60 ? `${Math.floor(m / 60)} ঘণ্টা ${m % 60} মিনিট` : `${m} মিনিট`;
}

// ---- উপরের অংশ: এই tab-এর অবস্থা ----
function renderHero(v) {
  const now = Date.now();
  const tabOn = currentTab && v.enabledTabs.includes(currentTab.id);
  const siteOn = currentSite && v.sites[currentSite] !== false;
  const doing = v.autoLike || v.autoScroll || (v.autoComment && currentSite === "linkedin");
  const blockedUntil = currentSite ? (v.siteBlockedUntil || {})[currentSite] || 0 : 0;
  const blocked = blockedUntil > now;

  $("siteName").textContent = currentSite ? SITE_NAMES[currentSite] : "সমর্থিত site নয়";
  $("tabOn").checked = !!tabOn;
  $("tabOn").disabled = !currentSite;
  $("unblock").hidden = !blocked;

  let text = "বন্ধ", cls = "off";
  if (!currentSite) text = "এই page-এ চলবে না";
  else if (blocked) { text = `সতর্কবার্তা পেয়ে বন্ধ (${fmtLeft(blockedUntil - now)} বাকি)`; cls = "bad"; }
  else if (tabOn && !siteOn) { text = `${SITE_NAMES[currentSite]} নিচে বন্ধ করা`; cls = "warn"; }
  else if (tabOn && !doing) { text = "Like/Scroll কোনোটাই চালু নয়"; cls = "warn"; }
  else if (tabOn) { text = "এই tab-এ চলছে"; cls = "on"; }
  $("tabState").textContent = text;
  $("tabState").className = "pill " + cls;

  const dg = currentTab && ((v.diag || {})[currentTab.id + "_h"] || (v.diag || {})[currentTab.id]);
  if (dg && tabOn) {
    const ago = Math.round((now - dg.at) / 1000);
    $("diag").hidden = false;
    $("diag").textContent =
      `শেষ খবর ${ago}s আগে: "${dg.msg}" | লুকানো: ${dg.hidden ? "হ্যাঁ" : "না"} | ` +
      `port: ${dg.port ? "আছে" : "নেই"} (tick ${dg.portAgo < 0 ? "কখনো না" : Math.round(dg.portAgo / 1000) + "s আগে"}) | ` +
      `tick/সে: ${dg.tps} | btn: ${dg.btn} | উচ্চতা: ${dg.vh} | likes: ${dg.likes}`;
  }

  const w = v.lastWarning;
  if (blocked && w && w.site === currentSite) {
    $("status").textContent = `${SITE_NAMES[currentSite]} দেখিয়েছে: "${w.text}"। আগে ঐ বার্তা বন্ধ করুন, তারপর চালু করুন।`;
  }
}

// ---- site-এর নিয়ম ----
// সেকেন্ড → পড়ার মতো সময় ("৫ মিনিট", "১ মিনিট ৩০ সেকেন্ড")
function dur(sec) {
  sec = Math.max(0, Math.round(sec));
  const m = Math.floor(sec / 60), s = sec % 60;
  if (!m) return `${s} সেকেন্ড`;
  return s ? `${m} মিনিট ${s} সেকেন্ড` : `${m} মিনিট`;
}
function breakHint(a, b) {
  if (!(b > 0)) return "⚠ সেকেন্ড 0, তাই থামবে না";
  const lo = Math.min(a, b), hi = Math.max(a, b);
  return lo === hi ? `থামবে ${dur(hi)}` : `থামবে ${dur(lo)} থেকে ${dur(hi)}`;
}

// ---- বিরতি card ----
function markChips(group, val) {
  document.querySelectorAll(`.chips[data-for="${group}"] button`).forEach((b) => {
    b.classList.toggle("on", b.dataset.v === String(val));
  });
}

function renderBreaks(v) {
  $("timeBreakOn").checked = v.timeBreakOn !== false && v.timeBreakEvery > 0;
  $("likeBreakOn").checked = v.likeBreakOn !== false && v.breakAfter > 0;
  $("timeBox").classList.toggle("off", !$("timeBreakOn").checked);
  $("likeBox").classList.toggle("off", !$("likeBreakOn").checked);
  $("timeBreakEvery").value = v.timeBreakEvery || 30;
  $("breakAfter").value = v.breakAfter || 15;
  $("timeBreakSecMin").value = v.timeBreakSecMin;
  $("timeBreakSecMax").value = v.timeBreakSecMax;
  $("breakSecMin").value = v.breakSecMin;
  $("breakSecMax").value = v.breakSecMax;
  markChips("every", v.timeBreakEvery);
  markChips("after", v.breakAfter);
  markChips("time", `${v.timeBreakSecMin}-${v.timeBreakSecMax}`);
  markChips("like", `${v.breakSecMin}-${v.breakSecMax}`);
  $("timeBreakHint").textContent = `প্রতি ${dur((v.timeBreakEvery || 30) * 60)} পর · ` + breakHint(v.timeBreakSecMin, v.timeBreakSecMax);
  $("breakHint").textContent = `প্রতি ${v.breakAfter || 15}টা like-এর পর · ` + breakHint(v.breakSecMin, v.breakSecMax);
  renderBreakNow(v);
}

// এখন বিরতি চলছে কি না / পরের বিরতি কখন
function renderBreakNow(v) {
  const now = Date.now(), el = $("brkNow");
  let text = "";
  const onBreak = v.breakUntil > now;
  $("breakNow").hidden = onBreak;
  $("breakSkip").hidden = !onBreak;
  if (onBreak) {
    const end = new Date(v.breakUntil).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    text = `☕ এখন বিরতি চলছে - ${dur((v.breakUntil - now) / 1000)} বাকি (শেষ হবে ${end}-এ)`;
  } else {
    const parts = [];
    const every = (v.timeBreakEvery || 0) * 60000;
    if (v.timeBreakOn !== false && every > 0 && v.workSince && now - v.workSince < every + 600000) {
      parts.push(`⏱ পরের বিরতি প্রায় ${dur(Math.max(0, v.workSince + every - now) / 1000)} পর`);
    }
    if (v.likeBreakOn !== false && v.breakAfter > 0) {
      parts.push(`❤ আর ${Math.max(0, v.breakAfter - (v.batchLikes || 0))}টা like-এর পর বিরতি`);
    }
    text = parts.join("\n");
  }
  el.hidden = !text;
  el.style.whiteSpace = "pre-line";
  el.textContent = text;
}
setInterval(() => chrome.storage.local.get(DEFAULTS, renderBreakNow), 1000);

// এখনই বিরতি: সময় ধরে বিরতির সেকেন্ড থেকে এলোমেলো
$("breakNow").addEventListener("click", () => {
  chrome.storage.local.get(DEFAULTS, (v) => {
    const lo = Math.min(v.timeBreakSecMin, v.timeBreakSecMax), hi = Math.max(v.timeBreakSecMin, v.timeBreakSecMax);
    const secs = Math.round(lo + Math.random() * (hi - lo)) || 300;
    const until = Date.now() + secs * 1000;
    chrome.storage.local.set({ breakUntil: until, workSince: until, batchLikes: 0 }, reload);
  });
});
// বিরতি বাদ: এখনই আবার চালু, গোনা নতুন করে
$("breakSkip").addEventListener("click", () => {
  chrome.storage.local.set({ breakUntil: 0, workSince: Date.now(), batchLikes: 0 }, reload);
});

$("timeBreakOn").addEventListener("change", () => {
  const on = $("timeBreakOn").checked;
  const d = { timeBreakOn: on };
  if (on) d.timeBreakEvery = clampInput($("timeBreakEvery"), 1, 1440, true);
  chrome.storage.local.set(d, reload);
});
$("likeBreakOn").addEventListener("change", () => {
  const on = $("likeBreakOn").checked;
  const d = { likeBreakOn: on };
  if (on) d.breakAfter = clampInput($("breakAfter"), 1, 1000, true);
  chrome.storage.local.set(d, reload);
});

// চিপ চাপলে ঘরে মান বসে
const CHIP_KEYS = {
  every: ["timeBreakEvery"], after: ["breakAfter"],
  time: ["timeBreakSecMin", "timeBreakSecMax"], like: ["breakSecMin", "breakSecMax"]
};
document.querySelectorAll(".chips").forEach((box) => {
  box.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const keys = CHIP_KEYS[box.dataset.for];
    const vals = b.dataset.v.split("-").map(Number);
    const d = {};
    keys.forEach((k, i) => { d[k] = vals[i]; });
    chrome.storage.local.set(d, reload);
  });
});

function renderRule(v) {
  const k = RULE_KEYS[ruleSite];
  $("ruleSite").value = ruleSite;
  $("ruleMin").value = v[k.min];
  $("ruleMax").value = v[k.max];
  $("ruleChance").value = v[k.chance];
  $("ruleHourly").value = v[k.hourly];
  $("ruleDaily").value = v[k.daily];
  $("ruleWaitLabel").textContent = ruleSite === "tiktok" ? "প্রতিটা ভিডিও দেখবে" : "প্রতিটা পোস্টে অপেক্ষা";
  $("ruleTip").textContent = TIPS[ruleSite];

  const now = Date.now();
  const list = (v.likeLog || {})[ruleSite] || [];
  const hour = list.filter((t) => now - t < HOUR).length;
  const day = list.filter((t) => now - t < DAY).length;
  $("ruleCount").textContent = `${SITE_NAMES[ruleSite]}: শেষ ১ ঘণ্টায় ${hour}টা, ২৪ ঘণ্টায় ${day}টা like`;
}

function render(v) {
  for (const id of ["autoLike", "autoScroll", "autoComment", "blockSensitive", "humanize", "stopOnWarning", "minimizeGuard"]) {
    $(id).checked = !!v[id];
  }
  $("speed").value = v.speed;
  $("reloadEvery").value = v.reloadEvery;
  renderBreaks(v);
  $("blockWords").value = v.blockWords;
  $("geminiKey").value = v.geminiKey || "";
  document.querySelectorAll("[data-site]").forEach((el) => {
    el.checked = v.sites[el.dataset.site] !== false;
  });
  renderHero(v);
  renderRule(v);
}

function reload() {
  chrome.storage.local.get(DEFAULTS, render);
}

// tab-এ script না থাকলে (extension reload-এর পর) inject
async function ensureInjected() {
  if (!currentTab || !currentSite) return;
  try {
    // awake.js page-এর নিজের world-এ: না থাকলে minimize-এ নতুন পোস্ট load হয় না
    await chrome.scripting.executeScript({
      target: { tabId: currentTab.id }, files: ["awake.js"], world: "MAIN"
    });
    await chrome.scripting.executeScript({
      target: { tabId: currentTab.id },
      files: ["config.js", "filter.js", "content.js"]
    });
  } catch (e) {
    $("status").textContent = "চালু করা যায়নি: " + e.message + " (tab refresh করুন)";
  }
}

// ---- events ----
$("tabOn").addEventListener("change", () => {
  chrome.storage.local.get({ enabledTabs: [] }, (v) => {
    const set = new Set(v.enabledTabs);
    if ($("tabOn").checked) set.add(currentTab.id); else set.delete(currentTab.id);
    chrome.storage.local.set({ enabledTabs: [...set] }, reload);
    if ($("tabOn").checked) ensureInjected();
  });
});

for (const id of ["autoLike", "autoScroll", "autoComment", "blockSensitive", "humanize", "stopOnWarning", "minimizeGuard"]) {
  $(id).addEventListener("change", () => chrome.storage.local.set({ [id]: $(id).checked }, reload));
}

$("speed").addEventListener("change", () => chrome.storage.local.set({ speed: $("speed").value }));
$("geminiKey").addEventListener("change", () => chrome.storage.local.set({ geminiKey: $("geminiKey").value.trim() }));
$("blockWords").addEventListener("change", () => chrome.storage.local.set({ blockWords: $("blockWords").value }));

function clampInput(el, lo, hi, whole) {
  let n = parseFloat(el.value);
  if (!Number.isFinite(n)) n = lo;
  n = Math.min(hi, Math.max(lo, whole ? Math.round(n) : n));
  el.value = n;
  return n;
}

const NUM_FIELDS = { breakAfter: [1, 1000], breakSecMin: [0, 3600], breakSecMax: [0, 3600], reloadEvery: [0, 600],
  timeBreakEvery: [1, 1440], timeBreakSecMin: [0, 86400], timeBreakSecMax: [0, 86400] };
for (const [id, [lo, hi]] of Object.entries(NUM_FIELDS)) {
  $(id).addEventListener("change", () => chrome.storage.local.set({ [id]: clampInput($(id), lo, hi, true) }, reload));
}

// site-এর নিয়মের ঘর: id → [কোন নিয়ম, কম, বেশি, পূর্ণসংখ্যা?]
const RULE_FIELDS = {
  ruleMin: ["min", 1, 600, false],
  ruleMax: ["max", 1, 600, false],
  ruleChance: ["chance", 0, 100, true],
  ruleHourly: ["hourly", 0, 1000, true],
  ruleDaily: ["daily", 0, 10000, true]
};
for (const [id, [field, lo, hi, whole]] of Object.entries(RULE_FIELDS)) {
  $(id).addEventListener("change", () => {
    chrome.storage.local.set({ [RULE_KEYS[ruleSite][field]]: clampInput($(id), lo, hi, whole) }, reload);
  });
}

$("ruleSite").addEventListener("change", () => {
  ruleSite = $("ruleSite").value;
  reload();
});

$("ruleReset").addEventListener("click", () => {
  const d = {};
  for (const key of Object.values(RULE_KEYS[ruleSite])) d[key] = RULE_DEFAULTS[key];
  chrome.storage.local.set(d, reload);
});

$("unblock").addEventListener("click", () => {
  chrome.storage.local.get({ siteBlockedUntil: {} }, (v) => {
    const s = { ...v.siteBlockedUntil };
    delete s[currentSite];
    chrome.storage.local.set({ siteBlockedUntil: s }, reload);
  });
});

document.querySelectorAll("[data-site]").forEach((el) => {
  el.addEventListener("change", () => {
    chrome.storage.local.get({ sites: DEFAULTS.sites }, (v) => {
      const sites = { ...DEFAULTS.sites, ...v.sites, [el.dataset.site]: el.checked };
      chrome.storage.local.set({ sites }, reload);
    });
  });
});

// minimize করলে Chrome page আঁকা বন্ধ করে, TikTok নতুন ভিডিও load করে না।
// তাই tab-টা screen-এর ডান-নিচের কোণে ছোট window-এ সরানো হয়: চোখে পড়ে, page চলতে থাকে।
$("bgWindow").addEventListener("click", () => {
  if (!currentTab) return;
  const w = 420, h = 720;
  const left = Math.max(0, (screen.availLeft || 0) + screen.availWidth - w - 10);
  const top = Math.max(0, (screen.availTop || 0) + screen.availHeight - h - 10);
  chrome.windows.create(
    { tabId: currentTab.id, type: "normal", width: w, height: h, left, top, focused: false },
    () => {
      if (chrome.runtime.lastError) {
        $("status").textContent = "সরানো যায়নি: " + chrome.runtime.lastError.message;
        return;
      }
      $("status").textContent = "সরানো হয়েছে। ঐ ছোট window minimize করবেন না, অন্য window-এর পাশে রাখুন।";
      $("bgWindow").disabled = true;
    }
  );
});

// ---- শুরু ----
$("ver").textContent = "v" + chrome.runtime.getManifest().version;
const st = globalThis.AutoLikeFilter && globalThis.AutoLikeFilter.stats;
if (st) {
  $("filterStats").textContent =
    `ইসলামিক ${st.islamic}টি, অন্য ধর্ম ${st.religion}টি, রাজনৈতিক ${st.politics}টি শব্দ + আরবি লেখা`;
}
chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
  currentTab = tab || null;
  let host = "";
  try { host = new URL((tab && tab.url) || "").hostname; } catch (e) { /* chrome:// ইত্যাদি */ }
  currentSite = siteFromHost(host);
  ruleSite = currentSite || "tiktok";
  reload();
});
