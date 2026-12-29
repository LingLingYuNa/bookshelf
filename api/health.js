const { hasBlobConfig, isAuthRequired, sendJson } = require("./_lib");

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    return sendJson(res, 405, { ok: false, error: "Method Not Allowed" });
  }
  const blobConnected = hasBlobConfig();
  return sendJson(res, 200, {
    ok: true,
    mode: "vercel",
    storage: blobConnected ? "vercel-blob" : "default-readonly",
    blobConnected,
    writable: blobConnected,
    authRequired: isAuthRequired(),
    oidcDetected: Boolean(process.env.BLOB_STORE_ID),
    tokenDetected: Boolean(process.env.BLOB_READ_WRITE_TOKEN)
  });
};
