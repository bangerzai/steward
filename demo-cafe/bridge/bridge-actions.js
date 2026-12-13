// The actions this site shares with other agent sites, through its action bridge.
// bridge/agent-manifest.json loads this module in the bridge frame, which has no café
// page. So it reads the menu from script.js and fetches the page's HTML for its facts.
// Both reads have the names the page's own actions have (site-actions.js), so the
// network's instructions fit both. Nothing that belongs to one visitor is shared: no
// cart, no order and no Steward answers.
import { App } from "../script.js";
import { SiteActions } from "../site-actions.js";
// Parsing a page needs the runtime's Trusted Types policy where the site turns them on.
import { trustedHtml } from "../runtime/trusted-types.js";

/**
 * Shares two reads with every agent site: the menu with the page's facts, and the dish
 * filter. Both return only what the public page shows, so callerOrigins is "*".
 */
class BridgeActions {
  /**
   * The sites allowed to call these reads: every site, since they show only public facts.
   */
  static CALLERS = ["*"];

  /**
   * The site's page, next to this folder.
   */
  static PAGE = new URL("../index.html", import.meta.url).href;

  /**
   * Register the shared reads with the bridge's registry.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(BridgeActions.getMenuAction());
    actions.register(BridgeActions.filterDishesAction());
  }

  /**
   * Describe the shared read of the menu and the page's facts.
   *
   * :return: The action definition.
   */
  static getMenuAction() {
    return {
      name: "get_menu",
      description: "Read Saffron Table's menu (ids, prices in GBP, ingredients, allergens, diet labels) and the page's facts with links: demo note, prices, kitchen, Steward, address and opening hours. Changes nothing.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: BridgeActions.getMenu,
    };
  }

  /**
   * Describe the shared dish filter. It is the page's own filter, without the Steward.
   *
   * :return: The action definition.
   */
  static filterDishesAction() {
    return {
      ...SiteActions.filterDishesAction(false),
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
    };
  }

  /**
   * Read the menu, and the facts from the page's HTML.
   *
   * :return: A promise of the menu and the page's facts.
   */
  static async getMenu() {
    const page = await BridgeActions.readPage(BridgeActions.PAGE);
    return {
      menu: App.menuState(),
      pageFacts: App.factsIn(page),
    };
  }

  /**
   * Fetch one of the site's pages and parse it, so its facts can be read as on the page.
   *
   * :param url: The page's address.
   * :return: A promise of the parsed document, with links resolved against the page.
   * :raises Error: When there is no DOMParser, or the page cannot be read.
   */
  static async readPage(url) {
    // Check first: Node has fetch but no DOMParser, so a test never sends a real request.
    if (typeof DOMParser === "undefined") {
      throw new Error("Reading the site's page needs a browser.");
    }
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`The site's page answered ${response.status}.`);
    }
    const page = new DOMParser().parseFromString(trustedHtml(await response.text()), "text/html");
    // A parsed page resolves links against this frame's address. A base element makes
    // them resolve against the page's own address, as they do on the page.
    const base = page.createElement("base");
    base.href = url;
    page.head.prepend(base);
    return page;
  }
}

export const registerActions = BridgeActions.registerActions;
