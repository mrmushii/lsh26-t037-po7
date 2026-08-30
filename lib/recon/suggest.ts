/**
 * Pattern-based suggestions for records the engine left unmatched.
 *
 * The banner offers this; it never applies it. Each suggestion is a proposal
 * the accountant confirms one row at a time, because the references genuinely
 * do not correspond — only the money and the clock do.
 *
 * The fee and shift come from `inferPattern`, the same call the engine scores
 * with, so the offer and the engine can never disagree.
 */
import { Decimal, toDecimal } from "./decimal";
import { hoursBetween, parseTime, settle } from "./patterns";
import type { Pattern, PosRecord, SettlementRecord } from "./types";

const AMOUNT_SLACK = new Decimal("0.02");
const TIME_SLACK_H = 0.25;

export interface Suggestion {
  pos_id: string;
  stl_id: string;
  expected_net: Decimal;
  time_residual_h: number;
}

export function suggestByPattern(
  unmatchedPos: PosRecord[],
  unmatchedStl: SettlementRecord[],
  pattern: Pattern,
): Suggestion[] {
  if (pattern.fee_rate === null || pattern.offset_hours === null) return [];

  const out: Suggestion[] = [];
  const takenS = new Set<string>();
  for (const p of unmatchedPos) {
    const expected = settle(toDecimal(p.amount_bdt), pattern.fee_rate);
    const tp = parseTime(p.time);
    let best: Suggestion | null = null;
    for (const s of unmatchedStl) {
      if (takenS.has(s.id)) continue;
      if (toDecimal(s.amount_bdt).minus(expected).abs().gt(AMOUNT_SLACK)) continue;
      const residual = hoursBetween(tp, parseTime(s.time)) - pattern.offset_hours;
      if (Math.abs(residual) > TIME_SLACK_H) continue;
      if (!best || Math.abs(residual) < Math.abs(best.time_residual_h)) {
        best = { pos_id: p.id, stl_id: s.id, expected_net: expected, time_residual_h: residual };
      }
    }
    if (best) {
      takenS.add(best.stl_id);
      out.push(best);
    }
  }
  return out;
}
