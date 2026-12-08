// The run's only way out of the sandbox, on 127.0.0.1:
// - Model API: requests under the provider's local path are forwarded to its
//   upstream host (eval.config.json "providers": local /x/v1/* to
//   https://<host>/<remote>*) with the API key put in, so the run never holds
//   the key. Logged as kind "model" (runs before the move logged "go").
// - Web: an HTTP(S) forward proxy (HTTPS_PROXY) that lets through only the
//   allowlisted hosts. Every attempt, allowed or not, is logged.
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { Transform } from "node:stream";

// Model-call routes the key is put on, as "METHOD path" after the provider's
// local prefix (eval.config.json providers.<name>.routes overrides them).
// Anything else under the prefix (account or key-management endpoints a
// provider may serve) is refused.
export const MODEL_ROUTES = ["POST chat/completions", "POST responses", "POST messages", "POST completions", "GET models"];
// Removes the key from a byte stream, including a key split across chunks:
// the last key.length - 1 bytes are held back until more data or the end.
export function redactor(key, mark = "[R]") {
  if (!key) return new Transform({ transform(c, _e, cb) { cb(null, c); } });
  const k = Buffer.from(key), m = Buffer.from(mark);
  let held = Buffer.alloc(0);
  const scrub = (b) => { const out = []; let i; while ((i = b.indexOf(k)) !== -1) { out.push(b.subarray(0, i), m); b = b.subarray(i + k.length); } out.push(b); return Buffer.concat(out); };
  return new Transform({
    transform(c, _e, cb) { const b = scrub(Buffer.concat([held, c])); const keep = Math.min(k.length - 1, b.length); held = b.subarray(b.length - keep); cb(null, b.subarray(0, b.length - keep)); },
    flush(cb) { cb(null, scrub(held)); },
  });
}

// Hop-by-hop and proxy headers are never forwarded.
const HOP = ["connection", "keep-alive", "proxy-connection", "proxy-authorization", "proxy-authenticate", "te", "trailer", "transfer-encoding", "upgrade"];
const clean = (h) => Object.fromEntries(Object.entries(h).filter(([k]) => !HOP.includes(k.toLowerCase())));
export const webAllowed = (hosts, host) => hosts.some((h) => host === h || host.endsWith(`.${h}`));
// A model-API row of the proxy log, in either the current or the old wording.
export const isModelRow = (r) => r.kind === "model" || r.kind === "go";

