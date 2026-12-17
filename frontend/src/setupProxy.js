// Dev server only: forward /api to the local backend so the session cookie
// (Secure, Path=/api, same-origin only) works on http://localhost:3000.
// Used when REACT_APP_BACKEND_URL is empty; override the target with BACKEND_PROXY_TARGET.
const { createProxyMiddleware } = require("http-proxy-middleware");

module.exports = function (app) {
  if (process.env.REACT_APP_BACKEND_URL) return;
  app.use(
    "/api",
    createProxyMiddleware({
      target: process.env.BACKEND_PROXY_TARGET || "http://127.0.0.1:8001",
      changeOrigin: false,
      ws: true,
    })
  );
};
