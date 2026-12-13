// Registers Saffron Table's operations with the agent runtime.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
//
// Each action wraps a method on App, the class script.js exports, so the assistant and
// the page's own buttons share one set of rules. This module imports script.js by the
// same URL index.html loads it from, so both use the same page state.
import { App } from "./script.js";

/**
 * Describes the café page's operations as actions the agents can call.
 *
 * The runtime checks arguments against inputSchema before execute runs, and asks the
 * visitor to confirm "irreversible" actions first. Operations refuse bad input by
 * returning {ok: false, reason, field} and change nothing then.
 */
export class SiteActions {
  /**
   * Register every site action with the runtime.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(SiteActions.getMenuAction());
    actions.register(SiteActions.filterDishesAction(true));
    actions.register(SiteActions.noteStewardAnswerAction());
    actions.register(SiteActions.addToCartAction());
    actions.register(SiteActions.setCartQuantitiesAction());
    actions.register(SiteActions.placeDemoOrderAction());
  }

  /**
   * Describe the read action that returns the page's data and current state.
   *
   * :return: The action definition.
   */
  static getMenuAction() {
    return {
      name: "get_menu",
      description: "Read the menu (ids, prices in GBP, ingredients, allergens, diet labels), the page's facts with links (demo note, prices, kitchen, Steward, address, opening hours), the cart with its version, the latest demo order and the Steward's answers kept in this tab. Call it before answering about any of these, and again in each turn that needs it.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: SiteActions.getMenu,
    };
  }

  /**
   * Return a fresh copy of the page state.
   *
   * :return: The page state as plain JSON data.
   */
  static getMenu() {
    return App.page.getState();
  }

