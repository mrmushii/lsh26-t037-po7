"""
Panel totals and the end-of-day summary.

Everything here is DERIVED from a single state object. Nothing caches a total.
That is deliberate: the brief requires every figure to move the instant a human
accepts, rejects or manually pairs something, and the only reliable way to
guarantee that is to never store a total in the first place.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal
from typing import Optional

from patterns import Pattern, to_decimal, settle

ZERO = Decimal("0.00")


@dataclass
class Panel:
    name: str
    count: int
    pos_total: Decimal = ZERO
    stl_total: Decimal = ZERO

    @property
    def delta(self) -> Decimal:
        return self.pos_total - self.stl_total


@dataclass
class State:
    """
    Mutable reconciliation state. The engine seeds it; the human edits it.

    decisions maps pos_id -> ('accepted'|'rejected'|'manual', stl_id|None)
    and is the only thing that changes after a click.
    """

    case_id: str
    pos_by_id: dict
    stl_by_id: dict
    pattern: Pattern
    engine_matched: list = field(default_factory=list)
    engine_review: list = field(default_factory=list)
    decisions: dict = field(default_factory=dict)
    history: list = field(default_factory=list)

    # -- mutations -------------------------------------------------------
    def accept(self, pos_id: str, stl_id: str):
        self.history.append(dict(self.decisions))
        self.decisions[pos_id] = ("accepted", stl_id)

    def reject(self, pos_id: str):
        self.history.append(dict(self.decisions))
        self.decisions[pos_id] = ("rejected", None)

    def manual_pair(self, pos_id: str, stl_id: str):
        self.history.append(dict(self.decisions))
        # Release any prior claim on this settlement row.
        for p, (verdict, s) in list(self.decisions.items()):
            if s == stl_id and p != pos_id:
                self.decisions[p] = ("rejected", None)
        self.decisions[pos_id] = ("manual", stl_id)

    def undo(self):
        if self.history:
            self.decisions = self.history.pop()

    # -- derived views ---------------------------------------------------
    def resolved_pairs(self):
        """Confident engine matches plus everything a human has accepted."""
        pairs = []
        for c in self.engine_matched:
            verdict, stl = self.decisions.get(c.pos_id, (None, None))
            if verdict == "rejected":
                continue
            pairs.append((c.pos_id, stl or c.stl_id, verdict or "auto"))
        for pos_id, (verdict, stl_id) in self.decisions.items():
            if verdict in ("accepted", "manual") and not any(
                p == pos_id for p, _, _ in pairs
            ):
                pairs.append((pos_id, stl_id, verdict))
        return pairs

    def pending(self):
        return [c for c in self.engine_review if c.pos_id not in self.decisions]

    def unmatched(self):
        claimed_p = {p for p, _, _ in self.resolved_pairs()}
        claimed_s = {s for _, s, _ in self.resolved_pairs()}
        pend_p = {c.pos_id for c in self.pending()}
        pend_s = {c.stl_id for c in self.pending()}
        up = [r for i, r in self.pos_by_id.items() if i not in claimed_p | pend_p]
        us = [r for i, r in self.stl_by_id.items() if i not in claimed_s | pend_s]
        return up, us

    # -- panels ----------------------------------------------------------
    def panels(self):
        pairs = self.resolved_pairs()
        m = Panel("Matched", len(pairs))
        for p, s, _ in pairs:
            m.pos_total += to_decimal(self.pos_by_id[p]["amount_bdt"])
            if s in self.stl_by_id:
                m.stl_total += to_decimal(self.stl_by_id[s]["amount_bdt"])

        pend = self.pending()
        r = Panel("Needs review", len(pend))
        for c in pend:
            r.pos_total += to_decimal(self.pos_by_id[c.pos_id]["amount_bdt"])
            r.stl_total += to_decimal(self.stl_by_id[c.stl_id]["amount_bdt"])

        up, us = self.unmatched()
        u1 = Panel("Unmatched POS", len(up))
        u1.pos_total = sum((to_decimal(x["amount_bdt"]) for x in up), ZERO)
        u2 = Panel("Unmatched settlement", len(us))
        u2.stl_total = sum((to_decimal(x["amount_bdt"]) for x in us), ZERO)
        return m, r, u1, u2

    # -- end of day ------------------------------------------------------
    def end_of_day(self) -> dict:
        """
        What is still unexplained, split into money we can account for
        (the fee) and money we cannot.
        """
        m, r, u1, u2 = self.panels()
        expected_fee = ZERO
        for p, s, _ in self.resolved_pairs():
            gross = to_decimal(self.pos_by_id[p]["amount_bdt"])
            if self.pattern.fee_rate is not None:
                expected_fee += gross - settle(gross, self.pattern.fee_rate)
        unexplained_matched = m.delta - expected_fee

        return {
            "case_id": self.case_id,
            "pattern": self.pattern.describe(),
            "matched_count": m.count,
            "matched_pos_total": m.pos_total,
            "matched_stl_total": m.stl_total,
            "fee_explained": expected_fee,
            "unexplained_in_matched": unexplained_matched,
            "pending_count": r.count,
            "pending_value_at_risk": r.pos_total,
            "unmatched_pos_count": u1.count,
            "unmatched_pos_value": u1.pos_total,
            "unmatched_stl_count": u2.count,
            "unmatched_stl_value": u2.stl_total,
            "total_unexplained": (
                unexplained_matched + u1.pos_total - u2.stl_total
            ),
        }


def build_state(case, result) -> State:
    return State(
        case_id=case["case_id"],
        pos_by_id={r["id"]: r for r in case["pos"]},
        stl_by_id={r["id"]: r for r in case["settlement"]},
        pattern=result["pattern"],
        engine_matched=result["matched"],
        engine_review=result["review"],
    )
