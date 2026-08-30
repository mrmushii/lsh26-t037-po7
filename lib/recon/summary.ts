/**
 * Panel totals and the end-of-day summary.
 *
 * Everything here is DERIVED from decisions plus the engine result. Nothing
 * caches a total. That is deliberate: the brief requires every figure to move
 * the instant a human accepts, rejects or manually pairs something, and the
 * only reliable way to guarantee that is to never store a total in the first
 * place.
 */
import { Decimal, ZERO, toDecimal } from "./decimal";
import { describePattern, settle } from "./patterns";
import type {
  Candidate,
  Decisions,
  Pattern,
  PosRecord,
  SettlementRecord,
  Verdict,
} from "./types";

export interface Panel {
  name: string;
  count: number;
  pos_total: Decimal;
  stl_total: Decimal;
  /** POS gross minus settlement net — where unexplained money lives. */
  delta: Decimal;
}

/**
 * The engine's output plus the human's decisions. `decisions` is the ONLY
 * thing that changes after a click; every view below is recomputed from it.
 */
export interface ReconState {
  case_id: string;
  today: string;
  pos_by_id: Map<string, PosRecord>;
  stl_by_id: Map<string, SettlementRecord>;
  pattern: Pattern;
  engine_matched: Candidate[];
  engine_review: Candidate[];
  candidates: Map<string, Candidate[]>;
  decisions: Decisions;
}

export type ResolvedPair = {
  pos_id: string;
  stl_id: string;
  source: Verdict | "auto";
  candidate?: Candidate;
};

/** Confident engine matches plus everything a human has accepted or paired. */
export function resolvedPairs(st: ReconState): ResolvedPair[] {
  const pairs: ResolvedPair[] = [];
  const claimed = new Set<string>();
  for (const c of st.engine_matched) {
    const d = st.decisions[c.pos_id];
    if (d?.verdict === "rejected") continue;
    pairs.push({
      pos_id: c.pos_id,
      stl_id: d?.stl_id ?? c.stl_id,
      source: d?.verdict ?? "auto",
      candidate: c,
    });
    claimed.add(c.pos_id);
  }
  const byPos = new Map<string, Candidate>();
  for (const c of st.engine_review) byPos.set(c.pos_id, c);
  for (const [pos_id, d] of Object.entries(st.decisions)) {
    if ((d.verdict === "accepted" || d.verdict === "manual") && !claimed.has(pos_id) && d.stl_id) {
      pairs.push({ pos_id, stl_id: d.stl_id, source: d.verdict, candidate: byPos.get(pos_id) });
      claimed.add(pos_id);
    }
  }
  return pairs;
}

/** Review rows the human has not yet ruled on. */
export function pending(st: ReconState): Candidate[] {
  return st.engine_review.filter((c) => !(c.pos_id in st.decisions));
}

export function unmatched(st: ReconState): {
  pos: PosRecord[];
  stl: SettlementRecord[];
} {
  const pairs = resolvedPairs(st);
  const pend = pending(st);
  const claimedP = new Set(pairs.map((p) => p.pos_id));
  const claimedS = new Set(pairs.map((p) => p.stl_id));
  for (const c of pend) {
    claimedP.add(c.pos_id);
    claimedS.add(c.stl_id);
  }
  return {
    pos: [...st.pos_by_id.values()].filter((r) => !claimedP.has(r.id)),
    stl: [...st.stl_by_id.values()].filter((r) => !claimedS.has(r.id)),
  };
}

function panel(name: string, count: number, pos: Decimal, stl: Decimal): Panel {
  return { name, count, pos_total: pos, stl_total: stl, delta: pos.minus(stl) };
}

export interface Panels {
  matched: Panel;
  review: Panel;
  unmatchedPos: Panel;
  unmatchedStl: Panel;
}

export function panels(st: ReconState): Panels {
  const pairs = resolvedPairs(st);
  let mPos = ZERO;
  let mStl = ZERO;
  for (const p of pairs) {
    const pr = st.pos_by_id.get(p.pos_id);
    if (pr) mPos = mPos.plus(toDecimal(pr.amount_bdt));
    const sr = st.stl_by_id.get(p.stl_id);
    if (sr) mStl = mStl.plus(toDecimal(sr.amount_bdt));
  }

  const pend = pending(st);
  let rPos = ZERO;
  let rStl = ZERO;
  for (const c of pend) {
    rPos = rPos.plus(toDecimal(st.pos_by_id.get(c.pos_id)!.amount_bdt));
    rStl = rStl.plus(toDecimal(st.stl_by_id.get(c.stl_id)!.amount_bdt));
  }

  const un = unmatched(st);
  const uPos = un.pos.reduce((a, r) => a.plus(toDecimal(r.amount_bdt)), ZERO);
  const uStl = un.stl.reduce((a, r) => a.plus(toDecimal(r.amount_bdt)), ZERO);

  return {
    matched: panel("Matched", pairs.length, mPos, mStl),
    review: panel("Needs review", pend.length, rPos, rStl),
    unmatchedPos: panel("Unmatched POS", un.pos.length, uPos, ZERO),
    unmatchedStl: panel("Unmatched settlement", un.stl.length, ZERO, uStl),
  };
}

