import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, relative, resolve, sep } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// Run independently after the Astro build: node scripts/check-mobile-layout.mjs
const widths = [320, 360, 390, 414, 1440];
const root = resolve(process.argv[2] ?? "dist");
const output = await mkdtemp(join(tmpdir(), "bondarenko-mobile-check-"));
const edgePath = process.env.EDGE_PATH ?? [
  process.env["ProgramFiles(x86)"], process.env.ProgramFiles,
].filter(Boolean).map(base => join(base, "Microsoft", "Edge", "Application", "msedge.exe"))
  .find(existsSync);
if (!edgePath) throw new Error("Microsoft Edge not found. Set EDGE_PATH to its executable.");

const pages = (await readdir(root, { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile() && entry.name.endsWith(".html"))
  .map(entry => relative(root, join(entry.parentPath, entry.name)).replaceAll(sep, "/"))
  .sort();
if (!pages.length) throw new Error("No built HTML pages found. Run the Astro build first.");

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "application/javascript",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://127.0.0.1");
    const pathname = decodeURIComponent(url.pathname).replace(/^\/+/, "");
    const file = resolve(root, pathname);
    if (!file.startsWith(root + sep)) throw new Error("Invalid file path");
    const body = await readFile(file);
    response.writeHead(200, {
      "Content-Type": contentTypes[extname(file)] ?? "application/octet-stream",
      "Cache-Control": "public, max-age=3600",
    });
    response.end(body);
  } catch {
    response.writeHead(404);
    response.end();
  }
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const site = `http://127.0.0.1:${server.address().port}`;
const profile = join(output, "profile");
const browser = spawn(edgePath, [
  "--headless=new", "--disable-gpu", "--disable-extensions", "--no-first-run",
  "--disable-background-networking", "--disable-background-timer-throttling",
  "--disable-renderer-backgrounding", "--remote-debugging-port=0",
  `--user-data-dir=${profile}`, "about:blank",
], { windowsHide: true, stdio: "ignore" });
const sockets = [];

async function eventually(check, timeout = 12000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await check();
    if (result) return result;
    await delay(50);
  }
  throw new Error("Timed out waiting for Edge");
}

