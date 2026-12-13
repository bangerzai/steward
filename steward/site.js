// Mounts the assistant inside the page, and puts Steward's egress guard and disclosure
// ledger on the runtime's own hooks. Load it with:
//   <script type="module" src="site.js"></script>
//
// No runtime file is changed. Every contact with another site passes through the
// runtime's consent hook (engine.onConsent) before anything is fetched from that site,
// with the full request text. Steward replaces that hook:
//   1. Its code checks the text against the visitor's private entries, entry ids and
//      contact details. A blocked request never reaches the card: the agent gets the reason.
//   2. Only text that website_compose_request wrote may go. Anything else is blocked
//      the same way, so the model cannot write its own request.
//   3. The card then shows the full request, not only its first 140 characters.
//   4. The visitor's decision goes in the ledger. What came back is added from the
//      runtime's trace when the call ends.
// "Always allow" is remembered here, not in the runtime, so the guard runs on every call.
//
// It also gives the release decision (js/release.js) its judge: one headless call to the
// page's own AI model, outside the chat, when the visitor has connected one.
import { Steward } from "./js/app.js";
import { makeJudge } from "./js/judge.js";
import { checkOutbound, blockedNotice } from "./js/guard.js";
import { wasComposed } from "./js/compose.js";
import { TurnCheck, siteReportsRecall, replyAffirmsRecall } from "./js/turncheck.js";
import { DELETE_WORDS, peersByHost } from "./steward.config.js";
import { SiteActions } from "./site-actions.js";

/**
 * Boots the browser runtime in the page's assistant section.
 */
export class AssistantMount {
  /**
   * The first chat message once the visitor has a key.
   */
  static GREETING = "I'm your steward. I can check your things and pantry for recalls, work out what a late flight entitles you to, look into a business or hazards near home, and remember facts about your household. Before I contact another site, I show you the message and wait for your answer. When you open a place from this page, I also answer its yes-or-no questions within what you let me share.";

  /**
   * The confirmation dialog's words for each irreversible action.
   */
  static DIALOGS = {
    delete_everything: DELETE_WORDS,
  };

  /** What the agent is told when a request was not written by website_compose_request. */
  static NOT_COMPOSED = "Steward blocked this request because its code did not write it. Nothing was sent. Call website_compose_request and send its request word for word.";

  /** The ledger note for a message sent from the chat. */
  static CHAT_NOTE = "From the chat.";

  /** The note under the full message on a consent card. */
  static CARD_NOTE = "This is the whole message. It will be saved in your ledger.";

  /** Hosts the visitor chose "Always allow" for, until the page is reloaded. */
  static alwaysHosts = new Set();

  /** Allowed calls waiting for their result: {lineId, host, text}. */
  static pending = [];

  /** The newest answer text each partner host's agents gave, from the trace. */
  static lastAnswer = new Map();

