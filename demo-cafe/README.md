# Saffron Table, a fictional demo café

Saffron Table is not a real café. This small site exists to show one idea: a business
asks the visitor's own agent, their **Steward**, a yes or no question instead of
collecting the visitor's data. When a visitor asks for recommendations, or mentions
allergies, a diet or a budget, the café's assistant never asks them to type those in.
It asks their Steward something like "does any of milk, eggs or gluten conflict?". The
Steward shows the visitor the question and its answer in the Steward's own window, and
the visitor chooses to share the answer or not. The café only ever gets yes, no or
unknown.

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

Open http://127.0.0.1:8081/. This copy is wired to the hosted Steward at
https://steward-home.pages.dev (network URL `https://steward-home.pages.dev/steward`),
which answers a café at `http://127.0.0.1:8081` or at
`https://saffron-table-demo-87x.pages.dev`. To use a Steward on your own machine instead,
follow "Hosting: what to change" below with its local address, and serve the two sites on
different host names: on `localhost` and `127.0.0.1` the runtime keeps saved keys in a
cookie for the host name on every port, so on a shared host name the other site would get
that cookie.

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
| `filter_dishes` | read | Filters the menu in code (`concerns`, `exclude_allergens`, `diet`, `max_price`) and writes the next Steward question |
| `note_steward_answer` | write | Keeps one yes/no/unknown answer on the page, shown under "What your Steward shared with us" (the visitor can forget them) |
| `add_to_cart` | write | Adds a quantity of one dish |
| `set_cart_quantities` | write | Sets exact quantities; 0 removes |
| `place_demo_order` | irreversible | Places the demo order (name, eat in or takeaway, cart version) after the visitor confirms in a dialog |

Each wraps a method on `App.page` in `script.js`, which the page's own buttons and form
use too.

## Linked site: the visitor's Steward

The front agent's partner tool is `http://localhost:8080/steward`, which the model sees
as the tool **`steward`**, labelled **Your Steward** on the consent card. Steward's bridge
shares the write `ask_steward` with this origin; it opens Steward's own window, where
the visitor sees the question and the computed answer and chooses **Share this answer**
or **Don't share**. The chat gets back only the answer and a reference.

**What a request contains.** The assistant sends exactly the `steward_request` text that
`filter_dishes` wrote, for example:

```text
allergen_conflict? values: gluten, eggs, celery, mustard. For: Shakshuka with sourdough, Roast squash soup, Chickpea and spinach curry.
diet_fit? values: vegetarian, vegan, halal. For: Roast squash soup, Chickpea and spinach curry, Falafel wrap.
within_budget? values: eating out. amount: 14.50 GBP. For: dishes up to £14.50.
```

Code keeps each request under 140 characters, at most 12 values, and the context under
80 characters. Requests never hold names, emails, phone numbers or addresses; the
assistant is told so, but the runtime does not filter requests, so check them on the card.

**The question strategy.** The runtime allows one call to the Steward per visitor
message, so each call has to count, and a small model should never pick values or do set
logic itself. So the code does it:

- Allergens: one question covers the allergens of the first three dishes still open, in
  menu order. "No" clears all three at once (and any other dish whose allergens are all in
  that set). "Yes" means one of them conflicts, so the next question covers two dishes,
  then one. "Yes" about a single dish rules it out. Groups shrink when a request would be
  over 140 characters. Dishes with none of the 14 allergens need no question.
- Diet: the question lists the diet labels the open dishes share. "Yes" clears every dish
  that has all those labels; "no" rules out every dish whose labels are all in the list.
  Dishes with no diet label cannot be asked about and stay "not checked".
- Budget: first the dearest open dish's price ("yes" clears everything at or below it);
  after a "no", the middle price of what is left.
- Several concerns go in the order allergens, diet, budget. "Unknown" stops questions of
  that kind until the visitor forgets the answers; the assistant then says so and asks the
  visitor what they would like to do. It does the same when the visitor declines the card
  or chooses not to share.
- The next visitor message asks the next question. The answers live on the page, so
  `filter_dishes` uses them on every later call.

**Consent card.** Before anything reaches the Steward, a card names "Your Steward", its
host and the first 140 characters of the request. **Always allow** skips the card for
every partner on that host until the page is reloaded. After Allow, Steward's network
runs in this browser on the visitor's key, with only the actions Steward's bridge shares
with this site, and costs more than the card's token estimate.

## Without an AI key: "Check a dish with your Steward"

