const { isAuthRequired, verifyPassword, readJsonBody, sendJson } = require("./_lib");

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    return sendJson(res, 405, { ok: false, error: "Method Not Allowed" });
  }
  if (!isAuthRequired()) {
    return sendJson(res, 200, { ok: true, authRequired: false });
  }
  try {
    const body = await readJsonBody(req, 16 * 1024);
    const valid = verifyPassword(body && body.password);
    if (!valid) {
      return sendJson(res, 401, { ok: false, error: "管理員密碼不正確" });
    }
    return sendJson(res, 200, { ok: true, authRequired: true });
  } catch (err) {
    return sendJson(res, err.statusCode || 400, { ok: false, error: err.message || "驗證失敗" });
  }
};
