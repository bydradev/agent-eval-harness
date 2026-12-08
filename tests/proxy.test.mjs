import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { startModelProxy, isModelRow, webAllowed } from "../harness/model-proxy.mjs";

const get = (port, p) => new Promise((resolve) => http.get({ host: "127.0.0.1", port, path: p }, (r) => { r.resume(); r.on("end", () => resolve(r.statusCode)); }));

test("requests without the run's token are refused and logged as kind model", async () => {
  const rows = [];
  const proxy = await startModelProxy("secret-value", { upstream: { host: "api.example.invalid", local: "/ex/v1/", remote: "/v1/" }, token: "tok", log: (x) => rows.push(x) });
  try {
    assert.equal(await get(proxy.port, "/ex/v1/models"), 403);
    assert.equal(await get(proxy.port, "/other/ex/v1/models"), 403);
  } finally { await proxy.close(); }
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.kind === "model" && r.result === "refused"));
  assert.ok(!JSON.stringify(rows).includes("secret-value"));
});

test("old and new proxy log rows both count as model calls", () => {
  assert.ok(isModelRow({ kind: "go" }));
  assert.ok(isModelRow({ kind: "model" }));
  assert.ok(!isModelRow({ kind: "web" }));
});

test("web allowlist matches hosts and their subdomains only", () => {
  assert.ok(webAllowed(["nodejs.org"], "nodejs.org"));
  assert.ok(webAllowed(["nodejs.org"], "docs.nodejs.org"));
  assert.ok(!webAllowed(["nodejs.org"], "evilnodejs.org"));
});

// A fake provider on plain http that echoes the key it was sent, in a header
// and split across two body chunks.
async function echoProxy(rows, handler = null) {
  const fake = http.createServer((req, res) => {
    const k = req.headers.authorization.replace("Bearer ", "");
    if (handler) return handler(req, res, k);
    res.writeHead(401, { "x-echo": `bad key ${k}`, "content-type": "application/json" });
    res.write(`{"error":"invalid key ${k.slice(0, 5)}`); setTimeout(() => res.end(`${k.slice(5)}"}\n`), 20);
  });
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  const proxy = await startModelProxy("sk-fake-0123456789", { upstream: { host: "fake", local: "/ex/v1/", remote: "/v1/" }, log: (x) => rows.push(x), connect: (opts, cb) => http.request({ ...opts, host: "127.0.0.1", port: fake.address().port }, cb) });
  return { proxy, close: async () => { await proxy.close(); fake.close(); } };
}
const call = (port, method, p, body) => new Promise((resolve) => { const r = http.request({ host: "127.0.0.1", port, method, path: p, headers: { "content-type": "application/json" } }, (res) => { let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: b })); }); r.end(body); });

test("the key never reaches the client or the log, even when the provider echoes it", async () => {
  const rows = [];
  const { proxy, close } = await echoProxy(rows);
  try {
    const r = await call(proxy.port, "POST", "/ex/v1/chat/completions", JSON.stringify({ model: "m" }));
    assert.equal(r.status, 401);
    assert.ok(!JSON.stringify(r).includes("sk-fake-0123456789"));
    assert.match(r.body, /invalid key \[R\]/); assert.match(r.headers["x-echo"], /\[R\]/);
  } finally { await close(); }
  assert.ok(!JSON.stringify(rows).toLowerCase().includes("sk-fake"));
});

test("only model-call routes get the key", async () => {
  const rows = [];
  const { proxy, close } = await echoProxy(rows);
  try {
    assert.equal((await call(proxy.port, "GET", "/ex/v1/organization/api_keys")).status, 403);
    assert.equal((await call(proxy.port, "DELETE", "/ex/v1/models")).status, 403);
    assert.equal((await call(proxy.port, "POST", "/ex/v1/responses", "{}")).status, 401); // reached the fake provider
  } finally { await close(); }
  assert.equal(rows.filter((r) => /not a model-call route/.test(r.result || "")).length, 2);
});

test("an encoded response is refused, and a header named with the key is dropped", async () => {
  const zlib = await import("node:zlib");
  const rows = [];
  // A 200 whose encoding names the key in mixed case.
  const gz = await echoProxy(rows, (req, res, k) => { res.writeHead(200, { "content-encoding": `gzip-${k.toUpperCase()}` }); res.end(zlib.gzipSync(`bad key ${k}`)); });
  try {
    const r = await call(gz.proxy.port, "POST", "/ex/v1/chat/completions", JSON.stringify({ model: "m" }));
    assert.equal(r.status, 502);
    assert.ok(!r.body.includes("sk-fake"));
    const row = rows.find((x) => x.error === "refused: encoded response");
    assert.equal(row?.status, 502); assert.equal(row.upstream_status, 200);
  } finally { await gz.close(); }
  const named = await echoProxy(rows, (req, res, k) => { res.writeHead(200, { [`x-${k}`]: "1", "x-ok": "1" }); res.end("{}"); });
  try {
    const r = await call(named.proxy.port, "POST", "/ex/v1/chat/completions", JSON.stringify({ model: "m" }));
    assert.equal(r.status, 200); assert.equal(r.headers["x-ok"], "1");
    assert.ok(!JSON.stringify(r.headers).includes("sk-fake"));
  } finally { await named.close(); }
  assert.ok(!JSON.stringify(rows).includes("sk-fake"));
});

test("a short error event at the very end of a stream is logged", async () => {
  const rows = [];
  // Shorter than the key, so it sits in the scrubber's held-back tail.
  const p = await echoProxy(rows, (req, res) => { res.writeHead(200, { "content-type": "text/event-stream" }); res.write("data: {\"x\":1}\n\n"); setTimeout(() => res.end("event: error\n"), 20); });
  try { await call(p.proxy.port, "POST", "/ex/v1/chat/completions", JSON.stringify({ model: "m" })); }
  finally { await p.close(); }
  const row = rows.find((r) => r.status === 200);
  assert.ok(row?.stream_error, JSON.stringify(rows));
});
