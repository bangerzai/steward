// "Check a dish with your Steward": the visitor asks their Steward about one dish themselves,
// without the chat. index.html loads it with:
//   <script type="module" src="steward-try.js"></script>
//
// The question is built in code from the menu data only (App.question in script.js, the
// same code the assistant's filter uses). The visitor's click on "Ask my Steward"
// opens the Steward's own window at once, so pop-up blockers allow it, and asks
// ask_steward there through the Steward's action bridge. A shared answer is kept with
// App.page.noteAnswer, like one the assistant notes, and marked as coming straight from
// the Steward.
//
// The chat opens the Steward's window through the runtime's one shared window prompt
// (setActionWindowPrompt in runtime/action-transport.js), which has no way to read or put
// back the chat's prompt. So this panel does not use that prompt at all: it opens the
// window itself and connects to it with its own client below. The chat and this panel
// each have their own window and their own connection, and cannot affect each other.
import { App } from "./script.js";
import { ActionBridgeClient } from "./runtime/action-transport.js";

/**
 * The Steward's action bridge page. The one place this panel takes the Steward's address
 * from; README.md "Hosting: what to change" lists it.
 */
export const STEWARD_BRIDGE_URL = "https://steward-home.pages.dev/bridge/action-bridge.html";

/**
 * A connection to the Steward's bridge in a window the visitor's click already opened.
 *
 * It reuses the runtime's client for requests and clean-up (request, dispose) and only
 * replaces connect(), which in the runtime opens the window through the shared prompt.
 * The handshake is the runtime's: wait for "ready" from that window on the Steward's
 * origin, then hand it one end of a MessageChannel.
 */
export class StewardWindowClient extends ActionBridgeClient {
  /**
   * The runtime's bridge protocol name (runtime/action-transport.js).
   */
  static PROTOCOL = "nsdeploy-actions-v1";

  /**
   * How long the Steward's page has to load and say it is ready.
   */
  static HANDSHAKE_MS = 30000;

  /**
   * How often to check whether the visitor closed the Steward's window.
   */
  static CLOSE_CHECK_MS = 500;

  /**
   * :param url: The Steward's bridge page.
   * :param popup: The window the visitor's click opened on that page.
   */
  constructor(url, popup) {
    super(url, "Steward");
    this.popup = popup;
    // Why the connection ended early, for the visitor's message.
    this.closedByVisitor = false;
    this.unreachable = false;
  }

  /**
   * Connect to the bridge in the already open window.
   *
   * :return: A promise that resolves once connected, or rejects when the window is closed,
   *   the page does not answer in time, or dispose() is called.
   */
  connect() {
    const origin = new URL(this.url).origin;
    const ready = new Promise((resolve, reject) => {
      const receive = (event) => {
        if (event.source !== this.popup || event.origin !== origin
          || event.data?.protocol !== StewardWindowClient.PROTOCOL || event.data?.type !== "ready") {
          return;
        }
        const channel = new MessageChannel();
        this.port = channel.port1;
        this.port.onmessage = this.receive.bind(this);
        this.popup.postMessage({ protocol: StewardWindowClient.PROTOCOL, type: "connect" }, origin, [channel.port2]);
        this.handshakeCleanup();
        this.rejectHandshake = null;
        resolve();
      };
      const timer = setTimeout(() => {
        this.unreachable = true;
        this.handshakeCleanup();
        this.rejectHandshake = null;
        reject(new Error("The Steward's page did not answer in time."));
      }, StewardWindowClient.HANDSHAKE_MS);
      // dispose() calls these, as it does for the runtime's own connect().
      this.rejectHandshake = reject;
      this.handshakeCleanup = () => {
        clearTimeout(timer);
        window.removeEventListener("message", receive);
      };
      window.addEventListener("message", receive);
    });
    // From the start, not only once connected, so closing the window early is noticed.
    this.closeWatch = setInterval(this.checkClosed.bind(this), StewardWindowClient.CLOSE_CHECK_MS);
    return ready;
  }

  /**
   * End the connection when the visitor closed the Steward's window.
   */
  checkClosed() {
    if (this.popup && this.popup.closed) {
      this.closedByVisitor = true;
      this.dispose();
    }
  }

  /**
   * Settle the request a bridge reply answers, as the runtime's client does.
   *
   * :param message: The port's message event.
   */
  receive({ data }) {
    const waiting = this.pending.get(data?.id);
    if (!waiting) {
      return;
    }
    this.pending.delete(data.id);
    clearTimeout(waiting.timer);
    if (data.ok) {
      waiting.resolve(data.value);
    } else {
      waiting.reject(new Error(data.error));
    }
  }
}

/**
 * The "Check a dish with your Steward" panel in the "Your Steward" section.
 */
