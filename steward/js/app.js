// The one vault, ledger and answer counter this page uses. The page, the assistant's
// actions and site.js all import them from here, so they share one state.
import { Vault } from "./vault.js";
import { Ledger } from "./ledger.js";
import { AskLimits } from "./answer.js";

export const Steward = {
  vault: new Vault(),
  ledger: new Ledger(),
  limits: new AskLimits(),
};