export interface EndOfDay {
  case_id: string;
  pattern: string;
  matched_count: number;
  matched_pos_total: Decimal;
  matched_stl_total: Decimal;
  matched_delta: Decimal;
  fee_explained: Decimal;
  unexplained_in_matched: Decimal;
  pending_count: number;
  pending_value_at_risk: Decimal;
  unmatched_pos_count: number;
  unmatched_pos_value: Decimal;
  unmatched_stl_count: number;
  unmatched_stl_value: Decimal;
  total_unexplained: Decimal;
}

/**
 * What is still unexplained, split into money we can account for (the fee) and
 * money we cannot. The residual is reported, never absorbed into a tolerance.
 */
export function endOfDay(st: ReconState): EndOfDay {
  const p = panels(st);
  let expectedFee = ZERO;
  if (st.pattern.fee_rate !== null) {
    for (const pair of resolvedPairs(st)) {
      const rec = st.pos_by_id.get(pair.pos_id);
      if (!rec) continue;
      const gross = toDecimal(rec.amount_bdt);
      expectedFee = expectedFee.plus(gross.minus(settle(gross, st.pattern.fee_rate)));
    }
  }
  const unexplainedMatched = p.matched.delta.minus(expectedFee);

  return {
    case_id: st.case_id,
    pattern: describePattern(st.pattern),
    matched_count: p.matched.count,
    matched_pos_total: p.matched.pos_total,
    matched_stl_total: p.matched.stl_total,
    matched_delta: p.matched.delta,
    fee_explained: expectedFee,
    unexplained_in_matched: unexplainedMatched,
    pending_count: p.review.count,
    pending_value_at_risk: p.review.pos_total,
    unmatched_pos_count: p.unmatchedPos.count,
    unmatched_pos_value: p.unmatchedPos.pos_total,
    unmatched_stl_count: p.unmatchedStl.count,
    unmatched_stl_value: p.unmatchedStl.stl_total,
    total_unexplained: unexplainedMatched
      .plus(p.unmatchedPos.pos_total)
      .minus(p.unmatchedStl.stl_total),
  };
}

// -- mutations: pure, returning a new decisions map -------------------------

export function accept(d: Decisions, pos_id: string, stl_id: string): Decisions {
  return { ...d, [pos_id]: { verdict: "accepted", stl_id } };
}

export function reject(d: Decisions, pos_id: string): Decisions {
  return { ...d, [pos_id]: { verdict: "rejected", stl_id: null } };
}

/**
 * Manual pairing releases any prior claim on the settlement row — whether that
 * claim is another decision, a confident engine match, or a pending review row.
 */
export function manualPair(st: ReconState, pos_id: string, stl_id: string): Decisions {
  const next: Decisions = { ...st.decisions };
  for (const [p, dec] of Object.entries(next)) {
    if (dec.stl_id === stl_id && p !== pos_id) next[p] = { verdict: "rejected", stl_id: null };
  }
  for (const c of [...st.engine_matched, ...st.engine_review]) {
    if (c.stl_id === stl_id && c.pos_id !== pos_id && !(c.pos_id in next)) {
      next[c.pos_id] = { verdict: "rejected", stl_id: null };
    }
  }
  next[pos_id] = { verdict: "manual", stl_id };
  return next;
}

/** Seed the derived state from a case and its engine result. No totals stored. */
export function buildState(
  kase: { case_id: string; today: string; pos: PosRecord[]; settlement: SettlementRecord[] },
  result: {
    pattern: Pattern;
    matched: Candidate[];
    review: Candidate[];
    candidates: Map<string, Candidate[]>;
  },
  decisions: Decisions = {},
): ReconState {
  return {
    case_id: kase.case_id,
    today: kase.today,
    pos_by_id: new Map(kase.pos.map((r) => [r.id, r])),
    stl_by_id: new Map(kase.settlement.map((r) => [r.id, r])),
    pattern: result.pattern,
    engine_matched: result.matched,
    engine_review: result.review,
    candidates: result.candidates,
    decisions,
  };
}
