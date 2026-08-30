/**
 * Provenance tracing.
 *
 * Given any POS or settlement record, walk backwards through the chain of
 * evidence until every unit of currency is either explained or explicitly
 * declared unexplained, and every claim bottoms out in a raw input field.
 *
 * Node kinds
 *   record      the record itself, as it arrived
 *   pairing     the engine's decision to associate two records
 *   signal      one scored signal (reference / amount / time)
 *   pattern     the case-level fee or offset, learned not assumed
 *   anchor      an individual pair that voted for the pattern
 *   variance    a decomposed slice of the amount difference
 *   decision    a human accept / reject / manual pair
 *   root        raw input; nothing further to explain
 *   dead_end    genuinely unexplained; needs a human
 *
 * The design rule: a node may only cite evidence that is either raw input or a
 * node strictly deeper in the tree. That makes circular justification
 * structurally impossible — an audit trail that can justify itself in a loop is
 * worse than no audit trail.
 */
import { Decimal, ZERO, fmtMoney, fmtSigned, toDecimal } from "./decimal";
import { digitDistance, parseReference } from "./normalize";
import { feePct, settle } from "./patterns";
import type {
  Anchor,
  Candidate,
  Pattern,
  PosRecord,
  SettlementRecord,
  TraceNode,
  Verdict,
} from "./types";

function node(n: Partial<TraceNode> & Pick<TraceNode, "kind" | "title">): TraceNode {
  return { children: [], ...n };
}

/** Depth-first walk, matching `TraceNode.walk()` in the reference. */
export function* walk(n: TraceNode, depth = 0): Generator<[number, TraceNode]> {
  yield [depth, n];
  for (const c of n.children) yield* walk(c, depth + 1);
}

/** Every terminal node — the bottom of every branch. */
export function roots(n: TraceNode): TraceNode[] {
  return [...walk(n)].filter(([, x]) => x.children.length === 0).map(([, x]) => x);
}

export function unexplainedTotal(n: TraceNode): Decimal {
  let sum = ZERO;
  for (const [, x] of walk(n)) if (x.kind === "dead_end") sum = sum.plus(x.amount ?? ZERO);
  return sum;
}

export function renderTrace(n: TraceNode): string {
  const lines: string[] = [];
  for (const [depth, x] of walk(n)) {
    const pad = "  ".repeat(depth);
    const marker = x.kind === "root" ? "[ROOT]" : x.kind === "dead_end" ? "[UNEXPLAINED]" : "";
    const amt = x.amount != null ? `  ৳${fmtMoney(x.amount)}` : "";
    lines.push(`${pad}${x.title}${amt} ${marker}`.trimEnd());
    if (x.detail) lines.push(`${pad}   ${x.detail}`);
    for (const [k, v] of Object.entries(x.evidence ?? {})) lines.push(`${pad}   · ${k}: ${v}`);
  }
  return lines.join("\n");
}

/** A raw record. Always a ROOT — it is what the source system sent. */
function recordNode(rec: PosRecord, side: string): TraceNode {
  return node({
    kind: "root",
    title: `${side} record ${rec.id}`,
    detail: "as received from the source system; not derived from anything",
    amount: toDecimal(rec.amount_bdt),
    evidence: { reference: rec.reference, amount_bdt: rec.amount_bdt, time: rec.time },
    terminal: true,
  });
}

/**
 * The learned fee or offset, with the anchor pairs that voted for it.
 *
 * This is the step most audit tools skip. The fee is not a configured constant
 * someone typed in — it was measured, and the accountant can see exactly which
 * invoices produced the measurement.
 *
 * maxAnchors = 0 leaves this node unexpanded. The UI does that by default and
 * fetches children on click: the same pattern is cited by three branches, so
 * eager expansion shows the accountant the same evidence three times.
 */
