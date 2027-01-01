import type { Receipt } from "./types.ts";

/** One change, as the business's own app can list it. Of what was sent it holds only the scope, such as the site. */
export interface ChangeRecord {
  receipt: string;
  at: string;
  person: string;
  action: string;
  scopes: string[] | "*";
  /** `unknown`: nobody knows if it happened, or it is being sent right now. It needs someone to check. */
  outcome: "done" | "not_done" | "unknown";
  reason?: string;
  /** Who checked the business system and settled it. */
  settledBy?: string;
}

/** Every change that was tried, newest first. Questions nobody answered and refusals are not changes. */
export function changesIn(receipts: Receipt[]): ChangeRecord[] {
  const latest = new Map<string, Receipt>();
  for (const receipt of receipts) {
    if (receipt.effect !== "write" || receipt.phase === "denied" || receipt.phase === "asked") continue;
    latest.set(receipt.id, receipt);
  }
  return [...latest.values()].map((receipt): ChangeRecord => ({
    receipt: receipt.id, at: receipt.at, person: receipt.person, action: receipt.action, scopes: receipt.scopes,
    outcome: receipt.outcome === "ok" || receipt.outcome === "happened" ? "done" : receipt.outcome === "failed" || receipt.outcome === "did_not_happen" ? "not_done" : "unknown",
    ...(receipt.reason === undefined ? {} : { reason: receipt.reason }),
    ...(receipt.by === undefined ? {} : { settledBy: receipt.by }),
  })).sort((a, b) => b.at.localeCompare(a.at));
}
