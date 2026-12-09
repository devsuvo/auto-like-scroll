// Background ticker: browser minimize বা tab লুকানো থাকলে Chrome page-এর timer
// প্রায় বন্ধ করে দেয়। তাই এখান থেকে প্রতি 250ms-এ "tick" পাঠানো হয়।
// Content script প্রতিটা tick-এর জবাব ("pong") দেয়, তাতে এই worker জেগে থাকে।

const ports = new Set();
let timer = null, ticks = 0;
let screenBox = null;          // content script থেকে পাওয়া screen-এর মাপ
let minimizeGuard = true;      // popup-এর সেটিং
const lastMoved = new Map();   // tabId -> সময় (বারবার সরানো এড়াতে)

chrome.storage.local.get({ minimizeGuard: true }, (v) => { minimizeGuard = v.minimizeGuard !== false; });
chrome.storage.onChanged.addListener((c, area) => {
  if (area === "local" && c.minimizeGuard) minimizeGuard = c.minimizeGuard.newValue !== false;
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "autolike") return;
  ports.add(port);
  // minimize/লুকানো থাকলেও Chrome যেন এই tab বন্ধ (discard) না করে
  const tabId = port.sender && port.sender.tab && port.sender.tab.id;
  if (tabId != null) chrome.tabs.update(tabId, { autoDiscardable: false }, () => void chrome.runtime.lastError);
  port.onMessage.addListener((m) => {
    // "pong": worker-কে জাগিয়ে রাখে; "screen": কোণের window-এর জন্য মাপ
    if (m && m.type === "screen" && m.w > 200) screenBox = m;
  });
  port.onDisconnect.addListener(() => {
    ports.delete(port);
    if (!ports.size) stop();
  });
  start();
});

// content script নিজের tab id জানতে চায়
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === "whoami") {
    sendResponse({ tabId: sender.tab ? sender.tab.id : null });
  }
  if (msg && msg.type === "gemini") {
    geminiComment(msg.text).then(
      (comment) => sendResponse({ comment }),
      (e) => sendResponse({ error: String(e.message || e) })
    );
    return true; // async
  }
});

// desktop launcher (#autolike দিয়ে খোলা LinkedIn): এই tab নিজে থেকে চালু
chrome.tabs.onUpdated.addListener((tabId, info) => {
  const url = info.url || "";
  if (!/^https:\/\/[^/]*linkedin\.com\//.test(url) || !url.includes("#autolike")) return;
  // browser চালুর সময় onStartup tab তালিকা খালি করে, তাই একটু পরে যোগ
  setTimeout(() => {
    chrome.storage.local.get({ enabledTabs: [], launcherTabs: [], sites: {} }, (v) => {
      const set = new Set(v.enabledTabs); set.add(tabId);
      const lt = new Set(v.launcherTabs); lt.add(tabId);
      chrome.storage.local.set({
        enabledTabs: [...set], launcherTabs: [...lt],
        autoLike: true, autoScroll: true,
        sites: Object.assign({}, v.sites, { linkedin: true })
      });
    });
  }, 2000);
});

// tab বন্ধ হলে চালু-tab তালিকা থেকে বাদ
chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.local.get({ enabledTabs: [] }, (v) => {
    const list = (v.enabledTabs || []).filter((id) => id !== tabId);
    if (list.length !== v.enabledTabs.length) chrome.storage.local.set({ enabledTabs: list });
  });
});

// browser নতুন করে খুললে পুরনো tab id অর্থহীন, তাই খালি করা
chrome.runtime.onStartup.addListener(() => {
  chrome.storage.local.set({ enabledTabs: [], launcherTabs: [] });
});

function start() {
  if (timer) return;
  timer = setInterval(() => {
    for (const p of ports) {
      try {
        p.postMessage("tick");
      } catch (e) {
        ports.delete(p);
      }
    }
    if (!ports.size) stop();
    if (++ticks % 8 === 0) guardMinimized(); // প্রতি ২ সেকেন্ডে
  }, 250);
}

