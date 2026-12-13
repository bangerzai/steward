// Checks the "Try it without an AI key" panel (steward-try.js).
// Run: node --test "demo-cafe/tests/*.test.mjs"   (Quote the glob.)
// No Steward is contacted: window.open and the Steward's bridge are stand-ins.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { StubDocument } from "./stub_document.mjs";

const BASE = "http://127.0.0.1:8081";
const BRIDGE = "https://steward-home.pages.dev/bridge/action-bridge.html";

globalThis.document = StubDocument.fromHtml(await readFile(new URL("../index.html", import.meta.url), "utf8"), `${BASE}/`);
// The stand-in reads no values from the HTML, so give the radios theirs. Allergies starts
// checked, as in index.html.
for (const [topic, checked] of [["allergens", true], ["diet", false], ["budget", false]]) {
  const radio = document.getElementById(`try-topic-${topic}`);
  radio.value = topic;
  radio.checked = checked;
}

/**
 * A stand-in for the browser window: records window.open calls and message listeners.
 */
class FakeWindow {
  constructor() {
    this.opened = [];
    this.result = { closed: false, close() { this.closed = true; } };
    this.listeners = new Set();
  }

  open(...args) {
    this.opened.push(args);
    return this.result;
  }

  addEventListener(name, handler) {
    if (name === "message") {
      this.listeners.add(handler);
    }
  }

  removeEventListener(name, handler) {
    this.listeners.delete(handler);
  }

  post(event) {
    for (const handler of [...this.listeners]) {
      handler(event);
    }
  }
}

globalThis.window = new FakeWindow();
const { App } = await import("../script.js");
const { StewardTry, StewardWindowClient, STEWARD_BRIDGE_URL } = await import("../steward-try.js");
const panel = StewardTry.panel;
const askButton = document.getElementById("try-ask");
const cancelButton = document.getElementById("try-cancel");
const status = document.getElementById("try-status");
const dish = document.getElementById("try-dish");

/**
 * A stand-in for the client to the Steward's window. It records what is sent.
 */
class FakeClient {
  constructor(reply, { hold = false } = {}) {
    this.reply = reply;
    this.sent = [];
    this.disposed = false;
    this.closedByVisitor = false;
    this.unreachable = false;
    this.hold = hold;
  }

  connect() {
    if (!this.hold) {
      return Promise.resolve();
    }
    // Waits, as while the visitor reads the Steward's window, until dispose().
    return new Promise((resolve, reject) => {
      this.rejectWait = reject;
    });
  }

  async request(type, payload) {
    this.sent.push({ type: type, payload: payload });
    if (this.reply instanceof Error) {
      throw this.reply;
    }
    return this.reply;
  }

  dispose() {
    this.disposed = true;
    this.rejectWait?.(new Error("Action bridge closed."));
  }
}

/**
 * Choose a dish and a topic in the panel, as the visitor does.
 */
function choose(dishId, topic) {
  dish.value = dishId;
  for (const name of ["allergens", "diet", "budget"]) {
    document.getElementById(`try-topic-${name}`).checked = name === topic;
  }
  panel.render();
}

/**
 * Click the ask button with a client that gives reply, and wait for the outcome.
 */
async function ask(reply) {
  const client = new FakeClient(reply);
  let made = 0;
  panel.createClient = (url, popup) => {
    made += 1;
    assert.equal(url, BRIDGE);
    assert.equal(popup, window.result);
    return client;
  };
  window.opened = [];
  const running = panel.onAsk();
  // The window opens inside the click, before anything waits.
  assert.equal(window.opened.length, 1);
  const outcome = await running;
  return { outcome: outcome, client: client, made: made };
}

test.beforeEach(() => {
  App.page.forgetAnswers();
  window.result = { closed: false, close() { this.closed = true; } };
  status.textContent = "";
});

test("the Steward's address comes from one constant", () => {
  assert.equal(STEWARD_BRIDGE_URL, BRIDGE);
  assert.equal(document.getElementById("try-host").textContent, "steward-home.pages.dev");
});

test("the panel lists every dish and starts on the first with allergies", () => {
  assert.deepEqual(dish.children.map((option) => option.value), App.MENU.map((item) => item.id));
  assert.equal(dish.children[0].textContent, "Shakshuka with sourdough (£9.50)");
});

