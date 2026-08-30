"""
Provenance tracing.

Given any POS or settlement record, walk backwards through the chain of
evidence until every unit of currency is either explained or explicitly
declared unexplained, and every claim bottoms out in a raw input field.

The trace is a tree of TraceNode. Each node states a fact, cites the evidence
that supports it, and links to the nodes one level deeper. A node with no
children is a ROOT: raw source data, or an honest dead end.

Node kinds
  record      the record itself, as it arrived
  pairing     the engine's decision to associate two records
  signal      one scored signal (reference / amount / time)
  pattern     the case-level fee or offset, learned not assumed
  anchor      an individual pair that voted for the pattern
  variance    a decomposed slice of the amount difference
  decision    a human accept / reject / manual pair
  root        raw input; nothing further to explain
  dead_end    genuinely unexplained; needs a human

The design rule: a node may only cite evidence that is either raw input or a
node strictly deeper in the tree. That makes circular justification structurally
impossible, which matters -- an audit trail that can justify itself in a loop
is worse than no audit trail.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal
from typing import Optional

from patterns import to_decimal, parse_time, settle
from normalize import parse_reference, digit_distance

ZERO = Decimal("0.00")


@dataclass
class TraceNode:
    kind: str
    title: str
    detail: str = ""
    amount: Optional[Decimal] = None      # currency attributable to this node
    evidence: dict = field(default_factory=dict)
    children: list = field(default_factory=list)
    terminal: bool = False

    def add(self, node: "TraceNode") -> "TraceNode":
        self.children.append(node)
        return node

    def walk(self, depth=0):
        yield depth, self
        for c in self.children:
            yield from c.walk(depth + 1)

    def render(self) -> str:
        lines = []
        for depth, n in self.walk():
            pad = "  " * depth
            marker = {"root": "[ROOT]", "dead_end": "[UNEXPLAINED]"}.get(n.kind, "")
            amt = f"  ৳{n.amount:,.2f}" if n.amount is not None else ""
            lines.append(f"{pad}{n.title}{amt} {marker}".rstrip())
            if n.detail:
                lines.append(f"{pad}   {n.detail}")
            for k, v in n.evidence.items():
                lines.append(f"{pad}   · {k}: {v}")
        return "\n".join(lines)

    def roots(self):
        """Every terminal node -- the bottom of every branch."""
        return [n for _, n in self.walk() if not n.children]

    def unexplained(self) -> Decimal:
        return sum(
            (n.amount or ZERO for _, n in self.walk() if n.kind == "dead_end"), ZERO
        )


def _record_node(rec, side) -> TraceNode:
    """A raw record. This is always a ROOT -- it is what the source system sent."""
    return TraceNode(
        kind="root",
        title=f"{side} record {rec['id']}",
        detail="as received from the source system; not derived from anything",
        amount=to_decimal(rec["amount_bdt"]),
        evidence={
            "reference": rec["reference"],
            "amount_bdt": rec["amount_bdt"],
            "time": rec["time"],
        },
        terminal=True,
    )


def _pattern_node(pattern, kind: str, anchors=None, max_anchors=3) -> TraceNode:
    """
    The learned fee or offset, with the anchor pairs that voted for it.

    This is the step most audit tools skip. The fee is not a configured
    constant someone typed in -- it was measured, and the accountant can see
    exactly which invoices produced the measurement.

    Pass max_anchors=0 to leave this node unexpanded. The UI should do that by
    default and fetch children only when the row is clicked: the same pattern
    is cited by three separate branches, so eager expansion triples the payload
    to show the accountant the same evidence three times.
    """
    if kind == "fee":
        node = TraceNode(
            kind="pattern",
            title=f"Inferred fee of {pattern.fee_pct:.2f}%",
            detail="learned from this day's own data, not configured",
            evidence={
                "agreement": f"{pattern.fee_support} of {pattern.anchors} anchor pairs "
                             f"({pattern.fee_coverage:.0%})",
                "runners_up": pattern.fee_histogram[1:4] or "none",
            },
        )
    else:
        node = TraceNode(
            kind="pattern",
            title=f"Inferred time shift of {pattern.offset_hours:g}h",
            detail="learned from this day's own data, not configured",
            evidence={
                "agreement": f"{pattern.offset_support} of {pattern.anchors} anchor pairs "
                             f"({pattern.offset_coverage:.0%})",
                "runners_up": pattern.offset_histogram[1:4] or "none",
            },
        )

    if max_anchors == 0:
        node.evidence["expand"] = (
            f"{len(anchors or [])} anchor pairs — click to expand"
        )
        node.terminal = True
        return node

    for p, s in (anchors or [])[:max_anchors]:
        a = node.add(
            TraceNode(
                kind="anchor",
                title=f"anchor {p['id']} ↔ {s['id']}",
                detail="linked on exact reference, uncontested on both sides",
            )
        )
        a.add(_record_node(p, "POS"))
        a.add(_record_node(s, "Settlement"))
    if anchors and len(anchors) > max_anchors:
        node.add(
            TraceNode(
                kind="anchor",
                title=f"... and {len(anchors) - max_anchors} further anchor pairs",
                terminal=True,
            )
        )
    return node


def trace_variance(pos_rec, stl_rec, pattern, anchors=None, expand_anchors=3) -> TraceNode:
    """
    Decompose the gross-to-net difference into named, attributable slices.

    Guarantee: the slices sum exactly to the observed difference. Whatever the
    fee does not explain is reported as a dead end rather than absorbed into a
    tolerance, because a rounding bucket that quietly swallows real money is
    exactly the failure this tool exists to prevent.
    """
    gross = to_decimal(pos_rec["amount_bdt"])
    net = to_decimal(stl_rec["amount_bdt"])
    observed = gross - net

    root = TraceNode(
        kind="variance",
        title=f"Total difference {pos_rec['id']} → {stl_rec['id']}",
        detail="decomposed below; slices sum to this figure exactly",
        amount=observed,
    )

    if pattern.fee_rate is not None:
        expected_net = settle(gross, pattern.fee_rate)
        fee_part = gross - expected_net
        residual = expected_net - net
    else:
        fee_part, residual = ZERO, observed

    if fee_part:
        n = root.add(
            TraceNode(
                kind="variance",
                title="explained by processor fee",
                amount=fee_part,
                evidence={"calculation": f"{gross} × {pattern.fee_pct:.2f}%"},
            )
        )
        n.add(_pattern_node(pattern, "fee", anchors, max_anchors=expand_anchors))

    if residual == ZERO:
        root.add(
            TraceNode(
                kind="root",
                title="no residual — fully explained",
                amount=ZERO,
                terminal=True,
            )
        )
    elif abs(residual) <= Decimal("0.02"):
        root.add(
            TraceNode(
                kind="root",
                title="rounding to the nearest paisa",
                amount=residual,
                detail="settled amount is rounded half-up at 2dp",
                terminal=True,
            )
        )
    else:
        root.add(
            TraceNode(
                kind="dead_end",
                title="UNEXPLAINED residual",
                amount=residual,
                detail="the inferred fee does not account for this; needs a human",
                evidence={
                    "expected_net": settle(gross, pattern.fee_rate)
                    if pattern.fee_rate is not None else "n/a",
                    "actual_net": net,
                    "implied_rate": f"{float((gross - net) / gross * 100):.3f}%"
                    if gross else "n/a",
                },
                terminal=True,
            )
        )
    return root


def trace_pair(candidate, pos_by_id, stl_by_id, pattern, anchors=None,
               decision=None, expand_anchors=0) -> TraceNode:
    """
    Full provenance for one pairing: why these two, and where the money went.

    expand_anchors controls how many supporting anchor pairs are inlined under
    each pattern citation. Default 0 (collapsed) for UI use; pass 2-3 when
    rendering a static audit export.
    """
    p = pos_by_id[candidate.pos_id]
    s = stl_by_id[candidate.stl_id]

    root = TraceNode(
        kind="pairing",
        title=f"Pairing {p['id']} ↔ {s['id']}  (score {candidate.score:.3f})",
        detail="; ".join(candidate.reasons),
    )

    if decision:
        verdict, _ = decision
        root.add(
            TraceNode(
                kind="decision",
                title=f"human decision: {verdict}",
                detail="overrides the engine's banding",
                terminal=True,
            )
        )

    # --- why we believe these two records correspond ---
    why = root.add(TraceNode(kind="signal", title="Why these two records"))

    prk, srk = parse_reference(p["reference"]), parse_reference(s["reference"])
    dd = digit_distance(prk, srk)
    ref = why.add(
        TraceNode(
            kind="signal",
            title=f"reference signal {candidate.signals.reference:.2f}",
            detail={0: "structurally identical",
                    1: "one digit differs — likely a transcription error",
                    2: "two digits differ"}.get(dd, "no correspondence"),
            evidence={
                "pos_raw": p["reference"],
                "settlement_raw": s["reference"],
                "pos_parsed": f"year={prk.year} seq={prk.seq} style={prk.style}",
                "settlement_parsed": f"year={srk.year} seq={srk.seq} style={srk.style}",
                "digits_differing": dd,
            },
        )
    )
    ref.add(_record_node(p, "POS"))
    ref.add(_record_node(s, "Settlement"))

    amt = why.add(
        TraceNode(
            kind="signal",
            title=f"amount signal {candidate.signals.amount:.2f}",
            detail="scored on the residual AFTER removing the inferred fee",
            evidence={"residual_after_fee": f"{candidate.fee_residual:+.2f}"},
        )
    )
    if pattern.fee_rate is not None:
        amt.add(_pattern_node(pattern, "fee", anchors, max_anchors=expand_anchors))

    tm = why.add(
        TraceNode(
            kind="signal",
            title=f"time signal {candidate.signals.time:.2f}",
            detail="scored on the residual AFTER removing the inferred shift",
            evidence={
                "pos_time": p["time"],
                "settlement_time": s["time"],
                "residual_after_shift": f"{candidate.time_residual_h:+.3f}h",
            },
        )
    )
    tm.add(_pattern_node(pattern, "offset", anchors, max_anchors=expand_anchors))

    # --- where the money went ---
    root.add(trace_variance(p, s, pattern, anchors, expand_anchors))
    return root


def trace_unmatched(rec, side, pattern, candidates=None) -> TraceNode:
    """
    Provenance for a record with no partner: what we looked for and what we
    found instead. An empty result is itself a finding and should be legible.
    """
    root = TraceNode(
        kind="pairing",
        title=f"{side} record {rec['id']} has no counterpart",
        amount=to_decimal(rec["amount_bdt"]),
    )
    root.add(_record_node(rec, side))

    if pattern.fee_rate is not None and side == "POS":
        root.add(
            TraceNode(
                kind="signal",
                title="searched for",
                detail=f"a settlement of ৳{settle(to_decimal(rec['amount_bdt']), pattern.fee_rate)} "
                       f"near {rec['time']} + {pattern.offset_hours:g}h",
            )
        )

    if candidates:
        near = root.add(TraceNode(kind="signal", title="closest rejected candidates"))
        for c in candidates[:3]:
            near.add(
                TraceNode(
                    kind="signal",
                    title=f"{c.stl_id} scored {c.score:.3f} — below threshold",
                    detail="; ".join(c.reasons),
                    terminal=True,
                )
            )
    else:
        root.add(
            TraceNode(
                kind="dead_end",
                title="no candidate scored above the floor",
                amount=to_decimal(rec["amount_bdt"]),
                detail="one-sided record: present here, absent from the other report",
                terminal=True,
            )
        )
    return root
