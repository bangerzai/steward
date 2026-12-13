// ask_steward's relay, in the Steward frame another site loads.
//
// The frame runs on the steward's origin, but its storage is partitioned, so it holds no
// household. When the visitor opened that site from their Steward page, the site's window
// remembers the Steward tab that opened it: from this frame it is window.parent.opener.
// The relay posts the ask to that tab (only to the steward's own origin) with a
// MessageChannel port, waits briefly for an acknowledgement and then for the result, and
// returns the result. No window opens and no click is needed. Without a Steward tab, or
// when it does not answer, the site is told the steward isn't with the visitor.
import { COMPANION_PROTOCOL } from "../js/companion.js";

/** What the asking site gets when no Steward tab answers. */
export const NOT_WITH_YOU = Object.freeze({
  ok: false,
  reason_code: "not_with_you",
  reason: "Your steward isn't with you on this visit. Open this site from your Steward page and it answers for you.",
});

/**
 * Passes one ask from the frame to the Steward tab and back.
 */
export class Relay {
  /** How long the Steward tab has to acknowledge an ask. */
  static ACK_MS = 2000;

  /** How long the Steward tab has to send the result. */
  static RESULT_MS = 45000;

  /**
   * Find the Steward tab that opened the asking site's window.
   *
   * :param win: This frame's window.
   * :return: That tab's window, or null when this is not a frame or nothing opened its page.
   */
  static target(win = globalThis.window) {
    try {
      if (!win || win.parent === win) {
        return null;
      }
      return win.parent.opener || null;
    } catch {
      return null;
    }
  }

  /**
   * Keep only what may go back to the asking site.
   *
   * :param value: The Steward tab's result.
   * :return: {ok: true, reference, answers: [{answer, note?}]} or {ok: false, reason, reason_code}.
   */
  static clean(value) {
    if (value && value.ok === true && Array.isArray(value.answers)) {
      return {
        ok: true,
        reference: String(value.reference || "").slice(0, 40),
        answers: value.answers.map(item => (["yes", "no", "unknown"].includes(item?.answer)
          ? { answer: item.answer }
          : { answer: "withheld", note: String(item?.note || "The visitor's steward chose not to answer this.").slice(0, 120) })),
      };
    }
    if (value && value.ok === false) {
      return {
        ok: false,
        reason_code: String(value.reason_code || "refused").slice(0, 40),
        reason: String(value.reason || "The visitor's steward didn't answer.").slice(0, 300),
      };
    }
    return { ...NOT_WITH_YOU };
  }

  /**
   * Relay one ask.
   *
   * :param input: The validated ask: {purpose?, questions}.
   * :param callerOrigin: The asking site's origin, from the bridge.
   * :param options: {win, target, origin}, for tests: this frame's window, the Steward tab,
   *   and the steward's origin.
   * :return: A promise of the cleaned result, or NOT_WITH_YOU.
   */
  static ask(input, callerOrigin, { win = globalThis.window, target, origin } = {}) {
    const home = target === undefined ? Relay.target(win) : target;
    if (!home || typeof home.postMessage !== "function" || typeof MessageChannel === "undefined") {
      return Promise.resolve({ ...NOT_WITH_YOU });
    }
    const ownOrigin = origin || win?.location?.origin || globalThis.location?.origin;
    return new Promise(resolve => {
      const channel = new MessageChannel();
      let done = false;
      let resultTimer = null;
      const finish = value => {
        if (done) return;
        done = true;
        clearTimeout(ackTimer);
        clearTimeout(resultTimer);
        channel.port1.close();
        resolve(value);
      };
      const ackTimer = setTimeout(() => finish({ ...NOT_WITH_YOU }), Relay.ACK_MS);
      channel.port1.onmessage = ({ data }) => {
        if (!data || data.protocol !== COMPANION_PROTOCOL) return;
        if (data.type === "ack") {
          clearTimeout(ackTimer);
          resultTimer = setTimeout(() => finish({ ...NOT_WITH_YOU }), Relay.RESULT_MS);
        } else if (data.type === "result") {
          finish(Relay.clean(data.value));
        }
      };
      try {
        // Only a window on the steward's own origin can receive this.
        home.postMessage({ protocol: COMPANION_PROTOCOL, type: "ask", caller: String(callerOrigin || ""), input }, ownOrigin, [channel.port2]);
      } catch {
        finish({ ...NOT_WITH_YOU });
      }
    });
  }
}