async function connect(debug) {
  const tab = await (await fetch(debug + "/json/new?about:blank", { method: "PUT" })).json();
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  sockets.push(socket);
  await once(socket, "open");
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    const call = pending.get(message.id);
    if (!call) return;
    pending.delete(message.id);
    clearTimeout(call.timer);
    if (message.error) call.reject(new Error(message.error.message));
    else call.resolve(message.result);
  });
  const send = (method, params = {}) => new Promise((resolveCall, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Timed out: ${method}`));
    }, 15000);
    pending.set(id, { resolve: resolveCall, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
  await send("Page.enable");
  await send("Network.enable");
  await send("Network.setBlockedURLs", { urls: ["https://*"] });
  return send;
}

async function evaluate(send, expression) {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? "Browser script failed");
  return result.result.value;
}

async function measure() {
  const root = document.documentElement;
  const client = root.clientWidth;
  const menu = document.getElementById("menu-button");
  const rect = menu?.getBoundingClientRect();
  const invalidRegions = [...document.querySelectorAll(".editorial-table-scroll")].filter(region => {
    const scrollable = region.scrollWidth > region.clientWidth + 1;
    return scrollable
      ? region.tabIndex !== 0 || region.getAttribute("role") !== "region" || !region.getAttribute("aria-label")
      : region.hasAttribute("tabindex") || region.hasAttribute("role") || region.hasAttribute("aria-label");
  });
  const overflow = root.scrollWidth > client + 1;
  return {
    client,
    document: root.scrollWidth,
    viewport: innerWidth,
    scale: visualViewport.scale,
    menuFits: !rect?.width || (rect.left >= -1 && rect.right <= client + 1),
    tables: document.querySelectorAll("main table").length,
    wrapped: document.querySelectorAll(".editorial-table-scroll > table").length,
    invalidRegions: invalidRegions.length,
    candidates: overflow ? [...document.querySelectorAll("body *")]
      .filter(element => element.getBoundingClientRect().right > client + 1)
      .slice(0, 12).map(element => element.outerHTML.slice(0, 160)) : [],
  };
}

const runs = [];
const errors = [];
let cursor = 0;
let completed = 0;
try {
  const debugPortFile = await eventually(() => readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => null));
  const debug = `http://127.0.0.1:${debugPortFile.split(/\r?\n/)[0]}`;
  const { Browser: engine } = await (await fetch(debug + "/json/version")).json();
  console.log(`${engine} · ${pages.length} pages · report: ${output}`);

  async function navigate(send, file) {
    const url = site + "/" + file.split("/").map(encodeURIComponent).join("/");
    const { errorText } = await send("Page.navigate", { url });
    if (errorText) throw new Error(errorText);
    await eventually(() => evaluate(send, `location.href === ${JSON.stringify(url)} && document.readyState === "complete" && Boolean(document.querySelector("main"))`).catch(() => false));
    await evaluate(send, "document.fonts.ready.then(() => true)");
  }

  const setViewport = (send, width, mobile) =>
    send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile });

  async function check(send, file, width, mobile) {
    const expression = `(${measure.toString()})()`;
    let result = await evaluate(send, expression);
    for (let retry = 0; result.invalidRegions && retry < 2; retry++) {
      await delay(50);
      result = await evaluate(send, expression);
    }
    const passed = result.document <= result.client + 1 && result.menuFits &&
      result.viewport === width && (!mobile || Math.abs(result.scale - 1) <= 0.001) &&
      result.tables === result.wrapped && result.invalidRegions === 0;
    return { file, width, mobile, passed, ...result };
  }

  async function worker() {
    const send = await connect(debug);
    for (let file = pages[cursor++]; file; file = pages[cursor++]) {
      try {
        await navigate(send, file);
        for (const [width, mobile] of [...widths.map(width => [width, false]), [390, true]]) {
          await setViewport(send, width, mobile);
          runs.push(await check(send, file, width, mobile));
        }
        if (++completed % 200 === 0) console.log(`Checked ${completed} / ${pages.length} pages`);
      } catch (error) {
        errors.push({ file, message: error.message });
      }
    }
  }

  await Promise.all(Array.from({ length: 5 }, worker));
  // Edge may defer ResizeObserver in background tabs. Check those cases again
  // in the foreground with the target width set before loading the page.
  const pendingRegions = runs.map((run, index) => ({ run, index })).filter(({ run }) => run.invalidRegions);
  if (pendingRegions.length) {
    console.log(`Rechecking ${pendingRegions.length} table measurements in the foreground`);
    const send = await connect(debug);
    await send("Page.bringToFront");
    for (const { run: { file, width, mobile }, index } of pendingRegions) {
      try {
        await setViewport(send, width, mobile);
        await navigate(send, file);
        runs[index] = await check(send, file, width, mobile);
      } catch (error) {
        errors.push({ file, message: error.message });
      }
    }
  }
  const failures = runs.filter(run => !run.passed);
  const summary = [...widths, "mobile 390"].map(width => {
    const group = runs.filter(run => run.mobile ? width === "mobile 390" : run.width === width);
    return { width, checked: group.length, failures: group.filter(run => !run.passed).length };
  });
  await writeFile(join(output, "results.json"), JSON.stringify({ engine, summary, errors, runs }, null, 2));
  console.table(summary);
  console.log(`${runs.length} measurements · ${failures.length} failed · ${errors.length} navigation errors`);
  if (failures.length) console.log(JSON.stringify(failures.slice(0, 6), null, 2));
  if (errors.length || failures.length || runs.length !== pages.length * 6) process.exitCode = 1;
} finally {
  for (const socket of sockets) socket.close();
  browser.kill();
  server.close();
}
