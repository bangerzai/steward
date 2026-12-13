// The no-change check: code, not the model, says when a chat turn about the household
// changed nothing. A small model can reply "Done, removed" without calling a tool; the
// visitor would believe it. This watches the runtime's "run" span for each turn and the
// vault's change events, and returns a warning when the words and the vault disagree.

/** What the line says. */
export const NO_CHANGE_TEXT = "Nothing in your household was changed.";

/** The visitor asks for a change. */
const ASK = /\b(remember|add|save|record|change|update|edit|rename|correct|remove|delete|forget|erase|drop|clear)\b/i;

/** A reply sentence says a change was made: a change verb in the past... */
const DONE_VERB = /\b(added|saved|remembered|recorded|stored|changed|updated|renamed|edited|corrected|removed|deleted|forgotten|forgot|erased|cleared)\b/i;

/** ...about the household or the steward itself... */
const MARKER = /\b(i|i've|i'd|your|household|entry|entries|list)\b/i;

/** ...and not negated or uncertain. */
const NEGATION = /\b(not|never|cannot|unable|nothing|declined|cancell?ed|failed|if)\b|n't\b|\?/i;

/** A bare acknowledgement at the start of the reply. */
const ACK = /^\s*\W*(done|ok|okay|all set|sure|got it)\b/i;

/** The word family recall, recalls, recalled, recalling. "RecallDesk" does not match. */
const RECALL = /\brecall(s|ed|ing)?\b/i;

/** Words that turn a sentence about recalls into "no recall". */
const RECALL_NEGATION = /\b(no|not|none|never|without|unable)\b|n't\b|no match|could not find|did not find/i;

/**
 * Phrases that report a recall, not just mention one. Boilerplate such as "check the
 * official recall notice" matches none of them.
 */
const REPORTS_RECALL = [
  /\brecalled\b/i,
  /\bunder (an? )?((active|current) )?recall\b/i,
  /\b(listed|appears?|included|named)\b.*\brecall/i,
  /\brecall (date|number)s?\b/i,
  /\bmatch(es|ed)?\b.*\brecall/i,
  /\brecalls\b.*\bdue to\b/i,
  /\brecall (was|is|has been) (announced|issued)\b/i,
  /\b(active|open|current) recalls?\b/i,
];

/** A sentence that asks: it ends with "?", maybe followed by quotes or brackets. */
const QUESTION = /\?["'“”‘’»)\]\s]*$/;

/**
 * :param text: Any text.
 * :param split: Where to cut it into sentences.
 * :return: Its sentences, with the site name "Recalled?" taken out first so it does not
 *   count as the word "recalled".
 */
function sentences(text, split) {
  return String(text ?? "").replace(/Recalled\?/g, "the site").split(split).map(s => s.trim()).filter(Boolean);
}

/**
 * The strong rule: whether a site's answer reports a recall.
 *
 * :param siteAnswer: The site's answer, word for word.
 * :return: True when a sentence (also cut at ";" and " but ") has no negation and one of
 *   the REPORTS_RECALL phrases.
 */
export function siteReportsRecall(siteAnswer) {
  return sentences(siteAnswer, /(?<=[.!?])\s+|\n+|;|\s+but\s+/i)
    .some(s => !RECALL_NEGATION.test(s) && REPORTS_RECALL.some(re => re.test(s)));
}

/**
 * The loose rule: whether the assistant's reply passes on a recall.
 *
 * :param reply: The assistant's reply.
 * :return: True when a sentence that is not a question mentions a recall with no negation.
 */
export function replyAffirmsRecall(reply) {
  return sentences(reply, /(?<=[.!?])\s+|\n+/)
    .some(s => RECALL.test(s) && !RECALL_NEGATION.test(s) && !QUESTION.test(s));
}

/**
 * Whether the reply fails to pass on a recall the site reported.
 *
 * :param siteAnswer: The site's answer, word for word.
 * :param reply: The assistant's reply.
 * :return: siteReportsRecall(siteAnswer) and not replyAffirmsRecall(reply).
 */
export function recallConflict(siteAnswer, reply) {
  return siteReportsRecall(siteAnswer) && !replyAffirmsRecall(reply);
}

/**
 * Watches chat turns and the vault.
 */
export class TurnCheck {
  /**
   * :param vault: The household vault, with onChange().
   * :param fullReply: Optional function returning the whole reply of the turn just
   *   ended, since the trace keeps only its first 300 characters.
   */
  constructor(vault, fullReply = null) {
    this.changes = 0;
    this.runs = new Map();
    this.fullReply = fullReply;
    vault.onChange(() => { this.changes += 1; });
  }

  /**
   * Feed one runtime trace event.
   *
   * :param ev: The trace event (its detail).
   * :return: The warning text when a turn ended with a claimed or asked-for change and
   *   the vault did not change during it; otherwise null.
   */
  onTrace(ev) {
    if (!ev || ev.kind !== "run") {
      return null;
    }
    if (ev.phase === "start") {
      this.runs.set(ev.id, this.changes);
      return null;
    }
    if (ev.phase !== "end") {
      return null;
    }
    this.lastReply = String(ev.answerPreview || "");
    if (!this.runs.has(ev.id)) {
      return null;
    }
    const changed = this.changes > this.runs.get(ev.id);
    this.runs.delete(ev.id);
    let reply = String(ev.answerPreview || "");
    const full = this.fullReply ? this.fullReply() : null;
    if (typeof full === "string" && full.startsWith(reply.slice(0, 50))) {
      reply = full;
    }
    this.lastReply = reply;
    if (changed || ev.status === "error") {
      return null;
    }
    return TurnCheck.misleading(String(ev.input || ""), reply) ? NO_CHANGE_TEXT : null;
  }

  /**
   * The wording rule, for a turn in which the vault did not change.
   *
   * :param input: The visitor's message.
   * :param reply: The assistant's reply.
   * :return: True when the reply claims a change, or answers a change request with a
   *   bare "Done" or "OK".
   */
  static misleading(input, reply) {
    const sentences = reply.split(/(?<=[.!?\n])\s+/);
    const claims = sentences.some(s => DONE_VERB.test(s) && MARKER.test(s) && !NEGATION.test(s));
    const bareAck = ASK.test(input) && ACK.test(sentences[0]) && !NEGATION.test(sentences[0]);
    return claims || bareAck;
  }
}
