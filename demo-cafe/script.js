// Saffron Table's page: the menu, the dish filter, what the visitor's Steward shared, the
// cart, the order form and the demo order. The page's own buttons and form, and the
// assistant (site-actions.js and site.js), call the same methods on App.page, so both
// follow one set of rules. Saffron Table is a fictional demo café.

/**
 * Runs the Saffron Table page and keeps its state in page memory.
 *
 * One instance, App.page, exists per page. Its operations check their whole input first,
 * refuse by returning {ok: false, reason, field} and change nothing then. Focus moves and
 * form resets stay in the page's own handlers, so the assistant never moves focus or
 * erases what the visitor typed.
 */
export class App {
  /**
   * The 14 major allergens of EU food law, in the order the page lists them.
   */
  static ALLERGENS = [
    "gluten", "crustaceans", "eggs", "fish", "peanuts", "soy", "milk",
    "tree nuts", "celery", "mustard", "sesame", "sulphites", "lupin", "molluscs",
  ];

  /**
   * The diet labels the menu uses.
   */
  static DIETS = ["vegetarian", "vegan", "halal", "gluten-free"];

  /**
   * What a visitor can ask the Steward about, and the Steward's question kind for each.
   */
  static CONCERNS = {
    allergens: "allergen_conflict",
    diet: "diet_fit",
    budget: "within_budget",
  };

  /**
   * The only category this café asks the Steward's budget about.
   */
  static BUDGET_CATEGORY = "eating out";

  /**
   * The Steward's limits on one question: values and context length.
   */
  static MAX_VALUES = 12;
  static MAX_CONTEXT = 80;

  /**
   * The most questions the Steward takes in one ask.
   */
  static MAX_QUESTIONS = 20;

  /**
   * The menu. Prices are integer pence. This is the data the assistant reads.
   */
  static MENU = [
    {
      id: "shakshuka",
      name: "Shakshuka with sourdough",
      price: 950,
      ingredients: "Eggs baked in spiced tomato and pepper sauce, sourdough toast",
      allergens: ["gluten", "eggs"],
      diets: ["vegetarian"],
    },
    {
      id: "squash_soup",
      name: "Roast squash soup",
      price: 650,
      ingredients: "Roast squash, onion, celery, vegetable stock, pumpkin seeds",
      allergens: ["celery"],
      diets: ["vegetarian", "vegan", "halal", "gluten-free"],
    },
    {
      id: "chickpea_curry",
      name: "Chickpea and spinach curry",
      price: 1050,
      ingredients: "Chickpeas, spinach, tomato, coconut milk, mustard seeds, basmati rice",
      allergens: ["mustard"],
      diets: ["vegetarian", "vegan", "halal", "gluten-free"],
    },
    {
      id: "falafel_wrap",
      name: "Falafel wrap",
      price: 850,
      ingredients: "Falafel made with lupin flour, tahini, pickled cabbage, flatbread",
      allergens: ["gluten", "sesame", "lupin"],
      diets: ["vegetarian", "vegan", "halal"],
    },
    {
      id: "mushroom_risotto",
      name: "Mushroom risotto",
      price: 1200,
      ingredients: "Arborio rice, mushrooms, white wine, vegetarian hard cheese, butter, celery",
      allergens: ["milk", "celery", "sulphites"],
      diets: ["vegetarian", "gluten-free"],
    },
    {
      id: "peanut_noodles",
      name: "Peanut noodle salad",
      price: 1000,
      ingredients: "Wheat noodles, peanut sauce, soy sauce, sesame, crunchy vegetables",
      allergens: ["gluten", "peanuts", "soy", "sesame"],
      diets: ["vegetarian", "vegan"],
    },
    {
      id: "chicken_shawarma",
      name: "Chicken shawarma plate",
      price: 1350,
      ingredients: "Spiced halal chicken, garlic yoghurt, flatbread, salad, tahini",
      allergens: ["gluten", "milk", "sesame"],
      diets: ["halal"],
    },
    {
      id: "kedgeree",
      name: "Smoked haddock kedgeree",
      price: 1300,
      ingredients: "Smoked haddock, rice, boiled egg, butter, curry spices",
      allergens: ["eggs", "fish", "milk"],
      diets: ["gluten-free"],
    },
    {
      id: "prawn_salad",
      name: "Prawn and avocado salad",
      price: 1250,
      ingredients: "Prawns, avocado, leaves, mustard mayonnaise",
      allergens: ["crustaceans", "eggs", "mustard"],
      diets: ["gluten-free"],
    },
    {
      id: "mussels",
      name: "Mussels in white wine",
      price: 1450,
      ingredients: "Mussels, white wine, cream, celery, sourdough",
      allergens: ["gluten", "milk", "celery", "sulphites", "molluscs"],
      diets: [],
    },
    {
      id: "almond_cake",
      name: "Orange and almond cake",
      price: 450,
      ingredients: "Ground almonds, orange, eggs, sugar",
      allergens: ["eggs", "tree nuts"],
      diets: ["vegetarian", "gluten-free"],
    },
  ];

