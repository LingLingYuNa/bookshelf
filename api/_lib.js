const crypto = require("crypto");
// Static require so Vercel bundles default-book.json without needing vercel.json includeFiles
const DEFAULT_BOOK = require("../data/default-book.json");

const BOOK_PREFIX = "working-volumes/book-";
const UPLOAD_PREFIX = "working-volumes/uploads/";

function resolveBlobAuth() {
  if (process.env.BLOB_STORE_ID) {
    return {
      connected: true,
      mode: "oidc",
      envKey: "BLOB_STORE_ID",
      storeId: process.env.BLOB_STORE_ID,
      token: undefined
    };
  }
  if (process.env.BLOB_READ_WRITE_TOKEN) {
    return {
      connected: true,
      mode: "token",
      envKey: "BLOB_READ_WRITE_TOKEN",
      storeId: undefined,
      token: process.env.BLOB_READ_WRITE_TOKEN
    };
  }
  // Support Custom Environment Variable Prefixes created in Vercel Storage (e.g. BOOKSHELF_STORE_ID)
  for (const [key, val] of Object.entries(process.env)) {
    if (!val) continue;
    if (key.endsWith("_STORE_ID") && (key.includes("BLOB") || /^store_/i.test(val))) {
      return { connected: true, mode: "oidc", envKey: key, storeId: val, token: undefined };
    }
  }
  for (const [key, val] of Object.entries(process.env)) {
    if (!val) continue;
    if (key.endsWith("_READ_WRITE_TOKEN") && (key.includes("BLOB") || /^vercel_blob_rw_/i.test(val))) {
      return { connected: true, mode: "token", envKey: key, storeId: undefined, token: val };
    }
  }
  return { connected: false, mode: null, envKey: null, storeId: undefined, token: undefined };
}

function getBlobSdkAuthOptions() {
  const auth = resolveBlobAuth();
  if (auth.storeId) return { storeId: auth.storeId };
  if (auth.token) return { token: auth.token };
  return {};
}

function hasBlobConfig() {
  return resolveBlobAuth().connected;
}

function isAuthRequired() {
  return Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.length > 0);
}

function timingSafeEqualString(a, b) {
  const hashA = crypto.createHash("sha256").update(String(a || ""), "utf8").digest();
  const hashB = crypto.createHash("sha256").update(String(b || ""), "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function verifyPassword(input) {
  if (!isAuthRequired()) return true;
  if (typeof input !== "string" || !input.length) return false;
  return timingSafeEqualString(input, process.env.ADMIN_PASSWORD);
}

function verifyRequestAuth(req) {
  if (!isAuthRequired()) return true;
  const headerPass = req.headers["x-admin-password"];
  return verifyPassword(Array.isArray(headerPass) ? headerPass[0] : headerPass);
}

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req, maxBytes = 4.4 * 1024 * 1024) {
  if (req.body && typeof req.body === "object") {
    return req.body;
  }
  if (typeof req.body === "string" && req.body.length > 0) {
    return JSON.parse(req.body);
  }
  return await new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        const err = new Error("Payload Too Large");
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

async function getBlobSdk() {
  // Dynamic import avoids ERR_REQUIRE_ESM on @vercel/blob v1/v2 in CommonJS functions
  return await import("@vercel/blob");
}

function getDefaultBookClone() {
  return JSON.parse(JSON.stringify(DEFAULT_BOOK));
}

async function listBookBlobs() {
  const { list } = await getBlobSdk();
  const { blobs } = await list({ prefix: BOOK_PREFIX, ...getBlobSdkAuthOptions() });
  // Sort newest first by pathname / uploadedAt
  return (blobs || []).sort((a, b) => {
    const ta = new Date(a.uploadedAt || 0).getTime();
    const tb = new Date(b.uploadedAt || 0).getTime();
    if (tb !== ta) return tb - ta;
    return String(b.pathname || "").localeCompare(String(a.pathname || ""));
  });
}

async function readLatestBookFromBlob() {
  if (!hasBlobConfig()) {
    return { data: getDefaultBookClone(), storage: "default-readonly", updatedAt: DEFAULT_BOOK.updatedAt };
  }
  const blobs = await listBookBlobs();
  if (!blobs.length) {
    return { data: getDefaultBookClone(), storage: "vercel-blob", updatedAt: DEFAULT_BOOK.updatedAt };
  }
  const latest = blobs[0];
  const res = await fetch(`${latest.url}?t=${Date.now()}`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`讀取 Blob 失敗 (HTTP ${res.status})`);
  }
  const data = await res.json();
  return {
    data,
    storage: "vercel-blob",
    updatedAt: data.updatedAt || latest.uploadedAt || new Date().toISOString()
  };
}

