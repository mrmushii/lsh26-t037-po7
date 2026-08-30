"""
Multi-signal matching engine.

Three independent signals, each scored 0-1, combined with explicit weights:

  reference  structured equality, tolerant of single-digit corruption
  amount     residual after removing the inferred fee
  time       residual after removing the inferred offset

No single signal can carry a pair on its own. A perfect reference with a wildly
wrong amount does not reach the confident band, and neither does a perfect
amount with an unrelated reference. Every pair keeps its per-signal breakdown
so the review panel can explain itself.
"""
from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass, field
from decimal import Decimal
from typing import Optional

from normalize import parse_reference, reference_similarity, digit_distance
from patterns import Pattern, infer_pattern, parse_time, to_decimal, settle

WEIGHTS = {"reference": 0.40, "amount": 0.35, "time": 0.25}

CONFIDENT = 0.82
REVIEW = 0.50

# A pair is contested when the runner-up on either side is within this margin.
CONTEST_MARGIN = 0.08

# When True, a pair whose reference is corrupted (one or more differing digits)
# is routed to review even if amount and time agree perfectly. The evidence is
# strong, but the accountant is the one who gets to decide that a reference in
# their books was mistyped. Flip to False once the pattern is confirmed and
# these become confident matches.
TYPO_REQUIRES_REVIEW = True

# Tolerances
AMOUNT_EXACT = Decimal("0.02")     # paisa-level rounding slack
AMOUNT_HALFLIFE = Decimal("0.01")  # 1% relative residual halves the score
TIME_HALFLIFE_H = 1.0              # 1h residual halves the score
TIME_CUTOFF_H = 12.0

MAX_CANDIDATES = 5                 # keep review panel bounded


@dataclass
class Signals:
    reference: float = 0.0
    amount: float = 0.0
    time: float = 0.0

    def total(self) -> float:
        return (
            self.reference * WEIGHTS["reference"]
            + self.amount * WEIGHTS["amount"]
            + self.time * WEIGHTS["time"]
        )


@dataclass
class Candidate:
    pos_id: str
    stl_id: str
    score: float
    signals: Signals
    fee_residual: Decimal          # actual net minus expected net
    time_residual_h: float         # actual gap minus inferred offset
    ref_digit_distance: Optional[int]
    reasons: list = field(default_factory=list)


def amount_score(gross: Decimal, net: Decimal, fee_rate: Optional[Decimal]):
    """Score the amount signal after removing the inferred fee."""
    if fee_rate is None:
        expected = gross
    else:
        expected = settle(gross, fee_rate)
    residual = net - expected
    a = abs(residual)
    if a <= AMOUNT_EXACT:
        return 1.0, residual
    if gross <= 0:
        return 0.0, residual
    rel = a / gross
    score = 0.5 ** float(rel / AMOUNT_HALFLIFE)
    return max(0.0, min(1.0, score)), residual


def time_score(t_pos, t_stl, offset_hours: Optional[float]):
    """Score the time signal after removing the inferred offset."""
    gap = (t_stl - t_pos).total_seconds() / 3600
    residual = gap - (offset_hours or 0.0)
    a = abs(residual)
    if a > TIME_CUTOFF_H:
        return 0.0, residual
    if a <= 0.02:
        return 1.0, residual
    return 0.5 ** (a / TIME_HALFLIFE_H), residual


def explain(sig: Signals, fee_res: Decimal, time_res: float, dd: Optional[int]) -> list:
    out = []
    if dd == 0:
        out.append("reference matches exactly")
    elif dd == 1:
        out.append("reference differs by one digit (likely transcription error)")
    elif dd == 2:
        out.append("reference differs by two digits")
    elif sig.reference == 0.0:
        out.append("reference does not correspond")

    if sig.amount >= 0.99:
        out.append("amount matches the inferred fee exactly")
    elif sig.amount >= 0.5:
        out.append(f"amount off by {fee_res:+.2f} after fee")
    else:
        out.append(f"amount off by {fee_res:+.2f} after fee (large)")

    if sig.time >= 0.99:
        out.append("time matches the inferred shift exactly")
    elif sig.time >= 0.3:
        out.append(f"time off by {time_res:+.2f}h after shift")
    else:
        out.append(f"time off by {time_res:+.2f}h after shift (large)")
    return out