  /**
   * Facts that only the page's HTML holds, by topic, with the id of the element that
   * holds each one.
   */
  static FACTS = {
    demo: "demo-banner",
    prices: "menu-note",
    kitchen: "kitchen-note",
    steward: "steward-note",
    address: "visit-note",
    openingHours: "opening-hours",
  };

  /**
   * The order services, with the words the page shows for each.
   */
  static SERVICES = {
    eat_in: "Eat in",
    takeaway: "Takeaway",
  };

  /**
   * The page object that the page, site-actions.js and site.js share. Set once below.
   */
  static page = null;

  /**
   * Find the page's elements and start with an empty cart and no Steward answers.
   */
  constructor() {
    // Cart: menu id -> quantity, in the order the items were first added.
    this.cart = new Map();
    // Goes up on every cart change, so an order never uses a cart the visitor did not see.
    this.version = 0;
    this.latestOrder = null;
    this.nextOrder = 1001;
    // The answers the visitor's Steward gave in this tab: yes, no, unknown or withheld.
    // Never their conditions.
    this.answers = [];
    this.form = document.querySelector("#order-form");
    this.nameField = document.querySelector("#customer-name");
    this.service = document.querySelector("#service");
    this.cartList = document.querySelector("#cart-items");
    this.confirmation = document.querySelector("#confirmation");
    this.answerList = document.querySelector("#steward-answers");
  }

  /**
   * Format integer pence as the page shows them, such as "£9.50".
   *
   * :param pence: The amount in pence.
   * :return: The amount in pounds sterling.
   */
  static money(pence) {
    return new Intl.NumberFormat("en-GB", {
      style: "currency",
      currency: "GBP",
    }).format(pence / 100);
  }

  /**
   * Find a menu item by id.
   *
   * :param id: The menu id.
   * :return: The menu item, or null when no item has that id.
   */
  static findItem(id) {
    for (const item of App.MENU) {
      if (item.id === id) {
        return item;
      }
    }
    return null;
  }

  /**
   * Build a refusal: nothing changed, and the reason says what to fix.
   *
   * :param reason: The message for the visitor.
   * :param field: The input the message is about.
   * :return: The refusal.
   */
  static refusal(reason, field) {
    return {
      ok: false,
      reason: reason,
      field: field,
    };
  }

  /**
   * Collapse the white space in page text, as a reader sees it.
   *
   * :param text: The text.
   * :return: The text on one line, trimmed.
   */
  static plain(text) {
    return String(text).replace(/\s+/g, " ").trim();
  }