async function readBookMetaFromBlob() {
  if (!hasBlobConfig()) {
    return { updatedAt: DEFAULT_BOOK.updatedAt, storage: "default-readonly" };
  }
  const blobs = await listBookBlobs();
  if (!blobs.length) {
    return { updatedAt: DEFAULT_BOOK.updatedAt, storage: "vercel-blob" };
  }
  const latest = blobs[0];
  // Extract timestamp from pathname book-<ts>.json if present for zero-fetch lightweight polling
  const m = String(latest.pathname || "").match(/book-(\d+)\.json$/);
  const updatedAt = m
    ? new Date(Number(m[1])).toISOString()
    : (latest.uploadedAt ? new Date(latest.uploadedAt).toISOString() : DEFAULT_BOOK.updatedAt);
  return { updatedAt, storage: "vercel-blob" };
}

async function writeBookToBlob(payload) {
  if (!hasBlobConfig()) {
    const err = new Error("尚未連結 Vercel Blob 儲存空間（請於 Vercel Storage 建立 Public Blob 並連結專案）");
    err.statusCode = 503;
    throw err;
  }
  const { put, del } = await getBlobSdk();
  const authOpts = getBlobSdkAuthOptions();
  const nowMs = Date.now();
  const data = Object.assign({}, payload, {
    schemaVersion: 2,
    updatedAt: new Date(nowMs).toISOString()
  });
  const pathname = `${BOOK_PREFIX}${nowMs}.json`;
  await put(pathname, JSON.stringify(data), {
    access: "public",
    contentType: "application/json; charset=utf-8",
    addRandomSuffix: false,
    ...authOpts
  });

  // Clean up previous book JSON blobs to prevent stale reads and save storage
  try {
    const blobs = await listBookBlobs();
    const staleUrls = blobs.filter((b) => b.pathname !== pathname).map((b) => b.url);
    if (staleUrls.length > 0) {
      await del(staleUrls, authOpts);
    }
  } catch (_) {
    // Non-fatal cleanup error
  }

  return { data, storage: "vercel-blob" };
}

function parseImageDataUrl(dataUrl) {
  const m = String(dataUrl || "").match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!m) return null;
  const contentType = m[1].toLowerCase();
  const buffer = Buffer.from(m[2].replace(/\s+/g, ""), "base64");
  const extMap = {
    "image/webp": "webp",
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/gif": "gif",
    "image/svg+xml": "svg",
    "image/avif": "avif"
  };
  return {
    contentType,
    ext: extMap[contentType] || "bin",
    buffer
  };
}

async function uploadImageToBlob(dataUrl, filename = "asset") {
  if (!hasBlobConfig()) {
    const err = new Error("尚未連結 Vercel Blob 儲存空間");
    err.statusCode = 503;
    throw err;
  }
  const parsed = parseImageDataUrl(dataUrl);
  if (!parsed) {
    const err = new Error("無效的圖片格式（僅支援 image/* DataURL）");
    err.statusCode = 400;
    throw err;
  }
  const { put } = await getBlobSdk();
  const safeBase = String(filename || "image")
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "image";
  const uniqueName = `${UPLOAD_PREFIX}${Date.now()}-${crypto.randomBytes(4).toString("hex")}-${safeBase}.${parsed.ext}`;
  const blob = await put(uniqueName, parsed.buffer, {
    access: "public",
    contentType: parsed.contentType,
    addRandomSuffix: false,
    ...getBlobSdkAuthOptions()
  });
  return {
    url: blob.url,
    size: parsed.buffer.length,
    contentType: parsed.contentType
  };
}

module.exports = {
  DEFAULT_BOOK,
  resolveBlobAuth,
  hasBlobConfig,
  isAuthRequired,
  verifyPassword,
  verifyRequestAuth,
  sendJson,
  readJsonBody,
  getDefaultBookClone,
  readLatestBookFromBlob,
  readBookMetaFromBlob,
  writeBookToBlob,
  parseImageDataUrl,
  uploadImageToBlob
};
