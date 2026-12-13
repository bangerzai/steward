// The page itself: household cards, what the steward may tell other sites, the keyless
// recall check, the sites list, the places the steward goes with the visitor, the ledger
// and the asks. It works without the assistant: site.js boots the chat apart.
import { Steward } from "./app.js";
import { KINDS, SHARE } from "./vault.js";
import { TOPICS } from "./sharing.js";
import { Release } from "./release.js";
import { Companion } from "./companion.js";
import { planSweep, describeArgs, readAnswer, runSite, LOOKUPS } from "./sweep.js";
import { PEERS, PLACES, SOURCE_REPO_URL, DELETE_WORDS, peerById, placeByOrigin } from "../steward.config.js";
import { SiteActions } from "../site-actions.js";

const $ = selector => document.querySelector(selector);

/** The order and headings of the household groups. */
const GROUPS = [
  ["thing", "Things you own"],
  ["allergen", "Allergies"],
  ["diet", "Diet"],
  ["pantry", "Pantry"],
  ["trip", "Trips"],
  ["area", "Home area"],
  ["cap", "Spending caps"],
  ["language", "Languages"],
  ["word", "Private words"],
];

const CATEGORY_WORDS = { kids: "Kids' gear", appliance: "Appliance", vehicle: "Vehicle", other: "Other" };

const state = { editingId: null, ownChange: false, toastTimer: null };

/** The ledger note for a message sent by the check section. */
const CHECK_NOTE = "From Check your things and flights.";

/** Notes that an earlier version of this page saved in the ledger, in today's words. */
const OLD_NOTES = {
  "Written by the steward's code.": "From the chat.",
  "Written by the steward's code, no AI model.": CHECK_NOTE,
  "Not written by the steward's code.": "Your steward drafted this message, but it didn't pass its checks, so it wasn't sent.",
};

/** How the ledger and the sites list show each stored decision. */
const DECISION_WORDS = {
  "allowed": "Approved",
  "allowed (always, this visit)": "Approved for this visit",
  "declined": "Declined",
  "waiting for you": "Waiting for you",
  "waiting": "Waiting for you",
  "pending": "Waiting for you",
  "blocked by steward": "Stopped by your steward",
  "skipped by you": "Skipped",
  "shared": "Shared",
  "not shared": "Not shared",
  "refused": "Not answered",
  "answered": "Answered",
  "partly answered": "Partly answered",
  "held back": "Held back",
};

/**
 * :param decision: A ledger line's stored decision.
 * :return: The words the page shows for it.
 */
