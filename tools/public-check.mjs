// End-to-end check of the two public, deployed static sites (Steward and the demo café).
// Drives headless Microsoft Edge over the Chrome DevTools Protocol with no dependencies.
// Run from the repository root:  node tools/public-check.mjs [screenshot-folder]
// Uses a fresh, empty browser profile in the system temp folder (or E2E_TMP), stops only
// the Edge process tree it started, and deletes that profile at the end. Set EDGE_PATH if
// Edge is installed somewhere else. It uses no AI model and no key.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const EDGE = process.env.EDGE_PATH || "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const SCRATCH = process.env.E2E_TMP || os.tmpdir();
const PORT = 9333;
const STEWARD = "https://steward-home.pages.dev/";
const CAFE = "https://saffron-table-demo-87x.pages.dev/";
const CAFE_HOST = "saffron-table-demo-87x.pages.dev";
const SHOTS = path.resolve(process.cwd(), process.argv[2] || "screenshots");
const VIEW = { width: 1280, height: 853, deviceScaleFactor: 2, mobile: false };
const OVERALL_MS = 180000;
const IGNORE_HOSTS = ["api.otari.ai", "api.anthropic.com", "openrouter.ai"];

const results = [];
const notes = [];
const errorsByPage = {};
let edge = null;
let ws = null;
let profileDir = null;
let finished = false;

function report(ok, id, what) {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${id} ${what}`);
}
function info(text) {
  console.log(`  ${text}`);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const oneLine = s => String(s ?? "").replace(/\s*\n\s*/g, " | ").replace(/\t+/g, " | ").trim();

/* ---------- CDP over one WebSocket, flattened sessions ---------- */

let nextId = 1;
const pending = new Map();
const listeners = [];

function send(method, params = {}, sessionId = undefined, timeout = 30000) {
  const id = nextId++;
  const msg = { id, method, params };
  if (sessionId) msg.sessionId = sessionId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`CDP ${method} timed out`));
    }, timeout);
    pending.set(id, { resolve, reject, timer, method });
    ws.send(JSON.stringify(msg));
  });
}
function on(fn) {
  listeners.push(fn);
}
function onMessage(raw) {
  const msg = JSON.parse(typeof raw === "string" ? raw : raw.toString());
  if (msg.id && pending.has(msg.id)) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    clearTimeout(p.timer);
    if (msg.error) p.reject(new Error(`CDP ${p.method}: ${msg.error.message}`));
    else p.resolve(msg.result);
    return;
  }
  for (const fn of listeners) {
    try { fn(msg); } catch { /* listener errors are not fatal */ }
  }
}

/* ---------- page helpers ---------- */

async function evaluate(sessionId, expression, timeout = 30000) {
  const out = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId, timeout);
  if (out.exceptionDetails) {
    throw new Error(`evaluate failed: ${out.exceptionDetails.exception?.description || out.exceptionDetails.text}`);
  }
  return out.result.value;
}

async function waitFor(sessionId, expression, timeout, label) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await evaluate(sessionId, expression, 10000);
      if (last) return last;
    } catch (e) {
      last = e.message;
    }
    await sleep(250);
  }
  throw new Error(`timed out after ${timeout} ms waiting for ${label} (last: ${JSON.stringify(last)})`);
}

/** Wait until scrolling has settled (same scrollY on consecutive frames). */
async function settle(sessionId) {
  await evaluate(sessionId, `new Promise(res => {
    let last = -1, same = 0;
    const tick = () => {
      if (scrollY === last) same++; else { same = 0; last = scrollY; }
      if (same >= 3) res(true); else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    setTimeout(() => res(true), 3000);
  })`);
}

/** Click an element with real mouse events at its centre. `finder` is a JS expression returning the element. */
async function realClick(sessionId, finder, label) {
  const box = await evaluate(sessionId, `(() => {
    const e = (${finder});
    if (!e) return null;
    e.scrollIntoView({ block: "center", behavior: "instant" });
    const r = e.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
  })()`);
  if (!box || !box.w || !box.h) throw new Error(`cannot click ${label}: element not found or not visible`);
  await settle(sessionId);
  const again = await evaluate(sessionId, `(() => { const r = (${finder}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const base = { x: again.x, y: again.y, button: "left", clickCount: 1 };
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: base.x, y: base.y }, sessionId);
  await send("Input.dispatchMouseEvent", { type: "mousePressed", ...base }, sessionId);
  await send("Input.dispatchMouseEvent", { type: "mouseReleased", ...base }, sessionId);
}

async function scrollTop(sessionId, selector, offset = 24) {
  await evaluate(sessionId, `(() => {
    const e = document.querySelector(${JSON.stringify(selector)});
    if (!e) return false;
    window.scrollTo({ top: e.getBoundingClientRect().top + scrollY - ${offset}, behavior: "instant" });
    return true;
  })()`);
  await settle(sessionId);
}

async function dismissToast(sessionId) {
  const visible = await evaluate(sessionId, `(() => { const t = document.querySelector("#toast"); return !!t && !t.hidden && !!document.querySelector("#toast-close"); })()`);
  if (visible) {
    await realClick(sessionId, `document.querySelector("#toast-close")`, "#toast-close");
    await waitFor(sessionId, `document.querySelector("#toast").hidden`, 5000, "toast hidden");
  }
}

function pngSize(file) {
  const b = fs.readFileSync(file);
  return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
}

async function shot(sessionId, name) {
  await settle(sessionId);
  const out = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false, fromSurface: true }, sessionId, 30000);
  const file = path.join(SHOTS, name);
  fs.writeFileSync(file, Buffer.from(out.data, "base64"));
  info(`screenshot ${name} ${pngSize(file)}`);
}

