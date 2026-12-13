// ask_steward, answered in the steward's own window.
//
// Another site's agent asks a yes/no question. The runtime opens this steward's bridge
// page as a top-level window on the steward's origin, so it reads the visitor's real
// household from this browser. The window shows who is asking, the question in plain
// words, the answer the code computed, and two buttons. Only "yes", "no" or "unknown"
// and a reference go back, and only if the visitor shares it.
import { Steward } from "../js/app.js";
import { computeAnswer } from "../js/answer.js";
import { ASKS_PER_DAY } from "../steward.config.js";
import { newId } from "../js/store.js";

/** What each kind of question is about, for the window and the ledger. */
const TOPIC = {
  allergen_conflict: "allergies",
  diet_fit: "your diet",
  within_budget: "your spending caps",
};

/**
 * Runs one ask: check it, show it, and return the visitor's choice.
 */
export class AskWindow {
  /**
   * Work out everything the window shows. Changes nothing.
   *
   * :param args: The validated ask.
   * :param caller: The asking site's origin.
   * :param steward: {vault, limits}, for tests; the page's own by default.
   * :return: {ok: true, answer, question, basis, left} or {ok: false, reason}.
   */
  static prepare(args, caller, steward = Steward) {
    if (steward.limits.left(caller, args.kind) <= 0) {
      return { ok: false, reason: `This site has had ${ASKS_PER_DAY} answers about ${TOPIC[args.kind]} today. The steward answers it again tomorrow.` };
    }
    const computed = computeAnswer(args, steward.vault);
    if (!computed.ok) {
      return computed;
    }
    return { ...computed, left: steward.limits.left(caller, args.kind) };
  }

  /**
   * Record the visitor's choice and build what goes back to the asking site.
   *
   * :param args: The ask.
   * :param caller: The asking site's origin.
   * :param prepared: The result of prepare().
   * :param shared: True when the visitor pressed "Share this answer".
   * :param lineId: The ledger line for this ask.
   * :param steward: {ledger, limits}, for tests.
   * :return: The result for the asking site.
   */
  static settle(args, caller, prepared, shared, lineId, steward = Steward) {
    if (!shared) {
      steward.ledger.update(lineId, { decision: "not shared", result: "Nothing was sent back." });
      return { ok: false, reason: "The visitor chose not to share this answer." };
    }
    const reference = newId("STW").toUpperCase();
    steward.limits.record(caller, args.kind);
    steward.ledger.update(lineId, { decision: "shared", sent: prepared.answer, result: `Reference ${reference}` });
    return { ok: true, kind: args.kind, answer: prepared.answer, reference };
  }

  /**
   * The action's execute: refuse at once, or show the window and wait.
   *
   * :param args: The validated ask.
   * :param context: The bridge's call details, with callerOrigin.
   * :return: The result, or a promise of it.
   */
  static start(args, context) {
    const caller = String(context?.callerOrigin || "unknown site");
    const host = AskWindow.hostOf(caller);
    const prepared = AskWindow.prepare(args, caller);
    const askText = `${TOPIC[args.kind] || args.kind} for "${args.context}": ${args.values.join(", ")}${args.amount !== undefined ? ` (${args.amount} ${args.currency || ""})`.replace(/ \)$/, ")") : ""}`;
    if (!prepared.ok) {
      Steward.ledger.add({ site: host, origin: caller, direction: "answered", channel: "ask", sent: "", decision: "refused", result: prepared.reason, note: `Asked: ${askText}` });
      if (typeof document !== "undefined") {
        AskWindow.render(host, null, prepared.reason, () => {});
      }
      return { ok: false, reason: prepared.reason };
    }
    const lineId = Steward.ledger.add({ site: host, origin: caller, direction: "answered", channel: "ask", sent: "", decision: "waiting", result: "", note: `Asked: ${askText}` });
    return new Promise(resolve => {
      let done = false;
      const finish = shared => {
        if (done) return;
        done = true;
        resolve(AskWindow.settle(args, caller, prepared, shared, lineId));
      };
      // Closing the window without a choice shares nothing.
      addEventListener("pagehide", () => {
        if (!done) {
          done = true;
          Steward.ledger.update(lineId, { decision: "not shared", result: "The window was closed without a choice." });
        }
      }, { once: true });
      AskWindow.render(host, { ...prepared, topic: TOPIC[args.kind] }, null, finish);
    });
  }

  /**
   * Draw the window.
   *
   * :param host: The asking site's host.
   * :param prepared: What prepare() worked out, or null with a refusal.
   * :param refusal: Why the steward will not answer, or null.
   * :param finish: Called with true or false when the visitor chooses.
   */
  static render(host, prepared, refusal, finish) {
    document.title = "Steward: another site is asking";
    const sheet = document.createElement("link");
    sheet.rel = "stylesheet";
    sheet.href = new URL("../styles.css", import.meta.url).href;
    document.head.append(sheet);
    document.body.className = "ask-window";
    const main = AskWindow.el("main", "", "ask-card");
    main.append(AskWindow.el("p", "Steward", "ask-brand"));
    main.append(AskWindow.el("h1", `${host} is asking your steward`));
    if (!prepared) {
      main.append(AskWindow.el("p", refusal, "ask-refusal"));
      main.append(AskWindow.el("p", "Nothing was shared. You can close this window."));
      document.body.replaceChildren(main);
      return;
    }
    main.append(AskWindow.el("p", prepared.question, "ask-question"));
    const answer = AskWindow.el("p", "", "ask-answer");
    answer.append(AskWindow.el("span", "Your steward's answer: "), AskWindow.el("strong", prepared.answer));
    main.append(answer);
    main.append(AskWindow.el("p", `Why: ${prepared.basis} ${host} doesn't see this reason.`, "ask-basis"));
    const after = prepared.left - 1;
    const afterWords = after > 0 ? `${after} more ${after === 1 ? "answer" : "answers"}` : "no more answers";
    main.append(AskWindow.el("p", `If you share it, ${host} gets only the answer "${prepared.answer}" and a reference number. It never sees your household. After that, it can get ${afterWords} about ${prepared.topic || "this"} today.`));
    const row = AskWindow.el("div", "", "ask-buttons");
    const share = AskWindow.el("button", "Share this answer", "button-primary");
    share.type = "button";
    const keep = AskWindow.el("button", "Don't share", "button-quiet");
    keep.type = "button";
    const choose = shared => {
      share.disabled = true;
      keep.disabled = true;
      const note = AskWindow.el("p", shared ? `Shared "${prepared.answer}" with ${host}. This window closes now.` : `Nothing was shared with ${host}. This window closes now.`, "ask-done");
      note.setAttribute("role", "status");
      main.append(note);
      finish(shared);
    };
    share.addEventListener("click", () => choose(true));
    keep.addEventListener("click", () => choose(false));
    row.append(share, keep);
    main.append(row);
    document.body.replaceChildren(main);
    keep.focus();
  }

  /**
   * :param tag: Tag name.
   * :param text: Text content.
   * :param className: Optional class.
   * :return: The element.
   */
  static el(tag, text, className = "") {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  /**
   * :param origin: An origin.
   * :return: Its host, or the text itself when it is not a URL.
   */
  static hostOf(origin) {
    try {
      return new URL(origin).host;
    } catch {
      return String(origin);
    }
  }
}
