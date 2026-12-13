// The egress guard: code, not the model, decides whether a request may leave the page.
// Every request to another site passes through checkOutbound() first: chat requests
// (which website_compose_request writes) and the keyless recall check's lookups.

/** Shapes that look like contact details or a street address. */
const PATTERNS = [
  { kind: "an email address", re: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i },
  // A phone number has separators or a leading +. Plain runs of digits are barcodes,
  // UPCs or model numbers, which the steward does send.
  { kind: "a phone number", re: /\+\d[\d\s().-]{7,}\d/ },
  { kind: "a phone number", re: /\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/ },
  { kind: "a phone number", re: /\b0\d{2,4}[\s-]\d{3,4}[\s-]?\d{3,4}\b/ },
  { kind: "a street address", re: /\b\d{1,5}\s+(?:[A-Za-z]+\s+){1,3}(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr|close|way|court|ct|boulevard|blvd)\b/i },
];

/**
 * Lower-case text with runs of spaces and punctuation made into one space.
 *
 * :param text: Any text.
 * :return: The folded text, padded with spaces so whole-word checks work.
 */
function fold(text) {
  return ` ${String(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
}

/**
 * Check one outbound request.
 *
 * :param text: The exact text or JSON that would be sent.
 * :param privateValues: Every value the visitor keeps on this page.
 * :param entryIds: The id of every household entry, kept or shared. Ids are the page's
 *   own handles and never leave it. Matched as whole words, so "e-bikes" passes unless
 *   it is a real id.
 * :return: {ok: true} or {ok: false, reason, found, masked}. The reason never repeats the
 *   private value, so it is safe to give to the model.
 */
export function checkOutbound(text, privateValues = [], entryIds = []) {
  const raw = String(text ?? "");
  const folded = fold(raw);
  const found = [];
  const hits = [];
  for (const value of privateValues) {
    const needle = fold(value);
    if (needle.trim().length >= 3 && folded.includes(needle)) {
      found.push("something you keep on this page");
      hits.push(value);
    }
  }
  for (const id of entryIds) {
    const needle = fold(id);
    if (needle.trim().length >= 3 && folded.includes(needle)) {
      found.push("an entry id from your household");
      hits.push(id);
    }
  }
  for (const pattern of PATTERNS) {
    const match = raw.match(pattern.re);
    if (match) {
      found.push(pattern.kind);
      hits.push(match[0]);
    }
  }
  if (!found.length) {
    return { ok: true };
  }
  const kinds = [...new Set(found)];
  return {
    ok: false,
    found: kinds,
    reason: `Steward blocked this request because it contains ${kinds.join(" and ")}. Nothing was sent. Call website_compose_request and send its request word for word: it leaves out ids and personal details.`,
    masked: mask(raw, hits),
  };
}

/** What the visitor is told for each kind checkOutbound() finds. Entry ids are left out. */
const VISITOR_WORDS = {
  "something you keep on this page": "something marked Keep on this page",
  "an email address": "an email address",
  "a phone number": "a phone number",
  "a street address": "a street address",
};

/**
 * The page's notice for a stopped message, in the visitor's words.
 *
 * :param site: The site's name.
 * :param found: The kinds checkOutbound() found, or [] when the message failed another check.
 * :return: The notice. It never repeats the stopped value.
 */
export function blockedNotice(site, found = []) {
  const kinds = [...new Set(found.map(kind => VISITOR_WORDS[kind]).filter(Boolean))];
  if (!kinds.length) {
    return `Your steward drafted a message to ${site} that didn't pass its checks, so it wasn't sent.`;
  }
  return `Your steward stopped a message to ${site} because it included ${kinds.join(" and ")}. Nothing was sent.`;
}

/**
 * Hide the matched values in a copy of the text, for the local ledger.
 *
 * :param text: The text.
 * :param hits: The values to hide.
 * :return: The text with each value replaced by dots.
 */
export function mask(text, hits) {
  let out = String(text);
  for (const hit of hits) {
    const escaped = hit.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[^\\p{L}\\p{N}]+");
    out = out.replace(new RegExp(escaped, "giu"), "•••");
  }
  return out;
}