async function setupPage(sessionId, label) {
  errorsByPage[label] = errorsByPage[label] || { exceptions: [], console: [], ignored: 0 };
  const bucket = () => errorsByPage[label];
  on(msg => {
    if (msg.sessionId !== sessionId) return;
    const ignored = text => IGNORE_HOSTS.some(h => String(text).includes(h));
    if (msg.method === "Runtime.exceptionThrown") {
      const d = msg.params.exceptionDetails;
      const text = d.exception?.description || d.text;
      if (ignored(text)) bucket().ignored++;
      else bucket().exceptions.push(oneLine(text).slice(0, 300));
    } else if (msg.method === "Runtime.consoleAPICalled" && (msg.params.type === "error" || msg.params.type === "assert")) {
      const text = msg.params.args.map(a => a.value ?? a.description ?? "").join(" ");
      if (ignored(text)) bucket().ignored++;
      else bucket().console.push(`console.error: ${oneLine(text).slice(0, 300)}`);
    } else if (msg.method === "Log.entryAdded" && msg.params.entry.level === "error") {
      const e = msg.params.entry;
      const text = `${e.text} ${e.url || ""}`;
      if (ignored(text)) bucket().ignored++;
      else bucket().console.push(`log ${e.source}: ${oneLine(text).slice(0, 300)}`);
    }
  });
  await send("Page.enable", {}, sessionId);
  await send("Runtime.enable", {}, sessionId);
  await send("Log.enable", {}, sessionId);
  await send("Emulation.setDeviceMetricsOverride", VIEW, sessionId);
}

async function navigate(sessionId, url, readyExpr, label) {
  await send("Page.navigate", { url }, sessionId);
  await waitFor(sessionId, `document.readyState === "complete" && location.href.startsWith(${JSON.stringify(url)}) && (${readyExpr})`, 30000, label);
}

/* ---------- browser lifecycle ---------- */

async function launch() {
  try {
    await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1000) });
    throw new Error(`port ${PORT} is already in use by another browser; not starting`);
  } catch (e) {
    if (String(e.message).includes("already in use")) throw e;
  }
  profileDir = path.join(SCRATCH, `edge-e2e-${Date.now()}`);
  fs.mkdirSync(profileDir, { recursive: true });
  edge = spawn(EDGE, [
    "--headless=new",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profileDir}`,
    "--window-size=1280,853",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "about:blank",
  ], { stdio: "ignore", windowsHide: true });
  edge.on("error", e => console.log(`Edge failed to start: ${e.message}`));
  const end = Date.now() + 20000;
  while (Date.now() < end) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/version`, { signal: AbortSignal.timeout(1000) });
      const json = await res.json();
      return json.webSocketDebuggerUrl;
    } catch {
      await sleep(250);
    }
  }
  throw new Error("Edge did not open its DevTools port within 20 s");
}

