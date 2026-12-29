const {
  verifyRequestAuth,
  readJsonBody,
  sendJson,
  readLatestBookFromBlob,
  readBookMetaFromBlob,
  writeBookToBlob
} = require("./_lib");

module.exports = async function handler(req, res) {
  try {
    if (req.method === "GET") {
      const urlObj = new URL(req.url, "http://localhost");
      if (urlObj.searchParams.get("meta") === "1") {
        const meta = await readBookMetaFromBlob();
        return sendJson(res, 200, { ok: true, ...meta });
      }
      const result = await readLatestBookFromBlob();
      return sendJson(res, 200, { ok: true, ...result });
    }

    if (req.method === "PUT") {
      if (!verifyRequestAuth(req)) {
        return sendJson(res, 401, { ok: false, error: "未授權：請先輸入正確的管理員密碼" });
      }
      const body = await readJsonBody(req);
      if (!body || !Array.isArray(body.books) || body.books.length === 0) {
        return sendJson(res, 400, { ok: false, error: "書本資料格式不正確（至少需要 1 冊書籍）" });
      }
      const saved = await writeBookToBlob(body);
      return sendJson(res, 200, { ok: true, ...saved });
    }

    return sendJson(res, 405, { ok: false, error: "Method Not Allowed" });
  } catch (err) {
    return sendJson(res, err.statusCode || 500, {
      ok: false,
      error: err.message || "伺服器發生未預期錯誤"
    });
  }
};