export class StewardTry {
  /**
   * The one panel on the page. Set once below.
   */
  static panel = null;

  /**
   * The size of the Steward's window, as the chat opens it.
   */
  static WINDOW_FEATURES = "popup,width=700,height=650";

  /**
   * The Steward's reason when the visitor pressed "Don't share" (steward/bridge/ask-window.js).
   */
  static NOT_SHARED = /chose not to share/i;

  /**
   * Find the panel's elements. Tests can replace how the window opens and how the
   * client is made.
   *
   * :param options: openWindow(url) returning a window or null, and
   *   createClient(url, popup) returning a client with connect, request and dispose.
   */
  constructor(options = {}) {
    this.openWindow = options.openWindow || StewardTry.openStewardWindow;
    this.createClient = options.createClient || StewardTry.newClient;
    this.client = null;
    this.busy = false;
    this.cancelled = false;
    this.dish = document.querySelector("#try-dish");
    this.topics = [
      document.querySelector("#try-topic-allergens"),
      document.querySelector("#try-topic-diet"),
      document.querySelector("#try-topic-budget"),
    ];
    this.questionText = document.querySelector("#try-question");
    this.sentList = document.querySelector("#try-sent");
    this.askButton = document.querySelector("#try-ask");
    this.cancelButton = document.querySelector("#try-cancel");
    this.status = document.querySelector("#try-status");
  }

  /**
   * Open the Steward's window. Call it only inside the visitor's click.
   *
   * :param url: The Steward's bridge page.
   * :return: The window, or null when the browser blocked it.
   */
  static openStewardWindow(url) {
    return window.open(url, "_blank", StewardTry.WINDOW_FEATURES);
  }

  /**
   * :param url: The Steward's bridge page.
   * :param popup: The open window.
   * :return: A new client for that window.
   */
  static newClient(url, popup) {
    return new StewardWindowClient(url, popup);
  }

  /**
   * Fill the dish list, connect the controls and show the first question.
   */
  start() {
    const options = [];
    for (const item of App.MENU) {
      const option = document.createElement("option");
      option.value = item.id;
      option.textContent = `${item.name} (${App.money(item.price)})`;
      options.push(option);
    }
    this.dish.replaceChildren(...options);
    if (!this.dish.value) {
      this.dish.value = App.MENU[0].id;
    }
    document.querySelector("#try-host").textContent = new URL(STEWARD_BRIDGE_URL).host;
    this.dish.addEventListener("change", this.render.bind(this));
    for (const radio of this.topics) {
      radio.addEventListener("change", this.render.bind(this));
    }
    this.askButton.addEventListener("click", this.onAsk.bind(this));
    this.cancelButton.addEventListener("click", this.cancel.bind(this));
    this.render();
  }

  /**
   * Read the chosen topic.
   *
   * :return: "allergens", "diet" or "budget", or null when none is chosen.
   */
  topic() {
    for (const radio of this.topics) {
      if (radio.checked) {
        return radio.value;
      }
    }
    return null;
  }

  /**
   * Build the exact ask_steward input for one dish and one topic, from the menu data only,
   * with the question code the assistant's filter uses.
   *
   * :param dishId: The menu id.
   * :param topic: "allergens", "diet" or "budget".
   * :return: {ok: true, item, question, args, sentence}, or {ok: false, message} when
   *   there is nothing to ask.
   */
  static compose(dishId, topic) {
    const item = App.findItem(dishId);
    if (item === null) {
      return { ok: false, message: "Choose a dish first." };
    }
    if (!Object.hasOwn(App.CONCERNS, topic)) {
      return { ok: false, message: "Choose allergies, diet or budget." };
    }
    const kind = App.CONCERNS[topic];
    if (kind === "allergen_conflict" && item.allergens.length === 0) {
      return { ok: false, message: `${item.name} has none of the 14 major allergens, so there's nothing to check. Pick another dish, or check diet or budget.` };
    }
    if (kind === "diet_fit" && item.diets.length === 0) {
      return { ok: false, message: `${item.name} has none of our diet labels (${App.DIETS.join(", ")}), so there's nothing to check for diet. Pick another dish, or check allergies or budget.` };
    }
    const question = App.question(kind, [item]);
    if (question === null) {
      return { ok: false, message: `We can't check ${item.name} with your Steward. Pick another dish.` };
    }
    const args = {
      kind: question.kind,
      values: [...question.values],
      context: question.context,
    };
    if (question.amount !== null) {
      args.amount = question.amount / 100;
      args.currency = "GBP";
    }
    return {
      ok: true,
      item: item,
      question: question,
      args: args,
      sentence: StewardTry.questionSentence(question),
    };
  }