async function cleanup() {
  if (finished) return;
  finished = true;
  try {
    if (ws && ws.readyState === 1) {
      await Promise.race([send("Browser.close", {}, undefined, 5000).catch(() => {}), sleep(5000)]);
      ws.close();
    }
  } catch { /* ignore */ }
  if (edge && edge.pid) {
    await sleep(500);
    spawnSync("taskkill", ["/PID", String(edge.pid), "/T", "/F"], { stdio: "ignore" });
    const end = Date.now() + 10000;
    while (Date.now() < end && edge.exitCode === null && edge.signalCode === null) await sleep(200);
    console.log(`Edge pid ${edge.pid} stopped (exit ${edge.exitCode ?? edge.signalCode}).`);
  }
  if (profileDir) {
    try {
      fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    } catch (e) {
      console.log(`Could not delete the profile folder ${profileDir}: ${e.message}`);
    }
    console.log(`Profile folder ${fs.existsSync(profileDir) ? "STILL PRESENT" : "deleted"}: ${profileDir}`);
  }
}

/* ---------- the checks ---------- */

async function step(id, fn) {
  try {
    await fn();
  } catch (e) {
    report(false, id, `error: ${oneLine(e.message)}`);
  }
}

async function main() {
  fs.mkdirSync(SHOTS, { recursive: true });
  const wsUrl = await launch();
  ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error("WebSocket to Edge failed"));
  });
  ws.onmessage = ev => onMessage(ev.data);

  const targets = new Map();
  on(msg => {
    if (msg.method === "Target.targetCreated" || msg.method === "Target.targetInfoChanged") {
      const t = msg.params.targetInfo;
      targets.set(t.targetId, t);
    } else if (msg.method === "Target.targetDestroyed") {
      const t = targets.get(msg.params.targetId);
      if (t) t.destroyed = true;
    }
  });
  await send("Target.setDiscoverTargets", { discover: true });
  await sleep(300);
  const first = [...targets.values()].find(t => t.type === "page" && !t.destroyed);
  if (!first) throw new Error("no page target in the new browser");
  const { sessionId: tab } = await send("Target.attachToTarget", { targetId: first.targetId, flatten: true });
  await setupPage(tab, "steward");

  /* ----- Site A: Steward ----- */
  await step("A1", async () => {
    await navigate(tab, STEWARD, `!!document.querySelector("h1") && !document.querySelector("#try-example").hidden`, "Steward page with #try-example shown");
    await sleep(1500); // let the page's module scripts finish booting before counting exceptions
    const h1 = await evaluate(tab, `document.querySelector("h1").textContent.trim()`);
    const ex = errorsByPage.steward.exceptions.length;
    await dismissToast(tab);
    await shot(tab, "01-steward-home.png");
    report(h1 === "A home page that looks after your household" && ex === 0, "A1", `h1="${h1}", uncaught exceptions=${ex}`);
  });

  await step("A2", async () => {
    await realClick(tab, `document.querySelector("#try-example")`, "#try-example");
    const count = await waitFor(tab, `(() => { const n = document.querySelectorAll("#household .card").length; return n > 0 ? n : 0; })()`, 10000, "household cards");
    await sleep(300);
    const n = await evaluate(tab, `document.querySelectorAll("#household .card").length`);
    await dismissToast(tab);
    await scrollTop(tab, "#household-heading");
    await shot(tab, "02-steward-household.png");
    report(n > 10, "A2", `household cards=${n} (first seen ${count})`);
  });

  await step("A3", async () => {
    await dismissToast(tab);
    await realClick(tab, `document.querySelector("#run-recall-check")`, "#run-recall-check");
    const titles = [];
    for (let i = 0; i < 5; i++) {
      const state = await waitFor(tab, `(() => {
        const d = document.querySelector("dialog[open]:not([data-e2e-seen])");
        if (d) return "dialog";
        const s = document.querySelector("#check-status").textContent;
        return s.startsWith("Done.") ? "done" : "";
      })()`, 45000, `dialog ${i + 1} or "Done."`);
      if (state === "done") break;
      const text = await evaluate(tab, `(() => {
        const d = document.querySelector("dialog[open]:not([data-e2e-seen])");
        d.setAttribute("data-e2e-seen", "1");
        const det = d.querySelector("details"); if (det) det.open = false;
        return { title: d.querySelector("h2")?.textContent || "", text: d.innerText };
      })()`);
      titles.push(text.title);
      info(`dialog ${i + 1} "${text.title}": ${oneLine(text.text)}`);
      if (i === 0) {
        notes.push(`A3 first dialog: ${oneLine(text.text)}`);
        await shot(tab, "03-steward-approve-message.png");
      }
      await realClick(tab, `[...document.querySelectorAll("dialog[open] button")].find(b => b.textContent.startsWith("Send to "))`, "Send to … button");
    }
    const status = await waitFor(tab, `(() => { const s = document.querySelector("#check-status").textContent; return s.startsWith("Done.") ? s : ""; })()`, 60000, `"Done." status`);
    info(`status: ${status}`);
    const rows = await evaluate(tab, `[...document.querySelectorAll("#check-results tbody tr")].map(tr => [...tr.children].map(c => c.innerText.trim()))`);
    for (const r of rows) info(`row: ${r.map(oneLine).join(" || ")}`);
    const sites = ["Recalled?", "RecallDesk", "PantryGuard Desk"];
    const missing = sites.filter(s => !rows.some(r => r[1] === s));
    const recallRow = rows.some(r => r[1] === "Recalled?" && /recall/i.test(r[2] || ""));
    await scrollTop(tab, "#check-results", 24);
    await dismissToast(tab);
    await shot(tab, "04-steward-recall-results.png");
    report(titles.length === 3 && missing.length === 0 && recallRow,
      "A3", `dialogs=${titles.length} [${titles.join(" / ")}], rows=${rows.length}, missing sites=[${missing.join(", ")}], Recalled? row mentioning a recall=${recallRow}`);
  });

  await step("A4", async () => {
    const n = await evaluate(tab, `document.querySelector("#ledger-list").children.length`);
    await dismissToast(tab);
    await scrollTop(tab, "#ledger-heading");
    await shot(tab, "05-steward-ledger.png");
    report(n >= 5, "A4", `ledger lines=${n}`);
  });

  await step("A5", async () => {
    await dismissToast(tab);
    await scrollTop(tab, "#sites", 0);
    const peers = await evaluate(tab, `document.querySelectorAll("#peer-list > li").length`);
    await shot(tab, "06-steward-sites.png");
    report(peers > 0, "A5", `#sites shown, peers listed=${peers}`);
  });

  /* ----- Site B: café ----- */
  errorsByPage.cafe = { exceptions: [], console: [], ignored: 0 };
  // The same session now shows the café; send its errors to the café's bucket.
  const stewardBucket = errorsByPage.steward;
  errorsByPage.steward = errorsByPage.cafe;

  await step("B1", async () => {
    await navigate(tab, CAFE, `!!document.querySelector("h1") && document.querySelectorAll("#menu-items .dish").length > 0 && document.querySelector("#try-dish").options.length > 0`, "café page with menu");
    await sleep(1500);
    const h1 = await evaluate(tab, `document.querySelector("h1").textContent.trim()`);
    const dishes = await evaluate(tab, `document.querySelectorAll("#menu-items .dish").length`);
    const ex = errorsByPage.cafe.exceptions.length;
    await shot(tab, "07-cafe-home.png");
    report(h1 === "Lunch, without the awkward allergy questions" && dishes === 11 && ex === 0, "B1", `h1="${h1}", dishes=${dishes}, uncaught exceptions=${ex}`);
  });

  await step("B2", async () => {
    const chosen = await evaluate(tab, `(() => {
      const s = document.querySelector("#try-dish");
      const o = [...s.options].find(o => o.textContent.startsWith("Peanut noodle salad"));
      if (!o) return null;
      s.value = o.value;
      s.dispatchEvent(new Event("change", { bubbles: true }));
      return o.textContent;
    })()`);
    const allergies = await evaluate(tab, `document.querySelector("#try-topic-allergens").checked`);
    const q = await evaluate(tab, `document.querySelector("#try-question").textContent`);
    const sent = await evaluate(tab, `document.querySelector("#try-sent").innerText`);
    info(`question: ${q}`);
    info(`sent: ${oneLine(sent)}`);
    await scrollTop(tab, "#try-steward", 16);
    await shot(tab, "08-cafe-check-a-dish.png");
    report(!!chosen && allergies && /peanut/i.test(q), "B2", `dish="${chosen}", allergies checked=${allergies}, question="${q}"`);
  });

  let popupSession = null;
  await step("B3", async () => {
    const before = new Set([...targets.keys()]);
    await realClick(tab, `document.querySelector("#try-ask")`, "#try-ask");
    let popup = null;
    const end = Date.now() + 15000;
    while (Date.now() < end && !popup) {
      popup = [...targets.values()].find(t => t.type === "page" && !before.has(t.targetId) && !t.destroyed) || null;
      if (!popup) await sleep(200);
    }
    if (!popup) {
      const status = await evaluate(tab, `document.querySelector("#try-status").textContent`);
      throw new Error(`no pop-up window opened; #try-status="${status}"`);
    }
    info(`pop-up target opened: ${popup.url || "(no url yet)"} opener=${popup.openerId === first.targetId ? "café tab" : popup.openerId}`);
    ({ sessionId: popupSession } = await send("Target.attachToTarget", { targetId: popup.targetId, flatten: true }));
    await setupPage(popupSession, "askWindow");
    await waitFor(popupSession, `location.origin === "https://steward-home.pages.dev" && !!document.querySelector("main.ask-card") && [...document.querySelectorAll("button")].some(b => b.textContent.startsWith("Share this answer"))`, 40000, "ask window with Share this answer");
    const text = await evaluate(popupSession, `document.querySelector("main.ask-card").innerText`);
    const answer = await evaluate(popupSession, `document.querySelector(".ask-answer strong")?.textContent || ""`);
    notes.push(`B3 ask window: ${oneLine(text)}`);
    info(`ask window: ${oneLine(text)}`);
    await shot(popupSession, "09-steward-answer-window.png");
    await realClick(popupSession, `[...document.querySelectorAll("button")].find(b => b.textContent.startsWith("Share this answer"))`, "Share this answer");
    report(text.includes(CAFE_HOST) && /peanut/i.test(text) && answer === "yes", "B3", `asker named=${text.includes(CAFE_HOST)}, question mentions peanuts=${/peanut/i.test(text)}, answer="${answer}"`);
  });

  await step("B4", async () => {
    await send("Page.bringToFront", {}, tab).catch(() => {});
    const item = await waitFor(tab, `(() => { const li = document.querySelector("#steward-answers li"); return li ? li.innerText : ""; })()`, 30000, "a shared answer in #steward-answers");
    const status = await waitFor(tab, `(() => { const s = document.querySelector("#try-status").textContent; return /answered/i.test(s) ? s : ""; })()`, 15000, "#try-status reporting the answer");
    const emptyHidden = await evaluate(tab, `document.querySelector("#steward-empty").hidden`);
    notes.push(`B4 item: ${oneLine(item)}`);
    notes.push(`B4 status: ${oneLine(status)}`);
    info(`shared item: ${oneLine(item)}`);
    info(`status: ${oneLine(status)}`);
    await scrollTop(tab, "#steward-heading");
    await shot(tab, "10-cafe-shared-answer.png");
    report(/Peanut noodle salad/.test(item) && /\byes\b/i.test(item), "B4", `item mentions dish=${/Peanut noodle salad/.test(item)}, mentions yes=${/\byes\b/i.test(item)}, "Nothing yet" hidden=${emptyHidden}`);
  });

  await step("B5", async () => {
    errorsByPage.steward = stewardBucket;
    await navigate(tab, STEWARD, `!!document.querySelector("#ask-list")`, "Steward page");
    const line = await waitFor(tab, `(() => { const li = document.querySelector("#ask-list li"); return li ? li.innerText : ""; })()`, 10000, "a recent question in #answering");
    notes.push(`B5 recent question: ${oneLine(line)}`);
    info(`recent question: ${oneLine(line)}`);
    report(line.includes(CAFE_HOST), "B5", `recent question names the café=${line.includes(CAFE_HOST)}`);
  });

  console.log("Console errors and exceptions (model-provider probes ignored):");
  for (const [page, b] of Object.entries(errorsByPage)) {
    const all = [...b.exceptions.map(e => `exception: ${e}`), ...b.console];
    console.log(`  ${page}: ${all.length ? "" : "none"} (ignored provider probes: ${b.ignored})`);
    for (const line of all) console.log(`    ${line}`);
  }
}

const overall = setTimeout(async () => {
  report(false, "ALL", `overall time limit of ${OVERALL_MS / 1000} s reached`);
  await cleanup();
  process.exit(2);
}, OVERALL_MS);

let code = 0;
try {
  await main();
} catch (e) {
  report(false, "SETUP", oneLine(e.message));
} finally {
  clearTimeout(overall);
  await cleanup();
  const failed = results.filter(ok => !ok).length;
  console.log(`${results.length - failed} passed, ${failed} failed.`);
  code = failed || !results.length ? 1 : 0;
}
process.exit(code);
