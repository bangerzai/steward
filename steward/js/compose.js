// Composes the smallest request the steward sends another site. Code, not the model,
// picks which fields go in: only entries the visitor lets the steward use, and only the
// fields each site needs.
import { peerById } from "../steward.config.js";
import { checkOutbound } from "./guard.js";

/** The longest request the steward sends: the consent card shows this much. */
export const MAX_REQUEST = 140;

/** Requests composed in this page, by sameRequest(). Only these may leave from chat. */
const composed = new Set();

/** Quote marks a model may wrap a copied request in. */
const QUOTES = "\"'“”‘’«»";

/**
 * The form two requests are compared in. It forgives only what a model changes by
 * accident when it copies a request: runs of whitespace become one space, and quote
 * marks, spaces, full stops and question marks at either end are dropped. Case, words
 * and inner punctuation must match.
 *
 * :param text: A request text.
 * :return: The compared form.
 */
export function sameRequest(text) {
  const ends = `[\\s${QUOTES}]`;
  return String(text ?? "")
    .replace(/\s+/g, " ")
    .replace(new RegExp(`^${ends}+`), "")
    .replace(new RegExp(`[\\s${QUOTES}.?]+$`), "");
}

/**
 * :param text: A request text.
 * :return: Whether this page's code composed this text, allowing for sameRequest().
 */
export function wasComposed(text) {
  const key = sameRequest(text);
  return key.length > 0 && composed.has(key);
}

/**
 * Describe one thing in a few words.
 *
 * :param thing: A vault entry of kind "thing".
 * :return: Such as "4moms MamaRoo baby swing (model 4M-005)".
 */
function thingWords(thing) {
  const name = thing.brand && !thing.name.toLowerCase().includes(thing.brand.toLowerCase())
    ? `${thing.brand} ${thing.name}` : thing.name;
  return thing.model ? `${name} (model ${thing.model})` : name;
}

/**
 * Pick the shareable entries the request names, of the kinds it allows.
 *
 * :param vault: The Vault.
 * :param ids: The entry ids, or empty for none.
 * :param kinds: The kinds allowed.
 * :return: {ok: true, entries} or {ok: false, reason}.
 */
function pick(vault, ids, kinds) {
  const shareable = vault.shareable().filter(e => kinds.includes(e.kind));
  const entries = [];
  for (const id of ids || []) {
    const entry = shareable.find(e => e.id === id);
    if (!entry) {
      return { ok: false, reason: `No ${kinds.join(" or ")} entry with id ${id} that your steward may use. Read the ids again.` };
    }
    entries.push(entry);
  }
  return { ok: true, entries };
}

/**
 * Compose the request for one site.
 *
 * :param args: {site, entryIds?, text?, language?}.
 * :param vault: The Vault.
 * :return: {ok: true, request, sent, site} or {ok: false, reason}.
 */
export function composeRequest(args, vault) {
  const peer = peerById(args.site);
  if (!peer) {
    return { ok: false, reason: `Unknown site "${args.site}".` };
  }
  const text = String(args.text || "").trim().replace(/\s+/g, " ");
  let request = "";
  let sent = [];
  const needText = () => (text ? null : { ok: false, reason: `Give the words to ask ${peer.name} about in "text".` });

  if (peer.id === "recalled" || peer.id === "recalldesk") {
    const picked = pick(vault, args.entryIds, ["thing"]);
    if (!picked.ok) return picked;
    if (!picked.entries.length) return { ok: false, reason: "Give 1 to 3 entryIds of things from website_get_my_things." };
    if (picked.entries.some(e => e.category === "vehicle") && peer.id === "recalled") {
      return { ok: false, reason: "Recalled? covers kids' gear only. Ask recalldesk about vehicles." };
    }
    if (peer.id === "recalldesk" && picked.entries.some(e => e.category === "kids")) {
      return { ok: false, reason: "Kids' gear goes to Recalled?. Use site recalled for things in category kids, and recalldesk for the rest." };
    }
    const list = picked.entries.map(thingWords).join("; ");
    request = peer.id === "recalled"
      ? `Is any of this kids' gear recalled? ${list}`
      : `Any U.S. safety recalls for: ${list}?`;
    sent = ["brand", "product name", "model number"];
  } else if (peer.id === "pantryguard") {
    const picked = pick(vault, args.entryIds, ["pantry"]);
    if (!picked.ok) return picked;
    if (picked.entries.length !== 1) return { ok: false, reason: "Give exactly one pantry entryId from website_get_food_profile." };
    const item = picked.entries[0];
    const name = item.brand ? `${item.brand} ${item.name}` : item.name;
    const allergens = vault.food().allergens;
    const what = item.barcode ? `${name} (barcode ${item.barcode})` : name;
    request = allergens.length
      ? `Is ${what} OK for someone avoiding ${allergens.join(", ")}? Any FDA recalls?`
      : `Any allergens or FDA recalls for ${what}?`;
    sent = ["product name", "brand", "barcode", "allergens you let the steward use"];
  } else if (peer.id === "flightrights") {
    const picked = pick(vault, args.entryIds, ["trip"]);
    if (!picked.ok) return picked;
    if (picked.entries.length !== 1) return { ok: false, reason: "Give exactly one trip entryId from website_get_my_trips." };
    const trip = picked.entries[0];
    const what = trip.disruption === "cancelled" ? "was cancelled"
      : trip.disruption === "delayed" ? `arrived ${trip.delayHours} hours late` : "ran on time";
    request = `Flight ${trip.flight} ${trip.from} to ${trip.to} on ${trip.date} ${what}. What am I owed?`;
    sent = ["flight number", "date", "airports", "what happened"];
  } else if (peer.id === "quakeshield") {
    const place = vault.area();
    if (!place) return { ok: false, reason: "No home area your steward may use. The visitor can add one under Your household." };
    request = `What earthquake, flood, smoke or weather alerts are there near ${place} now?`;
    sent = ["your home area (city or postcode area)"];
  } else if (peer.id === "counterparty") {
    const missing = needText();
    if (missing) return missing;
    request = `What is on public record about the business "${text}"?`;
    sent = ["the business name you gave"];
  } else if (peer.id === "atlas") {
    const missing = needText();
    if (missing) return missing;
    request = `Which agentic website can help me ${text}?`;
    sent = ["what you want done"];
  } else if (peer.id === "lingo") {
    const missing = needText();
    if (missing) return missing;
    const language = String(args.language || "").trim();
    if (!language) return { ok: false, reason: "Give the language to translate into in \"language\"." };
    request = `Translate into ${language}: "${text}"`;
    sent = ["the words to translate", "the language"];
  } else if (peer.id === "plainly") {
    const missing = needText();
    if (missing) return missing;
    request = `What does this mean in plain words: "${text}"`;
    sent = ["the phrase you gave"];
  }

  if (request.length > MAX_REQUEST) {
    return { ok: false, reason: `That request would be ${request.length} characters; the most is ${MAX_REQUEST}. Ask about fewer things or shorter words.` };
  }
  const guard = checkOutbound(request, vault.privateValues(), vault.entryIds());
  if (!guard.ok) {
    return { ok: false, reason: guard.reason };
  }
  composed.add(sameRequest(request));
  return {
    ok: true,
    request,
    partnerTool: peer.tool,
    sent,
    site: { name: peer.name, link: peer.link, builtBy: peer.builder },
    howToUse: "Send request exactly as written, as the request to partnerTool. Do not add anything.",
  };
}