export function patternNode(
  pattern: Pattern,
  kind: "fee" | "offset",
  anchors: Anchor[] = [],
  maxAnchors = 3,
): TraceNode {
  const n =
    kind === "fee"
      ? node({
          kind: "pattern",
          title: `Inferred fee of ${feePct(pattern)!.toFixed(2)}%`,
          detail: "learned from this day's own data, not configured",
          evidence: {
            agreement: `${pattern.fee_support} of ${pattern.anchors} anchor pairs (${Math.round(
              pattern.fee_coverage * 100,
            )}%)`,
            runners_up: histText(pattern.fee_histogram.slice(1, 4), "%"),
          },
        })
      : node({
          kind: "pattern",
          title: `Inferred time shift of ${pattern.offset_hours}h`,
          detail: "learned from this day's own data, not configured",
          evidence: {
            agreement: `${pattern.offset_support} of ${pattern.anchors} anchor pairs (${Math.round(
              pattern.offset_coverage * 100,
            )}%)`,
            runners_up: histText(pattern.offset_histogram.slice(1, 4), "h"),
          },
        });

  if (maxAnchors === 0) {
    n.evidence!.expand = `${anchors.length} anchor pairs — click to expand`;
    n.terminal = true;
    n.expandable = { pattern: kind, anchors: anchors.length };
    return n;
  }

  for (const [p, s] of anchors.slice(0, maxAnchors)) {
    const a = node({
      kind: "anchor",
      title: `anchor ${p.id} ↔ ${s.id}`,
      detail: "linked on exact reference, uncontested on both sides",
    });
    a.children.push(recordNode(p, "POS"), recordNode(s, "Settlement"));
    n.children.push(a);
  }
  if (anchors.length > maxAnchors) {
    n.children.push(
      node({
        kind: "anchor",
        title: `… and ${anchors.length - maxAnchors} further anchor pairs`,
        terminal: true,
      }),
    );
  }
  return n;
}

function histText(hist: Array<[number, number]>, unit: string): string {
  if (!hist.length) return "none";
  return hist.map(([v, n]) => `${v}${unit} ×${n}`).join(", ");
}

/**
 * Decompose the gross-to-net difference into named, attributable slices.
 *
 * Guarantee: the slices sum exactly to the observed difference. Whatever the
 * fee does not explain is reported as a dead end rather than absorbed into a
 * tolerance — a rounding bucket that quietly swallows real money is exactly the
 * failure this tool exists to prevent.
 */
export function traceVariance(
  posRec: PosRecord,
  stlRec: SettlementRecord,
  pattern: Pattern,
  anchors: Anchor[] = [],
  expandAnchors = 3,
): TraceNode {
  const gross = toDecimal(posRec.amount_bdt);
  const net = toDecimal(stlRec.amount_bdt);
  const observed = gross.minus(net);

  const root = node({
    kind: "variance",
    title: `Total difference ${posRec.id} → ${stlRec.id}`,
    detail: "decomposed below; slices sum to this figure exactly",
    amount: observed,
  });

  let feePart = ZERO;
  let residual = observed;
  if (pattern.fee_rate !== null) {
    const expectedNet = settle(gross, pattern.fee_rate);
    feePart = gross.minus(expectedNet);
    residual = expectedNet.minus(net);
  }

  if (!feePart.isZero()) {
    const n = node({
      kind: "variance",
      title: "explained by processor fee",
      amount: feePart,
      evidence: { calculation: `৳${fmtMoney(gross)} × ${feePct(pattern)!.toFixed(2)}%` },
    });
    n.children.push(patternNode(pattern, "fee", anchors, expandAnchors));
    root.children.push(n);
  }

  if (residual.isZero()) {
    root.children.push(
      node({ kind: "root", title: "no residual — fully explained", amount: ZERO, terminal: true }),
    );
  } else if (residual.abs().lte("0.02")) {
    root.children.push(
      node({
        kind: "root",
        title: "rounding to the nearest paisa",
        amount: residual,
        detail: "settled amount is rounded half-up at 2dp",
        terminal: true,
      }),
    );
  } else {
    root.children.push(
      node({
        kind: "dead_end",
        title: "UNEXPLAINED residual",
        amount: residual,
        detail: "the inferred fee does not account for this; needs a human",
        evidence: {
          expected_net:
            pattern.fee_rate !== null ? `৳${fmtMoney(settle(gross, pattern.fee_rate))}` : "n/a",
          actual_net: `৳${fmtMoney(net)}`,
          implied_rate: gross.isZero()
            ? "n/a"
            : `${gross.minus(net).div(gross).times(100).toFixed(3)}%`,
        },
        terminal: true,
      }),
    );
  }
  return root;
}

const REF_DETAIL: Record<number, string> = {
  0: "structurally identical",
  1: "one digit differs — likely a transcription error",
  2: "two digits differ",
};

/**
 * Full provenance for one pairing: why these two, and where the money went.
 *
 * expandAnchors controls how many supporting anchor pairs are inlined under
 * each pattern citation. Default 0 (collapsed) for UI use; pass 2-3 when
 * rendering a static audit export.
 */