test("an allergy question holds the dish's allergens and its name", () => {
  const composed = StewardTry.compose("shakshuka", "allergens");
  assert.deepEqual(composed.args, {
    kind: "allergen_conflict",
    values: ["gluten", "eggs"],
    context: "Shakshuka with sourdough",
  });
  assert.equal(composed.sentence, "Is anyone in your household allergic to gluten or eggs?");
  choose("shakshuka", "allergens");
  assert.equal(document.getElementById("try-question").textContent, composed.sentence);
  assert.equal(askButton.disabled, false);
  const sent = document.getElementById("try-sent").children.map((node) => node.textContent);
  assert.deepEqual(sent, ["Asking about", "allergies", "For", "Shakshuka with sourdough", "Allergens", "gluten, eggs"]);
});

test("a diet question holds the diets the dish meets", () => {
  const composed = StewardTry.compose("falafel_wrap", "diet");
  assert.deepEqual(composed.args, {
    kind: "diet_fit",
    values: ["vegetarian", "vegan", "halal"],
    context: "Falafel wrap",
  });
  assert.equal(composed.sentence, "Does food that's vegetarian, vegan and halal fit your household's diet?");
});

test("a budget question holds eating out, the price in pounds and GBP", () => {
  const composed = StewardTry.compose("shakshuka", "budget");
  assert.deepEqual(composed.args, {
    kind: "within_budget",
    values: ["eating out"],
    context: "dishes up to £9.50",
    amount: 9.5,
    currency: "GBP",
  });
  assert.equal(composed.sentence, "Is £9.50 within your budget for eating out?");
  choose("shakshuka", "budget");
  const sent = document.getElementById("try-sent").children.map((node) => node.textContent);
  assert.ok(sent.includes("£9.50"));
});

test("a dish with no diet label cannot be asked about its diet", () => {
  const composed = StewardTry.compose("mussels", "diet");
  assert.equal(composed.ok, false);
  assert.match(composed.message, /Mussels in white wine has none of our diet labels/);
  choose("mussels", "diet");
  assert.equal(askButton.disabled, true);
  assert.equal(document.getElementById("try-question").textContent, composed.message);
  assert.equal(document.getElementById("try-sent").hidden, true);
  window.opened = [];
  panel.onAsk();
  assert.equal(window.opened.length, 0);
});

test("a dish with no allergens cannot be asked about allergies", () => {
  App.MENU.push({ id: "water", name: "Tap water", price: 0, ingredients: "Water", allergens: [], diets: ["vegan"] });
  try {
    const composed = StewardTry.compose("water", "allergens");
    assert.equal(composed.ok, false);
    assert.match(composed.message, /Tap water has none of the 14 major allergens/);
    choose("water", "allergens");
    assert.equal(askButton.disabled, true);
  } finally {
    App.MENU.pop();
    choose("shakshuka", "allergens");
  }
});

test("only the dish facts are sent, never the visitor's name or cart", async () => {
  App.page.addItem("kedgeree", 2);
  document.getElementById("customer-name").value = "Ada Visitor";
  choose("kedgeree", "allergens");
  const { client } = await ask({ ok: true, kind: "allergen_conflict", answer: "no", reference: "STW-1" });
  assert.equal(client.sent.length, 1);
  const { type, payload } = client.sent[0];
  assert.equal(type, "execute");
  assert.deepEqual(Object.keys(payload).sort(), ["args", "name", "requestId", "slyData"]);
  assert.equal(payload.name, "ask_steward");
  assert.deepEqual(payload.slyData, {});
  assert.deepEqual(payload.args, {
    kind: "allergen_conflict",
    values: ["eggs", "fish", "milk"],
    context: "Smoked haddock kedgeree",
  });
  const text = JSON.stringify(payload);
  assert.ok(!/Ada|cart|quantity|1300/i.test(text));
  assert.equal(client.disposed, true);
  App.page.setQuantities([{ id: "kedgeree", quantity: 0 }]);
  document.getElementById("customer-name").value = "";
});

test("a shared yes is kept, labelled as straight from the Steward, and used by the filter", async () => {
  choose("shakshuka", "allergens");
  const { outcome } = await ask({ ok: true, kind: "allergen_conflict", answer: "yes", reference: "STW-ABC" });
  assert.deepEqual(outcome, { type: "answer", answer: "yes", reference: "STW-ABC" });
  assert.equal(App.page.answers.length, 1);
  assert.equal(App.page.answers[0].direct, true);
  assert.deepEqual(App.page.answers[0].values, ["gluten", "eggs"]);
  const shown = document.getElementById("steward-answers").children[0].textContent;
  assert.match(shown, /Your Steward said yes \(reference STW-ABC\)/);
  assert.match(shown, /You checked this dish yourself\./);
  assert.match(status.textContent, /^Your Steward answered yes \(reference STW-ABC\)\. Shakshuka with sourdough contains something someone in your household is allergic to\. We added it to the answers above\.$/);
  const filtered = App.filterDishes({ concerns: ["allergens"] }, App.page.answers);
  assert.ok(filtered.left_out.some((entry) => entry.id === "shakshuka"));
  assert.equal(askButton.disabled, false);
  assert.equal(cancelButton.hidden, true);
});

