// Registers Steward's operations with the agent runtime. agent-manifest.json loads this
// module through "actions.module"; the names in "actions.agentTools" become model tools
// called website_<name>. The rules live in js/vault.js and js/compose.js: this file
// only wraps them. Reads never return an entry the visitor keeps on this page.
import { Steward } from "./js/app.js";
import { KINDS, Vault } from "./js/vault.js";
import { composeRequest } from "./js/compose.js";
import { PEERS } from "./steward.config.js";

const ENTRY_KINDS = Object.keys(KINDS).filter(kind => kind !== "word");

/** The fields an entry may have, for the add and update actions. */
const ENTRY_FIELDS = {
  name: { type: "string", maxLength: 80, description: "thing, pantry: what it is. allergen, diet, language: the word, such as peanuts." },
  brand: { type: "string", maxLength: 60, description: "thing, pantry: brand." },
  model: { type: "string", maxLength: 40, description: "thing: model number from the label. Never guess." },
  category: { type: "string", maxLength: 40, description: "thing: kids, appliance, vehicle or other. cap: what the cap is for, such as eating out." },
  barcode: { type: "string", maxLength: 14, description: "pantry: 8 to 14 digits." },
  flight: { type: "string", maxLength: 8, description: "trip: flight number, such as BA117." },
  date: { type: "string", maxLength: 10, description: "trip: YYYY-MM-DD." },
  from: { type: "string", maxLength: 3, description: "trip: departure airport code." },
  to: { type: "string", maxLength: 3, description: "trip: arrival airport code." },
  disruption: { type: "string", enum: ["on time", "delayed", "cancelled"], description: "trip: what happened." },
  delayHours: { type: "number", minimum: 0, maximum: 72, description: "trip: hours late on arrival." },
  place: { type: "string", maxLength: 60, description: "area: city or postcode area only, never a street." },
  amount: { type: "number", minimum: 0, maximum: 100000, description: "cap: most to spend each time." },
  currency: { type: "string", maxLength: 3, description: "cap: ISO code such as USD." },
  share: { type: "string", enum: ["steward", "keep"], description: "steward: the steward may use it. keep: keep on this page; you will not see it again. Default steward." },
};

/**
 * Describes the steward's operations as actions the agents can call.
 */
