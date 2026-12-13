// Steward's settings. This is the one file to edit when you make Steward yours.
// No DOM here: the page, the actions, the bridge frame and the Node tests all read it.

/**
 * The places your steward goes with you. The page lists each one with a button that
 * opens it with the steward along; only these sites may ask the steward yes/no questions
 * about your household (ask_steward in bridge/bridge-actions.js), and only while the
 * visitor has it open from the Steward page.
 *
 * origin: the exact origin, with the port, never "*". url: the page the button opens.
 * about: what the site is, in a sentence. The release judge reads it to decide what that
 * kind of site needs to know.
 *
 * The first entry is the demo café run on your own machine; the second is the hosted
 * demo café. Replace both with the sites you want to allow.
 */
export const PLACES = [
  {
    name: "Saffron Table (on this computer)",
    origin: "http://127.0.0.1:8081",
    url: "http://127.0.0.1:8081/",
    about: "A demo café, run on this computer for testing. It checks its dishes against allergies, diets and an eating-out budget.",
  },
  {
    name: "Saffron Table",
    origin: "https://saffron-table-demo-87x.pages.dev",
    url: "https://saffron-table-demo-87x.pages.dev/",
    about: "A demo café. It checks its dishes against allergies, diets and an eating-out budget.",
  },
];

/** The exact origins that may ask, derived from PLACES. */
export const allowedCallers = PLACES.map(place => place.origin);

/**
 * Find a place by its origin.
 *
 * :param origin: An origin, such as "https://saffron-table-demo-87x.pages.dev".
 * :return: The place, or undefined.
 */
export function placeByOrigin(origin) {
  return PLACES.find(place => place.origin === origin);
}

/**
 * Where people can get the source to host their own steward.
 * Here: the public repository. The page also links a zip of this folder,
 * steward-source.zip, served from the site itself.
 */
export const SOURCE_REPO_URL = "https://github.com/bangerzai/steward";

/** The most questions one ask may hold. */
export const QUESTIONS_PER_ASK = 20;

/**
 * The most different questions one site may have answered per topic per day. Asking the
 * same question again the same day does not count again.
 */
export const QUESTIONS_PER_DAY = 20;

/**
 * The most asks one site may make per day, answered or not. It is checked before anything
 * that costs, so a site cannot run up calls on the visitor's own AI model.
 */
export const ASKS_PER_DAY = 30;

/**
 * The other sites the steward may ask. The network file (steward.hocon) names the same
 * URLs. "purpose", "sends" and "neverSends" are shown to the visitor on the page.
 */
