// The household vault: what the visitor tells Steward, kept in this browser only.
//
// Every entry has a sharing rule:
//   "keep"    Keep on this page. Never leaves the page, and no read action returns it,
//             so the assistant (and the visitor's LLM provider) never sees it either.
//   "steward" Steward can use this. Read actions may return it, and the steward may
//             put it in a request to another site after the visitor agrees.
// The rules here are the only place that decides what is shareable.
import { Store, newId, today } from "./store.js";

/**
 * The kinds of entries, their fields and their limits.
 */
export const KINDS = {
  thing: {
    label: "Thing you own",
    fields: {
      name: { label: "What it is", max: 80, required: true },
      brand: { label: "Brand", max: 60 },
      model: { label: "Model number", max: 40 },
      category: { label: "Kind of thing", options: ["kids", "appliance", "vehicle", "other"], required: true },
    },
  },
  allergen: {
    label: "Allergy",
    fields: { name: { label: "Allergen", max: 40, required: true } },
  },
  diet: {
    label: "Diet",
    fields: { name: { label: "Diet", max: 40, required: true } },
  },
  pantry: {
    label: "Pantry product",
    fields: {
      name: { label: "Product", max: 80, required: true },
      brand: { label: "Brand", max: 60 },
      barcode: { label: "Barcode", max: 14, digits: true },
    },
  },
  trip: {
    label: "Trip",
    fields: {
      flight: { label: "Flight number", max: 8, required: true, flight: true },
      date: { label: "Date", max: 10, required: true, date: true },
      from: { label: "From (airport code)", max: 3, required: true, airport: true },
      to: { label: "To (airport code)", max: 3, required: true, airport: true },
      disruption: { label: "What happened", options: ["on time", "delayed", "cancelled"], required: true },
      delayHours: { label: "Hours late on arrival", number: true, min: 0, max: 72 },
    },
  },
  area: {
    label: "Home area",
    fields: { place: { label: "City or postcode area", max: 60, required: true, coarse: true } },
  },
  cap: {
    label: "Spending cap",
    fields: {
      category: { label: "For", max: 40, required: true },
      amount: { label: "Most per time", number: true, min: 0, max: 100000, required: true },
      currency: { label: "Currency", max: 3, required: true, currency: true },
    },
  },
  language: {
    label: "Language",
    fields: { name: { label: "Language", max: 40, required: true } },
  },
  word: {
    label: "Private word",
    fields: { text: { label: "Word or phrase", max: 60, required: true } },
    alwaysKeep: true,
  },
};

/** The two sharing rules, with the words the page shows. */
export const SHARE = {
  keep: "Keep on this page",
  steward: "Steward can use this",
};

/** Fields whose values are choices, not the visitor's own words. */
const CHOICE_FIELDS = new Set(["category", "disruption", "delayHours", "amount", "currency"]);

/**
 * The household vault, stored as one JSON list in this browser.
 */
export class Vault {
  static KEY = "steward.vault.v1";

  /**
   * :param store: A Store, or null for this browser's localStorage.
   */
  constructor(store = null) {
    this.store = store || new Store();
    this.listeners = new Set();
  }

  /**
   * Call a function after each change, with a note on what changed.
   *
   * :param listener: The function.
   * :return: A function that stops the calls.
   */
  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * :param note: What changed, for listeners.
   */
  emit(note) {
    for (const listener of this.listeners) {
      listener(note);
    }
  }

  /**
   * :return: A copy of every entry, oldest first.
   */
  all() {
    const entries = this.store.read(Vault.KEY, []);
    return Array.isArray(entries) ? entries.map(e => ({ ...e })) : [];
  }

  /**
   * :param entries: The full list to save.
   */
  save(entries) {
    this.store.write(Vault.KEY, entries);
  }