test("an answer the assistant notes is never marked as straight from the Steward", () => {
  const request = App.question("diet_fit", [App.findItem("shakshuka")]).request;
  App.page.noteAnswer(request, "yes", "STW-2");
  assert.equal(Object.hasOwn(App.page.answers[0], "direct"), false);
});

test("each answer gets a plain sentence", () => {
  const cases = [
    ["shakshuka", "allergens", "no", "None of the allergens in Shakshuka with sourdough affect your household."],
    ["shakshuka", "diet", "yes", "Shakshuka with sourdough fits your diet."],
    ["shakshuka", "diet", "no", "Shakshuka with sourdough does not fit your diet."],
    ["shakshuka", "budget", "yes", "£9.50 is within your eating-out budget."],
    ["shakshuka", "budget", "no", "£9.50 is over your eating-out budget."],
    ["shakshuka", "budget", "unknown", "Your Steward doesn't know enough to say."],
  ];
  for (const [id, topic, answer, meaning] of cases) {
    const composed = StewardTry.compose(id, topic);
    const message = StewardTry.outcomeMessage({ type: "answer", answer: answer, reference: "" }, composed);
    assert.equal(message, `Your Steward answered ${answer}. ${meaning} We added it to the answers above.`);
  }
});

test("choosing Don't share keeps nothing", async () => {
  choose("shakshuka", "diet");
  const { outcome } = await ask({ ok: false, reason: "The visitor chose not to share this answer." });
  assert.deepEqual(outcome, { type: "declined" });
  assert.equal(App.page.answers.length, 0);
  assert.equal(status.textContent, "You didn't share the answer, so we know nothing more and kept nothing.");
});

test("a Steward refusal shows its reason", async () => {
  choose("shakshuka", "budget");
  const reason = "This site has had 5 answers about your spending caps today. The steward answers it again tomorrow.";
  const { outcome } = await ask({ ok: false, reason: reason });
  assert.deepEqual(outcome, { type: "refused", reason: reason });
  assert.equal(status.textContent, `Your Steward didn't answer: ${reason}`);
  assert.equal(App.page.answers.length, 0);
});

test("a blocked window asks the visitor to allow pop-ups and contacts nothing", () => {
  choose("shakshuka", "allergens");
  window.result = null;
  let made = 0;
  panel.createClient = () => {
    made += 1;
  };
  const outcome = panel.onAsk();
  assert.deepEqual(outcome, { type: "blocked" });
  assert.equal(made, 0);
  assert.equal(status.textContent, "Your browser blocked your Steward's window. Allow pop-ups for this page, then press Ask my Steward again.");
});

test("errors from the Steward's window each get a plain sentence", async () => {
  choose("shakshuka", "allergens");
  const timedOut = new Error("Action response timed out; outcome unknown. Check the site before retrying.");
  assert.deepEqual((await ask(timedOut)).outcome, { type: "timeout" });
  assert.equal(status.textContent, "Your Steward took too long to answer, so we stopped waiting and kept nothing. Try again.");
  assert.deepEqual((await ask(new Error("This action requires its own confirmation window."))).outcome, { type: "failed" });
  assert.match(status.textContent, /^Something went wrong while asking your Steward/);
  assert.deepEqual((await ask({ ok: true, kind: "diet_fit", answer: "yes" })).outcome, { type: "failed" });
  const closed = new FakeClient(null);
  closed.closedByVisitor = true;
  assert.deepEqual(StewardTry.outcomeFromError(new Error("Action bridge closed."), closed, false), { type: "closed" });
  assert.equal(StewardTry.outcomeMessage({ type: "closed" }), "Your Steward's window closed before you shared an answer, so nothing was shared. Press Ask my Steward to try again.");
  const unreachable = new FakeClient(null);
  unreachable.unreachable = true;
  assert.deepEqual(StewardTry.outcomeFromError(new Error("x"), unreachable, false), { type: "unreachable" });
  assert.equal(StewardTry.outcomeMessage({ type: "unreachable" }), "We couldn't reach your Steward, so nothing was asked. Check your connection and try again.");
  assert.equal(App.page.answers.length, 0);
});

