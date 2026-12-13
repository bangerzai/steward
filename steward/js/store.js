// Where Steward keeps things: this browser's localStorage for this origin only.
// Under Node (the tests) and when storage is blocked, it falls back to memory.

/**
 * A tiny key/value store over localStorage, with an in-memory fallback.
 */
export class Store {
  /**
   * :param backend: An object with getItem/setItem/removeItem, or null for the default.
   */
  constructor(backend = null) {
    this.backend = backend || Store.defaultBackend();
  }

  /**
   * Use the page's localStorage when it works, or a Map in memory.
   *
   * :return: A storage-like object.
   */
  static defaultBackend() {
    try {
      if (typeof localStorage !== "undefined") {
        const probe = "steward.probe";
        localStorage.setItem(probe, "1");
        localStorage.removeItem(probe);
        return localStorage;
      }
    } catch {
      // Storage blocked, as in some partitioned frames. Use memory.
    }
    return Store.memory();
  }

  /**
   * A storage-like object that lives in memory.
   *
   * :return: The object.
   */
  static memory() {
    const map = new Map();
    return {
      getItem: key => (map.has(key) ? map.get(key) : null),
      setItem: (key, value) => { map.set(key, String(value)); },
      removeItem: key => { map.delete(key); },
    };
  }

  /**
   * :param key: The key.
   * :param fallback: The value when the key is missing or unreadable.
   * :return: The parsed JSON value.
   */
  read(key, fallback) {
    try {
      const text = this.backend.getItem(key);
      return text === null ? fallback : JSON.parse(text);
    } catch {
      return fallback;
    }
  }

  /**
   * :param key: The key.
   * :param value: A JSON-safe value.
   */
  write(key, value) {
    this.backend.setItem(key, JSON.stringify(value));
  }

  /**
   * :param key: The key to remove.
   */
  remove(key) {
    this.backend.removeItem(key);
  }
}

/**
 * Today's date in the visitor's time zone, as YYYY-MM-DD.
 *
 * :param now: The clock, for tests.
 * :return: The date.
 */
export function today(now = new Date()) {
  const pad = n => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * A short random id.
 *
 * :param prefix: The id's prefix.
 * :return: The id, such as "e-k3j9x2".
 */
export function newId(prefix = "e") {
  const bytes = new Uint8Array(5);
  globalThis.crypto.getRandomValues(bytes);
  return `${prefix}-${Array.from(bytes, b => (b % 36).toString(36)).join("")}`;
}
