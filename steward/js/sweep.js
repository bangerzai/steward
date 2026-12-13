// The keyless check: Steward's own code (no AI model) asks other sites' public lookups
// directly, through each site's action bridge, after the visitor agrees to each site.
// It uses the runtime's own bridge client, so each lookup runs in a hidden frame on
// that site's origin, with that site's code, exactly as another agent site would call it.
import { peerById } from "../steward.config.js";
import { checkOutbound, blockedNotice } from "./guard.js";
import { foldWord } from "./answer.js";

/** Each site's public lookups, and how to read their answers. */
export const LOOKUPS = {
  recalled: { bridge: "https://chen931222.github.io/recalled/bridge/action-bridge.html", action: "check_recall" },
  recalldesk: { bridge: "https://webinstudio-plugins.github.io/recalldesk/bridge/action-bridge.html", action: "search_cpsc_recalls" },
  pantryguard: { bridge: "https://taffy92.github.io/pantryguard-desk/bridge/action-bridge.html", action: "lookup_food_product" },
  flightrights: { bridge: "https://flightrights-desk.bedir-ai.workers.dev/bridge/action-bridge.html", action: "calculate_route_entitlement" },
};

/** PantryGuard's allergen ids, and other words people use for them. */
const PANTRYGUARD_ALLERGENS = {
  peanuts: ["peanut", "groundnut"],
  tree_nuts: ["tree nut", "nut", "hazelnut", "almond", "walnut", "cashew", "pecan", "pistachio"],
  milk: ["milk", "dairy", "lactose"],
  gluten: ["gluten", "wheat"],
  soy: ["soy", "soya"],
  eggs: ["egg"],
  crustaceans: ["crustacean", "shrimp", "prawn", "crab", "lobster"],
  molluscs: ["mollusc", "mollusk"],
  shellfish: ["shellfish"],
  mustard: ["mustard"],
  celery: ["celery"],
  lupin: ["lupin"],
  fish: ["fish"],
  sesame: ["sesame"],
  sulfites: ["sulfite", "sulphite"],
};

/**
 * Map the visitor's allergen words to PantryGuard's ids.
 *
 * :param names: Allergen words from the vault.
 * :return: {ids, unmatched}.
 */
export function pantryAllergenIds(names) {
  const ids = new Set();
  const unmatched = [];
  for (const name of names) {
    const word = foldWord(name);
    const id = Object.keys(PANTRYGUARD_ALLERGENS).find(key => PANTRYGUARD_ALLERGENS[key].includes(word));
    if (id) ids.add(id); else unmatched.push(name);
  }
  return { ids: [...ids], unmatched };
}

/**
 * Plan the lookups: one call per entry the steward may use, and why the rest are skipped.
 *
 * :param vault: The Vault.
 * :param what: "things" (recalls of things and food) or "trips".
 * :return: {calls: [{peerId, action, args, item, entryId}], skipped: [{item, why}]}.
 */
