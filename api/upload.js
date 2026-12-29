const {
  verifyRequestAuth,
  readJsonBody,
  sendJson,
  uploadImageToBlob
} = require("./_lib");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return sendJson(res, 405, { ok: false, error: "Method Not Allowed" });
  }
  if (!verifyRequestAuth(req)) {
    return sendJson(res, 401, { ok: false, error: "未授權：請先輸入正確的管理員密碼" });
  }
  try {
    const body = await readJsonBody(req);
    const result = await uploadImageToBlob(body && body.dataUrl, body && body.filename);
    return sendJson(res, 200, { ok: true, ...result });
  } catch (err) {
    return sendJson(res, err.statusCode || 500, {
      ok: false,
      error: err.message || "圖片上傳失敗"
    });
  }
};
