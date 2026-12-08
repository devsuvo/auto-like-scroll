// Minimize / অন্য tab-এ থাকলে Chrome page আঁকা (rendering) বন্ধ করে দেয়:
// - document.hidden = true হয়, site নিজে feed/video থামিয়ে দেয়
// - requestAnimationFrame আর IntersectionObserver চলে না, তাই নতুন পোস্ট load হয় না
// এই script page-এর নিজের world-এ (MAIN) চলে। AutoLike এই tab-এ চালু থাকলে:
// - site-কে "visible" দেখায় (visibilitychange/blur আটকায়)
// - content.js-এর "autolike:tick" দিয়ে rAF আর IntersectionObserver হাতে চালায়
(() => {
  if (window.__autoLikeAwake) return;
  window.__autoLikeAwake = true;

  const KEY = "__autolike_awake";
  let on = false;
  try { on = sessionStorage.getItem(KEY) === "1"; } catch (e) { /* ignore */ }

  // ---- আসল visibility (নিজের ব্যবহারের জন্য) ----
  const D = Document.prototype;
  const hiddenDesc = Object.getOwnPropertyDescriptor(D, "hidden");
  const realHidden = () => hiddenDesc.get.call(document);

  // ---- site-কে visible দেখানো ----
  function fakeGetter(name, visibleValue) {
    const desc = Object.getOwnPropertyDescriptor(D, name);
    if (!desc || !desc.get) return;
    Object.defineProperty(D, name, {
      configurable: true, enumerable: desc.enumerable,
      get() { return on ? visibleValue : desc.get.call(this); }
    });
  }
  fakeGetter("hidden", false);
  fakeGetter("webkitHidden", false);
  fakeGetter("visibilityState", "visible");
  fakeGetter("webkitVisibilityState", "visible");

  const nativeHasFocus = D.hasFocus;
  D.hasFocus = function hasFocus() { return on || nativeHasFocus.call(this); };

  // browser-এর আসল (trusted) event আটকানো; আমাদের নিজের পাঠানোটা যেতে দেয়
  const block = (e) => { if (on && e.isTrusted) e.stopImmediatePropagation(); };
  window.addEventListener("visibilitychange", block, true);
  window.addEventListener("webkitvisibilitychange", block, true);
  window.addEventListener("blur", (e) => { if (e.target === window) block(e); }, true);

  // content.js চালু/বন্ধ জানায়
  document.addEventListener("autolike:state", (e) => {
    const v = e.detail === "1";
    if (v === on) return;
    on = v;
    // লুকানো অবস্থায় বদলালে site-কে নতুন অবস্থা জানানো
    if (realHidden()) document.dispatchEvent(new Event("visibilitychange"));
  });

  // ---- requestAnimationFrame: লুকানো অবস্থায় tick-এ চালানো ----
  const nativeRAF = window.requestAnimationFrame.bind(window);
  const nativeCAF = window.cancelAnimationFrame.bind(window);
  const pending = new Map(); // id -> { cb, nid }
  let nextId = 1e9; // browser-এর id-র সাথে যেন না মেলে

  window.requestAnimationFrame = function requestAnimationFrame(cb) {
    if (!on) return nativeRAF(cb);
    const id = ++nextId;
    // যেটা আগে আসে (আসল frame বা tick) সেটাতেই একবার চলে
    const nid = nativeRAF((ts) => { if (pending.delete(id)) cb(ts); });
    pending.set(id, { cb, nid });
    return id;
  };
  window.cancelAnimationFrame = function cancelAnimationFrame(id) {
    const p = pending.get(id);
    if (p) { pending.delete(id); nativeCAF(p.nid); return; }
    nativeCAF(id);
  };

  function flushRAF() {
    if (!pending.size) return;
    const list = Array.from(pending.values());
    pending.clear(); // callback-এর ভেতরের নতুন rAF পরের tick-এ
    const ts = performance.now();
    for (const p of list) {
      nativeCAF(p.nid);
      try { p.cb(ts); } catch (err) { setTimeout(() => { throw err; }); }
    }
  }

  // ---- IntersectionObserver: লুকানো অবস্থায় হাতে হিসাব ----
  const NativeIO = window.IntersectionObserver;
  const meta = new WeakMap(); // observer -> { cb, root, margin, thresholds, targets: Map(target -> key) }
  const live = new Set();

  const thresholdsOf = (t) => (Array.isArray(t) ? t : [t == null ? 0 : t]).map(Number).sort((a, b) => a - b);
  const keyOf = (m, isInt, ratio) => (isInt ? "1:" + m.thresholds.filter((x) => ratio >= x).length : "0");

  function parseMargin(s) {
    const p = String(s || "0px").trim().split(/\s+/);
    while (p.length < 4) p.push(p.length === 1 ? p[0] : p.length === 2 ? p[0] : p[1]);
    return p.slice(0, 4).map((v) => ({ v: parseFloat(v) || 0, pct: /%$/.test(v) }));
  }

  function rootRect(m) {
    let r;
    if (m.root && m.root.nodeType === 1) {
      const b = m.root.getBoundingClientRect();
      r = { top: b.top, left: b.left, bottom: b.bottom, right: b.right };
    } else {
      const de = document.documentElement;
      const w = innerWidth || de.clientWidth, h = innerHeight || de.clientHeight;
      r = { top: 0, left: 0, bottom: h, right: w };
    }
    const w = r.right - r.left, h = r.bottom - r.top;
    const [t, rt, b, l] = m.margin.map((x, i) => (x.pct ? (x.v / 100) * (i % 2 ? w : h) : x.v));
    return { top: r.top - t, left: r.left - l, bottom: r.bottom + b, right: r.right + rt };
  }

  function entryFor(target, m, root) {
    const b = target.getBoundingClientRect();
    const top = Math.max(b.top, root.top), left = Math.max(b.left, root.left);
    const bottom = Math.min(b.bottom, root.bottom), right = Math.min(b.right, root.right);
    const isInt = target.isConnected && bottom >= top && right >= left && (b.width > 0 || b.height > 0);
    const area = b.width * b.height;
    const iArea = isInt ? (right - left) * (bottom - top) : 0;
    const ratio = isInt ? (area > 0 ? Math.min(1, iArea / area) : 1) : 0;
    return {
      target, isIntersecting: isInt, intersectionRatio: ratio, isVisible: false,
      time: performance.now(), boundingClientRect: b,
      intersectionRect: isInt ? new DOMRectReadOnly(left, top, right - left, bottom - top) : new DOMRectReadOnly(),
      rootBounds: new DOMRectReadOnly(root.left, root.top, root.right - root.left, root.bottom - root.top)
    };
  }

  function checkIO() {
    for (const io of live) {
      const m = meta.get(io);
      if (!m || !m.targets.size) continue;
      const root = rootRect(m);
      const out = [];
      for (const [t, last] of m.targets) {
        const e = entryFor(t, m, root);
        const key = keyOf(m, e.isIntersecting, e.intersectionRatio);
        if (key === last) continue;
        m.targets.set(t, key);
        out.push(e);
      }
      if (out.length) {
        try { m.cb.call(io, out, io); } catch (err) { setTimeout(() => { throw err; }); }
      }
    }
  }

  if (NativeIO) {
    class IntersectionObserver extends NativeIO {
      constructor(cb, opts) {
        const o = opts || {};
        // আসল callback এলে আমাদের হিসাবও মিলিয়ে রাখা
        super((entries, obs) => {
          const m = meta.get(this);
          if (m) for (const en of entries) {
            if (m.targets.has(en.target)) m.targets.set(en.target, keyOf(m, en.isIntersecting, en.intersectionRatio));
          }
          return cb.call(obs, entries, obs);
        }, opts);
        meta.set(this, {
          cb, root: o.root || null, margin: parseMargin(o.rootMargin),
          thresholds: thresholdsOf(o.threshold), targets: new Map()
        });
      }
      observe(t) {
        super.observe(t);
        const m = meta.get(this);
        if (m && t && !m.targets.has(t)) { m.targets.set(t, undefined); live.add(this); }
      }
      unobserve(t) {
        super.unobserve(t);
        const m = meta.get(this);
        if (m) { m.targets.delete(t); if (!m.targets.size) live.delete(this); }
      }
      disconnect() {
        super.disconnect();
        const m = meta.get(this);
        if (m) m.targets.clear();
        live.delete(this);
      }
    }
    window.IntersectionObserver = IntersectionObserver;
  }

  // ---- setTimeout / setInterval / requestIdleCallback ----
  // লুকানো tab ৫ মিনিট পর Chrome page-এর timer মিনিটে একবারে নামিয়ে আনে
  // ("intensive throttling")। তখন LinkedIn নতুন পোস্ট/বাটন আঁকে না।
  // তাই চালু থাকলে প্রতিটা timer-এর সময় মনে রেখে tick-এ সময়মতো চালানো হয়।
  const nST = window.setTimeout.bind(window), nCT = window.clearTimeout.bind(window);
  const nSI = window.setInterval.bind(window), nCI = window.clearInterval.bind(window);
  const timers = new Map(); // native id -> { fn, args, ms, due, repeat }

  function runTimer(id, t) {
    try { t.fn.apply(window, t.args); } catch (err) { nST(() => { throw err; }, 0); }
  }

  window.setTimeout = function setTimeout(fn, ms, ...args) {
    if (!on || typeof fn !== "function") return nST(fn, ms, ...args);
    const delay = Math.max(0, Number(ms) || 0);
    const id = nST(() => { const t = timers.get(id); if (t) { timers.delete(id); runTimer(id, t); } }, delay);
    timers.set(id, { fn, args, ms: delay, due: Date.now() + delay, repeat: false });
    return id;
  };
  window.setInterval = function setInterval(fn, ms, ...args) {
    if (!on || typeof fn !== "function") return nSI(fn, ms, ...args);
    const delay = Math.max(10, Number(ms) || 0);
    const id = nSI(() => { const t = timers.get(id); if (t) { t.due = Date.now() + t.ms; runTimer(id, t); } }, delay);
    timers.set(id, { fn, args, ms: delay, due: Date.now() + delay, repeat: true });
    return id;
  };
  // ব্রাউজারে clearTimeout আর clearInterval একে অপরের id-ও মোছে
  window.clearTimeout = function clearTimeout(id) { timers.delete(id); nCT(id); nCI(id); };
  window.clearInterval = function clearInterval(id) { timers.delete(id); nCI(id); nCT(id); };

  if (window.requestIdleCallback) {
    const nRIC = window.requestIdleCallback.bind(window);
    const nCIC = window.cancelIdleCallback.bind(window);
    const idles = new Map();
    window.requestIdleCallback = function requestIdleCallback(cb, opts) {
      if (!on) return nRIC(cb, opts);
      const id = nRIC((dl) => { if (idles.delete(id)) cb(dl); }, opts);
      idles.set(id, cb);
      return id;
    };
    window.cancelIdleCallback = function cancelIdleCallback(id) { idles.delete(id); nCIC(id); };
    var flushIdle = () => {
      if (!idles.size) return;
      const list = Array.from(idles.entries());
      idles.clear();
      const end = performance.now() + 15;
      const dl = { didTimeout: false, timeRemaining: () => Math.max(0, end - performance.now()) };
      for (const [id, cb] of list) {
        nCIC(id);
        try { cb(dl); } catch (err) { nST(() => { throw err; }, 0); }
      }
    };
  }

  function flushTimers() {
    if (!timers.size) return;
    const now = Date.now();
    const due = [];
    for (const [id, t] of timers) if (t.due <= now) due.push([id, t]);
    due.sort((a, b) => a[1].due - b[1].due);
    for (const [id, t] of due) {
      if (timers.get(id) !== t) continue; // এর মধ্যে মোছা হয়েছে
      if (t.repeat) t.due = now + t.ms;
      else { timers.delete(id); nCT(id); }
      runTimer(id, t);
    }
  }

  // ---- content.js প্রতি tick-এ (প্রায় ২৫০ms) ডাকে ----
  let lastIO = 0;
  document.addEventListener("autolike:tick", () => {
    if (!on || !realHidden()) return; // দেখা গেলে browser নিজেই চালায়
    flushTimers();
    if (typeof flushIdle === "function") flushIdle();
    flushRAF();
    const now = Date.now();
    if (now - lastIO >= 500) { lastIO = now; checkIO(); }
  });
})();
