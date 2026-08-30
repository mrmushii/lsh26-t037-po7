"use client";

import { accept, manualPair, reject } from "@/lib/recon/summary";
import type { ReconState } from "@/lib/recon/summary";
import type { Decisions } from "@/lib/recon/types";

/**
 * The only stored state in the app.
 *
 * `decisions` plus an undo stack — no panel, count or total is kept here.
 * Everything the accountant sees is derived from this map on every read, which
 * is what makes "recalculates immediately" a structural property rather than a
 * refresh call somebody has to remember.
 */
export interface DecisionLog {
  decisions: Decisions;
  history: Decisions[];
}

export type DecisionAction =
  | { type: "accept"; pos: string; stl: string }
  | { type: "reject"; pos: string }
  | { type: "manual"; st: ReconState; pos: string; stl: string }
  | { type: "undo" }
  | { type: "reset" };

export const emptyLog: DecisionLog = { decisions: {}, history: [] };

export function decisionReducer(log: DecisionLog, action: DecisionAction): DecisionLog {
  const push = (decisions: Decisions): DecisionLog => ({
    decisions,
    history: [...log.history, log.decisions],
  });

  switch (action.type) {
    case "accept":
      return push(accept(log.decisions, action.pos, action.stl));
    case "reject":
      return push(reject(log.decisions, action.pos));
    case "manual":
      return push(manualPair(action.st, action.pos, action.stl));
    case "undo":
      if (!log.history.length) return log;
      return {
        decisions: log.history[log.history.length - 1],
        history: log.history.slice(0, -1),
      };
    case "reset":
      return emptyLog;
  }
}
