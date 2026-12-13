// The companion: this Steward tab, going along with the visitor to the places they open
// from it.
//
// The visitor opens a place, such as the café, from this page with window.open, so the
// place's window remembers this tab as the one that opened it. When the place asks the
// steward a question, its hidden Steward frame (bridge/relay.js) finds this tab through
// that link and posts the question here, with a MessageChannel port for the reply. This tab
// reads the real household in its own storage, runs the release decision (release.js) and
// replies on the port. Nothing opens and nothing needs a click.
//
// A message is accepted only when it comes from this origin (the Steward frame) AND that
// frame sits in a window this very tab opened. Anything else is ignored without a reply.
import { PLACES } from "../steward.config.js";

/** The message protocol between the Steward frame and this tab. */
export const COMPANION_PROTOCOL = "steward-companion-v1";

/**
 * Answers the Steward frames of the places this tab opened.
 */
export class Companion {
  /** How often to check whether an opened place was closed. */
  static WATCH_MS = 2000;

  /** The name of the Web Lock held while a place is open. */
  static LOCK = "steward-companion";

  /**
   * :param release: The Release that decides each ask.
   * :param options: {win, onChange, places}: the window to listen on (this page's by
   *   default), a function called when the places open with the visitor change, and the
   *   places (steward.config.js by default).
   */
  constructor(release, { win = globalThis.window, onChange = () => {}, places = PLACES } = {}) {
    this.release = release;
    this.places = places;
    this.win = win;
    this.onChange = onChange;
    this.opened = [];
    this.lastAsk = null;
    this.watch = null;
    this.releaseLock = null;
    this.onMessage = this.onMessage.bind(this);
  }

  /**
   * Start listening for the Steward frames.
   */
  start() {
    this.win.addEventListener("message", this.onMessage);
  }

  /**
   * Stop listening and let go of the lock.
   */
  stop() {
    this.win.removeEventListener("message", this.onMessage);
    clearInterval(this.watch);
    this.watch = null;
    this.unlock();
  }

  /**
   * Whether a message comes from a Steward frame inside a window this tab opened.
   *
   * :param event: The message event.
   * :param win: This tab's window.
   * :return: True only when both checks pass.
   */
  static accepts(event, win) {
    try {
      return event.origin === win.location.origin && Boolean(event.source) && event.source.parent.opener === win;
    } catch {
      return false;
    }
  }

  /**
   * Handle one message from a Steward frame.
   *
   * :param event: The message event.
   * :return: A promise that settles once the reply is sent, or undefined when ignored.
   */
  onMessage(event) {
    const data = event?.data;
    if (!data || data.protocol !== COMPANION_PROTOCOL || !Companion.accepts(event, this.win)) {
      return undefined;
    }
    const port = event.ports && event.ports[0];
    if (!port) {
      return undefined;
    }
    this.adopt(event.source.parent, String(data.caller || ""));
    if (data.type === "status") {
      port.postMessage({ protocol: COMPANION_PROTOCOL, type: "status", value: { with_you: true } });
      return Promise.resolve();
    }
    if (data.type === "ask") {
      port.postMessage({ protocol: COMPANION_PROTOCOL, type: "ack" });
      return this.answer(data, port);
    }
    return undefined;
  }

  /**
   * Run the release decision and reply on the port.
   *
   * :param data: {caller, input}.
   * :param port: The reply port.
   */
  async answer(data, port) {
    let value;
    try {
      value = await this.release.decide(data.input, String(data.caller || ""));
    } catch (error) {
      console.error("The steward could not decide an ask", error);
      value = { ok: false, reason_code: "failed", reason: "The visitor's steward couldn't answer just now." };
    }
    this.lastAsk = { origin: String(data.caller || ""), time: new Date().toISOString() };
    this.onChange();
    port.postMessage({ protocol: COMPANION_PROTOCOL, type: "result", value });
  }

  /**
   * Open a place with the steward along. Call it inside the visitor's click.
   *
   * :param place: {name, origin, url} from steward.config.js.
   * :return: {ok: true} or {ok: false, reason}.
   */
  open(place) {
    // No "noopener": the place's window must keep its link back to this tab.
    const opened = this.win.open(place.url, "_blank");
    if (!opened) {
      return { ok: false, reason: `Your browser didn't open ${place.name}. Allow pop-ups for this page, then try again.` };
    }
    this.opened = this.opened.filter(entry => !entry.window.closed && entry.place.origin !== place.origin);
    this.opened.push({ place, window: opened, since: new Date().toISOString() });
    this.lock();
    if (!this.watch) {
      this.watch = setInterval(this.check.bind(this), Companion.WATCH_MS);
    }
    this.onChange();
    return { ok: true };
  }

  /**
   * Start tracking a window this tab opened before it was reloaded. Its link back to this
   * tab survives the reload, so its Steward frame still reaches us, but the list of open
   * places was lost. The place is found by the asking site's origin.
   *
   * :param win: The window holding the Steward frame.
   * :param origin: The asking site's origin, or "" when the message does not say.
   */
  adopt(win, origin) {
    if (!win || this.opened.some(entry => entry.window === win)) {
      return;
    }
    const place = this.places.find(p => p.origin === origin);
    if (!place) {
      return;
    }
    this.opened = this.opened.filter(entry => !entry.window.closed && entry.place.origin !== place.origin);
    this.opened.push({ place, window: win, since: new Date().toISOString() });
    this.lock();
    if (!this.watch) {
      this.watch = setInterval(this.check.bind(this), Companion.WATCH_MS);
    }
    this.onChange();
  }

  /**
   * Forget places whose windows were closed, and let go of the lock when none is left.
   */
  check() {
    const before = this.opened.length;
    this.opened = this.opened.filter(entry => {
      try {
        return !entry.window.closed;
      } catch {
        return false;
      }
    });
    if (!this.opened.length) {
      clearInterval(this.watch);
      this.watch = null;
      this.unlock();
    }
    if (this.opened.length !== before) {
      this.onChange();
    }
  }

  /**
   * :return: The places open with the visitor now: [{place, since}].
   */
  withYou() {
    return this.opened.filter(entry => !entry.window.closed).map(entry => ({ place: entry.place, since: entry.since }));
  }

  /**
   * Hold a Web Lock while a place is open, so the browser is less likely to freeze this
   * tab in the background. Browsers without Web Locks skip this.
   */
  lock() {
    const locks = globalThis.navigator?.locks;
    if (this.releaseLock || !locks || typeof locks.request !== "function") {
      return;
    }
    const held = new Promise(resolve => {
      this.releaseLock = resolve;
    });
    locks.request(Companion.LOCK, () => held).catch(() => {});
  }

  /**
   * Let go of the Web Lock.
   */
  unlock() {
    if (this.releaseLock) {
      this.releaseLock();
      this.releaseLock = null;
    }
  }
}
