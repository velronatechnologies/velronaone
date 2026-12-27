import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";

const chromium = process.env.CHROMIUM_BIN || "/usr/bin/chromium";
async function freePort() {
  const server = createServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}
const port = await freePort();
const debugPort = await freePort();
const profile = await mkdtemp(path.join(tmpdir(), "velrona-checkout-browser-"));
const origin = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
  cwd: new URL("..", import.meta.url),
  env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
  stdio: "ignore",
});
let browser;
let socket;

try {
  let ready = false;
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      const response = await fetch(`${origin}/checkout?plan=starter&cycle=annual`);
      if (response.ok) { ready = true; break; }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert.ok(ready, "Next production server did not start");

  browser = spawn(chromium, [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
    "--no-first-run", "--no-default-browser-check", `--user-data-dir=${profile}`,
    `--remote-debugging-port=${debugPort}`, "--remote-debugging-address=127.0.0.1", "--remote-allow-origins=*", "about:blank",
  ], { stdio: "ignore" });
  let page;
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      const tabs = await response.json();
      page = tabs.find(tab => tab.type === "page");
      if (page?.webSocketDebuggerUrl) break;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert.ok(page?.webSocketDebuggerUrl, "Chromium DevTools page did not start");
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.addEventListener("open", resolve, { once: true }); socket.addEventListener("error", reject, { once: true }); });
  let commandId = 0;
  const pending = new Map();
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (!message.id) return;
    const waiter = pending.get(message.id);
    if (!waiter) return;
    pending.delete(message.id);
    if (message.error) waiter.reject(new Error(message.error.message));
    else waiter.resolve(message.result);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++commandId;
    pending.set(id, { resolve, reject });
    socket.send(JSON.stringify({ id, method, params }));
  });
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Page.navigate", { url: `${origin}/checkout?plan=starter&cycle=annual` });

  let selected;
  for (let attempt = 0; attempt < 60; attempt++) {
    const result = await send("Runtime.evaluate", {
      expression: "JSON.stringify(Array.from(document.querySelectorAll('select')).map(select => select.value))",
      returnByValue: true,
    });
    try { selected = JSON.parse(result.result.value); } catch {}
    if (selected?.[0] === "starter" && selected?.[1] === "annual") break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.deepEqual(selected, ["starter", "annual"], "clean-browser checkout URL must select Starter and Annual after hydration");
  process.stdout.write("Checkout component test passed: exact annual Starter URL selects [starter, annual] in a clean Chromium context.\n");
} finally {
  socket?.close();
  for (const child of [browser, server]) {
    if (child && child.exitCode === null) {
      const exited = once(child, "exit");
      child.kill("SIGTERM");
      await exited;
    }
  }
  await rm(profile, { recursive: true, force: true });
}
