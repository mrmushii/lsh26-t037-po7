/**
 * Server → client transport.
 *
 * Decimals cross the boundary as strings so no amount is ever routed through a
 * float. The client revives them and runs the same lib/recon code, which is why
 * drill-down and recalculation need no round trip.
 */
import { Decimal, toDecimal } from "./decimal";
import type { ReconResult } from "./engine";
import type { Candidate, Case, Pattern } from "./types";

type WireCandidate = Omit<Candidate, "fee_residual"> & { fee_residual: string };
type WirePattern = Omit<Pattern, "fee_rate"> & { fee_rate: string | null };

export interface WireResult {
  kase: Case;
  pattern: WirePattern;
  matched: WireCandidate[];
  review: WireCandidate[];
  candidates: Array<[string, WireCandidate[]]>;
}

const outC = (c: Candidate): WireCandidate => ({ ...c, fee_residual: c.fee_residual.toString() });
const inC = (c: WireCandidate): Candidate => ({ ...c, fee_residual: toDecimal(c.fee_residual) });

export function toWire(kase: Case, r: ReconResult): WireResult {
  return {
    kase,
    pattern: { ...r.pattern, fee_rate: r.pattern.fee_rate?.toString() ?? null },
    matched: r.matched.map(outC),
    review: r.review.map(outC),
    candidates: [...r.candidates].map(([k, v]) => [k, v.map(outC)]),
  };
}

export interface HydratedResult {
  kase: Case;
  pattern: Pattern;
  matched: Candidate[];
  review: Candidate[];
  candidates: Map<string, Candidate[]>;
}

export function fromWire(w: WireResult): HydratedResult {
  return {
    kase: w.kase,
    pattern: { ...w.pattern, fee_rate: w.pattern.fee_rate === null ? null : new Decimal(w.pattern.fee_rate) },
    matched: w.matched.map(inC),
    review: w.review.map(inC),
    candidates: new Map(w.candidates.map(([k, v]) => [k, v.map(inC)])),
  };
}