  /**
   * Say the question in plain words, as the visitor reads it.
   *
   * :param question: A question from App.question().
   * :return: The sentence.
   */
  static questionSentence(question) {
    if (question.kind === "allergen_conflict") {
      return `Is anyone in your household allergic to ${StewardTry.joinWords(question.values, "or")}?`;
    }
    if (question.kind === "diet_fit") {
      return `Does food that's ${StewardTry.joinWords(question.values, "and")} fit your household's diet?`;
    }
    return `Is ${App.money(question.amount)} within your budget for ${App.BUDGET_CATEGORY}?`;
  }

  /**
   * Join words as a sentence lists them, such as "gluten, eggs or milk".
   *
   * :param words: The words.
   * :param last: The word before the last one, "or" or "and".
   * :return: The list.
   */
  static joinWords(words, last) {
    if (words.length < 2) {
      return words.join("");
    }
    return `${words.slice(0, -1).join(", ")} ${last} ${words[words.length - 1]}`;
  }

  /**
   * List exactly what is sent, by label, in plain words, for the panel.
   *
   * :param args: The ask_steward input from compose().
   * :return: [label, value] pairs.
   */
  static sentRows(args) {
    const labels = {
      allergen_conflict: "Allergens",
      diet_fit: "Diets",
      within_budget: "Budget",
    };
    const rows = [
      ["Asking about", App.topicWords(args.kind)],
      ["For", args.context],
      [labels[args.kind], args.values.join(", ")],
    ];
    if (args.amount !== undefined) {
      rows.push(["Amount", App.money(Math.round(args.amount * 100))]);
    }
    return rows;
  }

  /**
   * Show the question for the chosen dish and topic, and enable the button only when
   * there is something to ask and no ask is running. It moves no focus.
   */
  render() {
    const composed = StewardTry.compose(this.dish.value, this.topic());
    if (!composed.ok) {
      this.questionText.textContent = composed.message;
      this.sentList.replaceChildren();
      this.sentList.hidden = true;
    } else {
      this.questionText.textContent = composed.sentence;
      const nodes = [];
      for (const [label, value] of StewardTry.sentRows(composed.args)) {
        nodes.push(App.element("dt", label), App.element("dd", value));
      }
      this.sentList.replaceChildren(...nodes);
      this.sentList.hidden = false;
    }
    this.askButton.disabled = this.busy || !composed.ok;
    this.cancelButton.hidden = !this.busy;
  }

  /**
   * Handle "Ask my Steward". The window opens here, inside the click, before
   * anything waits, so the browser does not block it.
   *
   * :return: A promise of the outcome, or the outcome at once when nothing was asked.
   */
  onAsk() {
    if (this.busy) {
      return this.show({ type: "busy" });
    }
    const composed = StewardTry.compose(this.dish.value, this.topic());
    if (!composed.ok) {
      this.status.textContent = composed.message;
      return { type: "nothing" };
    }
    const popup = this.openWindow(STEWARD_BRIDGE_URL);
    if (!popup) {
      return this.show({ type: "blocked" });
    }
    return this.run(composed, popup);
  }

  /**
   * Ask the Steward in the open window and show and keep the outcome.
   *
   * :param composed: The question from compose().
   * :param popup: The Steward's window.
   * :return: The outcome.
   */
  async run(composed, popup) {
    const client = this.createClient(STEWARD_BRIDGE_URL, popup);
    this.client = client;
    this.cancelled = false;
    this.setBusy(true);
    this.status.textContent = "Your Steward's window is open. Check the question there and choose whether to share the answer, or press Cancel here.";
    let outcome = null;
    try {
      await client.connect();
      const value = await client.request("execute", {
        name: "ask_steward",
        args: composed.args,
        requestId: StewardTry.requestId(),
        slyData: {},
      });
      outcome = StewardTry.outcomeFromValue(value, composed);
    } catch (error) {
      outcome = StewardTry.outcomeFromError(error, client, this.cancelled);
    } finally {
      client.dispose();
      this.client = null;
      this.setBusy(false);
    }
    if (outcome.type === "answer") {
      App.page.noteAnswer(composed.question.request, outcome.answer, outcome.reference, true);
    }
    this.show(outcome, composed);
    return outcome;
  }

  /**
   * Stop a running ask: close the Steward's window and share nothing.
   */
  cancel() {
    if (this.client) {
      this.cancelled = true;
      this.client.dispose();
    }
  }

  /**
   * Turn the running state on or off, keeping keyboard focus on a visible button.
   *
   * :param busy: True while an ask runs.
   */
  setBusy(busy) {
    const focused = document.activeElement;
    this.busy = busy;
    this.render();
    if (busy && focused === this.askButton) {
      this.cancelButton.focus();
    } else if (!busy && (focused === this.cancelButton || focused === document.body)) {
      this.askButton.focus();
    }
  }