test("while an ask runs the button is off, a second ask is refused, and Cancel stops it", async () => {
  choose("shakshuka", "allergens");
  const client = new FakeClient(null, { hold: true });
  panel.createClient = () => client;
  const running = panel.onAsk();
  assert.equal(askButton.disabled, true);
  assert.equal(cancelButton.hidden, false);
  assert.match(status.textContent, /^Your Steward's window is open\./);
  window.opened = [];
  assert.deepEqual(panel.onAsk(), { type: "busy" });
  assert.equal(window.opened.length, 0);
  assert.equal(status.textContent, "We're already waiting for your Steward. Answer in its window, or press Cancel.");
  cancelButton.dispatch("click");
  assert.deepEqual(await running, { type: "cancelled" });
  assert.equal(client.disposed, true);
  assert.equal(askButton.disabled, false);
  assert.equal(cancelButton.hidden, true);
  assert.equal(status.textContent, "Cancelled. We closed your Steward's window and nothing was shared.");
  assert.equal(App.page.answers.length, 0);
});

test("the button's click opens the window with the Steward's address", async () => {
  choose("shakshuka", "allergens");
  panel.createClient = () => new FakeClient({ ok: false, reason: "The visitor chose not to share this answer." });
  window.opened = [];
  askButton.dispatch("click");
  assert.deepEqual(window.opened, [[BRIDGE, "_blank", "popup,width=700,height=650"]]);
  await new Promise((resolve) => setTimeout(resolve, 0));
});

test("the window client connects to the Steward's page and asks there", async () => {
  const popup = {
    closed: false,
    close() { this.closed = true; },
    postMessage(message, origin, ports) {
      assert.deepEqual(message, { protocol: "nsdeploy-actions-v1", type: "connect" });
      assert.equal(origin, "https://steward-home.pages.dev");
      const port = ports[0];
      port.onmessage = ({ data }) => {
        port.postMessage({ id: data.id, ok: true, value: { ok: true, kind: data.args.kind, answer: "no", reference: "R1" } });
      };
    },
  };
  const client = new StewardWindowClient(BRIDGE, popup);
  const connecting = client.connect();
  // A message from another window or origin is ignored.
  window.post({ source: {}, origin: "https://steward-home.pages.dev", data: { protocol: "nsdeploy-actions-v1", type: "ready" } });
  window.post({ source: popup, origin: "https://evil.example", data: { protocol: "nsdeploy-actions-v1", type: "ready" } });
  window.post({ source: popup, origin: "https://steward-home.pages.dev", data: { protocol: "nsdeploy-actions-v1", type: "ready" } });
  await connecting;
  const value = await client.request("execute", { name: "ask_steward", args: { kind: "diet_fit" }, requestId: "t", slyData: {} });
  assert.deepEqual(value, { ok: true, kind: "diet_fit", answer: "no", reference: "R1" });
  client.dispose();
  assert.equal(popup.closed, true);
  assert.equal(window.listeners.size, 0);
});

test("the window client notices a closed window and a Steward page that never answers", async () => {
  const savedCheck = StewardWindowClient.CLOSE_CHECK_MS;
  const savedHandshake = StewardWindowClient.HANDSHAKE_MS;
  StewardWindowClient.CLOSE_CHECK_MS = 5;
  StewardWindowClient.HANDSHAKE_MS = 20;
  try {
    const popup = { closed: false, close() { this.closed = true; }, postMessage() {} };
    const closing = new StewardWindowClient(BRIDGE, popup);
    const waiting = closing.connect();
    popup.closed = true;
    await assert.rejects(waiting);
    assert.equal(closing.closedByVisitor, true);
    assert.deepEqual(StewardTry.outcomeFromError(new Error("closed"), closing, false), { type: "closed" });

    const silent = new StewardWindowClient(BRIDGE, { closed: false, close() {}, postMessage() {} });
    await assert.rejects(silent.connect());
    assert.equal(silent.unreachable, true);
    silent.dispose();
    assert.deepEqual(StewardTry.outcomeFromError(new Error("x"), silent, false), { type: "unreachable" });
    assert.equal(window.listeners.size, 0);
  } finally {
    StewardWindowClient.CLOSE_CHECK_MS = savedCheck;
    StewardWindowClient.HANDSHAKE_MS = savedHandshake;
  }
});