  /**
   * The entries the steward may use, optionally of one kind. Entries kept on this page
   * are never returned.
   *
   * :param kind: A kind from KINDS, or null for all.
   * :return: Copies of the shareable entries.
   */
  shareable(kind = null) {
    return this.all().filter(e => e.share === "steward" && (!kind || e.kind === kind));
  }

  /**
   * :param kind: A kind from KINDS.
   * :return: Whether any entry of this kind is kept on this page.
   */
  hasKept(kind) {
    return this.all().some(e => e.kind === kind && e.share !== "steward");
  }

  /**
   * Check and tidy an entry's fields. Changes nothing.
   *
   * :param kind: A kind from KINDS.
   * :param input: The raw fields.
   * :return: {ok: true, fields} or {ok: false, reason, field}.
   */
  static clean(kind, input) {
    const spec = KINDS[kind];
    if (!spec) {
      return { ok: false, reason: `Unknown kind "${kind}".`, field: "kind" };
    }
    const fields = {};
    for (const [name, rule] of Object.entries(spec.fields)) {
      let value = input[name];
      if (value === undefined || value === null || value === "") {
        if (rule.required) {
          return { ok: false, reason: `${rule.label} is needed.`, field: name };
        }
        continue;
      }
      if (rule.number) {
        value = Number(value);
        if (!Number.isFinite(value) || value < rule.min || value > rule.max) {
          return { ok: false, reason: `${rule.label} must be a number from ${rule.min} to ${rule.max}.`, field: name };
        }
        fields[name] = value;
        continue;
      }
      value = String(value).trim().replace(/\s+/g, " ");
      if (!value) {
        if (rule.required) {
          return { ok: false, reason: `${rule.label} is needed.`, field: name };
        }
        continue;
      }
      if (rule.options) {
        if (!rule.options.includes(value)) {
          return { ok: false, reason: `${rule.label} must be one of: ${rule.options.join(", ")}.`, field: name };
        }
      } else if (value.length > rule.max) {
        return { ok: false, reason: `${rule.label} can be at most ${rule.max} characters.`, field: name };
      }
      if (rule.digits && !/^\d{8,14}$/.test(value)) {
        return { ok: false, reason: "A barcode is 8 to 14 digits.", field: name };
      }
      if (rule.date && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return { ok: false, reason: "Give the date as YYYY-MM-DD.", field: name };
      }
      if (rule.airport) {
        value = value.toUpperCase();
        if (!/^[A-Z]{3}$/.test(value)) {
          return { ok: false, reason: `${rule.label}: use the three-letter airport code, such as LHR.`, field: name };
        }
      }
      if (rule.flight) {
        value = value.toUpperCase().replace(/\s/g, "");
        if (!/^[A-Z0-9]{2}\d{1,4}[A-Z]?$/.test(value)) {
          return { ok: false, reason: "Give the flight number as on the ticket, such as BA117.", field: name };
        }
      }
      if (rule.currency) {
        value = value.toUpperCase();
        if (!/^[A-Z]{3}$/.test(value)) {
          return { ok: false, reason: "Give the currency as a three-letter code, such as USD or EUR.", field: name };
        }
      }
      if (rule.coarse && /\d+\s+\S+\s+(street|st|road|rd|avenue|ave|lane|ln|drive|dr|way|close|court|ct)\b/i.test(value)) {
        return { ok: false, reason: "Give only a city or postcode area, not a street address.", field: name };
      }
      fields[name] = value;
    }
    if (kind === "trip" && fields.disruption === "delayed" && fields.delayHours === undefined) {
      return { ok: false, reason: "Say how many hours late the flight arrived.", field: "delayHours" };
    }
    return { ok: true, fields };
  }

  /** The fields that say which entry is which, per kind, for duplicates. */
  static IDENTITY = {
    thing: ["name", "brand", "model"],
    allergen: ["name"],
    diet: ["name"],
    pantry: ["name", "brand", "barcode"],
    trip: ["flight", "date"],
    area: ["place"],
    cap: ["category", "currency"],
    language: ["name"],
  };

