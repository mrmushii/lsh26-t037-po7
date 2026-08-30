/**
 * Multi-signal matching engine.
 *
 * Three independent signals, each scored 0-1, combined with explicit weights:
 *
 *   reference  structured equality, tolerant of single-digit corruption
 *   amount     residual after removing the inferred fee
 *   time       residual after removing the inferred offset
 *
 * No single signal can carry a pair on its own. A perfect reference with a
 * wildly wrong amount does not reach the confident band, and neither does a
 * perfect amount with an unrelated reference. Every pair keeps its per-signal
 * breakdown so the review panel can explain itself.
 */
import { Decimal, fmtSigned, pyRound, q0, toDecimal } from "./decimal";
import { digitDistance, parseReference, referenceSimilarity } from "./normalize";
import { hoursBetween, inferPattern, parseTime, settle } from "./patterns";
import type {
  Candidate,
  Case,
  Pattern,
  PosRecord,
  SettlementRecord,
  Signals,
} from "./types";

export const WEIGHTS = { reference: 0.4, amount: 0.35, time: 0.25 } as const;

export const CONFIDENT = 0.82;
export const REVIEW = 0.5;

/** A pair is contested when the runner-up on either side is within this margin. */
export const CONTEST_MARGIN = 0.08;

/**
 * When true, a pair whose reference is corrupted is routed to review even if
 * amount and time agree perfectly. The evidence is strong, but the accountant
 * is the one who gets to decide that a reference in their books was mistyped.
 */
export const TYPO_REQUIRES_REVIEW = true;

export const AMOUNT_EXACT = new Decimal("0.02"); // paisa-level rounding slack
export const AMOUNT_HALFLIFE = new Decimal("0.01"); // 1% relative residual halves it
export const TIME_HALFLIFE_H = 1.0;
export const TIME_CUTOFF_H = 12.0;

export const MAX_CANDIDATES = 5; // keep the review panel bounded

/**
 * Deterministic total order for candidate edges.
 *
 * 92% of edges tie on score (most are exactly 1.0), so sorting on score alone
 * leaves the winner to whatever order the records happened to load in — and the
 * ties are precisely the duplicate twins we must not resolve by chance. Both
 * Python's `sorted` and JS's `Array.sort` are stable only with respect to their
 * own input, which is not a guarantee that survives a different loader.
 */
