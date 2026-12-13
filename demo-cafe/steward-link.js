// Asking the visitor's Steward, code to code. The "Ask my Steward" panel (steward-try.js)
// and the chat's filter_dishes (site-actions.js) both use StewardLink.ask().
//
// It loads the Steward's action bridge in a hidden frame with the runtime's own client
// (ActionBridgeClient: connect, request "execute", dispose) and calls ask_steward with up
// to 20 questions. The Steward answers only when the visitor opened this café from their
// Steward page; otherwise it says it isn't with the visitor. Nothing opens and nothing
// needs a click. The Steward's answers come back to this code, never through a model.
import { ActionBridgeClient } from "./runtime/action-transport.js";

/**
 * The Steward's action bridge page. The one place the café takes the Steward's address
 * from for asking; README.md "Hosting: what to change" lists it.
 */
export const STEWARD_BRIDGE_URL = "https://steward-home.pages.dev/bridge/action-bridge.html";

/**
 * The Steward's own page, where the visitor opens this café with their Steward along.
 */
export const STEWARD_HOME_URL = "https://steward-home.pages.dev/";

/**
 * Asks the visitor's Steward.
 */
export class StewardLink {
  /** The answers the Steward gives. */
  static ANSWERS = ["yes", "no", "unknown", "withheld"];

  /**
   * :param url: The Steward's bridge page.
   * :return: A new runtime client for it.
   */
  static newClient(url) {
    return new ActionBridgeClient(url, "Steward");
  }

  /**
   * Make a request id the Steward has not seen.
   *
   * :return: The id.
   */
  static requestId() {
    if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
      return `cafe-${globalThis.crypto.randomUUID()}`;
    }
    return `cafe-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  /**
   * Ask the Steward up to 20 questions in one ask.
   *
   * :param questions: ask_steward question items: {kind, values, context, amount?, currency?}.
   * :param purpose: What the answers are for, in a short sentence.
   * :param createClient: Makes the client, for tests.
   * :return: A promise of one outcome: {type: "answers", reference, answers} with one
   *   answer per question in order, {type: "not_with_you"}, {type: "refused", reason},
   *   {type: "unreachable"}, {type: "timeout"} or {type: "failed"}.
   */
  static async ask(questions, purpose, createClient = StewardLink.newClient) {
    const client = createClient(STEWARD_BRIDGE_URL);
    let connected = false;
    try {
      await client.connect();
      connected = true;
      const value = await client.request("execute", {
        name: "ask_steward",
        args: { purpose: String(purpose || "").slice(0, 200), questions: questions },
        requestId: StewardLink.requestId(),
        slyData: {},
      });
      return StewardLink.outcomeFromValue(value, questions.length);
    } catch (error) {
      if (!connected) {
        return { type: "unreachable" };
      }
      return /timed out/i.test(String(error && error.message)) ? { type: "timeout" } : { type: "failed" };
    } finally {
      client.dispose();
    }
  }

  /**
   * Turn the Steward's reply into an outcome. Anything but the expected shape is "failed".
   *
   * :param value: What ask_steward returned.
   * :param count: How many questions were sent.
   * :return: The outcome.
   */
  static outcomeFromValue(value, count) {
    if (value && value.ok === true && Array.isArray(value.answers) && value.answers.length === count
      && value.answers.every((item) => item && StewardLink.ANSWERS.includes(item.answer))) {
      return {
        type: "answers",
        reference: String(value.reference || "").slice(0, 40),
        answers: value.answers.map((item) => item.answer),
      };
    }
    if (value && value.ok === false) {
      if (value.reason_code === "not_with_you") {
        return { type: "not_with_you" };
      }
      return { type: "refused", reason: String(value.reason || "").slice(0, 300) };
    }
    return { type: "failed" };
  }
}