  /**
   * Boot the runtime and report the result in the status line.
   *
   * :return: The runtime engine, or null when boot failed.
   */
  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;
      booted.engine.trace.addEventListener("event", AssistantMount.onTrace);
      Steward.findJudge = () => AssistantMount.judge();
      const needsKey = AssistantMount.needsKey(booted.engine);
      status.textContent = needsKey
        ? "To chat, connect an AI model in AI model settings, below the chat. The rest of the page works without one."
        : "Your steward is ready.";
      if (!needsKey) {
        AssistantMount.greet();
      }
      document.body.classList.add("assistant-ready");
      return booted.engine;
    } catch (error) {
      status.textContent = "The chat didn't load. Reload the page to try again. The rest of the page still works.";
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  /**
   * :param engine: The runtime's engine.
   * :return: True when the site uses a real model, does not pay for it, and has no key.
   */
  static needsKey(engine) {
    return !engine.mockLLM
      && !engine.publisherFundedLLM
      && (!engine.byokKey || engine.byokKey === "demo");
  }

  /**
   * The release judge: one chat call to the page's own model, with no tools, outside the
   * chat. It leaves the chat history and the chat on the page untouched.
   *
   * :param engine: The runtime's engine; the booted one by default.
   * :return: An async function (messages, signal) giving the model's reply text, or null
   *   when no model is connected.
   */
  static judge(engine = AssistantMount.engine) {
    return makeJudge(engine, AssistantMount.needsKey);
  }

  /**
   * Replace the runtime's general first chat message with GREETING.
   */
  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = AssistantMount.GREETING;
    }
  }

  /**
   * The site a consent card names, for the ledger.
   *
   * :param info: The consent info, with peerLabel and peerOrigin (a host).
   * :return: {site, origin}.
   */
  static siteOf(info) {
    const host = String(info.peerOrigin || "");
    const peers = peersByHost(host);
    const peer = peers.find(p => p.name === info.peerLabel) || (peers.length === 1 ? peers[0] : null);
    const origin = peer ? new URL(peer.network).origin : (/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(host) ? `http://${host}` : `https://${host}`);
    return { site: info.peerLabel || host, origin };
  }

  /**
   * The runtime's consent hook, with Steward's guard and ledger around the stock card.
   *
   * :param info: What the card shows: kind, peerLabel, peerOrigin and requestText.
   * :return: "allow" or "decline". Never "always", so the runtime asks again each time.
   * :raises Error: Steward's reason, when its guard blocks the request. The runtime then
   *   sends nothing and gives the agent this reason as an "Error from tool" message.
   */
  static async consent(info) {
    const text = String(info.requestText || "");
    const { site, origin } = AssistantMount.siteOf(info);
    const host = String(info.peerOrigin || "");
    const guard = checkOutbound(text, Steward.vault.privateValues(), Steward.vault.entryIds());
    if (!guard.ok) {
      Steward.ledger.add({
        site, origin, direction: "asked", channel: "chat", sent: guard.masked,
        decision: "blocked by steward", result: "Nothing was sent.",
        note: blockedNotice(site, guard.found),
      });
      AssistantMount.notify(blockedNotice(site, guard.found));
      throw new Error(guard.reason);
    }
    // Only text that website_compose_request wrote may leave from chat. Nothing private
    // was at risk, so the ledger records the attempt but no notice is shown.
    if (!wasComposed(text)) {
      Steward.ledger.add({
        site, origin, direction: "asked", channel: "chat", sent: text,
        decision: "blocked by steward", result: "Nothing was sent.",
        note: blockedNotice(site),
      });
      throw new Error(AssistantMount.NOT_COMPOSED);
    }
    const lineId = Steward.ledger.add({ site, origin, direction: "asked", channel: "chat", sent: text, decision: "waiting for you", note: AssistantMount.CHAT_NOTE });
    if (AssistantMount.alwaysHosts.has(host)) {
      Steward.ledger.update(lineId, { decision: "allowed (always, this visit)" });
      AssistantMount.pending.push({ lineId, host, text, site, origin });
      return "allow";
    }
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.showFullRequest(text);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    AssistantMount.keepFocusInChat();
    if (decision === "decline") {
      Steward.ledger.update(lineId, { decision: "declined", result: "Nothing was sent." });
      return "decline";
    }
    if (decision === "always") {
      AssistantMount.alwaysHosts.add(host);
    }
    Steward.ledger.update(lineId, { decision: decision === "always" ? "allowed (always, this visit)" : "allowed" });
    AssistantMount.pending.push({ lineId, host, text, site, origin });
    return "allow";
  }

  /**
   * Show the whole request on the newest consent card, and that the steward's code
   * wrote it.
   *
   * :param text: The full request.
   */
  static showFullRequest(text) {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    if (!card) {
      return;
    }
    const line = card.querySelector(".ns-consent-req");
    if (line) {
      line.textContent = `“${text}”`;
      line.classList?.add("steward-full-request");
    }
    const who = document.createElement("div");
    who.className = "steward-card-note";
    who.textContent = AssistantMount.CARD_NOTE;
    line?.after ? line.after(who) : card.append?.(who);
  }

  /**
   * Add what came back to the ledger, from the runtime's trace.
   *
   * :param message: A trace event.
   */
  static onTrace(message) {
    const ev = message.detail || {};
    const warning = AssistantMount.turnCheck.onTrace(ev);
    if (ev.kind === "run" && ev.phase === "end") {
      AssistantMount.finishTurn(warning, AssistantMount.turnCheck.lastReply || String(ev.answerPreview || ""));
      return;
    }
    if (ev.phase === "note" && ev.kind === "agent_result" && typeof ev.text === "string") {
      AssistantMount.lastAnswer.set(ev.origin, ev.text);
      return;
    }
    if (ev.phase !== "end" || ev.kind !== "tool" || ev.toolKind !== "remote network") {
      return;
    }
    const args = ev.args || {};
    const sent = typeof args.request === "string" ? args.request : JSON.stringify(args);
    const index = AssistantMount.pending.findIndex(p => p.text === sent);
    if (index < 0) {
      return;
    }
    const [call] = AssistantMount.pending.splice(index, 1);
    const result = ev.status === "error"
      ? `No answer: ${ev.error || "the call failed"}`
      : (AssistantMount.lastAnswer.get(call.host) || ev.resultPreview || "(empty answer)");
    Steward.ledger.update(call.lineId, { result: result.slice(0, 2000) });
    if (ev.status !== "error" && result !== "(empty answer)" && result.trim()) {
      AssistantMount.turnAnswers.push({ site: call.site, origin: call.origin, text: result });
    }
  }

  /** The sites' answers in the turn now running: {site, origin, text}. */
  static turnAnswers = [];

  /** The longest site answer shown under a reply, as in the ledger. */
  static ANSWER_LIMIT = 2000;

  /**
   * At the end of a visitor's turn, put the code's own lines under the reply: the
   * no-change line, a warning for each site whose recall the reply does not pass on, then each
   * site's answer word for word.
   *
   * :param warning: The no-change warning, or null.
   * :param reply: The assistant's reply.
   * :return: The elements, in the order they go under the reply.
   */
  static finishTurn(warning, reply) {
    const answers = AssistantMount.turnAnswers.splice(0);
    const lines = [];
    if (warning) {
      AssistantMount.warnings.push(warning);
      AssistantMount.notify(warning);
      lines.push(AssistantMount.checkLine(warning));
    }
    const blocks = [];
    for (const answer of answers) {
      const block = AssistantMount.answerBlock(answer);
      const reported = siteReportsRecall(answer.text);
      block.open = reported;
      if (reported && !replyAffirmsRecall(reply)) {
        const text = `${answer.site} reported a recall that the reply above doesn't mention. Read its answer below.`;
        AssistantMount.warnings.push(text);
        AssistantMount.notify(text);
        lines.push(AssistantMount.checkLine(text));
      }
      blocks.push(block);
    }
    const elements = [...lines, ...blocks];
    if (elements.length) {
      AssistantMount.placeAfterReply(elements);
    }
    return elements;
  }

  /**
   * :param text: A line the steward's code writes under a reply.
   * :return: The element.
   */
  static checkLine(text) {
    const line = document.createElement("div");
    line.className = "ns-msg bot steward-turn-check";
    line.textContent = text;
    return line;
  }

  /**
   * :param answer: {site, origin, text}.
   * :return: A closed details element with the site's answer as plain text.
   */
  static answerBlock(answer) {
    const block = document.createElement("details");
    block.className = "ns-msg bot steward-site-answer";
    const summary = document.createElement("summary");
    summary.textContent = `${answer.site}'s answer, unedited`;
    const body = document.createElement("div");
    body.className = "steward-site-answer-text";
    // The text scrolls when long, so it takes keyboard focus and has a name.
    body.setAttribute("tabindex", "0");
    body.setAttribute("role", "region");
    body.setAttribute("aria-label", `${answer.site}'s answer`);
    const cut = answer.text.length > AssistantMount.ANSWER_LIMIT;
    body.textContent = cut ? answer.text.slice(0, AssistantMount.ANSWER_LIMIT) : answer.text;
    const note = document.createElement("p");
    note.className = "steward-site-answer-note";
    // The ledger keeps the same first 2,000 characters, so it holds no more than this.
    note.textContent = `${cut ? `Shortened to ${AssistantMount.ANSWER_LIMIT.toLocaleString("en-US")} characters. ` : ""}Also saved in your ledger.`;
    block.append(summary, body, note);
    return block;
  }

  /**
   * Put elements last in the chat, after the reply. The runtime adds the reply bubble
   * only after the turn's trace ends, so they wait for the next change to the chat list
   * (or 1.5 seconds).
   *
   * :param elements: The elements, in order.
   */
  static placeAfterReply(elements) {
    const msgs = document.querySelector("#ns-msgs");
    if (!msgs?.append || typeof MutationObserver === "undefined") {
      return;
    }
    let placed = false;
    const observer = new MutationObserver(() => setTimeout(place, 0));
    function place() {
      if (placed) return;
      placed = true;
      observer.disconnect();
      msgs.append(...elements);
      msgs.scrollTop = msgs.scrollHeight;
    }
    observer.observe(msgs, { childList: true });
    setTimeout(place, 1500);
  }

  /** Every warning line the code put under a reply this visit, newest last. */
  static warnings = [];

  /** The no-change check, fed by onTrace. */
  static turnCheck = new TurnCheck(Steward.vault, () => {
    const last = AssistantMount.engine?.history?.at(-1);
    return last?.role === "assistant" ? last.content : null;
  });

  /**
   * Show a short notice on the page.
   *
   * :param text: The notice.
   */
  static notify(text) {
    if (typeof window !== "undefined" && typeof CustomEvent !== "undefined") {
      window.dispatchEvent(new CustomEvent("steward:notice", { detail: text }));
    }
  }

  /**
   * Ask the visitor to confirm actions before they run.
   *
   * :param items: The actions waiting for confirmation.
   * :return: True when the visitor confirms.
   * :raises Error: The site's reason, when its own check refuses the action.
   */
  static async review(items) {
    let confirmed = false;
    const pageOrigin = new URL(document.URL).origin;
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(AssistantMount.DIALOGS, item.action)) {
          throw new Error(`Nothing ran. "${AssistantMount.DIALOGS[item.action].confirm}" needs its own confirmation, so ask the assistant to do that on its own.`);
        }
      }
    }
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const content = AssistantMount.dialogContent(items[0]);
      if (content.refusal) {
        throw new Error(content.refusal);
      }
      confirmed = await new Promise(AssistantMount.openDialog.bind(null, content));
    } else {
      confirmed = await AssistantMount.defaultReview(items);
    }
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  /**
   * Name the newest consent card after its title, and focus its title when focus is in
   * the chat or on the page body.
   */
  static focusConsentCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) {
      return;
    }
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) {
      return;
    }
    title.tabIndex = -1;
    title.focus();
  }

  /**
   * :param item: An action waiting for confirmation.
   * :return: The dialog's words, details, exact call and the site's refusal, if any.
   */
  static dialogContent(item) {
    let details = {};
    try {
      details = AssistantMount.reviewDetails(item.action, item.arguments) || {};
    } catch (error) {
      console.error("Could not add details to the confirmation dialog", error);
    }
    return {
      ...AssistantMount.DIALOGS[item.action],
      details: details,
      refusal: details.refusal,
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  /**
   * :param action: The action name.
   * :param args: The action's arguments.
   * :return: Details by label, {refusal: reason}, or {}.
   */
  static reviewDetails(action, args) {
    if (action === "delete_everything") {
      const check = SiteActions.deleteCheck();
      if (!check.ok) {
        return { refusal: check.reason };
      }
      return {
        "Household entries": String(check.entries),
        "Ledger lines": String(check.ledgerLines),
        "Where": "This browser only. Other sites keep what they were sent.",
      };
    }
    return {};
  }

  /**
   * Open the confirmation dialog.
   *
   * :param content: What the dialog says, from dialogContent().
   * :param resolve: Receives true when the visitor confirms.
   */
  static openDialog(content, resolve) {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    dialog.setAttribute("aria-labelledby", "assistant-review-title");
    const heading = document.createElement("h2");
    heading.id = "assistant-review-title";
    heading.textContent = content.title;
    heading.tabIndex = -1;
    heading.autofocus = true;
    const sentence = document.createElement("p");
    sentence.textContent = content.sentence;
    dialog.append(heading, sentence);
    const exact = document.createElement("details");
    const exactLabel = document.createElement("summary");
    exactLabel.textContent = "Technical details";
    const exactText = document.createElement("pre");
    exactText.textContent = content.exact;
    exact.append(exactLabel, exactText);
    const entries = Object.entries(content.details);
    if (entries.length) {
      const list = document.createElement("dl");
      for (const [label, value] of entries) {
        const term = document.createElement("dt");
        term.textContent = label;
        const description = document.createElement("dd");
        description.textContent = String(value);
        list.append(term, description);
      }
      dialog.append(list);
    } else {
      exact.open = true;
    }
    const confirmButton = document.createElement("button");
    confirmButton.textContent = content.confirm;
    confirmButton.className = "button-danger";
    confirmButton.addEventListener("click", dialog.close.bind(dialog, "confirm"));
    const declineButton = document.createElement("button");
    declineButton.className = "assistant-decline";
    declineButton.textContent = content.decline;
    declineButton.addEventListener("click", dialog.close.bind(dialog, "decline"));
    dialog.addEventListener("close", AssistantMount.finishDialog.bind(null, dialog, resolve));
    dialog.append(exact, confirmButton, declineButton);
    document.body.append(dialog);
    dialog.showModal();
  }

  /**
   * :param dialog: The dialog that just closed.
   * :param resolve: Receives true when the visitor pressed the confirm button.
   */
  static finishDialog(dialog, resolve) {
    dialog.remove();
    resolve(dialog.returnValue === "confirm");
  }

  /**
   * Put focus back in the chat input when a dialog or card left it on the page body.
   */
  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
  }
}

// Boot only in a browser. Node tests import this file to check its hooks.
if (typeof window !== "undefined") {
  await AssistantMount.start();
}