class SiteActions {
  /**
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    for (const definition of SiteActions.definitions()) {
      actions.register(definition);
    }
  }

  /**
   * :return: Every action definition.
   */
  static definitions() {
    const empty = { type: "object", properties: {}, additionalProperties: false };
    return [
      {
        name: "get_household_summary",
        description: "Read today's date and the household facts the visitor lets you use. sharedEntries lists each entry by kind, with its id and name (things also with category, brand and model; trips by flight; caps; home area). Call it before answering about the household, such as \"do I have X?\": match names loosely, ignoring case, plurals and \"the\". Entries kept on this page are never shown; keptOnThisPage says how many there are.",
        effect: "read",
        inputSchema: empty,
        execute: () => Steward.vault.summary(),
      },
      {
        name: "get_my_things",
        description: "Read the things the visitor owns and lets you use, with ids, brand, model and category (kids, appliance, vehicle, other). Call it before asking a site about recalls. Ids go to website_compose_request only, never into a request.",
        effect: "read",
        inputSchema: {
          type: "object",
          additionalProperties: false,
          properties: {
            category: { type: "string", enum: ["kids", "appliance", "vehicle", "other"], description: "Only this kind of thing. Leave out for all." },
          },
        },
        execute: args => ({ things: Steward.vault.things(args.category || null) }),
      },
      {
        name: "get_food_profile",
        description: "Read the allergens, diets and pantry products (with ids and barcodes) the visitor lets you use. Call it before asking about food safety. Ids go to website_compose_request only, never into a request.",
        effect: "read",
        inputSchema: empty,
        execute: () => Steward.vault.food(),
      },
      {
        name: "get_my_trips",
        description: "Read the visitor's trips with ids: flight number, date, airports and whether it was delayed (hours) or cancelled. Call it before asking about flight rights. Ids go to website_compose_request only, never into a request.",
        effect: "read",
        inputSchema: empty,
        execute: () => ({ trips: Steward.vault.trips() }),
      },
      {
        name: "get_home_area",
        description: "Read the visitor's home area (city or postcode area), if they let you use it. Call it before asking about hazards nearby.",
        effect: "read",
        inputSchema: empty,
        execute: () => ({ homeArea: Steward.vault.area() }),
      },
      {
        name: "compose_request",
        description: "Write the request to send another site. The steward's code picks the few fields that site needs; send its request exactly, to its partnerTool, in the same turn. Returns request, partnerTool, what is sent, and the site's name and link; or ok false with a reason.",
        effect: "read",
        inputSchema: {
          type: "object",
          additionalProperties: false,
          required: ["site"],
          properties: {
            site: { type: "string", enum: PEERS.map(peer => peer.id), description: "The site to ask." },
            entryIds: { type: "array", maxItems: 3, items: { type: "string", maxLength: 20 }, description: "Ids of things (recalled, recalldesk), one pantry product (pantryguard) or one trip (flightrights)." },
            text: { type: "string", maxLength: 100, description: "counterparty: business name. atlas: what to get done. lingo, plainly: the words." },
            language: { type: "string", maxLength: 30, description: "lingo: the language to translate into." },
          },
        },
        execute: args => composeRequest(args, Steward.vault),
      },
      {
        name: "add_household_entry",
        description: "Call it only when the visitor asks you to remember something. Adds one entry to their household on this page; they can undo it there. Kinds: thing (name, brand, model, category), allergen (name), diet (name), pantry (name, brand, barcode), trip (flight, date, from, to, disruption, delayHours), area (place), cap (category, amount, currency), language (name). Returns the entry or ok false with a reason.",
        effect: "write",
        inputSchema: {
          type: "object",
          additionalProperties: false,
          required: ["kind"],
          properties: { kind: { type: "string", enum: ENTRY_KINDS, description: "What kind of fact." }, ...ENTRY_FIELDS },
        },
        execute: args => SiteActions.addEntry(args),
      },
      {
        name: "update_household_entry",
        description: "Call it only when the visitor asks to change or remove an entry, or to keep it on this page. Give the id from sharedEntries and only the fields to change, or remove true. The page shows the change with an Undo. Returns the entry or ok false with a reason.",
        effect: "write",
        inputSchema: {
          type: "object",
          additionalProperties: false,
          required: ["id"],
          properties: {
            id: { type: "string", maxLength: 20, description: "Entry id from a read." },
            remove: { type: "boolean", description: "true removes the entry." },
            ...ENTRY_FIELDS,
          },
        },
        execute: args => {
          const { id, remove, ...patch } = args;
          if (remove) {
            const removed = Steward.vault.remove(id, { onlyShareable: true });
            return removed.ok ? { ok: true, removed: Vault.shortForm(removed.entry) } : removed;
          }
          return Steward.vault.update(id, patch, { onlyShareable: true });
        },
      },
      {
        name: "delete_everything",
        description: "Delete every household entry, the sharing settings, the ledger and the answer counts from this browser. Call it only when the visitor asks to delete everything. The browser asks the visitor to confirm. Returns what was deleted.",
        effect: "irreversible",
        inputSchema: empty,
        execute: () => SiteActions.deleteEverything(),
      },
    ];
  }

  /**
   * Add an entry from chat, unless the steward may already use the same one. A model
   * may call add twice for one request; the second call changes nothing.
   *
   * :param args: {kind, share?, ...fields}.
   * :return: The vault's result, or {ok: false, reason, id} for a duplicate.
   */
  static addEntry(args) {
    const same = Steward.vault.sharedDuplicate(args);
    if (same) {
      const words = Vault.shortForm(same);
      const title = String(words.name || words.place || words.flight || words.for || "That entry");
      return { ok: false, reason: `${title.charAt(0).toUpperCase()}${title.slice(1)} is already in your household. Nothing was added.`, id: same.id };
    }
    return Steward.vault.add(args, "steward");
  }

  /**
   * The read-only check for delete_everything: what would go.
   *
   * :return: {ok: true, entries, ledgerLines} or {ok: false, reason}.
   */
  static deleteCheck() {
    const entries = Steward.vault.all().length;
    const ledgerLines = Steward.ledger.all().length;
    const sharing = Steward.sharing.read();
    const sharingSet = Object.values(sharing.topics).some(Boolean) || Boolean(sharing.note);
    if (!entries && !ledgerLines && !sharingSet) {
      return { ok: false, reason: "There is nothing to delete: the household and the ledger are empty." };
    }
    return { ok: true, entries, ledgerLines };
  }

  /**
   * Delete everything this steward keeps in this browser.
   *
   * :return: What was deleted, or the check's refusal.
   */
  static deleteEverything() {
    const check = SiteActions.deleteCheck();
    if (!check.ok) {
      return check;
    }
    Steward.vault.clear();
    Steward.ledger.clear();
    Steward.limits.clear();
    Steward.sharing.clear();
    return { ok: true, deletedEntries: check.entries, deletedLedgerLines: check.ledgerLines };
  }
}

export const registerActions = SiteActions.registerActions;
export { SiteActions };