  /**
   * Make a request id the Steward has not seen.
   *
   * :return: The id.
   */
  static requestId() {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
      return `try-${globalThis.crypto.randomUUID()}`;
    }
    return `try-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  /**
   * Turn the Steward's reply into an outcome.
   *
   * :param value: What ask_steward returned.
   * :param composed: The question from compose().
   * :return: The outcome.
   */
  static outcomeFromValue(value, composed) {
    if (value && value.ok === true && value.kind === composed.args.kind
      && ["yes", "no", "unknown"].includes(value.answer)) {
      return {
        type: "answer",
        answer: value.answer,
        reference: String(value.reference || "").slice(0, 40),
      };
    }
    if (value && value.ok === false) {
      const reason = String(value.reason || "");
      return StewardTry.NOT_SHARED.test(reason) ? { type: "declined" } : { type: "refused", reason: reason };
    }
    return { type: "failed" };
  }

  /**
   * Turn a failed connection or request into an outcome.
   *
   * :param error: The error.
   * :param client: The client, which knows whether the window was closed or never answered.
   * :param cancelled: True when the visitor pressed Cancel.
   * :return: The outcome.
   */
  static outcomeFromError(error, client, cancelled) {
    if (cancelled) {
      return { type: "cancelled" };
    }
    if (client.closedByVisitor) {
      return { type: "closed" };
    }
    if (client.unreachable) {
      return { type: "unreachable" };
    }
    if (/timed out/i.test(String(error && error.message))) {
      return { type: "timeout" };
    }
    return { type: "failed" };
  }

  /**
   * Say an outcome in a plain sentence.
   *
   * :param outcome: The outcome.
   * :param composed: The question from compose(), for an answer.
   * :return: The sentence.
   */
  static outcomeMessage(outcome, composed) {
    switch (outcome.type) {
      case "answer":
        return StewardTry.answerMessage(outcome, composed);
      case "declined":
        return "You didn't share the answer, so we know nothing more and kept nothing.";
      case "refused":
        return outcome.reason
          ? `Your Steward didn't answer: ${outcome.reason}`
          : "Your Steward didn't answer and gave no reason. Try again later.";
      case "blocked":
        return "Your browser blocked your Steward's window. Allow pop-ups for this page, then press Ask my Steward again.";
      case "closed":
        return "Your Steward's window closed before you shared an answer, so nothing was shared. Press Ask my Steward to try again.";
      case "unreachable":
        return "We couldn't reach your Steward, so nothing was asked. Check your connection and try again.";
      case "timeout":
        return "Your Steward took too long to answer, so we stopped waiting and kept nothing. Try again.";
      case "cancelled":
        return "Cancelled. We closed your Steward's window and nothing was shared.";
      case "busy":
        return "We're already waiting for your Steward. Answer in its window, or press Cancel.";
      default:
        return "Something went wrong while asking your Steward, so we kept no answer. Try again.";
    }
  }

  /**
   * Say what a shared answer means for the dish.
   *
   * :param outcome: An "answer" outcome.
   * :param composed: The question from compose().
   * :return: The sentence.
   */
  static answerMessage(outcome, composed) {
    const name = composed.item.name;
    const kind = composed.args.kind;
    let meaning = "";
    if (outcome.answer === "unknown") {
      meaning = "Your Steward doesn't know enough to say.";
    } else if (kind === "allergen_conflict") {
      meaning = outcome.answer === "yes"
        ? `${name} contains something someone in your household is allergic to.`
        : `None of the allergens in ${name} affect your household.`;
    } else if (kind === "diet_fit") {
      meaning = outcome.answer === "yes" ? `${name} fits your diet.` : `${name} does not fit your diet.`;
    } else {
      meaning = outcome.answer === "yes"
        ? `${App.money(composed.question.amount)} is within your eating-out budget.`
        : `${App.money(composed.question.amount)} is over your eating-out budget.`;
    }
    const reference = outcome.reference ? ` (reference ${outcome.reference})` : "";
    return `Your Steward answered ${outcome.answer}${reference}. ${meaning} We added it to the answers above.`;
  }

  /**
   * Show an outcome in the panel's live region.
   *
   * :param outcome: The outcome.
   * :param composed: The question from compose(), for an answer.
   * :return: The outcome.
   */
  show(outcome, composed) {
    this.status.textContent = StewardTry.outcomeMessage(outcome, composed);
    return outcome;
  }
}

// Start only on the café's page, after script.js has made App.page.
if (typeof document !== "undefined" && App.page !== null && document.querySelector("#try-steward")) {
  StewardTry.panel = new StewardTry();
  StewardTry.panel.start();
}