// =====================================================================
// minimize পাহারা: Chrome minimize করা window-এর page আঁকে না, তাই LinkedIn
// নতুন পোস্ট আনে না। চালু tab-এর window minimize হলে tab-টাকে screen-এর
// ডান-নিচের কোণে ছোট window-এ সরানো হয় (focus না নিয়ে), page চলতে থাকে।
// =====================================================================
function cornerBounds() {
  const s = screenBox || { w: 1366, h: 728, l: 0, t: 0 };
  const width = 460, height = Math.min(760, Math.max(500, s.h - 40));
  return {
    width, height,
    left: Math.max(s.l, s.l + s.w - width - 8),
    top: Math.max(s.t, s.t + s.h - height - 8)
  };
}

async function guardMinimized() {
  if (!minimizeGuard) return;
  const tabIds = new Set();
  for (const p of ports) {
    const id = p.sender && p.sender.tab && p.sender.tab.id;
    if (id != null) tabIds.add(id);
  }
  const { enabledTabs = [], launcherTabs = [] } =
    await chrome.storage.local.get({ enabledTabs: [], launcherTabs: [] });
  for (const tabId of tabIds) {
    if (!enabledTabs.includes(tabId)) continue;
    // launcher-এর Chrome minimize-এও page আঁকে, তাই সরানোর দরকার নেই
    if (launcherTabs.includes(tabId)) continue;
    if (Date.now() - (lastMoved.get(tabId) || 0) < 5000) continue;
    try {
      const tab = await chrome.tabs.get(tabId);
      const win = await chrome.windows.get(tab.windowId);
      if (win.state !== "minimized") continue;
      lastMoved.set(tabId, Date.now());
      const b = cornerBounds();
      const others = (await chrome.tabs.query({ windowId: tab.windowId })).length > 1;
      if (others) {
        // window-এ অন্য tab-ও আছে: শুধু এই tab নতুন ছোট window-এ, বাকিগুলো minimize-ই থাকে
        await chrome.windows.create({ tabId, type: "normal", focused: false, ...b });
      } else {
        await chrome.windows.update(tab.windowId, { state: "normal" });
        await chrome.windows.update(tab.windowId, { focused: false, ...b });
      }
    } catch (e) {
      /* tab/window বন্ধ হয়ে গেছে */
    }
  }
}

function stop() {
  clearInterval(timer);
  timer = null;
}

// v2.3.0: TikTok-এ ৮ সেকেন্ড দেখে সব ভিডিওতে like - পুরনো সেটিং একবার বদলানো
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get({ migrated_tt_230: false }, (v) => {
    if (v.migrated_tt_230) return;
    chrome.storage.local.set({
      ttWatchMin: 8, ttWatchMax: 8, ttLikeChance: 100, migrated_tt_230: true
    });
  });
});

// LinkedIn পোস্টের জন্য Gemini দিয়ে ছোট comment লেখা
async function geminiComment(postText) {
  const { geminiKey } = await chrome.storage.local.get({ geminiKey: "" });
  if (!geminiKey) throw new Error("Gemini API key দেওয়া নেই");
  const prompt =
    "You are a professional on LinkedIn. Write ONE short, natural, relevant comment (1-2 sentences, " +
    "max 30 words) on the post below. Be specific to the post content, sound human, no hashtags, " +
    "at most one emoji, no quotes around it. Reply in the same language as the post. " +
    "If the post is sad (death, layoff, illness) write a kind, supportive comment.\n\nPOST:\n" +
    String(postText).slice(0, 3000);
  let data = null, lastErr = "";
  // একটা model ব্যস্ত/না থাকলে পরেরটা
  for (const model of ["gemini-2.5-flash", "gemini-2.0-flash", "gemini-flash-latest"]) {
    const gen = { temperature: 0.9, maxOutputTokens: 300 };
    if (model.startsWith("gemini-2.5")) gen.thinkingConfig = { thinkingBudget: 0 };
    let res;
    try {
      res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: gen })
        }
      );
    } catch (e) {
      lastErr = "network: " + e.message;
      continue;
    }
    const d = await res.json().catch(() => ({}));
    if (res.ok) { data = d; break; }
    lastErr = (d.error && d.error.message) || "HTTP " + res.status;
    if (res.status === 400 || res.status === 401 || res.status === 403) break; // key ভুল: আর চেষ্টা নয়
  }
  if (!data) throw new Error(lastErr || "Gemini উত্তর দেয়নি");
  const parts = (((data.candidates || [])[0] || {}).content || {}).parts || [];
  const text = parts.map((p) => p.text || "").join("").trim().replace(/^["']|["']$/g, "");
  if (!text) throw new Error("Gemini খালি উত্তর দিয়েছে");
  return text;
}
