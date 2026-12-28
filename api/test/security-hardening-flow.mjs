import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { spawn } from "node:child_process";

const databaseUrl = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
if (!databaseUrl || !/(127\.0\.0\.1|localhost)/.test(databaseUrl)) throw new Error("Security hardening test requires a disposable localhost TEST_DATABASE_URL or DATABASE_URL.");
const portServer = createServer();
await new Promise(resolve => portServer.listen(0, "127.0.0.1", resolve));
const port = portServer.address().port;
await new Promise(resolve => portServer.close(resolve));
const server = spawn("node", ["-r", "ts-node/register/transpile-only", "src/main.ts"], { cwd: new URL("..", import.meta.url), stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, DATABASE_URL: databaseUrl, JWT_SECRET: randomBytes(48).toString("base64url"), HOST: "127.0.0.1", PORT: String(port), NODE_ENV: "test" } });
const base = `http://127.0.0.1:${port}`;
try {
  let ready = false;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    try { if ((await fetch(`${base}/health`)).ok) { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert.equal(ready, true, "isolated API starts and database health check passes");
  const health = await fetch(`${base}/health`);
  assert.equal(health.headers.get("x-content-type-options"), "nosniff");
  assert.equal(health.headers.get("x-frame-options"), "DENY");
  assert.equal(health.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const response = await fetch(`${base}/billing/verify`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    assert.equal(response.status, 401, `attempt ${attempt + 1} reaches auth before the rate threshold`);
  }
  const limited = await fetch(`${base}/billing/verify`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.equal(limited.status, 429);
  const responseBody = await limited.json();
  assert.equal(responseBody.message, "Too many attempts. Please wait and try again.");
  process.stdout.write("PASS security hardening: DB-backed health responds 200 with security headers; billing verify returns 401 then rate-limits the 31st request with 429.\n");
} finally {
  server.kill("SIGTERM");
  await new Promise(resolve => server.once("exit", resolve));
}
