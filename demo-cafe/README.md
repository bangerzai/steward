# Saffron Table, a fictional demo café

Saffron Table is not a real café. This small site exists to show one idea: a business
asks the visitor's own agent, their **Steward**, yes or no questions instead of collecting
the visitor's data. When a visitor asks for recommendations, or mentions allergies, a diet
or a budget, the café never asks them to type those in. It asks their Steward questions
such as "does any of gluten or eggs conflict?" about each dish. If the visitor opened the
café from their Steward page, their Steward answers at once, within what the visitor
allowed there, with no pop-ups and no clicks. The café only ever gets yes, no, unknown or
"withheld" (the Steward chose not to answer). Opened any other way, the café is told the
Steward isn't with the visitor, and says how to fix that. Tested in Chromium browsers
(Edge, Chrome). The old flow, where the Steward opened its own pop-up window and the
visitor pressed "Share this answer", is gone.
The page has a menu of 11 dishes (prices in GBP, the 14 major EU allergens, and the
diet labels vegetarian, vegan, halal and gluten-free), a cart and a demo order with a
confirmation dialog. Orders stay in page memory; nothing is paid or cooked. It was made
from the agentic-web repository's `examples/marrow_point_pizza_agentified` with the
agentify-website skill. Plain HTML, CSS and JavaScript modules, system fonts only, no
third-party scripts, no build step.

## Run it

You need Node 20 or newer and the `agentify-website` skill folder from the
[open agentic web toolkit](https://github.com/cognizant-ai-labs/agentic-web) (called
`SKILL_DIR` here). Run the commands from the folder that holds `demo-cafe/`:

```shell
node SKILL_DIR/scripts/serve_site.mjs demo-cafe --port 8081 --open-as 127.0.0.1
```

Open the café from a Steward page so the Steward goes along. This copy is wired to the
hosted Steward at https://steward-home.pages.dev, which goes with a café at
`http://127.0.0.1:8081` (its "Saffron Table (on this computer)" button shows when that
Steward page is itself on localhost) or at `https://saffron-table-demo-87x.pages.dev`.
To try both on your own machine, serve Steward with
`node SKILL_DIR/scripts/serve_site.mjs steward --port 8080 --open-as localhost`, open
http://localhost:8080/ and use its button. Serve the two sites on different host names: on
`localhost` and `127.0.0.1` the runtime keeps saved keys in a cookie for the host name on
every port, so on a shared host name the other site would get that cookie. For the
scripted browser check, `node tools/local-pair.mjs` (from the repository root) serves both
as http://steward.localhost:8080 and http://cafe.localhost:8081.
To try the assistant, open **AI model settings**, add your own key (the default is hosted
Otari, `https://api.otari.ai/api/v1`, with `alibaba/qwen3.8-flash`) and select **Save and
start**. Use a key with a low spending limit. Afterwards select **Delete setup** under
**Advanced settings (optional)** and close the tab: the tab keeps using the key until it
is closed. The assistant sends your messages, and the page data it reads, to the LLM
provider you choose.

Tests and checks (from the same folder):

```shell
node SKILL_DIR/scripts/build_network.mjs demo-cafe/saffron_table.hocon --manifest demo-cafe/agent-manifest.json --check
node --test "demo-cafe/tests/*.test.mjs"
node SKILL_DIR/scripts/check_partner.mjs http://127.0.0.1:8081/saffron_table
node SKILL_DIR/scripts/check_partner.mjs https://steward-home.pages.dev/steward --origin http://127.0.0.1:8081
```

The last one needs the Steward to be reachable. The tests use the real runtime and page code
with a scripted model; they call no LLM provider and contact no Steward.

## The network and its actions

Network `saffron_table`, one front agent `saffron_table_assistant`. Network URL:
`https://saffron-table-demo-87x.pages.dev/saffron_table` (hosted) or
`http://127.0.0.1:8081/saffron_table` (local).

| Action | Effect | What it does |
| --- | --- | --- |
| `get_menu` | read | Menu, page facts with links, cart with its version, latest demo order, the Steward answers kept in this tab |
| `filter_dishes` | read | Filters the menu in code (`concerns`, `exclude_allergens`, `diet`, `max_price`). With `concerns`, it asks the visitor's Steward itself and marks each dish |
| `add_to_cart` | write | Adds a quantity of one dish |
| `set_cart_quantities` | write | Sets exact quantities; 0 removes |
| `place_demo_order` | irreversible | Places the demo order (name, eat in or takeaway, cart version) after the visitor confirms in a dialog |

Each wraps a method on `App.page` in `script.js`, which the page's own buttons and form
use too.

## Asking the visitor's Steward

The café has no partner tool and no consent card for the Steward: the page's own code asks
it (`steward-link.js`), so answers go from the Steward to this code and no model retypes a
yes or no. `StewardLink.ask` loads the Steward's bridge page
(`https://steward-home.pages.dev/bridge/action-bridge.html`) in a hidden frame with the
runtime's own `ActionBridgeClient` (connect, request "execute", dispose) and calls
`ask_steward` with up to 20 questions and a short purpose. The Steward is contacted only
when the visitor presses "Ask my Steward" or the chat filters with concerns, never on page
load. Outcomes: answers in order with a reference; not with you; a refusal with its reason;
unreachable; timed out.

**What a question contains.** Built in code from one dish's menu data only
(`App.question`): its allergens, the diet labels it has, or "eating out" with its price in
GBP, and the dish name as context. For example:

