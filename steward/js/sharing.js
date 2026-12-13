// What the visitor lets their steward tell other sites: one switch per topic of yes/no
// question, and an optional note the release judge keeps in mind. Kept in this browser
// only. Everything starts off: the steward answers nothing until the visitor says so.
import { Store } from "./store.js";

/** The topics a site may ask about, each with the kind of question it covers. */
export const TOPICS = {
  allergies: "allergen_conflict",
  diet: "diet_fit",
  budget: "within_budget",
};

/** The words the page and the ledger use for each topic. */
export const TOPIC_WORDS = {
  allergies: "allergies",
  diet: "diet",
  budget: "spending caps",
};

/**
 * :param kind: A question kind, such as "allergen_conflict".
 * :return: Its topic, such as "allergies", or null.
 */
export function topicOfKind(kind) {
  return Object.keys(TOPICS).find(topic => TOPICS[topic] === kind) || null;
}

/**
 * The visitor's sharing settings, stored as one JSON object in this browser.
 */
export class Sharing {
  static KEY = "steward.sharing.v1";
  static NOTE_MAX = 500;

  /**
   * :param store: A Store, or null for this browser's localStorage.
   */
  constructor(store = null) {
    this.store = store || new Store();
    this.listeners = new Set();
  }

  /**
   * :param listener: Called after each change.
   * :return: A function that stops the calls.
   */
  onChange(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Tell listeners about a change. */
  emit() {
    for (const listener of this.listeners) {
      listener();
    }
  }

  /**
   * :return: The cautious defaults: every topic off, no note.
   */
  static defaults() {
    return { topics: { allergies: false, diet: false, budget: false }, note: "" };
  }

  /**
   * Tidy stored or given settings: only the known topics, true only when exactly true,
   * and a note of at most NOTE_MAX characters.
   *
   * :param value: Settings from storage or from the page.
   * :return: Clean settings.
   */
  static clean(value) {
    const clean = Sharing.defaults();
    const topics = value && typeof value.topics === "object" && value.topics ? value.topics : {};
    for (const topic of Object.keys(TOPICS)) {
      clean.topics[topic] = topics[topic] === true;
    }
    clean.note = String(value?.note ?? "").replace(/\r\n?/g, "\n").trim().slice(0, Sharing.NOTE_MAX);
    return clean;
  }

  /**
   * :return: A copy of the current settings.
   */
  read() {
    return Sharing.clean(this.store.read(Sharing.KEY, null));
  }

  /**
   * :param topic: "allergies", "diet" or "budget".
   * :return: True when the steward may answer questions on that topic.
   */
  allows(topic) {
    return this.read().topics[topic] === true;
  }

  /**
   * Turn one topic on or off.
   *
   * :param topic: "allergies", "diet" or "budget".
   * :param on: True to let the steward answer.
   * :return: {ok: true, sharing} or {ok: false, reason}.
   */
  setTopic(topic, on) {
    if (!Object.hasOwn(TOPICS, topic)) {
      return { ok: false, reason: `Unknown topic "${topic}".` };
    }
    const value = this.read();
    value.topics[topic] = on === true;
    this.store.write(Sharing.KEY, value);
    this.emit();
    return { ok: true, sharing: this.read() };
  }

  /**
   * Save the note. Longer text is cut to NOTE_MAX characters.
   *
   * :param text: The note, or "" for none.
   * :return: {ok: true, sharing}.
   */
  setNote(text) {
    const value = this.read();
    value.note = Sharing.clean({ note: text }).note;
    this.store.write(Sharing.KEY, value);
    this.emit();
    return { ok: true, sharing: this.read() };
  }

  /**
   * The example household's settings: every topic on, no note.
   */
  loadExample() {
    this.store.write(Sharing.KEY, { topics: { allergies: true, diet: true, budget: true }, note: "" });
    this.emit();
  }

  /**
   * Go back to the cautious defaults.
   */
  clear() {
    this.store.remove(Sharing.KEY);
    this.emit();
  }
}
