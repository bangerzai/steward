// Checks the "Check a dish with your Steward" panel (steward-try.js) and the café's link
// to the Steward (steward-link.js).
// Run: node --test "demo-cafe/tests/*.test.mjs"   (Quote the glob.)
// No Steward is contacted: the Steward's bridge client is a stand-in.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { StubDocument } from "./stub_document.mjs";
import { StubElement } from "./stub_element.mjs";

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
 * A stand-in for the browser window: records any window.open call, which must never happen.
 */
globalThis.window = {
  opened: [],
  open(...args) {
    this.opened.push(args);
    return null;
  },
  addEventListener() {},
  removeEventListener() {},
};

const { App } = await import("../script.js");
const { StewardTry } = await import("../steward-try.js");
const { StewardLink, STEWARD_BRIDGE_URL, STEWARD_HOME_URL } = await import("../steward-link.js");
const panel = StewardTry.panel;
const askButton = document.getElementById("try-ask");
const status = document.getElementById("try-status");
const dish = document.getElementById("try-dish");

/**
 * :return: The status line's text, with any link's text.
 */
function statusText() {
  return status.children.map((node) => (node instanceof StubElement ? node.textContent : String(node))).join("");
}

/**
 * A stand-in for the runtime's bridge client. It records what is sent.
 */
class FakeClient {
  constructor(reply, { failConnect = null, hold = false } = {}) {
    this.reply = reply;
    this.failConnect = failConnect;
    this.hold = hold;
    this.sent = [];
    this.connected = 0;
    this.disposed = false;
  }

