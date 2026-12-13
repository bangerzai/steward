# Steward

A personal home page whose agents work for you, the visitor. It is a static site: plain
files, no server, no framework, no third-party scripts or fonts.

- **Your household.** You note the things you own, allergies, diet, pantry products, trips,
  home area, spending caps and languages. They stay in this browser's storage. Each entry
  has a rule: *Keep on this page* (nothing ever sees it, not even the assistant) or
  *Steward can use this*.
- **Ask your steward.** A chat that asks other agentic websites for you: recalls, flight
  rights, local hazards, a business's public record, translations. You approve every
  contact on a card that shows the exact words sent.
- **Check your things and flights.** Works without an AI key. The page's own code asks the
  recall and flight-rights sites' public lookups, one consent dialog per site.
- **The ledger.** Every request, every answer, your decision and what came back. Export or
  clear it.
- **Other sites may ask.** A listed site (such as a café's assistant) can ask a yes/no
  question: does a dish clash with an allergy, fit the diet, fit a budget? You see the
  question and the answer in Steward's own window and choose whether to share it.

## Run it

You need Node 20 or newer and the `agentify-website` skill folder (called `SKILL_DIR`
here).

```sh
node SKILL_DIR/scripts/serve_site.mjs steward --port 8080 --open-as localhost
```

Open http://localhost:8080. Chat needs your own AI provider key, entered in the page's AI
model settings. Everything else works without one.

After editing `steward.hocon` or `agent-manifest.json`, rebuild and check:

```sh
node SKILL_DIR/scripts/build_network.mjs steward/steward.hocon --manifest steward/agent-manifest.json
node SKILL_DIR/scripts/build_network.mjs steward/steward.hocon --manifest steward/agent-manifest.json --check
node --test "steward/tests/*.test.mjs"
node SKILL_DIR/scripts/check_partner.mjs http://localhost:8080/steward
```

The build writes `steward.network.json`, `agent-mcp.json`, `.well-known/*`,
`bridge/action-bridge.html` and `bridge/agent-manifest.json`. Do not edit those by hand.

## Host it

Any static host. `_headers` (Netlify, Cloudflare Pages and compatible hosts) sets:

- `Access-Control-Allow-Origin: *` on the public files other agent sites read:
  `agent-manifest.json`, `steward.network.json`, `links.json`, `agent-mcp.json` and the
  two `.well-known` files.
- A locked-down policy on `runtime/sandbox-worker.js`.
- A Content-Security-Policy on the page: scripts from this site only; `connect-src https:`
  so your chosen AI provider and the partner sites can be reached; `frame-src` lists the
  partner sites and the sites they call.
- No `X-Frame-Options` or `frame-ancestors`, because other sites load
  `bridge/action-bridge.html` in a frame.

Before hosting your own copy, set two things in `steward.config.js`: the sites in
`allowedCallers` (this copy lists the hosted demo café), and `SOURCE_REPO_URL` (this copy
points at its public repository, https://github.com/bangerzai/steward; the page also links
`steward-source.zip`, a zip of this folder served from the site itself). If you
serve Steward under a subpath, add it to each path in `_headers`.

This copy is hosted at https://steward-home.pages.dev (network URL
`https://steward-home.pages.dev/steward`).

## Run your own Steward

1. Copy this folder.
2. Edit `steward.config.js`: the sites allowed to ask your steward (`allowedCallers`,
   exact origins, never `*`), and the partner sites (`PEERS`). If you change partners,
   change the same URLs in `steward.hocon`, `allowed_peers` in `agent-manifest.json`,
   `frame-src` in `_headers`, and the lookups in `js/sweep.js`. Then rebuild.
3. Upload it to any static host with `_headers`.

## How it fits together

| File | What it does |
|---|---|
| `index.html`, `styles.css`, `js/page.js` | The page. Works without the assistant. |
| `js/vault.js` | The household, its sharing rules, and the example household. |
| `js/guard.js` | The egress guard: blocks any request with a kept value, a household entry id, an email, a phone number or a street address. `site.js` also blocks any chat request that `js/compose.js` did not write. |
| `js/turncheck.js` | Says so under the reply when a chat turn claimed a household change and nothing changed, or when the reply does not pass on a recall a site reported. Each site's answer is shown word for word under the reply. The chat cannot add an entry the steward may already use. |
| `js/compose.js` | Writes each request to another site in code, from shareable entries only, under 140 characters. |
| `js/ledger.js` | The ledger. |
| `js/answer.js` | Works out yes, no or unknown for other sites' asks, and the daily limit. |
| `js/sweep.js` | The keyless recall and flight check. |
| `site-actions.js` | The actions the assistant may call. Reads return only *Steward can use this* entries. |
| `site.js` | Starts the assistant. Puts the guard and the ledger on the runtime's consent hook, and shows the full request on each card. |
| `bridge/bridge-actions.js`, `bridge/ask-window.js` | What other sites may call. |
| `steward.hocon` | The agent network. |
| `runtime/` | The open agentic web runtime, unchanged. |

