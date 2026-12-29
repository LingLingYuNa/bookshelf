const { resolveBlobAuth, isAuthRequired, sendJson } = require("./_lib");

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    return sendJson(res, 405, { ok: false, error: "Method Not Allowed" });
  }
  const blobAuth = resolveBlobAuth();
  const blobConnected = blobAuth.connected;
  return sendJson(res, 200, {
    ok: true,
    mode: "vercel",
    storage: blobConnected ? "vercel-blob" : "default-readonly",
    blobConnected,
    blobAuthMode: blobAuth.mode,
    blobEnvKey: blobAuth.envKey,
    writable: blobConnected,
    authRequired: isAuthRequired()
  });
};