  /**
   * :param value: A field value.
   * :return: The value with case, accents and runs of spaces folded away.
   */
  static foldValue(value) {
    return String(value ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
  }

  /**
   * The shareable entry an add would repeat. Entries kept on this page are never
   * compared, so they are never revealed.
   *
   * :param input: {kind, ...fields}, as for add().
   * :return: The existing shareable entry, or null.
   */
  sharedDuplicate(input) {
    const keys = Vault.IDENTITY[input.kind];
    const checked = keys ? Vault.clean(input.kind, input) : { ok: false };
    if (!checked.ok) {
      return null;
    }
    const key = entry => keys.map(k => Vault.foldValue(entry[k])).join("|");
    const wanted = key(checked.fields);
    return this.shareable(input.kind).find(e => key(e) === wanted) || null;
  }

  /**
   * Add an entry.
   *
   * :param input: {kind, share, ...fields}.
   * :param addedBy: "you", "steward" or "example".
   * :return: {ok: true, entry} or {ok: false, reason, field}.
   */
  add(input, addedBy = "you") {
    const kind = input.kind;
    const checked = Vault.clean(kind, input);
    if (!checked.ok) {
      return checked;
    }
    const share = KINDS[kind].alwaysKeep ? "keep" : (input.share === "keep" ? "keep" : "steward");
    const entry = { id: newId(), kind, share, ...checked.fields, addedBy, added: today() };
    const entries = this.all();
    entries.push(entry);
    this.save(entries);
    this.emit({ type: "add", entry: { ...entry } });
    return { ok: true, entry: { ...entry } };
  }

  /**
   * Change an entry's fields or sharing rule.
   *
   * :param id: The entry id.
   * :param patch: Fields to change, and optionally share.
   * :param options: {onlyShareable: true} refuses entries kept on this page, as if missing.
   * :return: {ok: true, entry} or {ok: false, reason, field}.
   */
  update(id, patch, { onlyShareable = false } = {}) {
    const entries = this.all();
    const index = entries.findIndex(e => e.id === id && (!onlyShareable || e.share === "steward"));
    if (index < 0) {
      return { ok: false, reason: "No entry with that id that your steward may use.", field: "id" };
    }
    const old = entries[index];
    const merged = { ...old };
    for (const [key, value] of Object.entries(patch)) {
      if (key !== "share" && key !== "id" && key !== "kind") {
        merged[key] = value;
      }
    }
    const checked = Vault.clean(old.kind, merged);
    if (!checked.ok) {
      return checked;
    }
    let share = old.share;
    if (patch.share === "keep" || patch.share === "steward") {
      share = KINDS[old.kind].alwaysKeep ? "keep" : patch.share;
    }
    const entry = { id: old.id, kind: old.kind, share, ...checked.fields, addedBy: old.addedBy, added: old.added };
    entries[index] = entry;
    this.save(entries);
    this.emit({ type: "update", entry: { ...entry }, before: { ...old } });
    return { ok: true, entry: { ...entry } };
  }

  /**
   * :param id: The entry id.
   * :param options: {onlyShareable: true} refuses entries kept on this page, as if missing.
   * :return: {ok: true, entry} or {ok: false, reason}.
   */
  remove(id, { onlyShareable = false } = {}) {
    const entries = this.all();
    const entry = entries.find(e => e.id === id && (!onlyShareable || e.share === "steward"));
    if (!entry) {
      return { ok: false, reason: onlyShareable ? "No entry with that id that your steward may use." : "No entry with that id." };
    }
    this.save(entries.filter(e => e.id !== id));
    this.emit({ type: "remove", id, entry: { ...entry } });
    return { ok: true, entry: { ...entry } };
  }

  /**
   * Remove every entry.
   */
  clear() {
    this.store.remove(Vault.KEY);
    this.emit({ type: "clear" });
  }

  /**
   * Replace the example entries with a fresh example household. The visitor's own
   * entries stay.
   *
   * :return: The number of example entries added.
   */
  loadExample() {
    const own = this.all().filter(e => e.addedBy !== "example");
    const added = EXAMPLE_HOUSEHOLD.map(input => {
      const checked = Vault.clean(input.kind, input);
      if (!checked.ok) {
        throw new Error(`Example entry is invalid: ${checked.reason}`);
      }
      return { id: newId(), kind: input.kind, share: input.share, ...checked.fields, addedBy: "example", added: today() };
    });
    this.save([...own, ...added]);
    this.emit({ type: "example" });
    return added.length;
  }

  /**
   * :param extra: More to keep in the file, such as {sharing}.
   * :return: The whole vault as pretty JSON, for the visitor to keep.
   */
  exportJson(extra = {}) {
    return JSON.stringify({ steward: "household", exported: today(), entries: this.all(), ...extra }, null, 2);
  }

  /**
   * :return: The id of every entry, kept ones included, for the egress guard: ids are
   *   the page's own handles and are never sent to another site.
   */
  entryIds() {
    return this.all().map(e => e.id).filter(id => typeof id === "string");
  }

  /**
   * Every value the visitor keeps on this page, for the egress guard. Choices such as a
   * category are left out: they are not the visitor's own words.
   *
   * :return: The private strings.
   */
  privateValues() {
    const values = [];
    for (const entry of this.all()) {
      if (entry.share === "steward") {
        continue;
      }
      for (const [key, value] of Object.entries(entry)) {
        if (["id", "kind", "share", "addedBy", "added"].includes(key) || CHOICE_FIELDS.has(key)) {
          continue;
        }
        if (typeof value === "string" && value.trim().length >= 3) {
          values.push(value.trim());
        }
      }
    }
    return values;
  }

  /**
   * A short summary for the assistant: counts, the few facts it needs to route, and a
   * compact list of every entry it may use, by kind, so it can answer "do I have X?".
   *
   * :return: Plain JSON with no entry kept on this page.
   */
  summary() {
    const shared = this.shareable();
    const counts = {};
    for (const kind of Object.keys(KINDS)) {
      if (kind !== "word") {
        counts[kind] = shared.filter(e => e.kind === kind).length;
      }
    }
    const { entries, left } = Vault.listShared(shared, Vault.SUMMARY_LIMIT);
    const summary = {
      today: today(),
      sharedCounts: counts,
      keptOnThisPage: this.all().length - shared.length,
      sharedEntries: entries,
      note: "sharedEntries lists every entry you may use, with its id. Entries kept on this page are not shown and are never sent anywhere.",
    };
    if (left) {
      summary.entriesNotListed = left;
      summary.note += ` ${left} more shared entries are not listed here.`;
    }
    return summary;
  }

  /** The most entries summary() lists. */
  static SUMMARY_LIMIT = 40;

  /** The order summary() lists kinds in: the few facts used for routing come first, so the cap never drops them. */
  static SUMMARY_ORDER = ["area", "language", "diet", "cap", "thing", "allergen", "pantry", "trip"];

  /**
   * The short form of each shared entry, grouped by kind, each with its id and the
   * fields a person knows it by. Kinds with no entry are left out.
   *
   * :param shared: Shareable entries, oldest first.
   * :param limit: The most entries to list.
   * :return: {entries: {kind: [...]}, left: the number not listed}.
   */
  static listShared(shared, limit) {
    const entries = {};
    let listed = 0;
    for (const kind of Vault.SUMMARY_ORDER) {
      for (const entry of shared.filter(e => e.kind === kind)) {
        if (listed >= limit) {
          break;
        }
        (entries[kind] ||= []).push(Vault.shortForm(entry));
        listed += 1;
      }
    }
    return { entries, left: shared.length - listed };
  }

  /**
   * :param entry: A shareable entry.
   * :return: An object with the id and no empty fields.
   */
  static shortForm(entry) {
    const pick = keys => Object.fromEntries(keys.filter(k => entry[k] !== undefined && entry[k] !== "").map(k => [k, entry[k]]));
    switch (entry.kind) {
      case "thing": return pick(["id", "name", "category", "brand", "model"]);
      case "pantry": return pick(["id", "name", "brand"]);
      case "trip": return pick(["id", "flight", "date", "from", "to", "disruption", "delayHours"]);
      case "cap": return { id: entry.id, for: entry.category, amount: entry.amount, currency: entry.currency };
      case "area": return pick(["id", "place"]);
      default: return pick(["id", "name"]);
    }
  }

  /**
   * :param category: Optional category filter.
   * :return: The shareable things, with ids.
   */
  things(category = null) {
    return this.shareable("thing")
      .filter(e => !category || e.category === category)
      .map(e => ({ id: e.id, name: e.name, brand: e.brand || "", model: e.model || "", category: e.category }));
  }

  /**
   * :return: Shareable allergens, diets and pantry products.
   */
  food() {
    return {
      allergens: this.shareable("allergen").map(e => e.name),
      diets: this.shareable("diet").map(e => e.name),
      pantry: this.shareable("pantry").map(e => ({ id: e.id, name: e.name, brand: e.brand || "", barcode: e.barcode || "" })),
      someAllergensKeptOnThisPage: this.hasKept("allergen"),
    };
  }

  /**
   * :return: Shareable trips, with ids.
   */
  trips() {
    return this.shareable("trip").map(e => ({
      id: e.id, flight: e.flight, date: e.date, from: e.from, to: e.to,
      disruption: e.disruption, delayHours: e.delayHours ?? null,
    }));
  }

  /**
   * :return: The shareable home area, or null.
   */
  area() {
    return this.shareable("area")[0]?.place || null;
  }
}

/**
 * A clearly labelled example household. The things, food and trip were chosen so the
 * peer sites return real matches: a recalled baby swing and high chair (Recalled?), a
 * recalled dehumidifier brand (RecallDesk), a spread with tree nuts and milk
 * (PantryGuard), and a long delay on a route FlightRights Desk covers.
 */
export const EXAMPLE_HOUSEHOLD = [
  { kind: "thing", share: "steward", name: "MamaRoo baby swing", brand: "4moms", model: "4M-005", category: "kids" },
  { kind: "thing", share: "steward", name: "Table2Table 6-in-1 high chair", brand: "Graco", model: "1969721", category: "kids" },
  { kind: "thing", share: "keep", name: "Ridge jogging stroller", brand: "UPPAbaby", model: "1401-RDG-US", category: "kids" },
  { kind: "thing", share: "steward", name: "Dehumidifier", brand: "Gree", category: "appliance" },
  { kind: "thing", share: "steward", name: "Model Y", brand: "Tesla", category: "vehicle" },
  { kind: "allergen", share: "steward", name: "peanuts" },
  { kind: "allergen", share: "steward", name: "tree nuts" },
  { kind: "diet", share: "steward", name: "vegetarian" },
  { kind: "pantry", share: "steward", name: "Nutella hazelnut spread", brand: "Ferrero", barcode: "3017620422003" },
  { kind: "pantry", share: "steward", name: "Cheerios", brand: "General Mills", barcode: "0016000275287" },
  { kind: "trip", share: "steward", flight: "BA117", date: "2026-11-02", from: "LHR", to: "JFK", disruption: "delayed", delayHours: 5 },
  { kind: "area", share: "steward", place: "Seattle, WA" },
  { kind: "cap", share: "steward", category: "eating out", amount: 30, currency: "GBP" },
  { kind: "language", share: "steward", name: "English" },
  { kind: "language", share: "steward", name: "Spanish" },
  { kind: "word", share: "keep", text: "Okafor" },
];
