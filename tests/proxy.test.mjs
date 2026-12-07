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