  /**
   * Describe the read that filters the menu in code. The page and the action bridge
   * share this definition; only the page keeps the Steward's answers.
   *
   * :param withSteward: True on the page, where the Steward can be asked.
   * :return: The action definition.
   */
  static filterDishesAction(withSteward) {
    const steward = withSteward
      ? " With concerns, also returns steward_request and steward_note: send steward_request unchanged as the request to steward, then call website_note_steward_answer, then this again. Recommend only dishes marked cleared."
      : "";
    return {
      name: "filter_dishes",
      description: `Filter the menu in code; never filter or add up prices yourself. Pass concerns for what the visitor raised (for plain recommendations: allergens), and exclude_allergens, diet or max_price only for what the visitor said themselves. Returns dishes and left_out with reasons.${steward}`,
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        properties: {
          concerns: {
            type: "array",
            maxItems: 3,
            items: {
              type: "string",
              enum: Object.keys(App.CONCERNS),
            },
            description: "What to check with the visitor's Steward.",
          },
          exclude_allergens: {
            type: "array",
            maxItems: App.ALLERGENS.length,
            items: {
              type: "string",
              enum: App.ALLERGENS,
            },
            description: "Allergens the visitor named themselves.",
          },
          diet: {
            type: "string",
            enum: App.DIETS,
            description: "A diet the visitor named themselves.",
          },
          max_price: {
            type: "number",
            minimum: 0,
            maximum: 1000,
            description: "Highest dish price in GBP the visitor named themselves.",
          },
        },
      },
      execute: withSteward ? SiteActions.filterOnPage : SiteActions.filterWithoutSteward,
    };
  }

  /**
   * Filter the menu with the Steward's answers kept on this page.
   *
   * :param args: The validated arguments.
   * :return: The filter result.
   */
  static filterOnPage(args) {
    return App.filterDishes(args, App.page.answers);
  }

  /**
   * Filter the menu where the Steward cannot be asked, as in the action bridge.
   *
   * :param args: The validated arguments.
   * :return: The filter result.
   */
  static filterWithoutSteward(args) {
    return App.filterDishes(args, null);
  }

  /**
   * Describe the write that keeps one answer the visitor's Steward shared.
   *
   * :return: The action definition.
   */
  static noteStewardAnswerAction() {
    return {
      name: "note_steward_answer",
      description: "Call it only when the visitor asks for a recommendation or check and steward answered in this turn. Keeps the yes/no answer on the page (the visitor can forget it there), so website_filter_dishes can use it. Never call it with an answer steward did not give.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["request", "answer"],
        properties: {
          request: {
            type: "string",
            maxLength: App.MAX_REQUEST,
            description: "The steward_request you sent, unchanged.",
          },
          answer: {
            type: "string",
            enum: ["yes", "no", "unknown"],
            description: "The answer from steward's reply.",
          },
          reference: {
            type: "string",
            maxLength: 40,
            description: "The reference from steward's reply, if any.",
          },
        },
      },
      execute: SiteActions.noteStewardAnswer,
    };
  }

  /**
   * Keep the answer through the page's own operation.
   *
   * :param args: The validated arguments.
   * :return: The recorded answer, or a refusal.
   */
  static noteStewardAnswer(args) {
    return App.page.noteAnswer(args.request, args.answer, args.reference);
  }

  /**
   * Describe the write that adds dishes to the cart.
   *
   * :return: The action definition.
   */
  static addToCartAction() {
    return {
      name: "add_to_cart",
      description: "Call it only when the visitor asks. Adds a quantity of one dish to the visible cart, keeping the rest. Returns the cart with its new version, or ok false with a reason. Does not place an order.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["id", "quantity"],
        properties: {
          id: {
            type: "string",
            enum: App.page.catalogIds(),
            description: "Menu id.",
          },
          quantity: {
            type: "integer",
            minimum: 1,
            maximum: 99,
            description: "How many to add.",
          },
        },
      },
      execute: SiteActions.addToCart,
    };
  }

  /**
   * Add dishes through the page's own cart operation.
   *
   * :param args: The validated arguments with id and quantity.
   * :return: The updated cart, or a refusal.
   */
  static addToCart(args) {
    return App.page.addItem(args.id, args.quantity);
  }

  /**
   * Describe the write that sets exact quantities, which also removes dishes.
   *
   * :return: The action definition.
   */
  static setCartQuantitiesAction() {
    return {
      name: "set_cart_quantities",
      description: "Call it only when the visitor asks to change or remove dishes. Sets the exact quantity of each listed dish; 0 removes it, and dishes not listed stay. Returns the cart with its new version, or ok false with a reason.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["items"],
        properties: {
          items: {
            type: "array",
            minItems: 1,
            maxItems: App.MENU.length,
            description: "One line per dish to change.",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["id", "quantity"],
              properties: {
                id: {
                  type: "string",
                  enum: App.page.catalogIds(),
                  description: "Menu id.",
                },
                quantity: {
                  type: "integer",
                  minimum: 0,
                  maximum: 99,
                  description: "The new quantity; 0 removes the dish.",
                },
              },
            },
          },
        },
      },
      execute: SiteActions.setCartQuantities,
    };
  }

  /**
   * Set quantities through the page's own cart operation.
   *
   * :param args: The validated arguments with items.
   * :return: The updated cart, or a refusal.
   */
  static setCartQuantities(args) {
    return App.page.setQuantities(args.items);
  }

  /**
   * Describe the irreversible demo order that the visitor must confirm.
   *
   * :return: The action definition.
   */
  static placeDemoOrderAction() {
    return {
      name: "place_demo_order",
      description: "Place the demo order for the whole current cart. First ask for a name for the order and eat in or takeaway. In the turn you call it, first call website_get_menu and wait for its result: this needs its current cart version, and results from earlier turns are not kept. The browser asks the visitor to confirm. The site refuses a stale expectedVersion. Returns the order with its number. No payment is taken.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["customerName", "service", "expectedVersion"],
        properties: {
          customerName: {
            type: "string",
            maxLength: 60,
            description: "The name for the order, as the visitor gave it.",
          },
          service: {
            type: "string",
            enum: Object.keys(App.SERVICES),
            description: "Eat in or takeaway, as the visitor chose.",
          },
          expectedVersion: {
            type: "integer",
            minimum: 0,
            description: "The latest cart version in this turn: from website_get_menu, or from a cart change made after that read.",
          },
        },
      },
      execute: SiteActions.placeDemoOrder,
    };
  }

  /**
   * Place the order through the same operation the page's own form uses.
   *
   * :param args: The validated, visitor-confirmed arguments.
   * :return: The order receipt, or {ok: false, reason} when the site refuses the order.
   */
  static placeDemoOrder(args) {
    return App.page.placeOrder(args);
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = SiteActions.registerActions;
