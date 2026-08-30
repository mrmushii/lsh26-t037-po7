"""Dump per-case engine results to JSON: the parity oracle for the TS port."""
import json, sys, os
from decimal import Decimal
from engine import reconcile

DATA = os.path.join(os.path.dirname(__file__), "..", "data", "P07_reconciliation_public.json")
OUT = os.path.join(os.path.dirname(__file__), "..", "fixtures", "parity.json")


def dec(x):
    return str(x)


def cand(c):
    return {
        "pos_id": c.pos_id,
        "stl_id": c.stl_id,
        "score": c.score,
        "signals": {
            "reference": round(c.signals.reference, 6),
            "amount": round(c.signals.amount, 6),
            "time": round(c.signals.time, 6),
        },
        "fee_residual": dec(c.fee_residual),
        "time_residual_h": c.time_residual_h,
        "ref_digit_distance": c.ref_digit_distance,
        "reasons": c.reasons,
    }


def main():
    d = json.load(open(DATA))
    out = {"cases": []}
    tm = tr = tup = tus = 0
    for case in d["cases"]:
        r = reconcile(case)
        p = r["pattern"]
        out["cases"].append({
            "case_id": r["case_id"],
            "pattern": {
                "fee_rate": dec(p.fee_rate) if p.fee_rate is not None else None,
                "fee_pct": p.fee_pct,
                "fee_support": p.fee_support,
                "fee_coverage": round(p.fee_coverage, 9),
                "offset_hours": p.offset_hours,
                "offset_support": p.offset_support,
                "offset_coverage": round(p.offset_coverage, 9),
                "anchors": p.anchors,
                "fee_histogram": [[float(v), n] for v, n in p.fee_histogram],
                "offset_histogram": [[float(v), n] for v, n in p.offset_histogram],
                "confident": p.confident,
            },
            "matched": [cand(c) for c in r["matched"]],
            "review": [cand(c) for c in r["review"]],
            "unmatched_pos": [x["id"] for x in r["unmatched_pos"]],
            "unmatched_stl": [x["id"] for x in r["unmatched_stl"]],
        })
        tm += len(r["matched"]); tr += len(r["review"])
        tup += len(r["unmatched_pos"]); tus += len(r["unmatched_stl"])
    out["totals"] = {"matched": tm, "review": tr, "unmatched_pos": tup, "unmatched_stl": tus}
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    json.dump(out, open(OUT, "w"), indent=1)
    print(out["totals"])


main()