  /**
   * Create an element with optional text and class. textContent keeps input as data.
   *
   * :param tag: The tag name.
   * :param text: The text, or undefined for none.
   * :param className: The class, or undefined for none.
   * :return: The new element.
   */
  static element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) {
      node.textContent = text;
    }
    if (className) {
      node.className = className;
    }
    return node;
  }

  /**
   * Create a button with an accessible label.
   *
   * :param text: The visible text.
   * :param label: The aria-label.
   * :param handler: The click handler.
   * :return: The new button.
   */
  static button(text, label, handler) {
    const node = App.element("button", text);
    node.type = "button";
    node.setAttribute("aria-label", label);
    node.addEventListener("click", handler);
    return node;
  }

  /**
   * Connect the form and buttons and render the menu, the cart and the Steward answers.
   */
  start() {
    this.form.addEventListener("input", this.clearMessage.bind(this));
    this.form.addEventListener("submit", this.onSubmit.bind(this));
    document.querySelector("#forget-steward").addEventListener("click", this.forgetFromButton.bind(this));
    this.renderMenu();
    this.renderCart();
    this.renderAnswers();
  }

  /**
   * List the menu ids, for the assistant's action schemas.
   *
   * :return: The ids in menu order.
   */
  catalogIds() {
    const ids = [];
    for (const item of App.MENU) {
      ids.push(item.id);
    }
    return ids;
  }

  /**
   * Describe a dish's allergens as the page shows them.
   *
   * :param item: The menu item.
   * :return: The sentence.
   */
  static allergenText(item) {
    return item.allergens.length ? `Allergens: ${item.allergens.join(", ")}.` : "None of the 14 major allergens.";
  }

  /**
   * Write a diet label as the page shows it, such as "Gluten-free".
   *
   * :param diet: A label from DIETS.
   * :return: The label in sentence case.
   */
  static dietLabel(diet) {
    return diet.charAt(0).toUpperCase() + diet.slice(1);
  }

  /**
   * Render one article per menu item, each with its own Add to order button.
   */
  renderMenu() {
    const list = document.querySelector("#menu-items");
    for (const item of App.MENU) {
      const article = App.element("article", undefined, "dish");
      const heading = App.element("div", undefined, "dish-heading");
      heading.append(App.element("h3", item.name), App.element("strong", App.money(item.price), "price"));
      const tags = App.element("p", undefined, "diets");
      for (const diet of item.diets) {
        tags.append(App.element("span", App.dietLabel(diet), "tag"));
      }
      article.append(heading, App.element("p", item.ingredients, "ingredients"),
        App.element("p", App.allergenText(item), "allergens"), tags,
        App.button("Add to order", `Add ${item.name} to your order`, this.stepFromButton.bind(this, item.id, 1)));
      list.append(article);
    }
  }

  /**
   * Add up the cart.
   *
   * :return: The total in pence.
   */
  cartTotal() {
    let total = 0;
    for (const [id, quantity] of this.cart) {
      total += App.findItem(id).price * quantity;
    }
    return total;
  }

  /**
   * Read the page's data and state for the assistant: the menu, the page-only facts, the
   * cart with its version, the latest demo order and the Steward's answers in this tab.
   *
   * :return: The state as plain JSON, with copies rather than live objects.
   */
  getState() {
    return {
      menu: App.menuState(),
      pageFacts: this.pageFacts(),
      cart: this.cartState(),
      latestOrder: this.latestOrder === null ? null : JSON.parse(JSON.stringify(this.latestOrder)),
      stewardAnswers: JSON.parse(JSON.stringify(this.answers)),
    };
  }

  /**
   * Describe the menu with prices as the page shows them.
   *
   * :return: One entry per menu item.
   */
  static menuState() {
    const menu = [];
    for (const item of App.MENU) {
      menu.push(App.dishState(item));
    }
    return menu;
  }

  /**
   * Describe one dish with its price as the page shows it.
   *
   * :param item: The menu item.
   * :return: The dish as plain JSON.
   */
  static dishState(item) {
    return {
      id: item.id,
      name: item.name,
      price: App.money(item.price),
      ingredients: item.ingredients,
      allergens: [...item.allergens],
      diets: [...item.diets],
    };
  }

  /**
   * Read the facts that only the page's HTML holds, with each link's address.
   *
   * :return: The facts by topic, each with its text and links.
   */
  pageFacts() {
    return App.factsIn(document);
  }

  /**
   * Read the page's facts from a document of the page: the page itself, or the copy the
   * action bridge fetches (bridge/bridge-actions.js).
   *
   * :param doc: The page's document.
   * :return: The facts by topic, each with its text and links.
   */
  static factsIn(doc) {
    const facts = {};
    for (const [topic, id] of Object.entries(App.FACTS)) {
      facts[topic] = App.fact(doc.querySelector(`#${id}`));
    }
    return facts;
  }

  /**
   * Read one page element's text and the address of each link in it.
   *
   * :param element: The element.
   * :return: The text and the links.
   */
  static fact(element) {
    const links = [];
    // textContent leaves out a link's address, so read each href too.
    for (const link of element.querySelectorAll("a")) {
      links.push({
        text: App.plain(link.textContent),
        href: link.href,
      });
    }
    return {
      text: App.plain(element.textContent),
      links: links,
    };
  }

  // ----- Filtering and the Steward's questions -------------------------------------

  /**
   * Tell whether every value of one list is in another.
   *
   * :param part: The list that should be inside.
   * :param whole: The list that should hold it.
   * :return: True when each value of part is in whole.
   */
  static within(part, whole) {
    for (const value of part) {
      if (!whole.includes(value)) {
        return false;
      }
    }
    return true;
  }

  /**
   * Work out what the Steward's answers say about one dish for one question kind. Each
   * question is about one dish (question() builds it from that dish's own data), so:
   * - allergen_conflict "no": none of the dish's allergens is the visitor's: cleared.
   *   "yes": one is: ruled out.
   * - diet_fit "yes": the dish's labels fit the visitor's diet: cleared. "no": ruled out.
   * - within_budget "yes" about an amount: dishes at or below it are cleared. "no": dishes
   *   at or above it are ruled out.
   * Older answers about several dishes at once follow the same set rules. "unknown" and
   * "withheld" settle nothing. A dish with no allergens is cleared for allergens without
   * asking.
   *
   * :param item: The menu item.
   * :param kind: The question kind.
   * :param answers: The Steward's recorded answers.
   * :return: "cleared", "ruled_out" or "open".
   */
  static statusFor(item, kind, answers) {
    if (kind === "allergen_conflict" && item.allergens.length === 0) {
      return "cleared";
    }
    let cleared = false;
    for (const answer of answers) {
      if (answer.kind !== kind || !["yes", "no"].includes(answer.answer)) {
        continue;
      }
      const yes = answer.answer === "yes";
      if (kind === "allergen_conflict") {
        if (yes && App.within(answer.values, item.allergens)) {
          return "ruled_out";
        }
        cleared = cleared || (!yes && App.within(item.allergens, answer.values));
      } else if (kind === "diet_fit") {
        if (!yes && App.within(item.diets, answer.values)) {
          return "ruled_out";
        }
        cleared = cleared || (yes && App.within(answer.values, item.diets));
      } else {
        if (!yes && item.price >= answer.amount) {
          return "ruled_out";
        }
        cleared = cleared || (yes && item.price <= answer.amount);
      }
    }
    return cleared ? "cleared" : "open";
  }

  /**
   * Say why the Steward's answers rule a dish out, in words for the visitor.
   *
   * :param kind: The question kind.
   * :return: The reason.
   */
  static ruledOutReason(kind) {
    if (kind === "allergen_conflict") {
      return "Your Steward said it conflicts with your allergens.";
    }
    if (kind === "diet_fit") {
      return "Your Steward said it does not fit your diet.";
    }
    return "Your Steward said it is over your eating-out budget.";
  }

  /**
   * Build the Steward question about one dish, from the menu data only, or null when the
   * dish gives nothing to ask (a diet question about a dish with no diet label).
   *
   * :param kind: The question kind.
   * :param item: The menu item.
   * :return: {kind, values, amount, context}, with amount in pence or null, or null.
   */
  static question(kind, item) {
    let values = [];
    let amount = null;
    if (kind === "allergen_conflict") {
      values = App.ALLERGENS.filter((allergen) => item.allergens.includes(allergen));
    } else if (kind === "diet_fit") {
      values = App.DIETS.filter((diet) => item.diets.includes(diet));
    } else {
      values = [App.BUDGET_CATEGORY];
      amount = item.price;
    }
    const context = item.name;
    if (!values.length || values.length > App.MAX_VALUES || context.length > App.MAX_CONTEXT) {
      return null;
    }
    return {
      kind: kind,
      values: values,
      amount: amount,
      context: context,
    };
  }

  /**
   * Turn a question into one item of ask_steward's questions, with the amount in pounds.
   *
   * :param question: A question from question().
   * :return: {kind, values, context, amount?, currency?}.
   */
  static stewardArgs(question) {
    const args = {
      kind: question.kind,
      values: [...question.values],
      context: question.context,
    };
    if (question.amount !== null) {
      args.amount = question.amount / 100;
      args.currency = "GBP";
    }
    return args;
  }

  /**
   * Find the recorded answer to this exact question.
   *
   * :param question: The question from question().
   * :param answers: The Steward's recorded answers.
   * :return: The answer, or null.
   */
  static answerTo(question, answers) {
    for (const answer of answers) {
      if (answer.kind === question.kind && answer.amount === question.amount
        && answer.values.length === question.values.length && App.within(answer.values, question.values)) {
        return answer;
      }
    }
    return null;
  }

  /**
   * Tell whether the Steward already answered this exact question.
   *
   * :param question: The question from question().
   * :param answers: The Steward's recorded answers.
   * :return: True when an answer has the same kind, values and amount.
   */
  static asked(question, answers) {
    return App.answerTo(question, answers) !== null;
  }

  /**
   * Say why one question kind is still open for one dish: the recorded answer to that
   * dish's own question, or "not checked" when there is none.
   *
   * :param item: The menu item.
   * :param kind: The question kind.
   * :param answers: The Steward's recorded answers.
   * :return: "unknown", "withheld" or "not checked".
   */
  static openReason(item, kind, answers) {
    const question = App.question(kind, item);
    const answer = question === null ? null : App.answerTo(question, answers);
    return answer === null ? "not checked" : answer.answer;
  }

  /**
   * Say what the Steward's answers mean for one dish over every concern. Any kind can
   * rule the dish out. Otherwise, when allergens or diet are asked about, only those
   * decide the status: an open budget answer does not hold a dish back, as budget is
   * not about whether the dish suits the household. Budget alone decides it only when
   * it is the only kind.
   *
   * :param item: The menu item.
   * :param kinds: The question kinds.
   * :param answers: The Steward's recorded answers.
   * :return: "cleared", "ruled_out", "withheld", "unknown" or "not checked".
   */
  static stewardStatus(item, kinds, answers) {
    const suitability = kinds.filter((kind) => kind !== "within_budget");
    const counted = suitability.length ? suitability : kinds;
    const open = [];
    for (const kind of kinds) {
      const status = App.statusFor(item, kind, answers);
      if (status === "ruled_out") {
        return "ruled_out";
      }
      if (status === "open" && counted.includes(kind)) {
        open.push(App.openReason(item, kind, answers));
      }
    }
    for (const status of ["withheld", "unknown", "not checked"]) {
      if (open.includes(status)) {
        return status;
      }
    }
    return "cleared";
  }

  /**
   * Filter the menu in code, so the assistant never does the filtering or the arithmetic.
   * First the filters the visitor stated themselves, then, for each concern, what the
   * visitor's Steward has answered.
   *
   * :param args: concerns (a list of "allergens", "diet", "budget"), exclude_allergens,
   *   diet and max_price in pounds. Each is optional.
   * :param answers: The Steward's recorded answers, or null where the Steward cannot be
   *   asked, as in the action bridge.
   * :return: {dishes, left_out}. With concerns, each dish has steward: "cleared",
   *   "unknown", "withheld" or "not checked" (an open budget answer counts only when
   *   budget is the only concern); with the budget concern, also budget: "within
   *   budget", "unknown", "withheld" or "not checked"; without the Steward, a
   *   steward_note.
   */
  static filterDishes(args, answers) {
    const exclude = args.exclude_allergens || [];
    const diet = args.diet || null;
    const maxPence = args.max_price === undefined || args.max_price === null ? null : Math.round(args.max_price * 100);
    const kinds = App.kindsFor(args);
    const steward = answers !== null && kinds.length > 0;
    const known = answers || [];
    const dishes = [];
    const leftOut = [];
    for (const item of App.MENU) {
      const stated = App.statedReason(item, exclude, diet, maxPence);
      const status = steward ? App.stewardStatus(item, kinds, known) : null;
      const reason = stated || (status === "ruled_out" ? App.stewardReason(item, kinds, known) : null);
      if (reason) {
        leftOut.push({
          id: item.id,
          name: item.name,
          reason: reason,
        });
        continue;
      }
      const dish = App.dishState(item);
      if (steward) {
        dish.steward = status;
        if (kinds.includes("within_budget")) {
          dish.budget = App.statusFor(item, "within_budget", known) === "cleared"
            ? "within budget" : App.openReason(item, "within_budget", known);
        }
      }
      dishes.push(dish);
    }
    const result = {
      dishes: dishes,
      left_out: leftOut,
    };
    if (answers === null && kinds.length) {
      result.steward_note = "Checks with the visitor's Steward run only on Saffron Table's own page.";
    }
    return result;
  }

  /**
   * :param args: The filter's arguments.
   * :return: The question kinds for the concerns, in the order allergens, diet, budget.
   */
  static kindsFor(args) {
    const kinds = [];
    for (const [concern, kind] of Object.entries(App.CONCERNS)) {
      if ((args.concerns || []).includes(concern)) {
        kinds.push(kind);
      }
    }
    return kinds;
  }

  /**
   * Say why a filter the visitor stated leaves a dish out.
   *
   * :param item: The menu item.
   * :param exclude: Allergens to leave out.
   * :param diet: A diet label the dish must have, or null.
   * :param maxPence: The highest price in pence, or null.
   * :return: The reason, or null when the dish passes.
   */
  static statedReason(item, exclude, diet, maxPence) {
    const found = item.allergens.filter((allergen) => exclude.includes(allergen));
    if (found.length) {
      return `Contains ${found.join(", ")}.`;
    }
    if (diet !== null && !item.diets.includes(diet)) {
      return `Not labelled ${diet}.`;
    }
    if (maxPence !== null && item.price > maxPence) {
      return `Costs ${App.money(item.price)}, over ${App.money(maxPence)}.`;
    }
    return null;
  }

  /**
   * Say why the Steward's answers leave a dish out.
   *
   * :param item: The menu item.
   * :param kinds: The question kinds the visitor's concerns map to.
   * :param answers: The Steward's recorded answers.
   * :return: The reason, or null when no answer rules the dish out.
   */
  static stewardReason(item, kinds, answers) {
    for (const kind of kinds) {
      if (App.statusFor(item, kind, answers) === "ruled_out") {
        return App.ruledOutReason(kind);
      }
    }
    return null;
  }

  /**
   * The questions still to ask for a filter: one per dish still in, per concern, that the
   * Steward has not answered yet, dish by dish in menu order.
   *
   * :param args: The filter's arguments.
   * :param answers: The Steward's recorded answers.
   * :return: The questions from question(), all of them (the caller sends MAX_QUESTIONS).
   */
  static questionsFor(args, answers) {
    const kinds = App.kindsFor(args);
    const result = App.filterDishes(args, answers);
    const questions = [];
    for (const dish of result.dishes) {
      const item = App.findItem(dish.id);
      for (const kind of kinds) {
        if (App.statusFor(item, kind, answers) !== "open") {
          continue;
        }
        const question = App.question(kind, item);
        if (question !== null && !App.asked(question, answers)) {
          questions.push(question);
        }
      }
    }
    return questions;
  }

  /**
   * The chat's filter on the page: ask the visitor's Steward itself, in one ask, about
   * every dish still in for each concern, keep the answers on the page, and filter again.
   * The answers go from the Steward to this code; no model retypes them.
   *
   * :param args: The filter's arguments.
   * :param ask: async (questions, purpose) giving an outcome from StewardLink.ask().
   * :return: The filter result with a short steward_note for the assistant.
   */
  async filterWithSteward(args, ask) {
    const kinds = App.kindsFor(args);
    if (!kinds.length) {
      return App.filterDishes(args, this.answers);
    }
    const pending = App.questionsFor(args, this.answers);
    const sent = pending.slice(0, App.MAX_QUESTIONS);
    let note = "";
    if (sent.length) {
      const outcome = await ask(sent.map(App.stewardArgs), "Checking which dishes suit the visitor's household, for their order.");
      if (outcome.type === "answers") {
        sent.forEach((question, index) => this.noteAnswer(question, outcome.answers[index], outcome.reference, "chat"));
        note = `Checked ${sent.length === 1 ? "1 question" : `${sent.length} questions`} with the visitor's Steward (reference ${outcome.reference}).`;
      } else {
        note = App.stewardTrouble(outcome);
      }
    }
    const result = App.filterDishes(args, this.answers);
    const notes = [note];
    // Some answers settle other dishes too, so count what is still open now.
    const left = App.questionsFor(args, this.answers).length;
    if (note.startsWith("Checked") && left > 0) {
      notes.push(`${left} more ${left === 1 ? "question is" : "questions are"} left: call website_filter_dishes again with the same arguments to check the rest.`);
    }
    notes.push("Recommend only dishes marked cleared. unknown: the Steward didn't know. withheld: the Steward chose not to answer. not checked: not asked. Tell the visitor about those and let them decide.");
    if (kinds.includes("within_budget")) {
      notes.push("budget: what the Steward said about the dish's price. If it is unknown, withheld or not checked, you can still recommend a dish marked cleared: say the Steward gave no budget answer and give the price. Never say it is within budget.");
    }
    result.steward_note = notes.filter(Boolean).join(" ");
    return result;
  }

  /**
   * Say, for the assistant, why the Steward gave no answers.
   *
   * :param outcome: An outcome from StewardLink.ask() other than answers.
   * :return: The note.
   */
  static stewardTrouble(outcome) {
    if (outcome.type === "not_with_you") {
      return "The visitor's Steward isn't with them on this visit, so nothing was checked. Tell the visitor: open Saffron Table from their Steward page, and their Steward answers for them.";
    }
    if (outcome.type === "refused") {
      return `The visitor's Steward didn't answer: ${outcome.reason}`;
    }
    return "The visitor's Steward couldn't be reached just now, so nothing was checked. Tell the visitor and suggest trying again.";
  }

  /**
   * Keep one answer from the visitor's Steward for one question, and show it on the page.
   * A newer answer to the same question replaces the older one. Only this page's code
   * calls it, with what the Steward sent: the panel and the chat's filter.
   *
   * :param question: The question that was sent, from question().
   * :param answer: "yes", "no", "unknown" or "withheld".
   * :param reference: The Steward's reference, or empty.
   * :param via: "panel" when the visitor asked with "Ask my Steward", or "chat".
   * :return: {ok: true, recorded, answers}, or a refusal.
   */
  noteAnswer(question, answer, reference, via = "chat") {
    const vocabulary = question && question.kind === "allergen_conflict" ? App.ALLERGENS
      : question && question.kind === "diet_fit" ? App.DIETS : [App.BUDGET_CATEGORY];
    if (!question || !Object.values(App.CONCERNS).includes(question.kind) || !Array.isArray(question.values)
      || !question.values.length || !App.within(question.values, vocabulary)
      || (question.kind === "within_budget") !== (typeof question.amount === "number")) {
      return App.refusal("That isn't a question this page asks.", "question");
    }
    if (!["yes", "no", "unknown", "withheld"].includes(answer)) {
      return App.refusal("The answer must be yes, no, unknown or withheld.", "answer");
    }
    const recorded = {
      kind: question.kind,
      values: [...question.values],
      amount: question.kind === "within_budget" ? question.amount : null,
      context: String(question.context || "").slice(0, App.MAX_CONTEXT),
      answer: answer,
      reference: String(reference || "").trim().slice(0, 40),
      via: via === "panel" ? "panel" : "chat",
    };
    this.answers = this.answers.filter((kept) => !App.asked(recorded, [kept]));
    this.answers.push(recorded);
    this.renderAnswers();
    return {
      ok: true,
      recorded: JSON.parse(JSON.stringify(recorded)),
      answers: this.answers.length,
    };
  }

  /**
   * Forget every answer the Steward shared in this tab. The page's button uses this.
   *
   * :return: {ok: true, answers: 0}.
   */
  forgetAnswers() {
    this.answers = [];
    this.renderAnswers();
    return {
      ok: true,
      answers: 0,
    };
  }

  /**
   * Handle the "Forget these answers" button, keeping focus on the panel's heading.
   */
  forgetFromButton() {
    this.forgetAnswers();
    document.querySelector("#steward-heading").focus();
  }

  /**
   * Describe one answer in words for the page.
   *
   * :param answer: A recorded answer.
   * :return: The sentence.
   */
  static answerText(answer) {
    const asked = `Asked about ${App.topicWords(answer.kind)} for "${answer.context}": ${App.askedValues(answer)}.`;
    const reference = answer.reference ? ` (reference ${answer.reference})` : "";
    const said = answer.answer === "unknown" ? "Your Steward didn't know"
      : answer.answer === "withheld" ? "Your Steward chose not to answer"
        : `Your Steward said ${answer.answer}`;
    const source = answer.via === "panel" ? " You asked this yourself." : "";
    return `${asked} ${said}${reference}.${source}`;
  }

  /**
   * Name what a question kind asks about, in the words the visitor's Steward uses.
   *
   * :param kind: The question kind.
   * :return: The words, such as "allergies".
   */
  static topicWords(kind) {
    if (kind === "allergen_conflict") {
      return "allergies";
    }
    if (kind === "diet_fit") {
      return "your diet";
    }
    return "your budget";
  }

  /**
   * List what a question asked about, with a budget's amount in pounds.
   *
   * :param question: A question or recorded answer, with values and amount.
   * :return: The values, such as "gluten, eggs" or "eating out, £9.50".
   */
  static askedValues(question) {
    const values = [...question.values];
    if (question.amount !== null && question.amount !== undefined) {
      values.push(App.money(question.amount));
    }
    return values.join(", ");
  }

  /**
   * Rebuild the list of the Steward's answers. It moves no focus.
   */
  renderAnswers() {
    const rows = [];
    for (const answer of this.answers) {
      rows.push(App.element("li", App.answerText(answer)));
    }
    this.answerList.replaceChildren(...rows);
    document.querySelector("#steward-empty").hidden = this.answers.length > 0;
    document.querySelector("#forget-steward").disabled = this.answers.length === 0;
  }

  // ----- Cart and order ------------------------------------------------------------

  /**
   * Describe the cart: its version, each line and the total, as the page shows them.
   *
   * :return: The cart as plain JSON.
   */
  cartState() {
    return {
      version: this.version,
      items: this.cartLines(),
      total: App.money(this.cartTotal()),
    };
  }

  /**
   * List the cart's lines in the order the items were first added.
   *
   * :return: One entry per line, with id, name, quantity and line total.
   */
  cartLines() {
    const lines = [];
    for (const [id, quantity] of this.cart) {
      const item = App.findItem(id);
      lines.push({
        id: id,
        name: item.name,
        quantity: quantity,
        lineTotal: App.money(item.price * quantity),
      });
    }
    return lines;
  }

  /**
   * Check cart lines without changing anything.
   *
   * :param lines: A list of {id, quantity}.
   * :return: A refusal, or null when every line is valid.
   */
  static checkLines(lines) {
    if (!Array.isArray(lines) || lines.length === 0) {
      return App.refusal("Name at least one dish.", "items");
    }
    const seen = new Set();
    for (const line of lines) {
      if (App.findItem(line.id) === null) {
        return App.refusal(`The menu has no dish with the id "${line.id}".`, "id");
      }
      if (seen.has(line.id)) {
        return App.refusal("List each dish only once.", "id");
      }
      seen.add(line.id);
      if (!Number.isInteger(line.quantity) || line.quantity < 0 || line.quantity > 99) {
        return App.refusal("Give each quantity as a whole number from 0 to 99.", "quantity");
      }
    }
    return null;
  }

  /**
   * Set the exact quantity of each listed dish. 0 removes it, and dishes not listed stay
   * as they are. Every line is checked before any changes.
   *
   * :param lines: A list of {id, quantity}.
   * :return: {ok: true, cart} with the new version, or a refusal.
   */
  setQuantities(lines) {
    const refused = App.checkLines(lines);
    if (refused !== null) {
      return refused;
    }
    const messages = [];
    for (const line of lines) {
      if (line.quantity) {
        this.cart.set(line.id, line.quantity);
      } else {
        this.cart.delete(line.id);
      }
      const name = App.findItem(line.id).name;
      messages.push(line.quantity ? `${name}: ${line.quantity} in your order.` : `${name} removed from your order.`);
    }
    this.version += 1;
    this.renderCart();
    document.querySelector("#cart-status").textContent =
      `${messages.join(" ")} Order total ${App.money(this.cartTotal())}.`;
    return {
      ok: true,
      cart: this.cartState(),
    };
  }

  /**
   * Add a quantity of one dish to the cart, keeping the rest.
   *
   * :param id: The menu id.
   * :param quantity: How many to add, 1 or more.
   * :return: {ok: true, cart} with the new version, or a refusal.
   */
  addItem(id, quantity) {
    if (App.findItem(id) === null) {
      return App.refusal(`The menu has no dish with the id "${id}".`, "id");
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      return App.refusal("Add at least one dish, as a whole number.", "quantity");
    }
    return this.setQuantities([
      {
        id: id,
        quantity: Math.min(99, (this.cart.get(id) || 0) + quantity),
      },
    ]);
  }

  /**
   * Handle a menu or cart button that steps a quantity, keeping keyboard focus in the cart.
   *
   * :param id: The menu id.
   * :param change: The step, such as 1 or -1.
   */
  stepFromButton(id, change) {
    const label = this.focusedCartLabel();
    this.setQuantities([
      {
        id: id,
        quantity: Math.min(99, Math.max(0, (this.cart.get(id) || 0) + change)),
      },
    ]);
    this.restoreCartFocus(label);
  }

  /**
   * Handle a cart line's Remove button, keeping keyboard focus in the cart.
   *
   * :param id: The menu id.
   */
  removeFromButton(id) {
    const label = this.focusedCartLabel();
    this.setQuantities([
      {
        id: id,
        quantity: 0,
      },
    ]);
    this.restoreCartFocus(label);
  }

  /**
   * Read the label of the cart button that has focus, before the cart is rebuilt.
   *
   * :return: The button's aria-label, or null when focus is not in the cart.
   */
  focusedCartLabel() {
    const active = document.activeElement;
    if (active && this.cartList.contains(active)) {
      return active.getAttribute("aria-label");
    }
    return null;
  }

  /**
   * Put focus back on the rebuilt button with the same label, or on the name field when
   * that line is gone.
   *
   * :param label: The label from focusedCartLabel(), or null to do nothing.
   */
  restoreCartFocus(label) {
    if (!label) {
      return;
    }
    let next = null;
    for (const node of this.cartList.querySelectorAll("button")) {
      if (next === null && node.getAttribute("aria-label") === label) {
        next = node;
      }
    }
    (next || this.nameField).focus();
  }

  /**
   * Rebuild the cart list, its total and the order button. It moves no focus.
   */
  renderCart() {
    this.cartList.replaceChildren();
    for (const [id, quantity] of this.cart) {
      const item = App.findItem(id);
      const row = App.element("li");
      const line = App.element("div", undefined, "cart-line");
      line.append(App.element("strong", item.name), App.element("span", App.money(item.price * quantity)));
      const controls = App.element("div", undefined, "quantity-controls");
      const remove = App.button("Remove", `Remove ${item.name} from your order`, this.removeFromButton.bind(this, id));
      remove.className = "remove";
      controls.append(App.button("−", `One fewer ${item.name}`, this.stepFromButton.bind(this, id, -1)),
        App.element("span", String(quantity)),
        App.button("+", `One more ${item.name}`, this.stepFromButton.bind(this, id, 1)), remove);
      row.append(line, controls);
      this.cartList.append(row);
    }
    document.querySelector("#empty-cart").hidden = this.cart.size > 0;
    document.querySelector("#cart-total").textContent = App.money(this.cartTotal());
    document.querySelector("#place-order").disabled = this.cart.size === 0;
  }

  /**
   * Check a demo order against the current cart without placing it. The confirmation
   * dialog calls this too, so it shows exactly what would be ordered.
   *
   * :param details: customerName, service ("eat_in" or "takeaway") and expectedVersion.
   * :return: A refusal, or {ok: true} with the name, service, items and total.
   */
  checkOrder(details) {
    if (!this.cart.size) {
      return App.refusal("Your order is empty. Add a dish from the menu.", "cart");
    }
    if (details.expectedVersion !== this.version) {
      return App.refusal("The cart has changed since it was read. Read it again and check it with the visitor before ordering.", "expectedVersion");
    }
    const name = String(details.customerName || "").trim();
    if (!name) {
      return App.refusal("Enter a name for the order.", "customerName");
    }
    if (name.length > 40) {
      return App.refusal("Shorten the name to 40 characters or fewer.", "customerName");
    }
    if (!Object.hasOwn(App.SERVICES, details.service)) {
      return App.refusal("Choose eat in or takeaway.", "service");
    }
    return {
      ok: true,
      name: name,
      service: details.service,
      serviceText: App.SERVICES[details.service],
      items: this.cartLines(),
      total: App.money(this.cartTotal()),
    };
  }

  /**
   * Place the demo order for the whole cart, show its confirmation and empty the cart.
   * Nothing is paid, sent or cooked. It leaves the page's form and focus alone.
   *
   * :param details: The same details as checkOrder().
   * :return: {ok: true, order, cart}, or a refusal from checkOrder().
   */
  placeOrder(details) {
    const check = this.checkOrder(details);
    if (!check.ok) {
      return check;
    }
    const order = {
      orderId: `SAF-${this.nextOrder}`,
      name: check.name,
      service: check.service,
      serviceText: check.serviceText,
      items: check.items,
      total: check.total,
    };
    this.nextOrder += 1;
    document.querySelector("#order-summary").textContent =
      `Thanks, ${order.name}. Demo order ${order.orderId} is placed, ${order.service === "eat_in" ? "to eat in" : "to take away"}.`;
    const rows = [];
    for (const line of order.items) {
      rows.push(App.element("li", `${line.quantity} × ${line.name}: ${line.lineTotal}`));
    }
    document.querySelector("#order-items").replaceChildren(...rows);
    document.querySelector("#order-total").textContent = `Total: ${order.total}`;
    this.latestOrder = order;
    this.cart.clear();
    this.version += 1;
    this.renderCart();
    // An old refusal on the page's form must not sit next to the new confirmation.
    this.nameField.setCustomValidity("");
    this.confirmation.hidden = false;
    return {
      ok: true,
      order: JSON.parse(JSON.stringify(order)),
      cart: this.cartState(),
    };
  }

  /**
   * Handle the order form: place the order with the cart the visitor sees, or show the
   * site's message on the name field. Then reset the form and focus the confirmation.
   *
   * :param event: The submit event.
   */
  onSubmit(event) {
    event.preventDefault();
    if (!this.cart.size) {
      return;
    }
    const result = this.placeOrder({
      customerName: this.nameField.value,
      service: this.service.value,
      expectedVersion: this.version,
    });
    if (!result.ok) {
      if (result.field === "customerName") {
        this.nameField.setCustomValidity(result.reason);
        this.form.reportValidity();
      } else {
        // The form cannot cause these, but say why nothing happened anyway.
        document.querySelector("#cart-status").textContent = result.reason;
      }
      return;
    }
    this.form.reset();
    this.confirmation.focus();
  }

  /**
   * Clear a field's message as soon as the visitor edits it.
   *
   * :param event: The input event.
   */
  clearMessage(event) {
    event.target.setCustomValidity("");
  }
}

// Start only on the site's page. The action bridge (bridge/bridge-actions.js) imports this
// file for the menu and its helpers, in a frame that has none of the page's elements.
if (typeof document !== "undefined" && document.querySelector("#menu-items")) {
  App.page = new App();
  App.page.start();
}