export const PEERS = [
  {
    id: "recalled",
    tool: "recalled_recall_check",
    name: "Recalled?",
    network: "https://chen931222.github.io/recalled/recall_check",
    link: "https://chen931222.github.io/recalled/",
    builder: "chen931222",
    helper: "safety_check",
    purpose: "Checks children's products against U.S. and Canadian recall notices.",
    sends: "The brand, product name and model number of your kids' gear.",
    neverSends: "Your name, your address, or anything marked Keep on this page.",
  },
  {
    id: "recalldesk",
    tool: "recalldesk_recall_desk",
    name: "RecallDesk",
    network: "https://webinstudio-plugins.github.io/recalldesk/recall_desk",
    link: "https://webinstudio-plugins.github.io/recalldesk/",
    builder: "webinstudio-plugins",
    helper: "safety_check",
    purpose: "Searches U.S. safety recalls for appliances and other things you own.",
    sends: "The product name and brand.",
    neverSends: "Serial numbers, VINs, where you live, or anything marked Keep on this page.",
  },
  {
    id: "pantryguard",
    tool: "pantryguard_desk_pantryguard_desk",
    name: "PantryGuard Desk",
    network: "https://taffy92.github.io/pantryguard-desk/pantryguard_desk",
    link: "https://taffy92.github.io/pantryguard-desk/",
    builder: "taffy92",
    helper: "safety_check",
    purpose: "Checks a packaged food for your allergies and for U.S. FDA recalls.",
    sends: "The product name, brand and barcode, and the allergies your steward can use.",
    neverSends: "Who has the allergy, or any allergy marked Keep on this page.",
  },
  {
    id: "flightrights",
    tool: "flightrights_desk",
    name: "FlightRights Desk",
    network: "https://flightrights-desk.bedir-ai.workers.dev/flightrights_desk",
    link: "https://flightrights-desk.bedir-ai.workers.dev/",
    builder: "bedir-ai",
    helper: "travel_rights",
    purpose: "Works out what a delayed or cancelled flight entitles you to.",
    sends: "The flight number, date, airports and how late the flight was.",
    neverSends: "Your name, booking code, ticket number or seat.",
  },
  {
    id: "counterparty",
    tool: "agentic_counterparty_check",
    name: "Counterparty Check",
    network: "https://foxapis.com/agentic/counterparty_check",
    link: "https://foxapis.com/agentic/",
    builder: "foxapis.com",
    helper: "look_into",
    purpose: "Finds what is on public record about a business before you deal with it.",
    sends: "Only the business name you give.",
    neverSends: "Anything about you or your household.",
  },
  {
    id: "quakeshield",
    tool: "quakeshield_desk_quakeshield_desk",
    name: "QuakeShield Desk",
    network: "https://ngominhtam1998.github.io/quakeshield-desk/quakeshield_desk",
    link: "https://ngominhtam1998.github.io/quakeshield-desk/",
    builder: "ngominhtam1998",
    helper: "look_into",
    purpose: "Shows current earthquake, flood, smoke and weather alerts near your home.",
    sends: "Your home area (a city or postcode area).",
    neverSends: "Your street or house number.",
  },
  {
    id: "atlas",
    tool: "agent_atlas",
    name: "Agent Atlas",
    network: "https://agent-atlas-phi.vercel.app/agent_atlas",
    link: "https://agent-atlas-phi.vercel.app/",
    builder: "the Agent Atlas team",
    helper: "look_into",
    purpose: "Suggests another site that can help with something your steward can't do.",
    sends: "A short description of what you want done.",
    neverSends: "Anything about you or your household.",
  },
  {
    id: "lingo",
    tool: "lingo_bridge",
    name: "Lingo Bridge",
    network: "https://lingo-bridge-271272218381.us-central1.run.app/lingo_bridge",
    link: "https://lingo-bridge-271272218381.us-central1.run.app/",
    builder: "the Lingo Bridge team",
    helper: "words",
    purpose: "Translates short phrases.",
    sends: "The words you want translated, and the language.",
    neverSends: "Anything from your household that isn't in those words.",
  },
  {
    id: "plainly",
    tool: "plainly_agent_plainly_document_helper",
    name: "Plainly",
    network: "https://sainath998.github.io/plainly-agent/plainly_document_helper",
    link: "https://sainath998.github.io/plainly-agent/",
    builder: "sainath998",
    helper: "words",
    purpose: "Explains a phrase from an official letter in plain words.",
    sends: "The phrase you give it.",
    neverSends: "Your name, account numbers or the whole letter.",
  },
];

/** The words of the "delete everything" dialog, shared by the page and the assistant. */
export const DELETE_WORDS = {
  title: "Delete everything?",
  sentence: "This deletes your household, what your steward may tell other sites, your ledger and the record of answers given to other sites, from this browser. It can't be undone. Export first if you want a copy.",
  confirm: "Delete everything",
  decline: "Keep everything",
};

/**
 * Find a peer by its id.
 *
 * :param id: The peer id, such as "recalled".
 * :return: The peer, or undefined.
 */
export function peerById(id) {
  return PEERS.find(peer => peer.id === id);
}

/**
 * Find a peer by the host its consent card names, such as "chen931222.github.io".
 *
 * :param host: The host, with the port when it has one.
 * :return: The peers on that host (one host may publish several networks).
 */
export function peersByHost(host) {
  return PEERS.filter(peer => new URL(peer.network).host === host);
}
