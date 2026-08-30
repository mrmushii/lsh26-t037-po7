"""
Per-case pattern inference.

The fee rate and the time offset are constants within a business day but vary
across days (observed: fees of 1.5/1.85/2.0/2.5/3.0 percent, offsets of 4-8
hours). Hardcoding either one fails most cases, so we LEARN them from the
subset of pairs that link unambiguously on reference alone, then feed them
back into scoring so that corrupted-reference pairs become recognisable.

This is the same computation that powers the "spot a repeating pattern and
offer to apply it" feature, so the engine and the UI suggestion share one
code path and cannot disagree.
"""
from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
from typing import Optional

from normalize import parse_reference

CENT = Decimal("0.01")


def to_decimal(x) -> Decimal:
    return x if isinstance(x, Decimal) else Decimal(str(x))


def parse_time(t: str) -> datetime:
    return datetime.fromisoformat(t)


@dataclass
class Pattern:
    """An inferred, human-explainable correction."""

    fee_rate: Optional[Decimal] = None      # e.g. Decimal("0.025")
    fee_support: int = 0                    # anchors agreeing
    fee_coverage: float = 0.0               # share of anchors agreeing
    offset_hours: Optional[float] = None    # e.g. 6.0
    offset_support: int = 0
    offset_coverage: float = 0.0
    anchors: int = 0
    fee_histogram: list = field(default_factory=list)
    offset_histogram: list = field(default_factory=list)

    @property
    def fee_pct(self) -> Optional[float]:
        return None if self.fee_rate is None else float(self.fee_rate * 100)

    def describe(self) -> str:
        bits = []
        if self.fee_rate is not None:
            bits.append(
                f"a fee of {self.fee_pct:.2f}% on {self.fee_support} of {self.anchors} "
                f"anchor pairs ({self.fee_coverage:.0%})"
            )
        if self.offset_hours is not None:
            bits.append(
                f"a time shift of {self.offset_hours:g}h on {self.offset_support} of "
                f"{self.anchors} anchor pairs ({self.offset_coverage:.0%})"
            )
        return "Detected " + " and ".join(bits) if bits else "No repeating pattern detected."

    @property
    def confident(self) -> bool:
        """Strong enough to offer as a global correction."""
        return (
            self.anchors >= 12
            and self.fee_coverage >= 0.60
            and self.offset_coverage >= 0.60
        )


def settle(amount: Decimal, fee_rate: Decimal) -> Decimal:
    """Expected settled amount for a gross POS amount, rounded like the source."""
    return (amount * (Decimal(1) - fee_rate)).quantize(CENT, rounding=ROUND_HALF_UP)


def find_anchors(pos, settlement):
    """
    Pairs that link on exact structured reference with no contest on either
    side. These are assumed correct and used only to measure the pattern --
    never to define it circularly.
    """
    by_pos, by_stl = defaultdict(list), defaultdict(list)
    for r in pos:
        by_pos[parse_reference(r["reference"]).exact].append(r)
    for r in settlement:
        by_stl[parse_reference(r["reference"]).exact].append(r)

    anchors = []
    for k in set(by_pos) & set(by_stl):
        if len(by_pos[k]) == 1 and len(by_stl[k]) == 1:
            anchors.append((by_pos[k][0], by_stl[k][0]))
    return anchors


def infer_pattern(pos, settlement) -> Pattern:
    """Learn fee rate and time offset from anchor pairs."""
    anchors = find_anchors(pos, settlement)
    if not anchors:
        return Pattern()

    fees, offsets = [], []
    for p, s in anchors:
        gross = to_decimal(p["amount_bdt"])
        net = to_decimal(s["amount_bdt"])
        if gross > 0:
            # Round to 2dp of a percent: absorbs the +/-0.001 noise that comes
            # from the settled amount itself being rounded to paisa.
            pct = ((gross - net) / gross * 100).quantize(CENT, rounding=ROUND_HALF_UP)
            fees.append(pct)
        delta = (parse_time(s["time"]) - parse_time(p["time"])).total_seconds() / 3600
        offsets.append(round(delta, 2))

    pat = Pattern(anchors=len(anchors))

    if fees:
        hist = Counter(fees).most_common()
        pat.fee_histogram = [(float(v), n) for v, n in hist[:5]]
        top, support = hist[0]
        pat.fee_rate = (top / 100).normalize()
        pat.fee_support = support
        pat.fee_coverage = support / len(fees)

    if offsets:
        hist = Counter(offsets).most_common()
        pat.offset_histogram = hist[:5]
        top, support = hist[0]
        pat.offset_hours = float(top)
        pat.offset_support = support
        pat.offset_coverage = support / len(offsets)

    return pat
