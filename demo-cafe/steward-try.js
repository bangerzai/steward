// "Check a dish with your Steward": the visitor asks their Steward about one dish themselves,
// without the chat. index.html loads it with:
//   <script type="module" src="steward-try.js"></script>
//
// The question is built in code from the menu data only (App.question in script.js, the
// same code the chat's filter uses). "Ask my Steward" asks through StewardLink
// (steward-link.js) and shows the answer right here. The Steward answers only when the
// visitor opened this café from their Steward page; otherwise the panel says how to do
// that. An answer is kept with App.page.noteAnswer, marked as asked from this panel.
import { App } from "./script.js";
import { StewardLink, STEWARD_BRIDGE_URL, STEWARD_HOME_URL } from "./steward-link.js";

/**
 * The "Check a dish with your Steward" panel in the "Your Steward" section.
 */
export class StewardTry {
  /**
   * The one panel on the page. Set once below.
   */
  static panel = null;

  /**
   * What the panel tells the Steward the answer is for.
   */
  static PURPOSE = "The visitor is checking one dish on the menu before ordering.";

  /**
   * Find the panel's elements. Tests can replace how the Steward is asked.
   *
   * :param options: ask(questions, purpose) giving a promise of an outcome, as
   *   StewardLink.ask() does.
   */
  constructor(options = {}) {
    this.ask = options.ask || ((questions, purpose) => StewardLink.ask(questions, purpose));
    this.busy = false;
    this.dish = document.querySelector("#try-dish");
    this.topics = [
      document.querySelector("#try-topic-allergens"),
      document.querySelector("#try-topic-diet"),
      document.querySelector("#try-topic-budget"),
    ];
    this.questionText = document.querySelector("#try-question");
    this.sentList = document.querySelector("#try-sent");
    this.askButton = document.querySelector("#try-ask");
    this.status = document.querySelector("#try-status");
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
   * Build the exact question for one dish and one topic, from the menu data only, with
   * the question code the chat's filter uses.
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
    const question = App.question(kind, item);
    if (question === null) {
      return { ok: false, message: `We can't check ${item.name} with your Steward. Pick another dish.` };
    }
    return {
      ok: true,
      item: item,
      question: question,
      args: App.stewardArgs(question),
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
   * :param args: The question item from compose().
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
  }

  /**
   * Handle "Ask my Steward": ask, then show the outcome here.
   *
   * :return: A promise of the outcome, or the outcome at once when nothing was asked.
   */
  onAsk() {
    if (this.busy) {
      return this.show({ type: "busy" });
    }
    const composed = StewardTry.compose(this.dish.value, this.topic());
    if (!composed.ok) {
      this.status.replaceChildren(composed.message);
      return { type: "nothing" };
    }
    return this.run(composed);
  }

  /**
   * Ask the Steward and show and keep the outcome.
   *
   * :param composed: The question from compose().
   * :return: The outcome.
   */
  async run(composed) {
    this.setBusy(true);
    this.status.replaceChildren("Asking your Steward…");
    let outcome = null;
    try {
      outcome = await this.ask([composed.args], StewardTry.PURPOSE);
    } catch {
      outcome = { type: "failed" };
    } finally {
      this.setBusy(false);
    }
    if (outcome.type === "answers") {
      outcome = { type: "answer", answer: outcome.answers[0], reference: outcome.reference };
      App.page.noteAnswer(composed.question, outcome.answer, outcome.reference, "panel");
    }
    this.show(outcome, composed);
    return outcome;
  }

  /**
   * Turn the running state on or off. The button keeps focus when it had it.
   *
   * :param busy: True while an ask runs.
   */
  setBusy(busy) {
    this.busy = busy;
    this.render();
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
      case "not_with_you":
        return "Your Steward isn't with you on this visit, so we couldn't ask it. Go to your Steward page and open Saffron Table from there. Then your Steward answers for you.";
      case "refused":
        return outcome.reason
          ? `Your Steward didn't answer: ${outcome.reason}`
          : "Your Steward didn't answer and gave no reason. Try again later.";
      case "unreachable":
        return "We couldn't reach your Steward, so nothing was asked. Check your connection and try again.";
      case "timeout":
        return "Your Steward took too long to answer, so we stopped waiting and kept nothing. Try again.";
      case "busy":
        return "We're already waiting for your Steward.";
      default:
        return "Something went wrong while asking your Steward, so we kept no answer. Try again.";
    }
  }

  /**
   * Say what an answer means for the dish.
   *
   * :param outcome: An "answer" outcome.
   * :param composed: The question from compose().
   * :return: The sentence.
   */
  static answerMessage(outcome, composed) {
    const name = composed.item.name;
    const kind = composed.args.kind;
    if (outcome.answer === "withheld") {
      return "Your Steward chose not to answer that. We noted it in the answers above.";
    }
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
   * Show an outcome in the panel's live region. When the Steward isn't with the visitor,
   * the message ends with a link to the Steward page.
   *
   * :param outcome: The outcome.
   * :param composed: The question from compose(), for an answer.
   * :return: The outcome.
   */
  show(outcome, composed) {
    const parts = [StewardTry.outcomeMessage(outcome, composed)];
    if (outcome.type === "not_with_you") {
      const link = document.createElement("a");
      link.href = STEWARD_HOME_URL;
      link.textContent = "Your Steward page";
      parts.push(" ", link);
    }
    this.status.replaceChildren(...parts);
    return outcome;
  }
}

// Start only on the café's page, after script.js has made App.page.
if (typeof document !== "undefined" && App.page !== null && document.querySelector("#try-steward")) {
  StewardTry.panel = new StewardTry();
  StewardTry.panel.start();
}
