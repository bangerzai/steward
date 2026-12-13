// Answers other sites' yes/no questions from the vault. Code computes the answer; the
// visitor decides in the steward's own window whether to share it. Only "yes", "no" or
// "unknown" ever leaves: never the list or the cap behind it.
import { ASKS_PER_DAY } from "../steward.config.js";
import { Store, today } from "./store.js";

/** The kinds of question another site may ask. */
export const ASK_KINDS = ["allergen_conflict", "diet_fit", "within_budget"];

/**
 * Fold a word for matching: lower case, no punctuation, and a simple singular, so
 * "Peanuts", "peanut" and "PEANUT." match, and "tree_nuts" matches "tree nut".
 *
 * :param word: A word or short phrase.
 * :return: The folded phrase.
 */
export function foldWord(word) {
  return String(word).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ")
    .map(part => {
      if (part.length > 4 && part.endsWith("ies")) return `${part.slice(0, -3)}y`;
      if (part.length > 3 && /(sh|ch|x|ss)es$/.test(part)) return part.slice(0, -2);
      if (part.length > 3 && part.endsWith("s") && !part.endsWith("ss")) return part.slice(0, -1);
      return part;
    })
    .join(" ");
}

/**
 * Whether a value names an allergen: the same words, or the allergen as whole words
 * inside it, such as "peanut sauce" for "peanuts".
 *
 * :param value: A value the asking site sent.
 * :param allergen: An allergen from the vault.
 * :return: True on a match.
 */
function names(value, allergen) {
  const v = ` ${foldWord(value)} `;
  const a = foldWord(allergen);
  return a.length > 0 && v.includes(` ${a} `);
}

/**
 * Join words as a sentence list, such as "gluten, soy or sesame".
 *
 * :param words: The words.
 * :param last: The word before the final item: "or" or "and".
 * :return: The joined list.
 */
function listWords(words, last) {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} ${last} ${words[words.length - 1]}`;
}

/**
 * Say what the asking site named as its subject, when it named one.
 *
 * :param context: The subject, such as a dish name, or "".
 * :return: A sentence to follow the question, or "".
 */
function aboutSentence(context) {
  return context ? ` It's asking about "${context}".` : "";
}

/**
 * Write an amount the way a person reads it, such as "£9.50".
 *
 * :param amount: The amount.
 * :param currency: A three-letter ISO 4217 code.
 * :return: The amount with its currency.
 */