The "Your Steward" section has a panel (`steward-try.js`) that asks the Steward with no
model and no key. The visitor picks a dish and Allergies, Diet or Budget; the panel shows
the exact question, built by `App.question` (the code `filter_dishes` uses) from that
dish's menu data only: its allergens, the diet labels it has, or "eating out" with its
price in GBP. Nothing about the visitor, their cart or their order is sent. When a dish
has no allergens or no diet label, the panel says so and the button stays off.

"Ask my Steward" opens the Steward's bridge page in its own window inside the
click (so pop-up blockers allow it) and runs `ask_steward` there. The panel does not use
the runtime's shared window prompt (`setActionWindowPrompt`), which the chat sets and
which cannot be read back or restored: it opens the window itself and connects with its
own client (`StewardWindowClient`, a subclass of the runtime's `ActionBridgeClient` that
only replaces `connect`). The chat and the panel each use their own window and
connection. A shared answer is kept with `App.page.noteAnswer`, like the assistant's,
marked `direct` and shown as "Straight from your Steward"; the assistant's action cannot
set that mark. Declining, a Steward refusal (with its reason), a blocked pop-up, a closed
window, an unreachable Steward, a timeout and Cancel each get a plain sentence.

## Other sites calling this one

Other agent sites can call `saffron_table`. Its bridge (`bridge/bridge-actions.js`)
shares two reads with every site (`"*"`): `get_menu` (menu and page facts) and
`filter_dishes` (without the Steward; it says Steward checks run only on this page). No
cart, order or Steward answers are shared, and nothing can be written. A calling site's
visitor would also get a card for the Steward if this network asks it, but Steward shares
`ask_steward` only with listed origins, so from another site it would refuse.

## Hosting: what to change

The Steward's address (now `https://steward-home.pages.dev`) appears in these places. To
point the café at a different Steward, replace it in each, then rebuild and re-check:

1. `saffron_table.hocon`: the partner URL in the front agent's `tools` and the key of
   `link_labels` (keep the label "Your Steward").
2. `agent-manifest.json`: the origin in `allowed_peers`.
3. If the hosted network URL's path is not `/steward`, the tool name changes (it comes
   from the whole path, such as `my_steward` for `/my/steward`): change the word
   `steward` in the two "How to work" lines of the `.hocon`, and in
   `site-actions.js` (descriptions of `filter_dishes` and `note_steward_answer`) and in
   `script.js` (`stewardAdvice` note text).
4. `index.html`: the link in `#steward-note`, the Steward's
   page that the assistant gives visitors.
5. `_headers`: the Steward origin in `connect-src` and `frame-src`.
6. `steward-try.js`: `STEWARD_BRIDGE_URL`, the Steward's bridge page that the "Check a dish
   with your Steward" panel opens (now
   `https://steward-home.pages.dev/bridge/action-bridge.html`). The panel shows its host.
7. Steward must list this site's hosted origin among the caller origins of `ask_steward`.

Then run the build without `--check`, the tests, and
`check_partner.mjs <hosted Steward network URL> --origin <this site's hosted origin>`.

`_headers` (Cloudflare Pages / Netlify) sends `Access-Control-Allow-Origin: *` on the
public network files, the sandbox worker's CSP, and a page CSP that allows the Steward
origin in `connect-src` and `frame-src`. On the hosted site the page loads under this CSP
with no console errors, and the Steward's bridge loads in a hidden frame.

## Files

- `index.html`, `styles.css`, `favicon.svg`: the page, with the assistant section.
- `script.js`: menu data, filtering, the Steward question strategy, cart and demo
  order, as `App`, with the page object at `App.page`.
- `site-actions.js`: the actions above. `site.js`: boots the assistant and its
  confirmation dialog.
- `steward-try.js`: the "Check a dish with your Steward" panel.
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
- `write` actions (cart changes, noting a Steward answer) run without a dialog, which the
  spec does not allow; a model that follows text in a partner's answer could change the
  cart or note an answer without asking. The noted answer comes from the model's reading
  of the Steward's reply, so a model could note the wrong one; the page shows every noted
  answer so the visitor can check and forget them.
- At most 4 partner calls per message and 1 per partner, so one Steward question per
  visitor message.
- A partner that accepts the connection but never answers leaves the chat waiting until
  the page is reloaded.
- The consent card shows the partner's host without its scheme, and only the first 140
  characters of a request.
- The LLM provider must allow CORS. The network file, instructions included, is public.
- Real payment, order storage and tracking are not implemented.

## Licence

Apache License, Version 2.0. See `LICENSE.txt`. The `runtime/` folder is the browser runtime from the Open Agentic Web toolkit (cognizant-ai-labs/agentic-web), also Apache-2.0: see `runtime/LICENSE.txt` and `runtime/README.md`.
