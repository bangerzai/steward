// The one vault, ledger, sharing settings and question counter this page uses. The page,
// the assistant's actions and site.js all import them from here, so they share one state.
import { Vault } from "./vault.js";
import { Ledger } from "./ledger.js";
import { Sharing } from "./sharing.js";
import { ReleaseLimits } from "./release.js";

export const Steward = {
  vault: new Vault(),
  ledger: new Ledger(),
  sharing: new Sharing(),
  limits: new ReleaseLimits(),
  /**
   * :return: The release judge, or null when no AI model is connected. site.js replaces
   *   this once the chat has booted.
   */
  findJudge: () => null,
};
