#!/usr/bin/env node
/**
 * Zero-dependency native Node.js local development server for Working Volumes.
 * Supports:
 *  - Clean URLs (/ -> index.html, /admin -> admin.html)
 *  - Full /api/* parity with Vercel Serverless Functions (health, auth, book, upload, reset)
 *  - Local persistence in data/book-data.json and uploads/
 *  - Optional ADMIN_PASSWORD protection when set in environment variables
 */
const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.resolve(__dirname, "..");
const DEFAULT_BOOK_PATH = path.join(ROOT, "data", "default-book.json");
const DATA_PATH = path.join(ROOT, "data", "book-data.json");
const UPLOADS_DIR = path.join(ROOT, "uploads");
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".woff2": "font/woff2"
};

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });

function isAuthRequired() {
  return Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.length > 0);
}

function verifyPassword(input) {
  if (!isAuthRequired()) return true;
  if (typeof input !== "string" || !input.length) return false;
  const hashA = crypto.createHash("sha256").update(input, "utf8").digest();
  const hashB = crypto.createHash("sha256").update(process.env.ADMIN_PASSWORD, "utf8").digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function verifyRequestAuth(req) {
  if (!isAuthRequired()) return true;
  const headerPass = req.headers["x-admin-password"];
  return verifyPassword(Array.isArray(headerPass) ? headerPass[0] : headerPass);
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0"
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req, maxBytes = 20 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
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

function readDefaultBook() {
  return JSON.parse(fs.readFileSync(DEFAULT_BOOK_PATH, "utf8"));
}

function readCurrentBook() {
  if (fs.existsSync(DATA_PATH)) {
    try {
      return JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));
    } catch (_) {
      // fall through to default
    }
  }
  const def = readDefaultBook();
  fs.writeFileSync(DATA_PATH, JSON.stringify(def, null, 2), "utf8");
  return def;
}

function writeCurrentBook(payload) {
  const next = Object.assign({}, payload, {
    schemaVersion: 2,
    updatedAt: new Date().toISOString()
  });
  fs.writeFileSync(DATA_PATH, JSON.stringify(next, null, 2), "utf8");
  return next;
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
  return { contentType, ext: extMap[contentType] || "bin", buffer };
}

