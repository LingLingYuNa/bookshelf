/**
 * Working Volumes — Shared Data Layer (shared/book-store.js)
 *
 * Automatically switches between:
 *  1. Vercel Serverless + Vercel Blob (cloud real-time sync)
 *  2. Local Node.js dev server (scripts/local-server.js)
 *  3. Browser IndexedDB + offline fallback (static / file:// mode)
 *
 * Includes:
 *  - Promise.all parallel health + book boot loader
 *  - 0ms anti-FOUC localStorage theme cache
 *  - Browser Canvas WebP auto-compression (4 presets + GIF/SVG skip + anti-bloat guard)
 *  - Pre-publish automatic DataURL -> /api/upload migration with progress callback
 */
(function (global) {
  "use strict";

  const DB_NAME = "working-volumes-store";
  const DB_VERSION = 1;
  const STORE_NAME = "collections";
  const RECORD_KEY = "current";
  const THEME_CACHE_KEY = "wv-boot-theme-v1";
  const COMPRESSION_PREF_KEY = "wv-compression-preset";
  const ADMIN_PASS_SESSION_KEY = "wv-admin-password";

  const COMPRESSION_PRESETS = {
    standard: {
      label: "標準畫質",
      quality: 0.86,
      maxEdge: { cover: 1400, back: 1400, page: 1600, spread: 2400, bg: 2000, wood: 1600, default: 1600 }
    },
    high: {
      label: "高畫質",
      quality: 0.93,
      maxEdge: { cover: 2000, back: 2000, page: 2200, spread: 3200, bg: 2600, wood: 2000, default: 2200 }
    },
    light: {
      label: "極致輕量",
      quality: 0.74,
      maxEdge: { cover: 1000, back: 1000, page: 1200, spread: 1800, bg: 1440, wood: 1200, default: 1200 }
    },
    off: {
      label: "關閉壓縮",
      quality: 1,
      maxEdge: { cover: 0, back: 0, page: 0, spread: 0, bg: 0, wood: 0, default: 0 }
    }
  };

  const DEFAULT_SITE = {
    title: "Working Volumes — Seven Tools for Making",
    brandTitle: "Working Volumes",
    brandSubtitle: "Seven field guides for making",
    editionLabel: "Edition 02 · 2026",
    showPaletteLabel: true,
    browseHint: "Wheel · arrows · select",
    fallbackTitle: "Seven tools for making.",
    fallbackNote: "All bindings, motifs, descriptions, geometry, and cover artworks are original to this conceptual study.",
    fallbackDisclaimer: "Product names are used editorially and remain the property of their respective owners."
  };

  const DEFAULT_ENVIRONMENT = {
    bgMode: "book-theme",
    bgImage: "",
    bgFit: "cover",
    bgBlur: 0,
    bgBrightness: 100,
    bgSolidColor: "#171a24",
    bgGradientFrom: "#171a24",
    bgGradientTo: "#2e3c5c",
    bgGradientAngle: 145,
    overlayColor: "#0c101a",
    overlayOpacity: 20,
    textTone: "auto",
    woodPreset: "walnut",
    customWoodImage: "",
    showDust: true,
    showAudioControls: true
  };

  const DEFAULT_PALETTE = {
    paper: "#171a24",
    paperDeep: "#10131b",
    paperPale: "#f1eadf",
    ink: "#f4eee6",
    inkSoft: "#b9b4ae",
    wall: "#171a24",
    shelf: "#3a2118",
    shelfDark: "#1c0e0a",
    light: "#f4d7b9",
    fill: "#9fb3c9"
  };

  let cachedHealth = null;

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function toRoman(num) {
    const table = [
      [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"],
      [100, "C"], [90, "XC"], [50, "L"], [40, "XL"],
      [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]
    ];
    let n = Math.max(1, Math.min(3999, Math.floor(Number(num) || 1)));
    let out = "";
    for (const [val, sym] of table) {
      while (n >= val) {
        out += sym;
        n -= val;
      }
    }
    return out;
  }

  function slugify(str, fallback = "volume") {
    const clean = String(str || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    return clean || `${fallback}-${Math.random().toString(36).slice(2, 6)}`;
  }

  function normalizePage(page) {
    const p = page && typeof page === "object" ? page : {};
    return {
      mode: ["auto", "custom-text", "image"].includes(p.mode) ? p.mode : "auto",
      eyebrow: typeof p.eyebrow === "string" ? p.eyebrow : "",
      title: typeof p.title === "string" ? p.title : "",
      body: typeof p.body === "string" ? p.body : "",
      image: typeof p.image === "string" ? p.image : "",
      imageFit: p.imageFit === "contain" ? "contain" : "cover",
      caption: typeof p.caption === "string" ? p.caption : ""
    };
  }

  function normalizeSpread(spread) {
    const s = spread && typeof spread === "object" ? spread : {};
    return {
      mode: s.mode === "spread-image" ? "spread-image" : "single",
      spreadImage: typeof s.spreadImage === "string" ? s.spreadImage : "",
      imageFit: s.imageFit === "contain" ? "contain" : "cover",
      leftImage: typeof s.leftImage === "string" ? s.leftImage : "",
      leftFit: s.leftFit === "contain" ? "contain" : "cover"
    };
  }

  function normalizeBook(book, index) {
    const b = book && typeof book === "object" ? book : {};
    const palette = Object.assign({}, DEFAULT_PALETTE, b.palette && typeof b.palette === "object" ? b.palette : {});
    const chapters = Array.isArray(b.chapters) && b.chapters.length
      ? [
          String(b.chapters[0] || "Chapter One"),
          String(b.chapters[1] || "Chapter Two"),
          String(b.chapters[2] || "Chapter Three")
        ]
      : ["Opening", "Process", "Proof"];
    const rawPages = Array.isArray(b.pages) ? b.pages : [];
    const pages = Array.from({ length: 9 }, (_, idx) => normalizePage(rawPages[idx]));
    const rawSpreads = Array.isArray(b.spreads) ? b.spreads : [];
    const spreads = Array.from({ length: 5 }, (_, idx) => normalizeSpread(rawSpreads[idx]));

    return {
      id: typeof b.id === "string" && b.id.trim() ? b.id.trim() : slugify(b.title, `vol-${index + 1}`),
      title: typeof b.title === "string" && b.title.trim() ? b.title : `Volume ${index + 1}`,
      roman: typeof b.roman === "string" && b.roman.trim() ? b.roman : toRoman(index + 1),
      discipline: typeof b.discipline === "string" ? b.discipline : "Field guide",
      note: typeof b.note === "string" ? b.note : "",
      deck: typeof b.deck === "string" ? b.deck : "",
      binding: typeof b.binding === "string" ? b.binding : "Cloth binding · foil stamp",
      format: typeof b.format === "string" ? b.format : "148 × 216 mm · studio edition",
      theme: typeof b.theme === "string" ? b.theme : "",
      motif: typeof b.motif === "string" ? b.motif : "Geometric mark",
      motifKey: ["brackets", "paths", "caret", "orbits", "modules", "frames", "compass"].includes(b.motifKey)
        ? b.motifKey
        : "brackets",
      paletteLabel: typeof b.paletteLabel === "string" ? b.paletteLabel : "Custom palette",
      color: typeof b.color === "string" && /^#[0-9a-fA-F]{6}$/.test(b.color) ? b.color : "#182a43",
      foil: typeof b.foil === "string" && /^#[0-9a-fA-F]{6}$/.test(b.foil) ? b.foil : "#c87046",
      coverImage: typeof b.coverImage === "string" ? b.coverImage : "",
      backCoverImage: typeof b.backCoverImage === "string" ? b.backCoverImage : "",
      showFrontFoil: b.showFrontFoil !== false,
      palette,
      width: Math.min(1.28, Math.max(0.78, Number(b.width) || 1.02)),
      height: Math.min(1.85, Math.max(1.25, Number(b.height) || 1.56)),
      depth: Math.min(0.42, Math.max(0.16, Number(b.depth) || 0.26)),
      chapters,
      seed: Number.isFinite(Number(b.seed)) ? Number(b.seed) : (index + 1) * 11,
      pages,
      spreads
    };
  }

  function normalizeCollection(raw) {
    const src = raw && typeof raw === "object" ? raw : {};
    const fallback = getEmbeddedDefault();
    const site = Object.assign({}, DEFAULT_SITE, fallback.site || {}, src.site && typeof src.site === "object" ? src.site : {});
    const environment = Object.assign(
      {},
      DEFAULT_ENVIRONMENT,
      fallback.environment || {},
      src.environment && typeof src.environment === "object" ? src.environment : {}
    );
    environment.bgBlur = Math.min(20, Math.max(0, Number(environment.bgBlur) || 0));
    environment.bgBrightness = Math.min(130, Math.max(40, Number(environment.bgBrightness) || 100));
    environment.bgGradientAngle = Math.min(360, Math.max(0, Number(environment.bgGradientAngle) || 145));
    environment.overlayOpacity = Math.min(70, Math.max(0, Number(environment.overlayOpacity) || 0));

    const sourceBooks = Array.isArray(src.books) && src.books.length > 0
      ? src.books
      : (Array.isArray(fallback.books) ? fallback.books : []);

    return {
      schemaVersion: 2,
      updatedAt: typeof src.updatedAt === "string" ? src.updatedAt : new Date().toISOString(),
      site,
      environment,
      books: sourceBooks.map((b, i) => normalizeBook(b, i))
    };
  }

  function getEmbeddedDefault() {
    if (global.__WORKING_VOLUMES_DEFAULT__) {
      return deepClone(global.__WORKING_VOLUMES_DEFAULT__);
    }
    return {
      schemaVersion: 2,
      updatedAt: "2026-12-29T00:00:00.000Z",
      site: deepClone(DEFAULT_SITE),
      environment: deepClone(DEFAULT_ENVIRONMENT),
      books: []
    };
  }

  async function fetchStaticDefault() {
    if (global.__WORKING_VOLUMES_DEFAULT__) {
      return normalizeCollection(global.__WORKING_VOLUMES_DEFAULT__);
    }
    try {
      const res = await fetch("./data/default-book.json", { cache: "no-store" });
      if (res.ok) {
        const json = await res.json();
        global.__WORKING_VOLUMES_DEFAULT__ = json;
        return normalizeCollection(json);
      }
    } catch (_) {
      // ignore in file:// mode
    }
    return normalizeCollection(getEmbeddedDefault());
  }

  // --- Boot Theme Pre-paint Cache (0ms Anti-FOUC) ---
  function computeBootTheme(collection, preferredBookIndex = 0) {
    const env = collection.environment || DEFAULT_ENVIRONMENT;
    const book = (collection.books && collection.books[preferredBookIndex]) || (collection.books && collection.books[0]);
    const pal = (book && book.palette) || DEFAULT_PALETTE;
    let bg = pal.paper || "#171a24";
    let ink = pal.ink || "#f4eee6";

    if (env.bgMode === "solid" && env.bgSolidColor) {
      bg = env.bgSolidColor;
    } else if (env.bgMode === "gradient" && env.bgGradientFrom) {
      bg = env.bgGradientFrom;
    } else if (env.bgMode === "image" && env.overlayColor) {
      bg = env.overlayColor;
    }

    if (env.textTone === "light") ink = "#f6f1ea";
    else if (env.textTone === "dark") ink = "#1e1a16";

    return {
      bg,
      ink,
      paperDeep: pal.paperDeep || "#10131b",
      accent: (book && book.foil) || "#c87046",
      bgMode: env.bgMode || "book-theme"
    };
  }

  function saveBootThemeCache(collection, preferredBookIndex = 0) {
    try {
      const theme = computeBootTheme(collection, preferredBookIndex);
      localStorage.setItem(THEME_CACHE_KEY, JSON.stringify(theme));
    } catch (_) {
      // private browsing safe
    }
  }

  // --- IndexedDB Offline Storage ---
  function openIdb() {
    return new Promise((resolve, reject) => {
      if (!global.indexedDB) {
        reject(new Error("IndexedDB unavailable"));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGet() {
    try {
      const db = await openIdb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch (_) {
      return null;
    }
  }

  async function idbSet(data) {
    const db = await openIdb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(data, RECORD_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function idbDelete() {
    try {
      const db = await openIdb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(RECORD_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (_) {
      // ignore
    }
  }

  // --- Admin Password Session Helpers ---
  function getAdminPassword() {
    try {
      return sessionStorage.getItem(ADMIN_PASS_SESSION_KEY) || "";
    } catch (_) {
      return "";
    }
  }

  function setAdminPassword(pwd) {
    try {
      if (pwd) sessionStorage.setItem(ADMIN_PASS_SESSION_KEY, pwd);
      else sessionStorage.removeItem(ADMIN_PASS_SESSION_KEY);
    } catch (_) {
      // ignore
    }
  }

  function buildAuthHeaders(extra = {}) {
    const headers = Object.assign({}, extra);
    const pwd = getAdminPassword();
    if (pwd) headers["X-Admin-Password"] = pwd;
    return headers;
  }

  // --- API & Environment Detection ---
  function isHttpOrigin() {
    return /^https?:$/.test(global.location?.protocol || "");
  }

  async function checkHealth(force = false) {
    if (cachedHealth && !force) return cachedHealth;
    if (!isHttpOrigin()) {
      cachedHealth = {
        ok: true,
        mode: "offline",
        storage: "indexeddb",
        writable: true,
        authRequired: false,
        blobConnected: false
      };
      return cachedHealth;
    }
    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      cachedHealth = Object.assign({ ok: true }, json);
      return cachedHealth;
    } catch (_) {
      cachedHealth = {
        ok: true,
        mode: "offline",
        storage: "indexeddb",
        writable: true,
        authRequired: false,
        blobConnected: false
      };
      return cachedHealth;
    }
  }

  async function verifyAdminPassword(password) {
    const res = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password })
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok && json.ok) {
      setAdminPassword(password);
      return { ok: true };
    }
    return { ok: false, error: json.error || "密碼錯誤" };
  }

  // Parallel boot loader: fetches /api/health and /api/book simultaneously via Promise.all
  async function loadBookParallel() {
    if (!isHttpOrigin()) {
      const health = await checkHealth(true);
      const local = await idbGet();
      const data = local ? normalizeCollection(local) : await fetchStaticDefault();
      saveBootThemeCache(data);
      return { health, data, source: local ? "indexeddb" : "default" };
    }

    const healthPromise = fetch("/api/health", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);

    const bookPromise = fetch("/api/book", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);

    const [rawHealth, rawBook] = await Promise.all([healthPromise, bookPromise]);

    const health = rawHealth && rawHealth.ok
      ? rawHealth
      : {
          ok: true,
          mode: "offline",
          storage: "indexeddb",
          writable: true,
          authRequired: false,
          blobConnected: false
        };
    cachedHealth = health;

    if (rawBook && (Array.isArray(rawBook.books) || rawBook.data)) {
      const payload = rawBook.data || rawBook;
      const data = normalizeCollection(payload);
      saveBootThemeCache(data);
      return { health, data, source: health.storage || "api" };
    }

    const local = await idbGet();
    const data = local ? normalizeCollection(local) : await fetchStaticDefault();
    saveBootThemeCache(data);
    return { health, data, source: local ? "indexeddb" : "default" };
  }

  async function fetchMeta() {
    if (!isHttpOrigin()) return null;
    try {
      const res = await fetch("/api/book?meta=1", { cache: "no-store" });
      if (!res.ok) return null;
      return await res.json();
    } catch (_) {
      return null;
    }
  }

  // --- Image Compression Engine (Canvas -> WebP) ---
  function getCompressionPresetKey() {
    try {
      const key = localStorage.getItem(COMPRESSION_PREF_KEY);
      if (key && COMPRESSION_PRESETS[key]) return key;
    } catch (_) {
      // ignore
    }
    return "standard";
  }

  function setCompressionPresetKey(key) {
    if (!COMPRESSION_PRESETS[key]) return;
    try {
      localStorage.setItem(COMPRESSION_PREF_KEY, key);
    } catch (_) {
      // ignore
    }
  }

  function readFileAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error || new Error("讀取檔案失敗"));
      reader.readAsDataURL(file);
    });
  }

  function estimateDataUrlBytes(dataUrl) {
    const idx = dataUrl.indexOf(",");
    if (idx === -1) return dataUrl.length;
    const base64 = dataUrl.slice(idx + 1);
    return Math.floor((base64.length * 3) / 4);
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes || 0))} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function loadImageElement(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("圖片解碼失敗"));
      img.src = src;
    });
  }

  async function compressImageFile(file, kind = "default", presetOverride = null) {
    const presetKey = presetOverride || getCompressionPresetKey();
    const preset = COMPRESSION_PRESETS[presetKey] || COMPRESSION_PRESETS.standard;
    const origDataUrl = await readFileAsDataURL(file);
    const origBytes = file.size || estimateDataUrlBytes(origDataUrl);
    const mime = (file.type || "").toLowerCase();

    // Skip GIF & SVG or when compression is turned off
    if (presetKey === "off" || mime.includes("gif") || mime.includes("svg")) {
      return {
        dataUrl: origDataUrl,
        mime: mime || "image/png",
        origBytes,
        finalBytes: origBytes,
        compressed: false,
        savedPercent: 0
      };
    }

    try {
      const img = await loadImageElement(origDataUrl);
      const maxEdge = preset.maxEdge[kind] || preset.maxEdge.default || 1600;
      let targetW = img.naturalWidth || img.width;
      let targetH = img.naturalHeight || img.height;

      if (maxEdge > 0 && Math.max(targetW, targetH) > maxEdge) {
        const ratio = maxEdge / Math.max(targetW, targetH);
        targetW = Math.max(1, Math.round(targetW * ratio));
        targetH = Math.max(1, Math.round(targetH * ratio));
      }

      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, targetW, targetH);

      let outDataUrl = canvas.toDataURL("image/webp", preset.quality);
      let outMime = "image/webp";
      if (!outDataUrl.startsWith("data:image/webp")) {
        outDataUrl = canvas.toDataURL("image/jpeg", preset.quality);
        outMime = "image/jpeg";
      }

      const finalBytes = estimateDataUrlBytes(outDataUrl);
      // Anti-bloat guard: never return a larger file than original
      if (finalBytes >= origBytes && targetW === img.naturalWidth && targetH === img.naturalHeight) {
        return {
          dataUrl: origDataUrl,
          mime: mime || "image/png",
          origBytes,
          finalBytes: origBytes,
          compressed: false,
          savedPercent: 0
        };
      }

      const savedPercent = origBytes > 0 ? Math.max(0, Math.round((1 - finalBytes / origBytes) * 100)) : 0;
      return {
        dataUrl: outDataUrl,
        mime: outMime,
        origBytes,
        finalBytes,
        compressed: true,
        savedPercent
      };
    } catch (_) {
      return {
        dataUrl: origDataUrl,
        mime: mime || "image/png",
        origBytes,
        finalBytes: origBytes,
        compressed: false,
        savedPercent: 0
      };
    }
  }

  async function uploadDataUrl(dataUrl, filename = "image.webp") {
    const health = await checkHealth();
    if (health.mode === "offline" || !health.writable) {
      return { url: dataUrl, uploaded: false };
    }
    const res = await fetch("/api/upload", {
      method: "POST",
      headers: buildAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ dataUrl, filename })
    });
    const json = await res.json().catch(() => ({}));
    if (res.status === 401) {
      const err = new Error(json.error || "管理員密碼驗證失敗，請重新登入");
      err.code = "UNAUTHORIZED";
      throw err;
    }
    if (!res.ok || !json.url) {
      throw new Error(json.error || `圖片上傳失敗 (HTTP ${res.status})`);
    }
    return { url: json.url, uploaded: true };
  }

  async function processAndUploadImage(file, kind = "default") {
    const result = await compressImageFile(file, kind);
    const ext = result.mime.includes("webp")
      ? "webp"
      : result.mime.includes("png")
        ? "png"
        : result.mime.includes("gif")
          ? "gif"
          : result.mime.includes("svg")
            ? "svg"
            : "jpg";
    const baseName = slugify((file.name || kind).replace(/\.[^.]+$/, ""), kind);
    const uploaded = await uploadDataUrl(result.dataUrl, `${baseName}.${ext}`);
    return Object.assign({}, result, {
      url: uploaded.url,
      uploadedToServer: uploaded.uploaded
    });
  }

  // Scan every possible image field in the collection for leftover data:image/... strings
  function collectEmbeddedDataUrls(collection) {
    const targets = [];
    const env = collection.environment || {};
    if (typeof env.bgImage === "string" && env.bgImage.startsWith("data:image/")) {
      targets.push({
        label: "背景圖片",
        filename: "env-bg.webp",
        get: () => collection.environment.bgImage,
        set: (url) => { collection.environment.bgImage = url; }
      });
    }
    if (typeof env.customWoodImage === "string" && env.customWoodImage.startsWith("data:image/")) {
      targets.push({
        label: "自訂木紋",
        filename: "env-wood.webp",
        get: () => collection.environment.customWoodImage,
        set: (url) => { collection.environment.customWoodImage = url; }
      });
    }
    (collection.books || []).forEach((book, bi) => {
      if (typeof book.coverImage === "string" && book.coverImage.startsWith("data:image/")) {
        targets.push({
          label: `${book.title} 封面`,
          filename: `${slugify(book.id, `vol-${bi + 1}`)}-cover.webp`,
          get: () => book.coverImage,
          set: (url) => { book.coverImage = url; }
        });
      }
      if (typeof book.backCoverImage === "string" && book.backCoverImage.startsWith("data:image/")) {
        targets.push({
          label: `${book.title} 封底`,
          filename: `${slugify(book.id, `vol-${bi + 1}`)}-back.webp`,
          get: () => book.backCoverImage,
          set: (url) => { book.backCoverImage = url; }
        });
      }
      (book.pages || []).forEach((page, pi) => {
        if (typeof page.image === "string" && page.image.startsWith("data:image/")) {
          targets.push({
            label: `${book.title} 第 ${pi + 1} 頁`,
            filename: `${slugify(book.id, `vol-${bi + 1}`)}-p${pi + 1}.webp`,
            get: () => page.image,
            set: (url) => { page.image = url; }
          });
        }
      });
      (book.spreads || []).forEach((sp, si) => {
        if (typeof sp.spreadImage === "string" && sp.spreadImage.startsWith("data:image/")) {
          targets.push({
            label: `${book.title} 跨頁 ${si + 1}`,
            filename: `${slugify(book.id, `vol-${bi + 1}`)}-spread-${si + 1}.webp`,
            get: () => sp.spreadImage,
            set: (url) => { sp.spreadImage = url; }
          });
        }
        if (typeof sp.leftImage === "string" && sp.leftImage.startsWith("data:image/")) {
          targets.push({
            label: `${book.title} 跨頁 ${si + 1} 左頁`,
            filename: `${slugify(book.id, `vol-${bi + 1}`)}-spread-${si + 1}-left.webp`,
            get: () => sp.leftImage,
            set: (url) => { sp.leftImage = url; }
          });
        }
      });
    });
    return targets;
  }

  async function saveBook(collection, { onProgress } = {}) {
    const normalized = normalizeCollection(deepClone(collection));
    normalized.updatedAt = new Date().toISOString();

    const health = await checkHealth();
    if (health.mode === "offline") {
      await idbSet(normalized);
      saveBootThemeCache(normalized);
      return { ok: true, data: normalized, storage: "indexeddb" };
    }

    if (!health.writable) {
      throw new Error("目前為唯讀模式（尚未連結 Vercel Blob 儲存空間）");
    }

    // Pre-publish automatic migration of any leftover DataURLs to avoid 4.5MB limit
    const pendingUploads = collectEmbeddedDataUrls(normalized);
    if (pendingUploads.length > 0) {
      for (let i = 0; i < pendingUploads.length; i += 1) {
        const item = pendingUploads[i];
        if (typeof onProgress === "function") {
          onProgress({ current: i + 1, total: pendingUploads.length, label: item.label });
        }
        const res = await uploadDataUrl(item.get(), item.filename);
        item.set(res.url);
      }
    }

    const res = await fetch("/api/book", {
      method: "PUT",
      headers: buildAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(normalized)
    });
    const json = await res.json().catch(() => ({}));
    if (res.status === 401) {
      const err = new Error(json.error || "管理員密碼驗證失敗，請重新登入");
      err.code = "UNAUTHORIZED";
      throw err;
    }
    if (!res.ok) {
      throw new Error(json.error || `發佈失敗 (HTTP ${res.status})`);
    }
    const saved = normalizeCollection(json.data || normalized);
    saveBootThemeCache(saved);
    return { ok: true, data: saved, storage: json.storage || health.storage };
  }

  async function resetBook() {
    const health = await checkHealth();
    if (health.mode === "offline") {
      await idbDelete();
      const def = await fetchStaticDefault();
      saveBootThemeCache(def);
      return { ok: true, data: def, storage: "indexeddb" };
    }
    const res = await fetch("/api/reset", {
      method: "POST",
      headers: buildAuthHeaders({ "Content-Type": "application/json" })
    });
    const json = await res.json().catch(() => ({}));
    if (res.status === 401) {
      const err = new Error(json.error || "管理員密碼驗證失敗，請重新登入");
      err.code = "UNAUTHORIZED";
      throw err;
    }
    if (!res.ok) {
      throw new Error(json.error || `還原失敗 (HTTP ${res.status})`);
    }
    const resetData = normalizeCollection(json.data || (await fetchStaticDefault()));
    saveBootThemeCache(resetData);
    return { ok: true, data: resetData, storage: json.storage || health.storage };
  }

  // Palette helper: derive harmonious room palette from a book's primary cover color + foil
  function derivePaletteFromColor(coverHex, foilHex) {
    const hex = /^#[0-9a-fA-F]{6}$/.test(coverHex) ? coverHex : "#182a43";
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const clamp255 = (v) => Math.max(0, Math.min(255, Math.round(v)));
    const toHex = (rr, gg, bb) =>
      "#" + [rr, gg, bb].map((c) => clamp255(c).toString(16).padStart(2, "0")).join("");
    const mix = (rr, gg, bb, tr, tg, tb, t) =>
      toHex(rr + (tr - rr) * t, gg + (tg - gg) * t, bb + (tb - bb) * t);

    const isLight = luma > 0.56;
    const paper = isLight ? mix(r, g, b, 240, 236, 224, 0.14) : mix(r, g, b, 14, 16, 22, 0.28);
    const paperDeep = mix(r, g, b, 8, 10, 14, isLight ? 0.24 : 0.52);
    const paperPale = mix(r, g, b, 248, 243, 234, 0.82);
    const ink = isLight ? "#171916" : "#f4eee6";
    const inkSoft = isLight ? mix(r, g, b, 24, 24, 20, 0.62) : mix(r, g, b, 235, 228, 218, 0.65);
    const fill = mix(r, g, b, 218, 224, 232, 0.48);

    return {
      paper,
      paperDeep,
      paperPale,
      ink,
      inkSoft,
      wall: paper,
      shelf: "#3b2218",
      shelfDark: "#1c0e09",
      light: isLight ? "#fff5d8" : "#f4d7b9",
      fill
    };
  }

  global.WorkingVolumesStore = {
    COMPRESSION_PRESETS,
    DEFAULT_SITE,
    DEFAULT_ENVIRONMENT,
    DEFAULT_PALETTE,
    THEME_CACHE_KEY,
    deepClone,
    toRoman,
    slugify,
    formatBytes,
    normalizeBook,
    normalizePage,
    normalizeSpread,
    normalizeCollection,
    derivePaletteFromColor,
    computeBootTheme,
    saveBootThemeCache,
    checkHealth,
    verifyAdminPassword,
    getAdminPassword,
    setAdminPassword,
    loadBookParallel,
    fetchMeta,
    getCompressionPresetKey,
    setCompressionPresetKey,
    compressImageFile,
    uploadDataUrl,
    processAndUploadImage,
    saveBook,
    resetBook,
    fetchStaticDefault
  };
})(window);
