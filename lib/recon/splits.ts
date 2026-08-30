/**
 * One-to-many: a single settlement covering several POS sales.
 *
 * IMPORTANT: this does not fire on the supplied dataset. Bounded subset-sum at
 * n=2 and n=3 over the residual orphans returns zero hits in all 25 cases, so
 * the generator below exists to exercise the search on data that actually
 * contains splits. Anything this finds on generated input says nothing about
 * the real file, and the UI labels it as such.
 *
 * The search is bounded hard, because it is exponential otherwise: at most
 * MAX_PARTS POS rows, same business day, inside the settlement's time window,
 * and only over rows whose gross could still fit under the settled total.
 */
import { Decimal, ZERO, toDecimal } from "./decimal";
import { hoursBetween, parseTime, settle } from "./patterns";
import type { Pattern, PosRecord, SettlementRecord } from "./types";

export const MAX_PARTS = 3;
const AMOUNT_SLACK = new Decimal("0.02");
const WINDOW_H = 12;

export interface Split {
  stl_id: string;
  pos_ids: string[];
  gross_total: Decimal;
  expected_net: Decimal;
  actual_net: Decimal;
  residual: Decimal;
}

/**
 * For each unmatched settlement row, look for a combination of unmatched POS
 * rows whose gross, less the case fee, lands on the settled amount.
 */
export function findSplits(
  unmatchedPos: PosRecord[],
  unmatchedStl: SettlementRecord[],
  pattern: Pattern,
  maxParts = MAX_PARTS,
): Split[] {
  if (pattern.fee_rate === null) return [];
  const feeRate = pattern.fee_rate;
  const offset = pattern.offset_hours ?? 0;
  const out: Split[] = [];
  const usedPos = new Set<string>();

  for (const s of unmatchedStl) {
    const target = toDecimal(s.amount_bdt);
    const ts = parseTime(s.time);

    // Only rows on the same business day, inside the settlement's window, and
    // small enough to still fit. Sorting descending makes the bound bite early.
    const pool = unmatchedPos
      .filter((p) => {
        if (usedPos.has(p.id)) return false;
        const gap = hoursBetween(parseTime(p.time), ts) - offset;
        if (Math.abs(gap) > WINDOW_H) return false;
        return settle(toDecimal(p.amount_bdt), feeRate).lte(target.plus(AMOUNT_SLACK));
      })
      .sort((a, b) => toDecimal(b.amount_bdt).comparedTo(toDecimal(a.amount_bdt)));

    const found = search(pool, target, feeRate, maxParts);
    if (!found) continue;

    const gross = found.reduce((a, p) => a.plus(toDecimal(p.amount_bdt)), ZERO);
    const expected = settle(gross, feeRate);
    for (const p of found) usedPos.add(p.id);
    out.push({
      stl_id: s.id,
      pos_ids: found.map((p) => p.id),
      gross_total: gross,
      expected_net: expected,
      actual_net: target,
      residual: expected.minus(target),
    });
  }
  return out;
}

/**
 * Depth-bounded subset-sum. The fee applies to the combined gross, so the sum
 * is checked once per candidate set rather than per row.
 */
function search(
  pool: PosRecord[],
  target: Decimal,
  feeRate: Decimal,
  maxParts: number,
): PosRecord[] | null {
  const chosen: PosRecord[] = [];

  const recurse = (start: number, grossSoFar: Decimal): PosRecord[] | null => {
    if (chosen.length >= 2) {
      const net = settle(grossSoFar, feeRate);
      if (net.minus(target).abs().lte(AMOUNT_SLACK)) return [...chosen];
    }
    if (chosen.length === maxParts) return null;
    for (let i = start; i < pool.length; i++) {
      const gross = grossSoFar.plus(toDecimal(pool[i].amount_bdt));
      // Prune: the fee only ever reduces the total, so overshooting is terminal.
      if (settle(gross, feeRate).gt(target.plus(AMOUNT_SLACK))) continue;
      chosen.push(pool[i]);
      const hit = recurse(i + 1, gross);
      chosen.pop();
      if (hit) return hit;
    }
    return null;
  };

  return recurse(0, ZERO);
}
