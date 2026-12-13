// What this steward shares with other agent sites, through its action bridge. The build
// names this file in bridge/agent-manifest.json.
//
// - get_steward_card: a public read, for every site. It says what the steward can answer.
//   It runs in a hidden frame, whose storage is partitioned, so it reads no household data.
// - ask_steward: a yes/no question about the household, only from the sites listed in
//   steward.config.js. It runs in the steward's own top-level window (ask-window.js), where
//   the visitor sees the question and the computed answer and decides whether to share it.
import { allowedCallers } from "../steward.config.js";
import { ASK_KINDS } from "../js/answer.js";
import { AskWindow } from "./ask-window.js";

/**
 * Shares the steward card with everyone and the yes/no asks with the listed sites.
 */
class BridgeActions {
  /** The answers the steward can give, as other sites' agents read them. */
  static ANSWERS = [
    { kind: "allergen_conflict", description: "Does any item in values (ingredients or allergens of a dish or product) clash with an allergy in the visitor's household?" },
    { kind: "diet_fit", description: "Does a dish fit the household's diet? values: the diets the dish meets, such as vegetarian or halal." },
    { kind: "within_budget", description: "Is a price within the household's cap for a category? values[0]: the category, such as eating out; give amount and an ISO 4217 currency." },
  ];

  /**
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(BridgeActions.cardAction());
    actions.register(BridgeActions.askAction());
  }

  /**
   * :return: The get_steward_card definition.
   */
  static cardAction() {
    return {
      name: "get_steward_card",
      description: "Read what this steward can answer for its visitor: the kinds of yes/no question, and how answers are made. Holds no private data. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: ["*"],
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => BridgeActions.card(),
    };
  }

  /**
   * :return: The steward card.
   */
  static card() {
    return {
      ok: true,
      name: "Steward",
      answers: BridgeActions.ANSWERS.map(answer => ({ ...answer })),
      how: "Answers are computed by the steward's code from facts kept in the visitor's browser and shared only after the visitor approves each one in the steward's own window.",
    };
  }

  /**
   * :return: The ask_steward definition.
   */
  static askAction() {
    return {
      name: "ask_steward",
      description: "Ask the visitor's steward one yes/no question about their household. Pass kind, values and context exactly as asked. A window opens on the steward's site, where the visitor sees the question and the answer and chooses whether to share it. Returns ok true with answer yes, no or unknown and a reference; or ok false with a reason, such as the visitor not sharing. It never returns the visitor's list or cap.",
      effect: "write",
      availability: "bridge",
      callerOrigins: [...allowedCallers],
      confirmsInWindow: true,
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["kind", "values", "context"],
        properties: {
          kind: { type: "string", enum: ASK_KINDS, description: "allergen_conflict, diet_fit or within_budget." },
          values: { type: "array", minItems: 1, maxItems: 12, items: { type: "string", minLength: 1, maxLength: 40 }, description: "Ingredients or allergens; diets the dish meets; or, for within_budget, the category first." },
          amount: { type: "number", minimum: 0, maximum: 1000000, description: "within_budget: the price." },
          currency: { type: "string", minLength: 3, maxLength: 3, description: "within_budget: ISO 4217 code, such as USD." },
          context: { type: "string", minLength: 1, maxLength: 80, description: "What it is for, such as the dish name." },
        },
      },
      execute: AskWindow.start,
    };
  }
}

export const registerActions = BridgeActions.registerActions;
export { BridgeActions };