export function planSweep(vault, what = "things") {
  const calls = [];
  const skipped = [];
  const entries = vault.all();
  if (what === "trips") {
    for (const trip of entries.filter(e => e.kind === "trip")) {
      const item = `Flight ${trip.flight}, ${trip.date}`;
      if (trip.share !== "steward") {
        skipped.push({ item: "A trip kept on this page", why: "Kept on this page, so not checked." });
      } else if (trip.disruption === "on time") {
        skipped.push({ item, why: "It was on time." });
      } else {
        calls.push({
          peerId: "flightrights", action: LOOKUPS.flightrights.action, item, entryId: trip.id,
          args: {
            origin: trip.from, destination: trip.to, carrier: trip.flight.slice(0, 2),
            disruptionType: trip.disruption === "cancelled" ? "cancellation" : "delay",
            delayHours: trip.disruption === "cancelled" ? 0 : Number(trip.delayHours || 0),
          },
        });
      }
    }
    return { calls, skipped };
  }
  const allergens = pantryAllergenIds(vault.food().allergens);
  for (const entry of entries.filter(e => e.kind === "thing" || e.kind === "pantry")) {
    const item = entry.brand ? `${entry.brand} ${entry.name}` : entry.name;
    if (entry.share !== "steward") {
      skipped.push({ item: entry.kind === "thing" ? "A thing kept on this page" : "A pantry product kept on this page", why: "Kept on this page, so not checked." });
    } else if (entry.kind === "pantry") {
      const args = { query: entry.barcode || item };
      if (allergens.ids.length) args.allergens = allergens.ids;
      calls.push({ peerId: "pantryguard", action: LOOKUPS.pantryguard.action, args, item, entryId: entry.id });
    } else if (entry.category === "kids") {
      const args = { brand: entry.brand || "", product: entry.name };
      if (entry.model) args.model = entry.model;
      if (!args.brand) delete args.brand;
      calls.push({ peerId: "recalled", action: LOOKUPS.recalled.action, args, item, entryId: entry.id });
    } else if (entry.category === "vehicle") {
      skipped.push({ item, why: "RecallDesk needs a vehicle's VIN, which your steward never sends. Check your vehicle at nhtsa.gov/recalls." });
    } else {
      calls.push({ peerId: "recalldesk", action: LOOKUPS.recalldesk.action, args: { query: entry.name.toLowerCase(), limit: 5 }, item, entryId: entry.id, brand: entry.brand || "" });
    }
  }
  if (allergens.unmatched.length && calls.some(c => c.peerId === "pantryguard")) {
    skipped.push({ item: `Allergies: ${allergens.unmatched.join(", ")}`, why: "PantryGuard can't check these, so they weren't sent." });
  }
  return { calls, skipped };
}

/**
 * Describe the arguments of one call in plain words, for the consent card.
 *
 * :param args: The call's arguments.
 * :return: Such as "Brand: 4moms; Product: MamaRoo baby swing".
 */
export function describeArgs(args) {
  return Object.entries(args)
    .map(([key, value]) => `${ARG_WORDS[key] || key}: ${Array.isArray(value) ? value.map(v => String(v).replace(/_/g, " ")).join(", ") : value}`)
    .join("; ");
}

/** The visitor's words for each field a check sends. */
const ARG_WORDS = {
  brand: "Brand",
  product: "Product",
  model: "Model",
  query: "Search for",
  limit: "Most results",
  allergens: "Allergies",
  origin: "From",
  destination: "To",
  carrier: "Airline",
  disruptionType: "What happened",
  delayHours: "Hours late",
};

/**
 * Read a site's answer into a short verdict, keeping the site's own words.
 *
 * :param call: The planned call.
 * :param value: What the site's code returned.
 * :return: {verdict, detail, link, flag}. flag is "alert", "clear" or "info".
 */