async function handleApi(req, res, urlObj) {
  const pathname = urlObj.pathname;

  if (pathname === "/api/health" && req.method === "GET") {
    return sendJson(res, 200, {
      ok: true,
      mode: "local",
      storage: "local-server",
      blobConnected: false,
      writable: true,
      authRequired: isAuthRequired()
    });
  }

  if (pathname === "/api/auth" && req.method === "POST") {
    if (!isAuthRequired()) {
      return sendJson(res, 200, { ok: true, authRequired: false });
    }
    try {
      const body = await readJsonBody(req, 16 * 1024);
      if (!verifyPassword(body && body.password)) {
        return sendJson(res, 401, { ok: false, error: "管理員密碼不正確" });
      }
      return sendJson(res, 200, { ok: true, authRequired: true });
    } catch (err) {
      return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
    }
  }

  if (pathname === "/api/book") {
    if (req.method === "GET") {
      const data = readCurrentBook();
      if (urlObj.searchParams.get("meta") === "1") {
        return sendJson(res, 200, {
          ok: true,
          updatedAt: data.updatedAt || new Date().toISOString(),
          storage: "local-server"
        });
      }
      return sendJson(res, 200, {
        ok: true,
        data,
        updatedAt: data.updatedAt || new Date().toISOString(),
        storage: "local-server"
      });
    }
    if (req.method === "PUT") {
      if (!verifyRequestAuth(req)) {
        return sendJson(res, 401, { ok: false, error: "未授權：請先輸入正確的管理員密碼" });
      }
      try {
        const body = await readJsonBody(req);
        if (!body || !Array.isArray(body.books) || body.books.length === 0) {
          return sendJson(res, 400, { ok: false, error: "書本資料格式不正確（至少需要 1 冊書籍）" });
        }
        const saved = writeCurrentBook(body);
        return sendJson(res, 200, { ok: true, data: saved, storage: "local-server" });
      } catch (err) {
        return sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
      }
    }
    return sendJson(res, 405, { ok: false, error: "Method Not Allowed" });
  }

  if (pathname === "/api/upload" && req.method === "POST") {
    if (!verifyRequestAuth(req)) {
      return sendJson(res, 401, { ok: false, error: "未授權：請先輸入正確的管理員密碼" });
    }
    try {
      const body = await readJsonBody(req);
      const parsed = parseImageDataUrl(body && body.dataUrl);
      if (!parsed) {
        return sendJson(res, 400, { ok: false, error: "無效的圖片格式" });
      }
      const safeBase = String((body && body.filename) || "image")
        .replace(/\.[^.]+$/, "")
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48) || "image";
      const fileName = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}-${safeBase}.${parsed.ext}`;
      fs.writeFileSync(path.join(UPLOADS_DIR, fileName), parsed.buffer);
      return sendJson(res, 200, {
        ok: true,
        url: `/uploads/${fileName}`,
        size: parsed.buffer.length,
        contentType: parsed.contentType
      });
    } catch (err) {
      return sendJson(res, err.statusCode || 500, { ok: false, error: err.message });
    }
  }

  if (pathname === "/api/reset" && req.method === "POST") {
    if (!verifyRequestAuth(req)) {
      return sendJson(res, 401, { ok: false, error: "未授權：請先輸入正確的管理員密碼" });
    }
    try {
      const saved = writeCurrentBook(readDefaultBook());
      return sendJson(res, 200, { ok: true, data: saved, storage: "local-server" });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  return sendJson(res, 404, { ok: false, error: "API route not found" });
}

function serveStatic(req, res, urlObj) {
  let reqPath = decodeURIComponent(urlObj.pathname);
  if (reqPath === "/" || reqPath === "") reqPath = "/index.html";
  else if (reqPath === "/admin" || reqPath === "/admin/") reqPath = "/admin.html";

  const resolved = path.resolve(ROOT, "." + reqPath);
  if (!resolved.startsWith(ROOT)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  let targetPath = resolved;
  if (!fs.existsSync(targetPath) && !path.extname(targetPath) && fs.existsSync(targetPath + ".html")) {
    targetPath = targetPath + ".html";
  }

  if (!fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
    return;
  }

  const ext = path.extname(targetPath).toLowerCase();
  const mime = MIME_TYPES[ext] || "application/octet-stream";
  const stat = fs.statSync(targetPath);

  // Support Range requests for audio/media streaming
  const range = req.headers.range;
  if (range) {
    const parts = range.replace(/bytes=/, "").split("-");
    const start = parseInt(parts[0], 10);
    const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
    if (Number.isFinite(start) && Number.isFinite(end) && start <= end && end < stat.size) {
      res.writeHead(206, {
        "Content-Range": `bytes ${start}-${end}/${stat.size}`,
        "Accept-Ranges": "bytes",
        "Content-Length": end - start + 1,
        "Content-Type": mime
      });
      fs.createReadStream(targetPath, { start, end }).pipe(res);
      return;
    }
  }

  res.writeHead(200, {
    "Content-Type": mime,
    "Content-Length": stat.size,
    "Accept-Ranges": "bytes",
    "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=3600"
  });
  fs.createReadStream(targetPath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (urlObj.pathname.startsWith("/api/")) {
      await handleApi(req, res, urlObj);
    } else {
      serveStatic(req, res, urlObj);
    }
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err.message || "Internal Server Error" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`\n  Working Volumes local server running:`);
  console.log(`  • 前台展示：http://localhost:${PORT}/`);
  console.log(`  • 後臺編輯：http://localhost:${PORT}/admin`);
  console.log(`  • 密碼保護：${isAuthRequired() ? "已啟用 (ADMIN_PASSWORD)" : "未啟用（本機免密碼）"}\n`);
});
