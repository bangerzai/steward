# Steward

A home page that works for you instead of for a business.

Steward keeps your household in your own browser: the things you own, allergies, diet,
trips and spending caps. It asks other agentic websites on your behalf, shows you every
message before it is sent, and keeps a ledger of what was said. Other sites can ask it a
yes-or-no question about you, and get an answer only after you approve it.

- **Steward:** https://steward-home.pages.dev
- **Saffron Table**, a demo café that asks your Steward instead of asking you:
  https://saffron-table-demo-87x.pages.dev

Both are static sites built on the
[open agentic web toolkit](https://github.com/cognizant-ai-labs/agentic-web) for the Open
Agentic Web Challenge.

![Steward's home page](docs/steward-home.png)

## What you can do with it

**Check your things for recalls, without an AI model.** Steward asks three recall and
food-safety sites about the things you let it use. You approve each site first, and each
answer is shown as that site gave it.

![Recall check results](docs/steward-recall-check.png)

**Ask in your own words.** Connect an AI model and ask about a late flight, a business, or
hazards near home. Steward's code writes each message to another site from the few facts
that site needs. A guard stops anything else before you are asked to approve it.

**Let a site ask your Steward instead of asking you.** The café asks one yes-or-no
question about a dish. Steward's own window shows who is asking, the question and the
answer. You choose whether to share it. The café never sees your list.

![The café's question](docs/cafe-check-a-dish.png)
![Steward's answer window](docs/steward-answer-window.png)

## What is in this repository

| Folder | What it is |
|---|---|
| [`steward/`](steward/) | The Steward site. Its [README](steward/README.md) covers how it fits together, the contract other sites call, and how to run your own. |
| [`demo-cafe/`](demo-cafe/) | Saffron Table. Its [README](demo-cafe/README.md) covers how a business site asks a visitor's Steward. |
| [`tools/`](tools/) | `public-check.mjs` drives a headless browser through both public sites and checks the flows above end to end. `make-zip.mjs` builds the source zip the Steward site serves. |

Each site folder is deployed as it is. There is no build step for the pages, no server
and no third-party script or font.

## Run it

You need Node 20 or newer and the `agentify-website` skill folder from the toolkit
(`skills/agentify-website` in its repository, called `SKILL_DIR` here):

```sh
node SKILL_DIR/scripts/serve_site.mjs steward --port 8080 --open-as localhost
node SKILL_DIR/scripts/serve_site.mjs demo-cafe --port 8081 --open-as 127.0.0.1
```

Then open http://localhost:8080 for Steward, or http://127.0.0.1:8081 for the café. The
recall check and the café's Steward check work straight away. The chat needs an AI model
that you connect on the page.

To change an agent network (`steward/steward.hocon` or `demo-cafe/saffron_table.hocon`),
rebuild it with the toolkit's scripts. The site READMEs give the commands.

## Tests

Node 20 or newer:

```sh
node --test "steward/tests/*.test.mjs"
node --test "demo-cafe/tests/*.test.mjs"
node tools/public-check.mjs
```

The last one needs Microsoft Edge. It sends real requests to the public sites and to the
three recall sites.

## Run your own Steward

Copy `steward/`, list the sites allowed to ask your steward in `steward.config.js`, and
upload the folder to any static host. The details are in the
[Steward README](steward/README.md#run-your-own-steward).

## Credits

Steward calls nine sites built by other entrants in the challenge. They are listed, with
their builders, in the [Steward README](steward/README.md#partner-sites).

The `runtime/` folder in each site is the toolkit's browser runtime, unchanged.

## Licence

Apache License, Version 2.0. See [LICENSE](LICENSE).