export function readAnswer(call, value) {
  const v = value || {};
  if (v.ok === false) {
    return { verdict: `No answer: ${v.reason || "the site didn't accept the question"}`, detail: "", link: "", flag: "info" };
  }
  if (call.action === "check_recall") {
    const top = (v.matches || [])[0];
    // Recalled? opens its meaning with its own short label, such as "Likely recalled: ...".
    const labelled = /^([^:.]{3,40}):\s+(.+)$/s.exec(v.meaning || "");
    const plain = { likely: "Likely recalled", possible: "Possibly recalled", none: "No recall found" };
    return {
      verdict: labelled ? labelled[1] : (plain[v.level] || `Recalled? rates this “${v.level}”`),
      detail: [labelled ? labelled[2].charAt(0).toUpperCase() + labelled[2].slice(1) : v.meaning, top ? `${top.title} (${top.source}, ${top.date})` : ""].filter(Boolean).join(" "),
      link: top?.url || "",
      flag: v.level === "none" ? "clear" : "alert",
    };
  }
  if (call.action === "search_cpsc_recalls") {
    const all = v.records || [];
    // RecallDesk reports a failed CPSC search as a record titled "Error retrieving ...".
    const failed = all.find(r => !r.url && /^error/i.test(r.title || ""));
    if (failed) {
      return { verdict: "No answer: RecallDesk's CPSC search failed.", detail: `It said: ${failed.title}`, link: "", flag: "info" };
    }
    const records = all;
    const brand = foldWord(call.brand || "");
    const mentions = brand ? records.filter(r => ` ${foldWord(`${r.title} ${(r.manufacturers || []).join(" ")} ${r.description || ""}`)} `.includes(` ${brand} `)) : [];
    const top = mentions[0] || records[0];
    const brandNote = brand ? ` ${mentions.length} of them mention ${call.brand} (counted by your steward).` : "";
    return {
      verdict: `${v.count} CPSC notice${v.count === 1 ? "" : "s"} for “${v.query}”.${brandNote}`,
      detail: top ? `${top.title} (${top.recallDate})` : "",
      link: top?.url || "",
      flag: mentions.length ? "alert" : (records.length && !brand ? "alert" : "clear"),
    };
  }
  if (call.action === "lookup_food_product") {
    const audit = v.audit || {};
    const hits = (audit.directAllergenHits || []).map(h => `${h.label} (${h.evidence})`);
    const recall = `FDA recall check: ${audit.recallCheckStatus || v.recallCheckStatus || "not reported"}, ${audit.activeRecallCount ?? 0} active.`;
    return {
      verdict: `${audit.verdictLabel || audit.verdict || "No verdict"}`,
      detail: [`Product: ${audit.productName || v.product?.product_name || "?"}.`, hits.length ? `Matched: ${hits.join("; ")}.` : "", recall].filter(Boolean).join(" "),
      link: audit.sourceUrl || "",
      flag: /ALLERGEN|RECALL/i.test(audit.verdict || "") || (audit.activeRecallCount || 0) > 0 ? "alert" : "clear",
    };
  }
  if (call.action === "calculate_route_entitlement") {
    const best = v.recommendedRegime;
    const cause = v.causeInfo?.label ? ` FlightRights assumed the cause was “${v.causeInfo.label}”, since your steward does not know it.` : "";
    return {
      verdict: best ? `${best.code}: ${best.currency} ${best.perPassengerAmount} per passenger (${best.status})` : "No rule applies, it says.",
      detail: `${best?.rationale || ""}${v.careEligible ? " Meals and care while waiting: yes." : ""}${cause}`.trim(),
      link: peerById("flightrights").link,
      flag: best && best.status === "eligible" ? "alert" : "info",
    };
  }
  return { verdict: "Answer received.", detail: "", link: "", flag: "info" };
}

/**
 * Run the planned calls for one site through its bridge, one after another.
 *
 * :param peerId: The site.
 * :param calls: The planned calls for that site.
 * :param privateValues: The vault's private values, for the guard.
 * :param onResult: Called with (call, {ok, value?, error?}) after each call.
 * :param entryIds: The vault's entry ids, for the guard.
 */
export async function runSite(peerId, calls, privateValues, onResult, entryIds = []) {
  const { ActionBridgeClient } = await import("../runtime/action-transport.js");
  const lookup = LOOKUPS[peerId];
  const peer = peerById(peerId);
  const client = new ActionBridgeClient(lookup.bridge, peer.name);
  try {
    try {
      await client.connect();
    } catch (error) {
      for (const call of calls) onResult(call, { ok: false, error: `${peer.name} did not answer: ${error.message}` });
      return;
    }
    let catalog = [];
    try {
      catalog = await client.request("catalog");
    } catch (error) {
      for (const call of calls) onResult(call, { ok: false, error: `${peer.name} isn't taking checks right now: ${error.message}` });
      return;
    }
    const offered = Array.isArray(catalog) ? catalog.find(a => a.name === lookup.action) : null;
    for (const call of calls) {
      if (!offered) {
        onResult(call, { ok: false, error: `${peer.name} no longer offers this check.` });
        continue;
      }
      const guard = checkOutbound(JSON.stringify(call.args), privateValues, entryIds);
      if (!guard.ok) {
        onResult(call, { ok: false, blocked: true, error: blockedNotice(peer.name, guard.found) });
        continue;
      }
      try {
        const value = await Promise.race([
          client.request("execute", { name: lookup.action, args: call.args, requestId: globalThis.crypto.randomUUID(), slyData: {} }),
          new Promise((_, reject) => setTimeout(() => reject(new Error("no answer within 45 seconds")), 45000)),
        ]);
        onResult(call, { ok: true, value });
      } catch (error) {
        onResult(call, { ok: false, error: `${peer.name} could not answer: ${error.message}` });
      }
    }
  } finally {
    client.dispose();
  }
}