export function tracePair(
  candidate: Candidate,
  posById: Map<string, PosRecord>,
  stlById: Map<string, SettlementRecord>,
  pattern: Pattern,
  anchors: Anchor[] = [],
  decision: Verdict | null = null,
  expandAnchors = 0,
): TraceNode {
  const p = posById.get(candidate.pos_id)!;
  const s = stlById.get(candidate.stl_id)!;

  const root = node({
    kind: "pairing",
    title: `Pairing ${p.id} ↔ ${s.id}  (score ${candidate.score.toFixed(3)})`,
    detail: candidate.reasons.join("; "),
  });

  if (decision) {
    root.children.push(
      node({
        kind: "decision",
        title: `human decision: ${decision}`,
        detail: "overrides the engine's banding",
        terminal: true,
      }),
    );
  }

  // --- why we believe these two records correspond ---
  const why = node({ kind: "signal", title: "Why these two records" });
  root.children.push(why);

  const prk = parseReference(p.reference);
  const srk = parseReference(s.reference);
  const dd = digitDistance(prk, srk);
  const ref = node({
    kind: "signal",
    title: `reference signal ${candidate.signals.reference.toFixed(2)}`,
    detail: (dd !== null && REF_DETAIL[dd]) || "no correspondence",
    evidence: {
      pos_raw: p.reference,
      settlement_raw: s.reference,
      pos_parsed: `year=${prk.year} seq=${prk.seq} style=${prk.style}`,
      settlement_parsed: `year=${srk.year} seq=${srk.seq} style=${srk.style}`,
      digits_differing: dd,
    },
  });
  ref.children.push(recordNode(p, "POS"), recordNode(s, "Settlement"));
  why.children.push(ref);

  const amt = node({
    kind: "signal",
    title: `amount signal ${candidate.signals.amount.toFixed(2)}`,
    detail: "scored on the residual AFTER removing the inferred fee",
    evidence: { residual_after_fee: fmtSigned(candidate.fee_residual, 2) },
  });
  if (pattern.fee_rate !== null) {
    amt.children.push(patternNode(pattern, "fee", anchors, expandAnchors));
  }
  why.children.push(amt);

  const tm = node({
    kind: "signal",
    title: `time signal ${candidate.signals.time.toFixed(2)}`,
    detail: "scored on the residual AFTER removing the inferred shift",
    evidence: {
      pos_time: p.time,
      settlement_time: s.time,
      residual_after_shift: `${fmtSigned(candidate.time_residual_h, 3)}h`,
    },
  });
  if (pattern.offset_hours !== null) {
    tm.children.push(patternNode(pattern, "offset", anchors, expandAnchors));
  }
  why.children.push(tm);

  // --- where the money went ---
  root.children.push(traceVariance(p, s, pattern, anchors, expandAnchors));
  return root;
}

/**
 * Provenance for a record with no partner: what we looked for and what we found
 * instead. An empty result is itself a finding and should be legible.
 */
export function traceUnmatched(
  rec: PosRecord,
  side: "POS" | "Settlement",
  pattern: Pattern,
  candidates: Candidate[] = [],
): TraceNode {
  const root = node({
    kind: "pairing",
    title: `${side} record ${rec.id} has no counterpart`,
    amount: toDecimal(rec.amount_bdt),
  });
  root.children.push(recordNode(rec, side));

  if (pattern.fee_rate !== null && side === "POS") {
    root.children.push(
      node({
        kind: "signal",
        title: "searched for",
        detail:
          `a settlement of ৳${fmtMoney(settle(toDecimal(rec.amount_bdt), pattern.fee_rate))} ` +
          `near ${rec.time} + ${pattern.offset_hours}h`,
        terminal: true,
      }),
    );
  }

  if (candidates.length) {
    const near = node({ kind: "signal", title: "closest rejected candidates" });
    for (const c of candidates.slice(0, 3)) {
      near.children.push(
        node({
          kind: "signal",
          title: `${c.stl_id} scored ${c.score.toFixed(3)} — below threshold`,
          detail: c.reasons.join("; "),
          terminal: true,
        }),
      );
    }
    root.children.push(near);
  } else {
    root.children.push(
      node({
        kind: "dead_end",
        title: "no candidate scored above the floor",
        amount: toDecimal(rec.amount_bdt),
        detail: "one-sided record: present here, absent from the other report",
        terminal: true,
      }),
    );
  }
  return root;
}