function byScoreThen(...tiebreak: Array<(c: Candidate) => string>) {
  return (a: Candidate, b: Candidate): number => {
    if (a.score !== b.score) return b.score - a.score;
    for (const k of tiebreak) {
      const x = k(a);
      const y = k(b);
      if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
  };
}

export function totalScore(s: Signals): number {
  return s.reference * WEIGHTS.reference + s.amount * WEIGHTS.amount + s.time * WEIGHTS.time;
}

/** Score the amount signal after removing the inferred fee. */
export function amountScore(
  gross: Decimal,
  net: Decimal,
  feeRate: Decimal | null,
): [number, Decimal] {
  const expected = feeRate === null ? gross : settle(gross, feeRate);
  const residual = net.minus(expected);
  const a = residual.abs();
  if (a.lte(AMOUNT_EXACT)) return [1.0, residual];
  if (gross.lte(0)) return [0.0, residual];
  const rel = a.div(gross);
  const score = Math.pow(0.5, rel.div(AMOUNT_HALFLIFE).toNumber());
  return [Math.max(0, Math.min(1, score)), residual];
}

/** Score the time signal after removing the inferred offset. */
export function timeScore(
  tPos: Date,
  tStl: Date,
  offsetHours: number | null,
): [number, number] {
  const gap = hoursBetween(tPos, tStl);
  const residual = gap - (offsetHours ?? 0);
  const a = Math.abs(residual);
  if (a > TIME_CUTOFF_H) return [0.0, residual];
  if (a <= 0.02) return [1.0, residual];
  return [Math.pow(0.5, a / TIME_HALFLIFE_H), residual];
}

export function explain(
  sig: Signals,
  feeRes: Decimal,
  timeRes: number,
  dd: number | null,
): string[] {
  const out: string[] = [];
  if (dd === 0) out.push("reference matches exactly");
  else if (dd === 1) out.push("reference differs by one digit (likely transcription error)");
  else if (dd === 2) out.push("reference differs by two digits");
  else if (sig.reference === 0) out.push("reference does not correspond");

  if (sig.amount >= 0.99) out.push("amount matches the inferred fee exactly");
  else if (sig.amount >= 0.5) out.push(`amount off by ${fmtSigned(feeRes, 2)} after fee`);
  else out.push(`amount off by ${fmtSigned(feeRes, 2)} after fee (large)`);

  if (sig.time >= 0.99) out.push("time matches the inferred shift exactly");
  else if (sig.time >= 0.3) out.push(`time off by ${fmtSigned(timeRes, 2)}h after shift`);
  else out.push(`time off by ${fmtSigned(timeRes, 2)}h after shift (large)`);
  return out;
}

/**
 * Blocking + scoring. Blocking keys guarantee that any pair differing by at
 * most one digit shares a key, so we get near-quadratic recall at linear cost.
 * We additionally block on the rounded expected amount, to catch pairs whose
 * reference is too damaged to share a key.
 */
export function generateCandidates(
  pos: PosRecord[],
  settlement: SettlementRecord[],
  pattern: Pattern,
): Map<string, Candidate[]> {
  const buckets = new Map<string, SettlementRecord[]>();
  const add = (k: string, s: SettlementRecord) => {
    const cur = buckets.get(k);
    if (cur) cur.push(s);
    else buckets.set(k, [s]);
  };
  for (const s of settlement) {
    for (const k of parseReference(s.reference).blockingKeys()) add(k, s);
    add(`A:${q0(toDecimal(s.amount_bdt)).toFixed(0)}`, s);
  }

  const cands = new Map<string, Candidate[]>();
  for (const p of pos) {
    const prk = parseReference(p.reference);
    const gross = toDecimal(p.amount_bdt);
    const keys = prk.blockingKeys();
    if (pattern.fee_rate !== null) {
      const exp = settle(gross, pattern.fee_rate);
      for (const d of [-1, 0, 1]) keys.push(`A:${q0(exp.plus(d)).toFixed(0)}`);
    }

    const seen = new Set<string>();
    const pool: SettlementRecord[] = [];
    for (const k of keys) {
      for (const s of buckets.get(k) ?? []) {
        if (!seen.has(s.id)) {
          seen.add(s.id);
          pool.push(s);
        }
      }
    }

    const scored: Candidate[] = [];
    for (const s of pool) {
      const srk = parseReference(s.reference);
      const [amount, feeRes] = amountScore(gross, toDecimal(s.amount_bdt), pattern.fee_rate);
      const [time, timeRes] = timeScore(
        parseTime(p.time),
        parseTime(s.time),
        pattern.offset_hours,
      );
      const sig: Signals = { reference: referenceSimilarity(prk, srk), amount, time };
      const total = totalScore(sig);
      if (total < 0.25) continue;
      const dd = digitDistance(prk, srk);
      scored.push({
        pos_id: p.id,
        stl_id: s.id,
        score: pyRound(total, 4),
        signals: sig,
        fee_residual: feeRes,
        time_residual_h: pyRound(timeRes, 3),
        ref_digit_distance: dd,
        reasons: explain(sig, feeRes, timeRes, dd),
      });
    }
    scored.sort(byScoreThen((c) => c.stl_id));
    cands.set(p.id, scored.slice(0, MAX_CANDIDATES));
  }
  return cands;
}


/**
 * Global one-to-one assignment, best-score-first.
 *
 * Greedy over a globally sorted edge list rather than per-record greedy: a
 * settlement row can only be claimed once, and the highest-confidence claim
 * wins. Losers fall through to review rather than being deleted.
 */
export function assign(cands: Map<string, Candidate[]>): {
  accepted: Candidate[];
  takenP: Set<string>;
  takenS: Set<string>;
} {
  const edges: Candidate[] = [];
  for (const lst of cands.values()) edges.push(...lst);
  edges.sort(byScoreThen((c) => c.pos_id, (c) => c.stl_id));

  const takenP = new Set<string>();
  const takenS = new Set<string>();
  const accepted: Candidate[] = [];
  for (const c of edges) {
    if (takenP.has(c.pos_id) || takenS.has(c.stl_id)) continue;
    takenP.add(c.pos_id);
    takenS.add(c.stl_id);
    accepted.push(c);
  }
  return { accepted, takenP, takenS };
}

/**
 * True when the decision is close enough that a human should confirm it.
 *
 * Two situations: the POS row's runner-up scores nearly as well, or some other
 * POS row makes a nearly-as-good claim on the same settlement row. Exact
 * duplicates land here by construction, which is the point — the engine must
 * not silently pick one clone over its twin.
 */
export function isContested(
  c: Candidate,
  cands: Map<string, Candidate[]>,
  bestByStl: Map<string, Candidate[]>,
): boolean {
  const own = cands.get(c.pos_id) ?? [];
  if (own.length > 1 && c.score - own[1].score < CONTEST_MARGIN) return true;
  for (const r of bestByStl.get(c.stl_id) ?? []) {
    if (r.pos_id !== c.pos_id && c.score - r.score < CONTEST_MARGIN) return true;
  }
  return false;
}

export interface ReconResult {
  case_id: string;
  today: string;
  pattern: Pattern;
  matched: Candidate[];
  review: Candidate[];
  unmatched_pos: PosRecord[];
  unmatched_stl: SettlementRecord[];
  candidates: Map<string, Candidate[]>;
}

/** Run the full pipeline for one case. */
export function reconcile(kase: Case): ReconResult {
  const pos = kase.pos;
  const stl = kase.settlement;
  const pattern = inferPattern(pos, stl);
  const cands = generateCandidates(pos, stl, pattern);

  const bestByStl = new Map<string, Candidate[]>();
  for (const lst of cands.values()) {
    for (const c of lst) {
      const cur = bestByStl.get(c.stl_id);
      if (cur) cur.push(c);
      else bestByStl.set(c.stl_id, [c]);
    }
  }
  for (const lst of bestByStl.values()) lst.sort(byScoreThen((c) => c.pos_id));

  const { accepted } = assign(cands);

  const matched: Candidate[] = [];
  const review: Candidate[] = [];
  for (const c of accepted) {
    const contested = isContested(c, cands, bestByStl);
    const typo = TYPO_REQUIRES_REVIEW && (c.ref_digit_distance ?? 0) >= 1;
    if (c.score >= CONFIDENT && !contested && !typo) {
      matched.push(c);
    } else if (c.score >= REVIEW) {
      if (typo) {
        c.reasons.push(
          "held for review: amount and time agree exactly, but the reference " +
            "appears mistyped — confirm before accepting",
        );
      } else if (contested) {
        c.reasons.push("held for review: a close alternative candidate exists");
      } else {
        c.reasons.push("held for review: score below the confident threshold");
      }
      review.push(c);
    }
  }

  const claimedP = new Set<string>();
  const claimedS = new Set<string>();
  for (const c of [...matched, ...review]) {
    claimedP.add(c.pos_id);
    claimedS.add(c.stl_id);
  }

  return {
    case_id: kase.case_id,
    today: kase.today,
    pattern,
    matched,
    review,
    unmatched_pos: pos.filter((r) => !claimedP.has(r.id)),
    unmatched_stl: stl.filter((r) => !claimedS.has(r.id)),
    candidates: cands,
  };
}
