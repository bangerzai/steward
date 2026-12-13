// What this steward shares with other agent sites, through its action bridge. The build
// names this file in bridge/agent-manifest.json.
//
// Both actions run in the hidden Steward frame another site loads. Its storage is
// partitioned, so the frame itself reads no household data.
// - get_steward_card: a public read, for every site. It says what the steward can answer.
// - ask_steward: yes/no questions about the household, only from the places listed in
//   steward.config.js. The frame relays them (relay.js) to the visitor's own Steward tab,
//   which decides what to release and computes the answers (js/release.js).
import { allowedCallers, QUESTIONS_PER_ASK } from "../steward.config.js";
import { ASK_KINDS } from "../js/answer.js";
import { Relay } from "./relay.js";

/**
 * Shares the steward card with everyone and the yes/no asks with the listed places.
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
      how: "Answers come from the visitor's own Steward tab, when the visitor opened your site from their Steward page. The visitor chooses which topics their steward may answer; the steward holds back anything it is unsure about. Each answer is yes, no, unknown or withheld, computed in code from facts kept in the visitor's browser, with a reference. Nothing else is shared.",
    };
  }

  /**
   * :return: The ask_steward definition.
   */
  static askAction() {
    return {
      name: "ask_steward",
      description: `Ask the visitor's steward up to ${QUESTIONS_PER_ASK} yes/no questions about their household in one call. Give each question's kind, values and context exactly as asked, and purpose: what the answers are for. It answers only when the visitor opened this site from their Steward page; otherwise it returns ok false with reason_code not_with_you. Returns ok true with a reference and answers in the same order, each yes, no, unknown or withheld (the steward chose not to answer). It never returns the visitor's list or cap.`,
      effect: "read",
      availability: "bridge",
      callerOrigins: [...allowedCallers],
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["questions"],
        properties: {
          purpose: { type: "string", maxLength: 200, description: "What the answers are for, such as checking dishes for a lunch order." },
          questions: {
            type: "array",
            minItems: 1,
            maxItems: QUESTIONS_PER_ASK,
            description: "The questions, answered in this order.",
            items: {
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
          },
        },
      },
      execute: BridgeActions.ask,
    };
  }

  /**
   * The action's execute: relay the ask to the visitor's Steward tab.
   *
   * :param args: The validated ask.
   * :param context: The bridge's call details, with callerOrigin.
   * :return: A promise of the result.
   */
  static ask(args, context) {
    return Relay.ask(args, context?.callerOrigin);
  }
}

export const registerActions = BridgeActions.registerActions;
export { BridgeActions };