function moneyWords(amount, currency) {
  try {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

/**
 * Work out the answer to one ask. Changes nothing.
 *
 * :param ask: {kind, values, amount?, currency?, context}.
 * :param vault: The Vault.
 * :return: {ok: true, answer, question, basis} or {ok: false, reason}. "basis" is for the
 *   visitor's eyes in the steward's window only; it is never returned to the caller.
 */
export function computeAnswer(ask, vault) {
  const values = Array.isArray(ask.values) ? ask.values.map(v => String(v).trim()).filter(Boolean) : [];
  if (!ASK_KINDS.includes(ask.kind)) {
    return { ok: false, reason: `kind must be one of ${ASK_KINDS.join(", ")}.` };
  }
  if (!values.length || values.length > 12 || values.some(v => v.length > 40)) {
    return { ok: false, reason: "values must hold 1 to 12 items of up to 40 characters." };
  }
  const context = String(ask.context || "").trim().slice(0, 80);

  if (ask.kind === "allergen_conflict") {
    const shared = vault.shareable("allergen").map(e => e.name);
    const question = `Is anyone in your household allergic to ${listWords(values, "or")}?${aboutSentence(context)}`;
    const hit = shared.find(allergen => values.some(value => names(value, allergen)));
    if (hit) {
      return { ok: true, answer: "yes", question, basis: `You listed ${hit}.` };
    }
    if (vault.hasKept("allergen")) {
      return { ok: true, answer: "unknown", question, basis: "Some allergies are kept on this page, so your steward cannot say no." };
    }
    if (!shared.length) {
      return { ok: true, answer: "unknown", question, basis: "No allergies are listed in your household." };
    }
    return { ok: true, answer: "no", question, basis: `None of these match the allergies you listed (${shared.join(", ")}).` };
  }

  if (ask.kind === "diet_fit") {
    const question = `Does food that's ${listWords(values, "and")} fit your household's diet?${aboutSentence(context)}`;
    if (vault.hasKept("diet")) {
      return { ok: true, answer: "unknown", question, basis: "Your diet is kept on this page." };
    }
    const diets = vault.shareable("diet").map(e => e.name);
    if (!diets.length) {
      return { ok: true, answer: "yes", question, basis: "No diet is set, so anything fits." };
    }
    const offered = values.map(foldWord);
    const missing = diets.filter(diet => !offered.includes(foldWord(diet)));
    return missing.length
      ? { ok: true, answer: "no", question, basis: `It does not say it is ${missing.join(", ")}.` }
      : { ok: true, answer: "yes", question, basis: `It says it is ${diets.join(", ")}.` };
  }

  // within_budget
  const amount = Number(ask.amount);
  const currency = String(ask.currency || "").toUpperCase();
  if (!Number.isFinite(amount) || amount < 0) {
    return { ok: false, reason: "within_budget needs amount, a number of 0 or more." };
  }
  if (!/^[A-Z]{3}$/.test(currency)) {
    return { ok: false, reason: "within_budget needs currency, a three-letter ISO 4217 code such as USD." };
  }
  const category = values[0];
  const question = `Is ${moneyWords(amount, currency)} within your budget for ${category}?${aboutSentence(context)}`;
  const caps = vault.all().filter(e => e.kind === "cap" && foldWord(e.category) === foldWord(category));
  if (!caps.length) {
    return { ok: true, answer: "unknown", question, basis: `You have no spending cap for ${category}.` };
  }
  if (caps.some(e => e.share !== "steward")) {
    return { ok: true, answer: "unknown", question, basis: "That cap is kept on this page." };
  }
  const cap = caps.find(e => e.currency === currency);
  if (!cap) {
    return { ok: true, answer: "unknown", question, basis: `Your ${category} cap is in ${caps[0].currency}, not ${currency}.` };
  }
  return amount <= cap.amount
    ? { ok: true, answer: "yes", question, basis: `Your cap is ${cap.amount} ${cap.currency}.` }
    : { ok: true, answer: "no", question, basis: `Your cap is ${cap.amount} ${cap.currency}.` };
}

/**
 * Counts answered asks per calling site, per kind, per day, so a site cannot work out a
 * list by asking about one item at a time.
 */
export class AskLimits {
  static KEY = "steward.asks.v1";

  /**
   * :param store: A Store, or null for this browser's localStorage.
   * :param clock: A function returning the date, for tests.
   */
  constructor(store = null, clock = () => today()) {
    this.store = store || new Store();
    this.clock = clock;
  }

  /**
   * :return: Today's counts, reset when the day changes.
   */
  counts() {
    const saved = this.store.read(AskLimits.KEY, null);
    const day = this.clock();
    return saved && saved.date === day ? saved : { date: day, counts: {} };
  }

  /**
   * :param origin: The calling site's origin.
   * :param kind: The kind of question.
   * :return: How many answers this site may still get today for this kind.
   */
  left(origin, kind) {
    const used = this.counts().counts[`${origin}|${kind}`] || 0;
    return Math.max(0, ASKS_PER_DAY - used);
  }

  /**
   * Count one answered ask.
   *
   * :param origin: The calling site's origin.
   * :param kind: The kind of question.
   */
  record(origin, kind) {
    const saved = this.counts();
    const key = `${origin}|${kind}`;
    saved.counts[key] = (saved.counts[key] || 0) + 1;
    this.store.write(AskLimits.KEY, saved);
  }

  /**
   * Forget every count.
   */
  clear() {
    this.store.remove(AskLimits.KEY);
  }
}
