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
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `if (location.origin === ${JSON.stringify(origin)}) {
      localStorage.setItem("velrona_token", "checkout-ui-test-token");
      const realFetch = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = typeof input === "string" ? input : input.url;
        if (url.includes("/api/billing/quote")) return Promise.resolve(new Response(JSON.stringify({ plan: "starter", cycle: "annual", taxablePaise: 598800, cgstPaise: 53892, sgstPaise: 53892, igstPaise: 0, totalPaise: 706584, configured: false, taxStateConfigured: true, founding: false }), { status: 200, headers: { "content-type": "application/json" } }));
        return realFetch(input, init);
      };
    }`,
  });
  await send("Page.navigate", { url: `${origin}/checkout?plan=starter&cycle=annual` });

  let selected;
  let annualQuoteVisible = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    const result = await send("Runtime.evaluate", {
      expression: "JSON.stringify({selected:Array.from(document.querySelectorAll('select')).map(select => select.value),annualQuote:document.body.innerText.includes('billed annually')})",
      returnByValue: true,
    });
    try { const value = JSON.parse(result.result.value); selected = value.selected; annualQuoteVisible = value.annualQuote; } catch {}
    if (selected?.[0] === "starter" && selected?.[1] === "annual" && annualQuoteVisible) break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.deepEqual(selected, ["starter", "annual"], "clean-browser checkout URL must select Starter and Annual after hydration");
  assert.equal(annualQuoteVisible, true, "signed-in state must request and render the annual quote, not monthly billing");
  process.stdout.write("Checkout component test passed: signed-in clean Chromium context selects Starter / Annual and renders the annual quote for the exact checkout URL.\n");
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