  connect(...args) {
    this.connected += 1;
    this.connectArgs = args;
    if (this.failConnect) {
      return Promise.reject(this.failConnect);
    }
    if (this.hold) {
      return new Promise((resolve) => {
        this.release = resolve;
      });
    }
    return Promise.resolve();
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
 * Press Ask my Steward with a client that gives reply, through the real StewardLink.
 */
async function ask(reply, options) {
  const client = new FakeClient(reply, options);
  const urls = [];
  panel.ask = (questions, purpose) => StewardLink.ask(questions, purpose, (url) => {
    urls.push(url);
    return client;
  });
  const outcome = await panel.onAsk();
  return { outcome: outcome, client: client, urls: urls };
}

test.beforeEach(() => {
  App.page.forgetAnswers();
  window.opened = [];
  status.replaceChildren();
});

test("the Steward's addresses come from one place", () => {
  assert.equal(STEWARD_BRIDGE_URL, BRIDGE);
  assert.equal(STEWARD_HOME_URL, "https://steward-home.pages.dev/");
  assert.equal(document.getElementById("try-host").textContent, "steward-home.pages.dev");
});

test("the panel lists every dish and starts on the first with allergies; it speaks of no window", async () => {
  assert.deepEqual(dish.children.map((option) => option.value), App.MENU.map((item) => item.id));
  assert.equal(dish.children[0].textContent, "Shakshuka with sourdough (£9.50)");
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  assert.ok(!html.includes("try-cancel"));
  assert.doesNotMatch(html, /window|pop-up|popup|opener|bridge|relay|\bframe\b/i);
  assert.match(html, /Open this café from <a href="https:\/\/steward-home\.pages\.dev\/">your Steward<\/a> and it answers for you\./);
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
    context: "Shakshuka with sourdough",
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
  let asked = 0;
  panel.ask = async () => {
    asked += 1;
  };
  assert.deepEqual(panel.onAsk(), { type: "nothing" });
  assert.equal(asked, 0);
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

test("asking loads the Steward in the hidden frame, opens no window, and sends only the dish facts", async () => {
  App.page.addItem("kedgeree", 2);
  document.getElementById("customer-name").value = "Ada Visitor";
  choose("kedgeree", "allergens");
  const { client, urls } = await ask({ ok: true, reference: "STW-1", answers: [{ answer: "no" }] });
  assert.deepEqual(urls, [BRIDGE]);
  // connect() with no argument is the runtime's hidden frame, never its pop-up.
  assert.deepEqual(client.connectArgs, []);
  assert.deepEqual(window.opened, []);
  assert.equal(client.sent.length, 1);
  const { type, payload } = client.sent[0];
  assert.equal(type, "execute");
  assert.deepEqual(Object.keys(payload).sort(), ["args", "name", "requestId", "slyData"]);
  assert.equal(payload.name, "ask_steward");
  assert.deepEqual(payload.slyData, {});
  assert.deepEqual(payload.args, {
    purpose: StewardTry.PURPOSE,
    questions: [{ kind: "allergen_conflict", values: ["eggs", "fish", "milk"], context: "Smoked haddock kedgeree" }],
  });
  const text = JSON.stringify(payload);
  assert.ok(!/Ada|cart|quantity|1300/i.test(text));
  assert.equal(client.disposed, true);
  App.page.setQuantities([{ id: "kedgeree", quantity: 0 }]);
  document.getElementById("customer-name").value = "";
});

test("a yes shows inline, is kept, labelled as asked from the panel, and used by the filter", async () => {
  choose("shakshuka", "allergens");
  const { outcome } = await ask({ ok: true, reference: "STW-ABC", answers: [{ answer: "yes" }] });
  assert.deepEqual(outcome, { type: "answer", answer: "yes", reference: "STW-ABC" });
  assert.equal(App.page.answers.length, 1);
  assert.equal(App.page.answers[0].via, "panel");
  assert.deepEqual(App.page.answers[0].values, ["gluten", "eggs"]);
  const shown = document.getElementById("steward-answers").children[0].textContent;
  assert.match(shown, /Your Steward said yes \(reference STW-ABC\)/);
  assert.match(shown, /You asked this yourself\./);
  assert.equal(statusText(), "Your Steward answered yes (reference STW-ABC). Shakshuka with sourdough contains something someone in your household is allergic to. We added it to the answers above.");
  const filtered = App.filterDishes({ concerns: ["allergens"] }, App.page.answers);
  assert.ok(filtered.left_out.some((entry) => entry.id === "shakshuka"));
  assert.equal(askButton.disabled, false);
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

test("a withheld answer says the Steward chose not to answer, and is noted", async () => {
  choose("shakshuka", "diet");
  const { outcome } = await ask({ ok: true, reference: "STW-W", answers: [{ answer: "withheld", note: "The visitor's steward chose not to answer this." }] });
  assert.deepEqual(outcome, { type: "answer", answer: "withheld", reference: "STW-W" });
  assert.equal(statusText(), "Your Steward chose not to answer that. We noted it in the answers above.");
  assert.equal(App.page.answers[0].answer, "withheld");
  assert.match(document.getElementById("steward-answers").children[0].textContent, /Your Steward chose not to answer \(reference STW-W\)/);
  // A withheld answer settles nothing about the dish.
  assert.equal(App.statusFor(App.findItem("shakshuka"), "diet_fit", App.page.answers), "open");
});

test("when the Steward isn't with the visitor, the panel says how to bring it, with a link", async () => {
  choose("shakshuka", "allergens");
  const { outcome } = await ask({ ok: false, reason_code: "not_with_you", reason: "Your steward isn't with you on this visit." });
  assert.deepEqual(outcome, { type: "not_with_you" });
  assert.equal(App.page.answers.length, 0);
  assert.equal(statusText(), "Your Steward isn't with you on this visit, so we couldn't ask it. Go to your Steward page and open Saffron Table from there. Then your Steward answers for you. Your Steward page");
  const link = status.children.find((node) => node instanceof StubElement);
  assert.equal(link.href, STEWARD_HOME_URL);
  assert.deepEqual(window.opened, []);
});

test("a Steward refusal shows its reason", async () => {
  choose("shakshuka", "budget");
  const reason = "This site isn't one of the places the visitor's steward goes with them.";
  const { outcome } = await ask({ ok: false, reason_code: "not_a_place", reason: reason });
  assert.deepEqual(outcome, { type: "refused", reason: reason });
  assert.equal(statusText(), `Your Steward didn't answer: ${reason}`);
  assert.equal(App.page.answers.length, 0);
});

test("a Steward that can't be reached, takes too long or answers oddly each get a plain sentence", async () => {
  choose("shakshuka", "allergens");
  const unreachable = await ask(null, { failConnect: new Error("Action bridge unavailable. Check framing policy, callerOrigins and login; no action was sent.") });
  assert.deepEqual(unreachable.outcome, { type: "unreachable" });
  assert.equal(unreachable.client.sent.length, 0);
  assert.equal(unreachable.client.disposed, true);
  assert.equal(statusText(), "We couldn't reach your Steward, so nothing was asked. Check your connection and try again.");
  const timedOut = new Error("Action response timed out; outcome unknown. Check the site before retrying.");
  assert.deepEqual((await ask(timedOut)).outcome, { type: "timeout" });
  assert.equal(statusText(), "Your Steward took too long to answer, so we stopped waiting and kept nothing. Try again.");
  assert.deepEqual((await ask(new Error("Unknown action."))).outcome, { type: "failed" });
  assert.match(statusText(), /^Something went wrong while asking your Steward/);
  // The wrong number of answers, or an answer that isn't one of the four, is not used.
  assert.deepEqual((await ask({ ok: true, reference: "R", answers: [] })).outcome, { type: "failed" });
  assert.deepEqual((await ask({ ok: true, reference: "R", answers: [{ answer: "peanuts" }] })).outcome, { type: "failed" });
  assert.equal(App.page.answers.length, 0);
});

test("while an ask runs the button is off and a second ask is refused", async () => {
  choose("shakshuka", "allergens");
  let finish = null;
  panel.ask = () => new Promise((resolve) => {
    finish = resolve;
  });
  const running = panel.onAsk();
  assert.equal(askButton.disabled, true);
  assert.equal(statusText(), "Asking your Steward…");
  assert.deepEqual(panel.onAsk(), { type: "busy" });
  assert.equal(statusText(), "We're already waiting for your Steward.");
  finish({ type: "answers", reference: "R2", answers: ["no"] });
  assert.deepEqual(await running, { type: "answer", answer: "no", reference: "R2" });
  assert.equal(askButton.disabled, false);
});

test("the button's click asks the Steward", async () => {
  choose("shakshuka", "allergens");
  const calls = [];
  panel.ask = async (questions, purpose) => {
    calls.push({ questions, purpose });
    return { type: "not_with_you" };
  };
  askButton.dispatch("click");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(calls.length, 1);
  assert.deepEqual(window.opened, []);
});
