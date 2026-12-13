// The disclosure ledger: every word the steward sent to another site, or answered to
// one, with the visitor's decision and what came back. Kept in this browser only.
import { Store, newId } from "./store.js";

/**
 * A list of ledger lines, newest first.
 */
export class Ledger {
  static KEY = "steward.ledger.v1";
  static MAX = 300;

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
   * :return: Copies of every line, newest first.
   */
  all() {
    const lines = this.store.read(Ledger.KEY, []);
    return Array.isArray(lines) ? lines.map(l => ({ ...l })) : [];
  }

  /**
   * Add a line.
   *
   * :param line: {site, origin, direction ("asked" or "answered"), channel, sent,
   *   decision, result, note}.
   * :return: The new line's id.
   */
  add(line) {
    const entry = {
      id: newId("l"),
      time: new Date().toISOString(),
      site: String(line.site || "another site"),
      origin: String(line.origin || ""),
      direction: line.direction === "answered" ? "answered" : "asked",
      channel: String(line.channel || "chat"),
      sent: String(line.sent ?? ""),
      decision: String(line.decision || "pending"),
      result: String(line.result ?? ""),
      note: String(line.note || ""),
    };
    const lines = [entry, ...this.all()].slice(0, Ledger.MAX);
    this.store.write(Ledger.KEY, lines);
    this.emit();
    return entry.id;
  }

  /**
   * Change a line, such as adding what came back.
   *
   * :param id: The line id.
   * :param patch: The fields to change.
   */
  update(id, patch) {
    const lines = this.all();
    const line = lines.find(l => l.id === id);
    if (!line) {
      return;
    }
    for (const key of ["decision", "result", "note", "sent"]) {
      if (patch[key] !== undefined) {
        line[key] = String(patch[key]);
      }
    }
    this.store.write(Ledger.KEY, lines);
    this.emit();
  }

  /**
   * :param origin: A site's origin.
   * :return: The newest line for that site, or null.
   */
  lastContact(origin) {
    return this.all().find(l => l.origin === origin) || null;
  }

  /**
   * Remove every line.
   */
  clear() {
    this.store.remove(Ledger.KEY);
    this.emit();
  }

  /**
   * :return: The ledger as pretty JSON.
   */
  exportJson() {
    return JSON.stringify({ steward: "ledger", exported: new Date().toISOString(), lines: this.all() }, null, 2);
  }
}