// model: the only model the run may call (so a shell command can't use the
// key-holding proxy to ask another model for help).
// upstream: { host, local, remote }: requests whose path starts with `local`
// go to https://host with `local` replaced by `remote`.
// token: when set, model API paths must start with /<token> (stripped before
// forwarding), so only the run that was given the URL can use this proxy.
// routes: see MODEL_ROUTES; port: where to listen (0: any free port);
// connect: test hook for the upstream connection (default: https on 443).
export function startModelProxy(key, { model = null, upstream, webHosts = [], token = null, log: rawLog = () => {}, routes = MODEL_ROUTES, port = 0, connect = (opts, cb) => https.request({ ...opts, port: 443 }, cb) } = {}) {
  if (!upstream) throw new Error("startModelProxy: no upstream");
  // Nothing logged ever holds the key, whatever an upstream sends back.
  const hide = (v) => (typeof v === "string" && key ? v.split(key).join("[R]") : v);
  const log = (row) => rawLog(Object.fromEntries(Object.entries(row).map(([k, v]) => [k, hide(v)])));
  const server = http.createServer((req, res) => {
    req.on("error", () => {}); res.on("error", () => {});
    // Forward-proxy request for plain http://host/...
    if (/^https?:\/\//.test(req.url)) {
      let u;
      try { u = new URL(req.url); } catch { res.writeHead(400).end(); return; }
      const ok = u.protocol === "http:" && webAllowed(webHosts, u.hostname);
      log({ kind: "web", method: req.method, host: u.hostname, allowed: ok });
      if (!ok) { res.writeHead(403).end(`blocked by the eval's network policy: ${u.hostname}\n`); return; }
      const up = http.request({ host: u.hostname, port: u.port || 80, method: req.method, path: u.pathname + u.search, headers: { ...clean(req.headers), host: u.host } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
      up.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
      req.pipe(up);
      return;
    }
    // Model API.
    const prefix = token ? `/${token}` : "";
    if (!req.url.startsWith(prefix + upstream.local)) { log({ kind: "model", url: req.url, result: "refused" }); res.writeHead(403).end("refused by eval proxy\n"); return; }
    const url = req.url.slice(prefix.length), started = new Date().toISOString();
    const route = `${req.method} ${url.slice(upstream.local.length).split("?")[0].replace(/\/+$/, "")}`;
    if (!routes.includes(route)) { log({ kind: "model", url, method: req.method, result: "refused: not a model-call route" }); res.writeHead(403).end("refused by eval proxy\n"); return; }
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
    const body = Buffer.concat(chunks);
    let asked = null;
    try { asked = JSON.parse(body.toString("utf8")).model ?? null; } catch {}
    if (model && req.method === "POST" && asked !== model) { log({ kind: "model", url, model: asked, result: "refused: not the run's model" }); res.writeHead(403).end("refused by eval proxy\n"); return; }
    const headers = { ...clean(req.headers), host: upstream.host, "content-length": String(body.length) };
    delete headers["x-api-key"]; delete headers.authorization; delete headers.connection;
    headers.authorization = `Bearer ${key}`;
    if (req.headers["x-api-key"] !== undefined) headers["x-api-key"] = key;
    // Uncompressed, so the key can be found and removed from the response.
    headers["accept-encoding"] = "identity";
    const up = connect({ host: upstream.host, method: req.method, path: upstream.remote + url.slice(upstream.local.length), headers }, (u) => {
      // An encoded body can't be searched for the key: refused, never passed on
      // (the request asked for "identity").
      const enc = String(u.headers["content-encoding"] || "identity").toLowerCase();
      if (enc !== "identity") {
        u.resume();
        // A fixed reason (the encoding is the provider's text); the status is
        // what the client got.
        log({ kind: "model", url, method: req.method, status: 502, upstream_status: u.statusCode, started, error: "refused: encoded response" });
        if (!res.headersSent) res.writeHead(502); res.end("eval proxy: provider sent an encoded response\n"); return;
      }
      // The key removed from header names, values and the body; the length may
      // change with it.
      const outHeaders = Object.fromEntries(Object.entries(u.headers).filter(([k]) => k !== "content-length" && !(key && k.includes(key.toLowerCase()))).map(([k, v]) => [k, Array.isArray(v) ? v.map(hide) : hide(v)]));
      res.writeHead(u.statusCode, outHeaders);
      const body = u.pipe(redactor(key));
      // Logged when the response ends: a stream can fail after a 200 (an
      // error event in the stream, or the connection dropping).
      let tail = "", streamError = null, done = false;
      body.on("data", (c) => {
        const text = tail + c.toString("utf8");
        if (!streamError) { const m = /"type"\s*:\s*"(response\.failed|error)"[^\n]{0,300}|^data:\s*\{\s*"error"[^\n]{0,300}|^event:\s*error[^\n]*\n[^\n]{0,300}/m.exec(text); if (m) streamError = m[0].slice(0, 300); }
        tail = text.slice(-400);
      });
      // ended: false = the upstream dropped the stream; client_closed = the
      // client (OpenCode) hung up first, e.g. cancelling a call at exit.
      const finish = (extra) => { if (done) return; done = true; log({ kind: "model", url, method: req.method, status: u.statusCode, started, ...extra, ...(streamError ? { stream_error: streamError } : {}) }); };
      // On the scrubbed stream's end: its last bytes (held back while looking
      // for a split key) may hold a final error event.
      body.on("end", () => finish({ ended: true }));
      // An upstream that drops mid-stream: end the client's response too, so
      // OpenCode sees the failure at once instead of waiting on a dead stream.
      u.on("aborted", () => { finish({ ended: false }); res.destroy(); }); u.on("error", () => { finish({ ended: false }); res.destroy(); });
      res.on("close", () => finish(u.complete ? { ended: true } : { client_closed: true }));
      body.pipe(res);
    });
    up.on("error", (e) => { log({ kind: "model", url, started, error: e.message }); if (!res.headersSent) res.writeHead(502); res.end(); });
    up.end(body);
    });
  });
  // HTTPS through the proxy: CONNECT host:443, allowlisted hosts only.
  const tunnels = new Set();
  server.on("connect", (req, sock, head) => {
    tunnels.add(sock); sock.on("close", () => tunnels.delete(sock));
    sock.on("error", () => {});
    const [host, port = "443"] = req.url.split(":");
    const ok = port === "443" && webAllowed(webHosts, host);
    log({ kind: "web", method: "CONNECT", host, allowed: ok });
    if (!ok) { sock.end(`HTTP/1.1 403 Forbidden\r\n\r\nblocked by the eval's network policy: ${host}\n`); return; }
    const up = net.connect(443, host, () => { sock.write("HTTP/1.1 200 Connection Established\r\n\r\n"); up.write(head); up.pipe(sock); sock.pipe(up); });
    up.on("error", () => sock.destroy()); sock.on("error", () => up.destroy());
    sock.on("close", () => up.destroy());
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ port: server.address().port, close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); for (const t of tunnels) t.destroy(); }) })));
}
