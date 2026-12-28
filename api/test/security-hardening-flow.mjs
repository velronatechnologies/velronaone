import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { spawn } from "node:child_process";
import { scrubSentryEvent } from "../dist/sentry-scrub.js";
import { Client } from "pg";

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

  const syntheticSensitive = {
    user: { email: "customer@example.test" }, request: { url: "/invoices/private-id", data: { amount: 1234 } },
    breadcrumbs: [{ message: "private breadcrumb" }], extra: { token: "never-send" }, contexts: { custom: { customer: "private" } },
    tags: { customer: "private" }, message: "SQL detail with customer email", logentry: { message: "sensitive provider response", params: ["private"] },
    exception: { values: [{ value: "SQL: customer@example.test" }] },
  };
  const scrubbed = scrubSentryEvent(syntheticSensitive);
  assert.equal(scrubbed.user, undefined);
  assert.equal(scrubbed.request, undefined);
  assert.deepEqual(scrubbed.breadcrumbs, []);
  assert.equal(scrubbed.extra, undefined);
  assert.deepEqual(scrubbed.contexts, {});
  assert.deepEqual(scrubbed.tags, {});
  assert.equal(scrubbed.message, "Unhandled API error");
  assert.equal(scrubbed.logentry.message, "Unhandled API error");
  assert.equal(scrubbed.exception.values[0].value, "Unhandled API error");

  const email = `lockout-${randomBytes(5).toString("hex")}@example.test`;
  const registered = await fetch(`${base}/auth/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ organizationName: "Lockout TEST", email, password: "valid-test-password-123", gstNotRegistered: true, countryCode: "IN", addressLine1: "1 Test Road", city: "Chennai", state: "Tamil Nadu", postalCode: "600001" }) });
  assert.equal(registered.status, 201, "isolated test user registration succeeds");
  const registeredData = await registered.json();
  const db = new Client({ connectionString: databaseUrl });
  await db.connect();
  try {
    const stored = await db.query("SELECT password_hash FROM core.users WHERE email=$1", [email]);
    assert.match(stored.rows[0].password_hash, /^[a-f0-9]{32}:[a-f0-9]{128}$/i, "password is stored as 64-byte scrypt output with a random 16-byte salt");
    assert.equal(stored.rows[0].password_hash.includes("valid-test-password-123"), false, "plaintext password is not stored");
  } finally {
    await db.end();
  }
  const jwtPayload = JSON.parse(Buffer.from(registeredData.token.split(".")[1], "base64url").toString("utf8"));
  assert.equal(jwtPayload.exp - jwtPayload.iat, 12 * 60 * 60, "access JWT expires in 12 hours");
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const failed = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "wrong-test-password" }) });
    assert.equal(failed.status, 401, "failed credentials use the generic unauthorized response until the lock threshold");
  }
  const locked = await fetch(`${base}/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email, password: "valid-test-password-123" }) });
  assert.equal(locked.status, 429, "five failed attempts trigger a one-minute credential lockout even with the correct password");

  let apiLimitedStatus = 0;
  for (let attempt = 0; attempt < 601; attempt += 1) {
    const apiResponse = await fetch(`${base}/auth/me`, { headers: { authorization: `Bearer ${registeredData.token}` } });
    apiLimitedStatus = apiResponse.status;
  }
  assert.equal(apiLimitedStatus, 429, "the 601st authenticated API request in one minute is throttled per user/workspace");

  process.stdout.write("PASS security hardening: DB-backed health/security headers; billing and general API rate limits; login failure lockout/backoff; Sentry PII scrub assertions.\n");
} finally {
  server.kill("SIGTERM");
  await new Promise(resolve => server.once("exit", resolve));
}