```json
{"kind": "allergen_conflict", "values": ["gluten", "eggs"], "context": "Shakshuka with sourdough"}
{"kind": "diet_fit", "values": ["vegetarian", "vegan", "halal"], "context": "Falafel wrap"}
{"kind": "within_budget", "values": ["eating out"], "amount": 9.5, "currency": "GBP", "context": "Shakshuka with sourdough"}
```

Nothing about the visitor, their cart or their order is sent.

**The chat's filter.** `filter_dishes` with `concerns` is async on the page
(`App.page.filterWithSteward`): it asks ONE ask with one question per dish still in, per
concern, that the Steward has not answered yet, dish by dish in menu order, at most 20. It
keeps the answers on the page under "What your Steward shared with us" (the visitor can
forget them) and returns each dish as `cleared`, `unknown`, `withheld` or `not checked`;
dishes the answers rule out go to `left_out` with a reason. With the budget concern each dish
also has `budget` (`within budget`, `unknown`, `withheld` or `not checked`), and an open
budget answer does not stop a dish being `cleared` when allergens or diet are asked too. A
short `steward_note` tells the model what happened, including "isn't with them on this visit" and how many questions are
left for another call. Set logic stays in code: a "no" to an allergen question clears every
dish whose allergens are all in it, a "yes" to a diet clears dishes with all those labels,
and a budget "yes" clears every dish at or below that price, so later dishes often need no
question. "unknown" and "withheld" settle nothing and are not asked again until the
visitor forgets the answers. Dishes with no diet label cannot be asked about.
## Without an AI key: "Check a dish with your Steward"

The "Your Steward" section has a panel (`steward-try.js`) that asks the Steward with no
model and no key. The visitor picks a dish and Allergies, Diet or Budget; the panel shows
the exact question (`App.question`, as above). When a dish has no allergens or no diet
label, the panel says so and the button stays off. "Ask my Steward" asks through
`StewardLink` and shows the outcome right there: the answer and what it means for the dish;
"Your Steward chose not to answer that"; not with you, with a link to the Steward page; a
refusal with its reason; could not reach; took too long. No window opens. An answer is kept
with `App.page.noteAnswer`, marked as asked from the panel.

## Other sites calling this one

Other agent sites can call `saffron_table`. Its bridge (`bridge/bridge-actions.js`)
shares two reads with every site (`"*"`): `get_menu` (menu and page facts) and
`filter_dishes` (without the Steward; it says Steward checks run only on this page). No
cart, order or Steward answers are shared, and nothing can be written.

## Hosting: what to change

The Steward's address (now `https://steward-home.pages.dev`) appears in these places. To
point the café at a different Steward, replace it in each, then rebuild and re-check:

1. `steward-link.js`: `STEWARD_BRIDGE_URL` (the Steward's bridge page, now
   `https://steward-home.pages.dev/bridge/action-bridge.html`; the panel shows its host)
   and `STEWARD_HOME_URL` (the Steward page the panel links to).
2. `index.html`: the link in `#steward-note`.
3. `_headers`: the Steward origin in `connect-src` and `frame-src`.
4. Steward must list this site's hosted origin in its `PLACES` (`steward.config.js`), so
   its button opens this site and `ask_steward` accepts it.

Then run the build without `--check` and the tests.

`_headers` (Cloudflare Pages / Netlify) sends `Access-Control-Allow-Origin: *` on the
public network files, the sandbox worker's CSP, and a page CSP that allows the Steward
origin in `connect-src` and `frame-src`. On the hosted site the page loads under this CSP
with no console errors, and the Steward's bridge loads in a hidden frame.

## Files

- `index.html`, `styles.css`, `favicon.svg`: the page, with the assistant section.
- `script.js`: menu data, filtering, the Steward questions and answers, cart and demo
  order, as `App`, with the page object at `App.page`.
- `site-actions.js`: the actions above. `site.js`: boots the assistant and its
  confirmation dialog.
- `steward-try.js`: the "Check a dish with your Steward" panel. `steward-link.js`: asks the
  visitor's Steward.
- `saffron_table.hocon`: the network's source. `saffron_table.network.json`,
  `agent-mcp.json`, `.well-known/`, `bridge/action-bridge.html` and
  `bridge/agent-manifest.json` are generated by the build; do not edit them.
- `bridge/bridge-actions.js`: the reads shared with other sites.
- `agent-manifest.json`, `links.json`: public files that describe the network.
- `runtime/`: the browser runtime, copied unchanged from the skill.
- `tests/`: Node tests with a DOM stand-in and a scripted model.
- `_headers`: hosting headers.

## Limits

- Static hosting only, with the skill's patched copy of nsdeploy's runtime.
- `write` actions (cart changes) run without a dialog, which the spec does not allow; a
  model that follows text in a tool result could change the cart without asking.
- The Steward answers only when the visitor opened the café from their Steward page and
  that page is still open. A browser that freezes the Steward tab in the background can
  leave an ask unanswered; the café then says the Steward isn't with the visitor.
- At most 20 questions per ask; the chat calls the filter again for the rest.
- The LLM provider must allow CORS. The network file, instructions included, is public.
- Real payment, order storage and tracking are not implemented.

## Licence

Apache License, Version 2.0. See `LICENSE.txt`. The `runtime/` folder is the browser runtime from the Open Agentic Web toolkit (cognizant-ai-labs/agentic-web), also Apache-2.0: see `runtime/LICENSE.txt` and `runtime/README.md`.