function decisionWords(decision) {
  const words = DECISION_WORDS[decision];
  if (words) return words;
  const text = String(decision || "");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Make an element with text and a class.
 *
 * :param tag: Tag name.
 * :param text: Text content, or "".
 * :param className: Class, or "".
 * :return: The element.
 */
function el(tag, text = "", className = "") {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

/**
 * Make a button.
 *
 * :param text: Its label, saying what it does.
 * :param className: Its class.
 * :param onClick: The handler.
 * :return: The button.
 */
function button(text, className, onClick) {
  const node = el("button", text, className);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

/**
 * Change the vault from the page's own controls, so the change is not shown as the
 * steward's.
 *
 * :param change: A function that changes the vault.
 * :return: What it returned.
 */
function own(change) {
  state.ownChange = true;
  try {
    return change();
  } finally {
    state.ownChange = false;
  }
}

/* ---------- toast ---------- */

/**
 * Show a short message, with an optional Undo.
 *
 * :param text: The message.
 * :param undo: A function for the Undo button, or null.
 */
function toast(text, undo = null) {
  const box = $("#toast");
  $("#toast-text").textContent = text;
  const undoButton = $("#toast-undo");
  undoButton.hidden = !undo;
  undoButton.onclick = undo ? () => { undo(); hideToast(); } : null;
  box.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(hideToast, undo ? 15000 : 8000);
}

function hideToast() {
  $("#toast").hidden = true;
}

/* ---------- dialogs ---------- */

/**
 * Ask the visitor in the page's own dialog.
 *
 * :param content: {title, sentence, details: [[label, value]], exact, confirm, decline, danger}.
 * :return: A promise of true when the visitor confirms.
 */
export function askInDialog(content) {
  return new Promise(resolve => {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    dialog.setAttribute("aria-labelledby", "page-dialog-title");
    const heading = el("h2", content.title);
    heading.id = "page-dialog-title";
    heading.tabIndex = -1;
    heading.autofocus = true;
    dialog.append(heading, el("p", content.sentence));
    if (content.details?.length) {
      const list = el("dl");
      for (const [label, value] of content.details) {
        list.append(el("dt", label), el("dd", String(value)));
      }
      dialog.append(list);
    }
    if (content.exact) {
      const details = el("details");
      details.append(el("summary", "Exactly what is sent"), el("pre", content.exact));
      dialog.append(details);
    }
    const yes = el("button", content.confirm, content.danger ? "button-danger" : "button-primary");
    yes.addEventListener("click", () => dialog.close("confirm"));
    const no = el("button", content.decline, "assistant-decline");
    no.addEventListener("click", () => dialog.close("decline"));
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve(dialog.returnValue === "confirm");
    });
    dialog.append(yes, no);
    document.body.append(dialog);
    dialog.showModal();
  });
}

/**
 * Save text as a file the visitor downloads.
 *
 * :param name: The file name.
 * :param text: The content.
 */
function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = el("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- household form ---------- */

function fillKindSelect() {
  const select = $("#entry-kind");
  for (const [kind, spec] of Object.entries(KINDS)) {
    const option = el("option", spec.label);
    option.value = kind;
    select.append(option);
  }
  select.addEventListener("change", () => renderFields(select.value));
}

/**
 * Draw the fields for one kind of entry.
 *
 * :param kind: A kind from KINDS.
 * :param values: Values to fill in, when editing.
 */
function renderFields(kind, values = {}) {
  const box = $("#entry-fields");
  box.replaceChildren();
  for (const [name, rule] of Object.entries(KINDS[kind].fields)) {
    const wrap = el("div", "", "field");
    const id = `f-${name}`;
    const label = el("label", rule.required ? rule.label : `${rule.label} (optional)`);
    label.htmlFor = id;
    let input;
    if (rule.options) {
      input = el("select");
      for (const choice of rule.options) {
        const option = el("option", kind === "thing" ? CATEGORY_WORDS[choice] : choice);
        option.value = choice;
        input.append(option);
      }
    } else {
      input = el("input");
      input.type = rule.number ? "number" : rule.date ? "date" : "text";
      if (rule.number) {
        input.min = String(rule.min);
        input.max = String(rule.max);
        input.step = "any";
      } else {
        input.maxLength = rule.max;
      }
      if (rule.digits) input.inputMode = "numeric";
      if (rule.airport || rule.currency || rule.flight) input.autocapitalize = "characters";
    }
    input.id = id;
    input.name = name;
    input.autocomplete = "off";
    if (rule.required) input.required = true;
    if (values[name] !== undefined) input.value = String(values[name]);
    wrap.append(label, input);
    box.append(wrap);
  }
  const keepOnly = Boolean(KINDS[kind].alwaysKeep);
  $("#share-steward").disabled = keepOnly;
  if (keepOnly) $("#share-keep").checked = true;
  $(".share-choice").dataset.locked = keepOnly ? "yes" : "no";
}

/**
 * Read the form into an entry input.
 *
 * :return: {kind, share, ...fields}.
 */
function readForm() {
  const kind = $("#entry-kind").value;
  const input = { kind, share: $("#share-keep").checked ? "keep" : "steward" };
  for (const name of Object.keys(KINDS[kind].fields)) {
    input[name] = $(`#f-${name}`).value;
  }
  return input;
}

function showFormError(result) {
  const box = $("#entry-error");
  box.textContent = result.reason;
  box.hidden = false;
  const field = result.field && document.getElementById(`f-${result.field}`);
  if (field) field.focus();
}

function resetForm() {
  state.editingId = null;
  $("#entry-legend").textContent = "Add something";
  $("#entry-submit").textContent = "Add to household";
  $("#entry-cancel").hidden = true;
  $("#entry-kind").disabled = false;
  $("#entry-error").hidden = true;
  $("#share-steward").checked = true;
  renderFields($("#entry-kind").value);
}

function onSubmit(event) {
  event.preventDefault();
  const input = readForm();
  const result = own(() => (state.editingId
    ? Steward.vault.update(state.editingId, input)
    : Steward.vault.add(input, "you")));
  if (!result.ok) {
    showFormError(result);
    return;
  }
  const wasEditing = Boolean(state.editingId);
  resetForm();
  toast(wasEditing ? `Saved changes to ${titleOf(result.entry)}.` : `Added ${titleOf(result.entry)} to your household.`);
  $(`#f-${Object.keys(KINDS[$("#entry-kind").value].fields)[0]}`)?.focus();
}

function startEdit(entry) {
  state.editingId = entry.id;
  const select = $("#entry-kind");
  select.value = entry.kind;
  select.disabled = true;
  renderFields(entry.kind, entry);
  (entry.share === "keep" ? $("#share-keep") : $("#share-steward")).checked = true;
  $("#entry-legend").textContent = `Editing ${titleOf(entry)}`;
  $("#entry-submit").textContent = "Save changes";
  $("#entry-cancel").hidden = false;
  $("#entry-error").hidden = true;
  $("#entry-form").scrollIntoView({ block: "start" });
  $(`#f-${Object.keys(KINDS[entry.kind].fields)[0]}`)?.focus();
}

/* ---------- household cards ---------- */

/**
 * :param entry: A vault entry.
 * :return: Its short title.
 */
function titleOf(entry) {
  switch (entry.kind) {
    case "thing": return entry.brand ? `${entry.brand} ${entry.name}` : entry.name;
    case "pantry": return entry.brand ? `${entry.brand} ${entry.name}` : entry.name;
    case "trip": return `${entry.flight}, ${entry.from} to ${entry.to}`;
    case "area": return entry.place;
    case "cap": return `${entry.category}: up to ${entry.amount} ${entry.currency}`;
    case "word": return entry.text;
    default: return entry.name;
  }
}

/**
 * :param entry: A vault entry.
 * :return: Its detail lines.
 */
function linesOf(entry) {
  switch (entry.kind) {
    case "thing": return [CATEGORY_WORDS[entry.category], entry.model ? `Model ${entry.model}` : "No model number"];
    case "pantry": return [entry.barcode ? `Barcode ${entry.barcode}` : "No barcode"];
    case "trip": return [entry.date, entry.disruption === "delayed" ? `Arrived ${entry.delayHours} hours late` : entry.disruption === "cancelled" ? "Cancelled" : "On time"];
    case "cap": return ["Each time"];
    case "word": return ["Never sent anywhere. Your steward stops any message that includes it."];
    default: return [];
  }
}

function renderHousehold() {
  const entries = Steward.vault.all();
  const list = $("#household-list");
  list.replaceChildren();
  $("#household-empty").hidden = entries.length > 0;
  $("#try-example").hidden = entries.length > 0;
  $("#example-note").hidden = !entries.some(e => e.addedBy === "example");
  for (const [kind, heading] of GROUPS) {
    const group = entries.filter(e => e.kind === kind);
    if (!group.length) continue;
    const section = el("section", "", "card-group");
    const h3 = el("h3", heading);
    section.append(h3);
    const ul = el("ul", "", "cards");
    for (const entry of group) {
      ul.append(card(entry));
    }
    section.append(ul);
    list.append(section);
  }
}

/**
 * :param entry: A vault entry.
 * :return: Its index card.
 */
function card(entry) {
  const li = el("li", "", `card card-${entry.share}`);
  li.dataset.id = entry.id;
  const head = el("div", "", "card-head");
  head.append(el("span", KINDS[entry.kind].label, "card-tab"));
  if (entry.addedBy === "example") head.append(el("span", "Example", "card-flag"));
  if (entry.addedBy === "steward") head.append(el("span", "Added in chat", "card-flag"));
  li.append(head);
  li.append(el("p", titleOf(entry), "card-title"));
  for (const line of linesOf(entry)) {
    if (line) li.append(el("p", line, "card-line"));
  }
  li.append(el("p", entry.share === "keep" ? SHARE.keep : SHARE.steward, `card-share share-${entry.share}`));
  const actions = el("div", "", "card-actions");
  actions.append(button("Edit", "link-button", () => startEdit(entry)));
  if (!KINDS[entry.kind].alwaysKeep) {
    const next = entry.share === "keep" ? "steward" : "keep";
    actions.append(button(next === "keep" ? "Keep on this page" : "Let your steward use this", "link-button", () => {
      own(() => Steward.vault.update(entry.id, { share: next }));
      toast(next === "keep" ? `${titleOf(entry)} now stays on this page.` : `Your steward can now use ${titleOf(entry)}.`);
    }));
  }
  actions.append(button("Remove", "link-button link-danger", () => {
    own(() => Steward.vault.remove(entry.id));
    toast(`Removed ${titleOf(entry)}.`, () => own(() => restore(entry)));
  }));
  li.append(actions);
  return li;
}

/**
 * Put a removed entry back, as it was.
 *
 * :param entry: The entry.
 */
function restore(entry) {
  const entries = Steward.vault.all();
  entries.push(entry);
  Steward.vault.save(entries);
  Steward.vault.emit({ type: "restore", entry });
}

/**
 * Show what the steward changed from the chat, with an Undo.
 *
 * :param note: The vault's change note.
 */
function onVaultChange(note) {
  renderHousehold();
  renderPeers();
  if (state.ownChange) return;
  if (note.type === "add" && note.entry.addedBy === "steward") {
    toast(`Your steward added “${titleOf(note.entry)}” to your household.`, () => own(() => Steward.vault.remove(note.entry.id)));
  } else if (note.type === "update" && note.before) {
    toast(`Your steward changed “${titleOf(note.before)}”.`, () => own(() => {
      const { id, kind, addedBy, added, ...fields } = note.before;
      Steward.vault.update(id, fields);
    }));
  } else if (note.type === "remove" && note.entry) {
    toast(`Your steward removed “${titleOf(note.entry)}”.`, () => own(() => restore(note.entry)));
  }
}

async function deleteEverything() {
  const check = SiteActions.deleteCheck();
  if (!check.ok) {
    toast(check.reason);
    return;
  }
  const yes = await askInDialog({
    ...DELETE_WORDS,
    details: [["Household entries", check.entries], ["Ledger lines", check.ledgerLines], ["Where", "This browser only. Other sites keep what they were sent."]],
    danger: true,
  });
  if (!yes) return;
  own(() => SiteActions.deleteEverything());
  resetForm();
  toast("Deleted everything. Your household and ledger are now empty, and your steward answers no questions until you allow it again.");
}

/* ---------- keyless check ---------- */

/**
 * Run the keyless check of things and food, or of trips.
 *
 * :param what: "things" or "trips".
 */
async function runCheck(what) {
  const status = $("#check-status");
  const results = $("#check-results");
  const buttons = [$("#run-recall-check"), $("#run-trip-check")];
  const plan = planSweep(Steward.vault, what);
  results.replaceChildren();
  if (!plan.calls.length && !plan.skipped.length) {
    status.textContent = what === "trips"
      ? "No trips to check. Add a late or cancelled flight to your household, or load the example household."
      : "Nothing to check. Add things you own or pantry products to your household, or load the example household.";
    return;
  }
  for (const b of buttons) b.disabled = true;
  const table = el("table", "", "results-table");
  const caption = el("caption", what === "trips" ? "What each site said about your flights" : "What each site said about your things and food");
  const head = el("thead");
  const headRow = el("tr");
  for (const label of ["Your entry", "Site asked", "What the site said", "Source"]) {
    const th = el("th", label);
    th.scope = "col";
    headRow.append(th);
  }
  head.append(headRow);
  const body = el("tbody");
  table.append(caption, head, body);
  results.append(table);

  const addRow = (item, site, verdict, detail, link, flag) => {
    const tr = el("tr", "", `row-${flag}`);
    const th = el("th", item);
    th.scope = "row";
    const said = el("td");
    said.append(el("strong", verdict));
    if (detail) said.append(el("span", detail, "row-detail"));
    const source = el("td");
    if (link) {
      const a = el("a", "Open");
      a.href = link;
      a.rel = "noopener noreferrer";
      a.target = "_blank";
      a.setAttribute("aria-label", `Open the source for ${item}`);
      source.append(a);
    } else {
      source.textContent = "None";
    }
    tr.append(th, el("td", site), said, source);
    body.append(tr);
  };

  for (const skip of plan.skipped) {
    addRow(skip.item, "None", "Not checked", skip.why, "", "info");
  }

  const bySite = new Map();
  for (const call of plan.calls) {
    if (!bySite.has(call.peerId)) bySite.set(call.peerId, []);
    bySite.get(call.peerId).push(call);
  }
  let asked = 0;
  for (const [peerId, calls] of bySite) {
    const peer = peerById(peerId);
    const host = new URL(LOOKUPS[peerId].bridge).host;
    status.textContent = `Waiting for you to approve or skip ${peer.name}…`;
    const yes = await askInDialog({
      title: peer.name.endsWith("?") ? `Ask ${peer.name}` : `Ask ${peer.name}?`,
      sentence: `${peer.purpose} Your steward will send ${peer.name} (${host}) ${calls.length === 1 ? "this question" : `these ${calls.length} questions`} and nothing else.`,
      details: calls.map(call => [call.item, describeArgs(call.args)]),
      exact: calls.map(call => `${call.action} ${JSON.stringify(call.args)}`).join("\n"),
      confirm: `Send to ${peer.name}`,
      decline: `Skip ${peer.name}`,
    });
    const origin = new URL(LOOKUPS[peerId].bridge).origin;
    if (!yes) {
      Steward.ledger.add({ site: peer.name, origin, direction: "asked", channel: "recall check", sent: calls.map(c => `${c.action} ${JSON.stringify(c.args)}`).join("\n"), decision: "skipped by you", result: "Nothing was sent.", note: CHECK_NOTE });
      for (const call of calls) addRow(call.item, peer.name, "Not asked", "You skipped this site.", "", "info");
      continue;
    }
    asked += 1;
    status.textContent = `Asking ${peer.name}…`;
    const lines = new Map();
    for (const call of calls) {
      lines.set(call, Steward.ledger.add({ site: peer.name, origin, direction: "asked", channel: "recall check", sent: `${call.action} ${JSON.stringify(call.args)}`, decision: "allowed", result: "Waiting…", note: CHECK_NOTE }));
    }
    await runSite(peerId, calls, Steward.vault.privateValues(), (call, outcome) => {
      if (!outcome.ok) {
        Steward.ledger.update(lines.get(call), { result: outcome.error, decision: outcome.blocked ? "blocked by steward" : "allowed" });
        addRow(call.item, peer.name, outcome.blocked ? "Stopped by your steward" : "No answer", outcome.error, "", "info");
        return;
      }
      const read = readAnswer(call, outcome.value);
      Steward.ledger.update(lines.get(call), { result: `${read.verdict} ${read.detail}`.trim() });
      addRow(call.item, peer.name, read.verdict, read.detail, read.link, read.flag);
    }, Steward.vault.entryIds());
  }
  status.textContent = asked
    ? "Done. Each answer is that site's own claim, so open the source before you act. Every message is in your ledger."
    : "Done. No site was asked.";
  for (const b of buttons) b.disabled = false;
}

/* ---------- sites, ledger, asks ---------- */

/**
 * :param iso: An ISO time.
 * :return: A short local date and time.
 */
function when(iso) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function renderPeers() {
  const list = $("#peer-list");
  list.replaceChildren();
  for (const peer of PEERS) {
    const li = el("li", "", "peer");
    const head = el("div", "", "peer-head");
    head.append(el("h4", peer.name));
    const visit = el("a", `Visit ${peer.name}`);
    visit.href = peer.link;
    visit.rel = "noopener noreferrer";
    visit.target = "_blank";
    head.append(visit);
    li.append(head);
    li.append(el("p", peer.purpose, "peer-purpose"));
    const dl = el("dl");
    const last = Steward.ledger.lastContact(new URL(peer.network).origin);
    for (const [label, value] of [
      ["Sent", peer.sends],
      ["Never sent", peer.neverSends],
      ["Last contact", last ? `${when(last.time)}, ${decisionWords(last.decision).toLowerCase()}` : "None yet."],
    ]) {
      dl.append(el("dt", label), el("dd", value));
    }
    li.append(dl);
    list.append(li);
  }
}

/**
 * Show a ledger line's message in plain words.
 *
 * A message from the check is stored as an action name and its data. It is shown as
 * labelled fields, with the stored text one click away.
 *
 * :param text: The stored message.
 * :return: The element to show.
 */
function ledgerMessage(text) {
  const value = el("span", "", "receipt-value");
  const stored = String(text || "");
  if (!stored) {
    value.textContent = "Nothing";
    return value;
  }
  const plain = [];
  let rewritten = false;
  for (const row of stored.split("\n")) {
    const match = /^[a-z][a-z0-9_]*\s+(\{.*\})$/.exec(row);
    let words = row;
    if (match) {
      try {
        words = describeArgs(JSON.parse(match[1]));
        rewritten = true;
      } catch {
        words = row;
      }
    }
    plain.push(words);
  }
  if (!rewritten) {
    value.textContent = stored;
    return value;
  }
  for (const words of plain) value.append(el("span", words, "receipt-message"));
  const details = el("details");
  details.append(el("summary", "Exactly what was recorded"), el("span", stored));
  value.append(details);
  return value;
}

function renderLedger() {
  const lines = Steward.ledger.all();
  const list = $("#ledger-list");
  list.replaceChildren();
  $("#ledger-empty").hidden = lines.length > 0;
  for (const line of lines) {
    const li = el("li", "", `receipt-line decision-${line.decision.split(" ")[0]}`);
    const top = el("p", "", "receipt-top");
    const answered = line.direction === "answered";
    top.append(el("span", when(line.time)), el("span", answered ? "Question from" : "Message to"));
    li.append(top);
    li.append(el("p", line.site, "receipt-site"));
    const sent = el("p", "", "receipt-row");
    sent.append(el("span", answered ? "Your answer" : "Message", "receipt-label"), ledgerMessage(line.sent));
    li.append(sent);
    if (line.note) {
      const note = el("p", "", "receipt-row");
      note.append(el("span", "Note", "receipt-label"), el("span", OLD_NOTES[line.note] ?? line.note, "receipt-value"));
      li.append(note);
    }
    const you = el("p", "", "receipt-row");
    you.append(el("span", "Decision", "receipt-label"), el("span", decisionWords(line.decision), "receipt-value"));
    li.append(you);
    if (line.result) {
      const back = el("p", "", "receipt-row");
      const value = el("span", "", "receipt-value");
      if (line.result.length > 240) {
        const details = el("details");
        details.append(el("summary", `${line.result.slice(0, 200)}…`), el("span", line.result));
        value.append(details);
      } else {
        value.textContent = line.result;
      }
      back.append(el("span", "Answer", "receipt-label"), value);
      li.append(back);
    }
    list.append(li);
  }
}

/* ---------- what the steward may tell other sites ---------- */

function renderSharing() {
  const sharing = Steward.sharing.read();
  for (const topic of Object.keys(TOPICS)) {
    $(`#share-${topic}`).checked = sharing.topics[topic];
  }
  const note = $("#share-note");
  if (document.activeElement !== note) note.value = sharing.note;
}

/**
 * Save one switch as soon as the visitor flips it.
 *
 * :param event: The change event of a topic's checkbox.
 */
function onTopicChange(event) {
  const box = event.currentTarget;
  Steward.sharing.setTopic(box.name, box.checked);
  const words = box.parentElement.querySelector("span").textContent.split(",")[0];
  $("#sharing-status").textContent = box.checked
    ? `Saved. Your steward may now answer questions about ${words.toLowerCase()}.`
    : `Saved. Your steward no longer answers questions about ${words.toLowerCase()}.`;
}

function onNoteSubmit(event) {
  event.preventDefault();
  Steward.sharing.setNote($("#share-note").value);
  const note = Steward.sharing.read().note;
  $("#share-note").value = note;
  $("#sharing-status").textContent = note ? "Saved your note." : "Saved. There is no note.";
}

/* ---------- places the steward goes with you ---------- */

/** The companion that answers the places opened from this page. Set in start(). */
let companion = null;

/**
 * :param place: A place from steward.config.js.
 * :return: True when the place only works on this computer and this page is not.
 */
function hiddenHere(place) {
  const isLocal = name => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(name);
  try {
    return isLocal(new URL(place.origin).hostname) && !isLocal(globalThis.location?.hostname ?? "");
  } catch {
    return true;
  }
}

function renderPlaces() {
  const list = $("#place-list");
  list.replaceChildren();
  for (const place of PLACES) {
    if (hiddenHere(place)) continue;
    const li = el("li", "", "place");
    li.dataset.origin = place.origin;
    li.append(el("h4", place.name));
    li.append(el("p", place.about, "place-about"));
    li.append(el("p", new URL(place.origin).host, "place-host mono"));
    li.append(button(`Open ${place.name} with your steward`, "button-primary place-open", () => {
      const opened = companion.open(place);
      toast(opened.ok ? `Opened ${place.name}. Your steward is with you there while this page stays open.` : opened.reason);
    }));
    list.append(li);
  }
  renderWithYou();
}

function renderWithYou() {
  const line = $("#with-you");
  const open = companion ? companion.withYou() : [];
  if (open.length) {
    const names = open.map(entry => `${entry.place.name} (since ${when(entry.since)})`).join(", ");
    line.textContent = `Your steward is with you on ${names}. Keep this page open while you're there.`;
    return;
  }
  const last = companion?.lastAsk;
  const place = last ? placeByOrigin(last.origin) : null;
  line.textContent = place
    ? `Your steward last answered ${place.name} at ${when(last.time)}. To take it along again, open the place with its button.`
    : "Your steward isn't with you anywhere right now. Open a place with its button to take it along.";
}

function renderAsks() {
  const asks = Steward.ledger.all().filter(l => l.direction === "answered").slice(0, 6);
  const list = $("#ask-list");
  list.replaceChildren();
  $("#ask-empty").hidden = asks.length > 0;
  for (const ask of asks) {
    const li = el("li");
    li.append(el("strong", `${ask.site}, ${when(ask.time)}`));
    if (ask.decision === "shared") {
      li.append(el("span", ask.note.replace(/^Asked: /, "Asked about ")));
      li.append(el("span", `You shared “${ask.sent}”.`));
    } else {
      const questions = ask.sent ? ask.sent.split("\n").length : 0;
      li.append(el("span", questions ? `${questions === 1 ? "1 question" : `${questions} questions`}. ${decisionWords(ask.decision)}.` : `${decisionWords(ask.decision)}.`));
      if (ask.result) li.append(el("span", ask.result));
    }
    list.append(li);
  }
}

function renderAll() {
  renderHousehold();
  renderSharing();
  renderPeers();
  renderLedger();
  renderAsks();
}

/* ---------- start ---------- */

function loadExample() {
  const count = own(() => Steward.vault.loadExample());
  Steward.sharing.loadExample();
  toast(`Loaded the example household (${count} entries), and let your steward answer about allergies, diet and spending caps. Anything you added yourself is unchanged.`);
}

function useChip(event) {
  const text = event.currentTarget.dataset.ask;
  const input = $("#ns-input");
  if (!input) {
    toast("The chat isn't ready yet. Connect an AI model in AI model settings, below the chat. The rest of the page works without one.");
    return;
  }
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.focus();
}

function start() {
  fillKindSelect();
  renderFields($("#entry-kind").value);
  $("#entry-form").addEventListener("submit", onSubmit);
  $("#entry-cancel").addEventListener("click", resetForm);
  $("#load-example").addEventListener("click", loadExample);
  $("#try-example").addEventListener("click", () => {
    loadExample();
    $("#household").scrollIntoView({ block: "start" });
  });
  $("#export-household").addEventListener("click", () => download("steward-household.json", Steward.vault.exportJson({ sharing: Steward.sharing.read() })));
  for (const topic of Object.keys(TOPICS)) $(`#share-${topic}`).addEventListener("change", onTopicChange);
  $("#sharing-form").addEventListener("submit", onNoteSubmit);
  $("#delete-everything").addEventListener("click", deleteEverything);
  $("#export-ledger").addEventListener("click", () => download("steward-ledger.json", Steward.ledger.exportJson()));
  $("#clear-ledger").addEventListener("click", async () => {
    if (!Steward.ledger.all().length) {
      toast("The ledger is already empty.");
      return;
    }
    const yes = await askInDialog({ title: "Clear the ledger?", sentence: "This removes every ledger line from this browser. Your household stays. Export first if you want a copy.", confirm: "Clear the ledger", decline: "Keep the ledger", danger: true });
    if (yes) {
      Steward.ledger.clear();
      toast("Cleared the ledger.");
    }
  });
  $("#run-recall-check").addEventListener("click", () => runCheck("things"));
  $("#run-trip-check").addEventListener("click", () => runCheck("trips"));
  $("#toast-close").addEventListener("click", hideToast);
  for (const chip of document.querySelectorAll(".chip")) chip.addEventListener("click", useChip);
  $("#source-link").href = SOURCE_REPO_URL;
  Steward.vault.onChange(onVaultChange);
  Steward.ledger.onChange(() => { renderLedger(); renderPeers(); renderAsks(); });
  Steward.sharing.onChange(renderSharing);
  // Another Steward tab in this browser writes to the same storage.
  addEventListener("storage", renderAll);
  addEventListener("steward:notice", event => toast(event.detail));
  // This tab answers the places the visitor opens from it.
  const release = new Release(Steward, { notify: text => dispatchEvent(new CustomEvent("steward:notice", { detail: text })) });
  companion = new Companion(release, { onChange: renderWithYou });
  companion.start();
  renderPlaces();
  renderAll();
}

start();
