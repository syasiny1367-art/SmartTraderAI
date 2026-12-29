/**
 * Smart Trader AI — read-only TSETMC proxy for Render.
 * Node 22+, no third-party dependencies.
 */
const http = require("node:http");

const UPSTREAMS = ["https://cdn.tsetmc.com/api", "https://cdn10.tsetmc.com/api"];
const MAX_BYTES = 5_000_000;
const PORT = Number(process.env.PORT || 10000);
const ALLOWED_ORIGIN = process.env.ALLOWED_ORIGIN || "*";

function cors(origin) {
  const allow = ALLOWED_ORIGIN === "*" ? "*" : (origin === ALLOWED_ORIGIN ? origin : "null");
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Accept, Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}
function validPath(path) {
  if (typeof path !== "string" || !path.startsWith("/") || path.length > 4500) return false;
  let decoded;
  try { decoded = decodeURIComponent(path); } catch { return false; }
  if (!decoded.startsWith("/") || decoded.startsWith("//") || decoded.includes("//") ||
      decoded.includes("\\") || decoded.includes("#") ||
      decoded.split("/").some(part => part === "." || part === "..") ||
      /[\u0000-\u001f\u007f]/.test(decoded)) return false;
  if (!/^\/[\p{L}\p{N}_./?=&,\[\]-]+$/u.test(decoded)) return false;
  if (/(?:^|[?&])(?:url|host|proxy)=/i.test(decoded)) return false;
  return true;
}
const server = http.createServer(async (req, res) => {
  const headers = cors(req.headers.origin || "");
  const send = (status, body, type = "text/plain; charset=utf-8") => {
    res.writeHead(status, { ...headers, "Content-Type": type, "Cache-Control": "no-store" });
    res.end(body);
  };
  if (req.method === "OPTIONS") { res.writeHead(204, headers); return res.end(); }
  if (req.method !== "GET") return send(405, "Method not allowed");
  let url;
  try { url = new URL(req.url, "http://localhost"); } catch { return send(400, "Invalid URL"); }
  if (url.pathname === "/health") {
    return send(200, JSON.stringify({ service: "Smart Trader AI TSETMC proxy", status: "ready", upstreams: UPSTREAMS.length }), "application/json; charset=utf-8");
  }
  if (url.pathname === "/diagnostics") {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const path = "/Instrument/GetInstrumentSearch/" + encodeURIComponent("فولاد");
    const attempts = [];
    try {
      for (const base of UPSTREAMS) {
        try {
          const upstream = await fetch(base + path, {
            method: "GET", redirect: "error", signal: controller.signal,
            headers: { Accept: "application/json" }
          });
          const body = await upstream.text();
          let parsed = null;
          try { parsed = JSON.parse(body); } catch {}
          const valid = upstream.ok && parsed !== null && typeof parsed === "object";
          attempts.push({ host: new URL(base).hostname, httpStatus: upstream.status,
            contentType: upstream.headers.get("content-type") || "", json: parsed !== null,
            bytes: Buffer.byteLength(body), valid });
          if (valid) return send(200, JSON.stringify({
            service: "Smart Trader AI TSETMC proxy", status: "connected",
            upstream: new URL(base).hostname, testSymbol: "فولاد",
            responseBytes: Buffer.byteLength(body), attempts
          }), "application/json; charset=utf-8");
        } catch (error) {
          attempts.push({ host: new URL(base).hostname,
            error: error && error.name === "AbortError" ? "timeout" : "request_failed" });
          if (error && error.name === "AbortError") break;
        }
      }
      return send(502, JSON.stringify({ service: "Smart Trader AI TSETMC proxy",
        status: "upstream_unavailable", attempts }), "application/json; charset=utf-8");
    } finally { clearTimeout(timer); }
  }
  const path = url.searchParams.get("path") || "";
  if (!validPath(path)) return send(400, "Invalid TSETMC API path");
  const safePath = decodeURIComponent(path);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  let lastStatus = 502;
  try {
    for (const base of UPSTREAMS) {
      try {
        const upstream = await fetch(base + safePath, {
          method: "GET", redirect: "error", signal: controller.signal,
          headers: { Accept: "application/json" }
        });
        if (!upstream.ok) { lastStatus = upstream.status; continue; }
        const type = upstream.headers.get("content-type") || "";
        if (type && !/json/i.test(type)) return send(502, "Upstream did not return JSON");
        const declared = Number(upstream.headers.get("content-length") || 0);
        if (declared > MAX_BYTES) return send(502, "Upstream response too large");
        const bytes = Buffer.from(await upstream.arrayBuffer());
        if (bytes.length > MAX_BYTES) return send(502, "Upstream response too large");
        res.writeHead(200, { ...headers, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(bytes);
      } catch (error) {
        if (error && error.name === "AbortError") throw error;
      }
    }
    return send(502, "TSETMC upstream unavailable (last HTTP " + lastStatus + ")");
  } catch (error) {
    return send(error && error.name === "AbortError" ? 504 : 502,
      error && error.name === "AbortError" ? "Upstream timeout" : "Proxy request failed");
  } finally { clearTimeout(timer); }
});
server.listen(PORT, "0.0.0.0", () => console.log("Smart Trader AI proxy listening on " + PORT));