## The network

Network `steward`, front agent `steward`. It reads and edits the household and hands work
to four helpers, each with at most three partner sites:

- `safety_check`: Recalled?, RecallDesk, PantryGuard Desk
- `travel_rights`: FlightRights Desk
- `look_into`: Counterparty Check, QuakeShield Desk, Agent Atlas
- `words`: Lingo Bridge, Plainly

`peer_policy` is closed: the runtime calls only the origins in `allowed_peers`. A helper
calls `website_compose_request` first and sends its text word for word. Every request then
passes the guard in `site.js` before the consent card appears, and only text that
`website_compose_request` wrote may go (runs of spaces, quotes around it and a final full
stop or question mark may differ). A blocked request never reaches the card; the
assistant is told why.

## The contract for other sites

Steward's bridge is `bridge/action-bridge.html`.

**`get_steward_card`** (read, any site, no input) returns:

```json
{"ok": true, "name": "Steward",
 "answers": [{"kind": "allergen_conflict", "description": "..."},
             {"kind": "diet_fit", "description": "..."},
             {"kind": "within_budget", "description": "..."}],
 "how": "Answers are computed by the steward's code from facts kept in the visitor's browser and shared only after the visitor approves each one in the steward's own window."}
```

**`ask_steward`** (write, only the origins in `allowedCallers`, answered in Steward's own
window). Input:

```json
{"kind": "allergen_conflict | diet_fit | within_budget",
 "values": ["1 to 12 strings, each up to 40 characters"],
 "amount": 12.5, "currency": "USD",
 "context": "up to 80 characters, such as the dish name"}
```

Returns `{"ok": true, "kind", "answer": "yes" | "no" | "unknown", "reference"}` or
`{"ok": false, "reason"}`. It never returns the list or the cap.

- `allergen_conflict`: yes if a value names a listed allergen (case and plural do not
  matter; "peanut sauce" matches "peanuts").
- `diet_fit`: yes if every diet the household follows is among the values, or no diet is set.
- `within_budget`: `values[0]` is the category; yes if `amount` is at most the cap in the
  same currency.
- `unknown` when the fact is missing, is kept on the page, or the cap is in another currency.
- At most 5 answered asks per calling site, per kind, per day. Every ask is in the ledger.

## Partner sites

Each was built by another entrant in the Open Agentic Web Challenge.

| Site | Built by | Asked about |
|---|---|---|
| [Recalled?](https://chen931222.github.io/recalled/) | chen931222 | Kids' gear recalls |
| [RecallDesk](https://webinstudio-plugins.github.io/recalldesk/) | webinstudio-plugins | U.S. product recalls |
| [PantryGuard Desk](https://taffy92.github.io/pantryguard-desk/) | taffy92 | Allergens and FDA recalls for a food product |
| [FlightRights Desk](https://flightrights-desk.bedir-ai.workers.dev/) | bedir-ai | What a late or cancelled flight entitles you to |
| [Counterparty Check](https://foxapis.com/agentic/) | foxapis.com | A business's public record |
| [QuakeShield Desk](https://ngominhtam1998.github.io/quakeshield-desk/) | ngominhtam1998 | Hazards near your home area |
| [Agent Atlas](https://agent-atlas-phi.vercel.app/) | the Agent Atlas team | Which site can do a job |
| [Lingo Bridge](https://lingo-bridge-271272218381.us-central1.run.app/) | the Lingo Bridge team | Translations |
| [Plainly](https://sainath998.github.io/plainly-agent/) | sainath998 | A phrase from a letter, in plain words |

## Limits

- The household lives in one browser. Clearing site data, or another browser, starts empty.
- Facts you let the steward use are read by the AI provider you choose when you chat.
- Partner answers are their claims. Check the notice, or the airline, before acting.
- The guard catches kept values, entry ids, emails, phone numbers and street addresses. It cannot
  catch every personal detail, so read each card before you allow it. It also blocks a
  shared entry whose words match a kept one (for example the same brand).
- Steward cannot pay, book, file claims, sign in or send messages for you.
- Vehicle recalls need a VIN, which Steward does not send.
- The assistant cannot add its own words to a request, such as the cause of a flight
  delay: only the fixed requests Steward's code writes are sent.
- A site that finds no match is not proof that a thing has no recall.

## Licence

Apache License, Version 2.0. See `LICENSE.txt`. The `runtime/` folder is the browser runtime from the Open Agentic Web toolkit (cognizant-ai-labs/agentic-web), also Apache-2.0: see `runtime/LICENSE.txt` and `runtime/README.md`.