def generate_candidates(pos, settlement, pattern: Pattern):
    """
    Blocking + scoring. Blocking keys guarantee that any pair differing by at
    most one digit shares a key, so we get near-quadratic recall at linear cost.
    We additionally block on (rounded expected amount) to catch pairs whose
    reference is too damaged to share a key.
    """
    buckets = defaultdict(list)
    for s in settlement:
        rk = parse_reference(s["reference"])
        for k in rk.blocking_keys():
            buckets[k].append(s)
        net = to_decimal(s["amount_bdt"])
        buckets[f"A:{net.quantize(Decimal('1'))}"].append(s)

    cands = defaultdict(list)
    for p in pos:
        prk = parse_reference(p["reference"])
        gross = to_decimal(p["amount_bdt"])
        seen = set()
        pool = []
        keys = set(prk.blocking_keys())
        if pattern.fee_rate is not None:
            exp = settle(gross, pattern.fee_rate)
            for d in (-1, 0, 1):
                keys.add(f"A:{(exp + d).quantize(Decimal('1'))}")
        for k in keys:
            for s in buckets.get(k, ()):
                if s["id"] not in seen:
                    seen.add(s["id"])
                    pool.append(s)

        scored = []
        for s in pool:
            srk = parse_reference(s["reference"])
            sig = Signals()
            sig.reference = reference_similarity(prk, srk)
            sig.amount, fee_res = amount_score(
                gross, to_decimal(s["amount_bdt"]), pattern.fee_rate
            )
            sig.time, time_res = time_score(
                parse_time(p["time"]), parse_time(s["time"]), pattern.offset_hours
            )
            total = sig.total()
            if total < 0.25:
                continue
            dd = digit_distance(prk, srk)
            scored.append(
                Candidate(
                    pos_id=p["id"],
                    stl_id=s["id"],
                    score=round(total, 4),
                    signals=sig,
                    fee_residual=fee_res,
                    time_residual_h=round(time_res, 3),
                    ref_digit_distance=dd,
                    reasons=explain(sig, fee_res, time_res, dd),
                )
            )
        scored.sort(key=lambda c: (-c.score, c.stl_id))
        cands[p["id"]] = scored[:MAX_CANDIDATES]
    return cands


def assign(cands, pos, settlement):
    """
    Global one-to-one assignment, best-score-first.

    Greedy over a globally sorted edge list rather than per-record greedy: a
    settlement row can only be claimed once, and the highest-confidence claim
    wins. Losers fall through to review rather than being deleted.
    """
    # Deterministic total order. Score alone leaves 92% of edges tied (most are
    # exactly 1.0), so tie-break on stable record ids -- otherwise the twin of a
    # duplicate pair is chosen arbitrarily and results differ between runs,
    # between Python and TypeScript, and between input orderings.
    edges = sorted(
        (c for lst in cands.values() for c in lst),
        key=lambda c: (-c.score, c.pos_id, c.stl_id),
    )
    taken_p, taken_s = set(), set()
    accepted = []
    for c in edges:
        if c.pos_id in taken_p or c.stl_id in taken_s:
            continue
        taken_p.add(c.pos_id)
        taken_s.add(c.stl_id)
        accepted.append(c)
    return accepted, taken_p, taken_s


def contested(c: Candidate, cands, best_by_stl) -> bool:
    """
    True when the decision is close enough that a human should confirm it.

    Two situations: the POS row's runner-up scores nearly as well, or some
    other POS row makes a nearly-as-good claim on the same settlement row.
    Exact duplicates land here by construction, which is the point -- the
    engine must not silently pick one clone over its twin.
    """
    own = cands.get(c.pos_id, [])
    if len(own) > 1 and (c.score - own[1].score) < CONTEST_MARGIN:
        return True
    rivals = best_by_stl.get(c.stl_id, [])
    for r in rivals:
        if r.pos_id != c.pos_id and (c.score - r.score) < CONTEST_MARGIN:
            return True
    return False


def reconcile(case) -> dict:
    """Run the full pipeline for one case."""
    pos, stl = case["pos"], case["settlement"]
    pattern = infer_pattern(pos, stl)
    cands = generate_candidates(pos, stl, pattern)

    best_by_stl = defaultdict(list)
    for lst in cands.values():
        for c in lst:
            best_by_stl[c.stl_id].append(c)
    for k in best_by_stl:
        best_by_stl[k].sort(key=lambda c: (-c.score, c.pos_id))

    accepted, taken_p, taken_s = assign(cands, pos, stl)

    matched, review = [], []
    for c in accepted:
        is_contested = contested(c, cands, best_by_stl)
        is_typo = TYPO_REQUIRES_REVIEW and (c.ref_digit_distance or 0) >= 1
        if c.score >= CONFIDENT and not is_contested and not is_typo:
            matched.append(c)
        elif c.score >= REVIEW:
            if is_typo:
                c.reasons.append(
                    "held for review: amount and time agree exactly, but the "
                    "reference appears mistyped -- confirm before accepting"
                )
            elif is_contested:
                c.reasons.append("held for review: a close alternative candidate exists")
            else:
                c.reasons.append("held for review: score below the confident threshold")
            review.append(c)
        else:
            taken_p.discard(c.pos_id)
            taken_s.discard(c.stl_id)

    matched_p = {c.pos_id for c in matched}
    matched_s = {c.stl_id for c in matched}
    review_p = {c.pos_id for c in review}
    review_s = {c.stl_id for c in review}

    unmatched_pos = [r for r in pos if r["id"] not in matched_p | review_p]
    unmatched_stl = [r for r in stl if r["id"] not in matched_s | review_s]

    return {
        "case_id": case["case_id"],
        "today": case["today"],
        "pattern": pattern,
        "matched": matched,
        "review": review,
        "unmatched_pos": unmatched_pos,
        "unmatched_stl": unmatched_stl,
        "candidates": cands,
    }
