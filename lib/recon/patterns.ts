/**
 * Per-case pattern inference.
 *
 * The fee rate and the time offset are constants within a business day but
 * vary across days (fees of 1.5/1.85/2.0/2.5/3.0 percent, offsets of 4-8
 * hours). Hardcoding either fails most cases, so we LEARN them from the subset
 * of pairs that link unambiguously on reference alone, then feed them back
 * into scoring so corrupted-reference pairs become recognisable.
 *
 * This is the same computation that powers the "spot a repeating pattern and
 * offer to apply it" banner, so the engine and the UI suggestion share one
 * code path and cannot disagree.
 */
import { CENT, Decimal, HALF_UP, pyRound, toDecimal } from "./decimal";
import { parseReference } from "./normalize";
import type { Anchor, Pattern, PosRecord, SettlementRecord } from "./types";

export function parseTime(t: string): Date {
  // Naive ISO timestamps; read them as wall-clock UTC so arithmetic is exact
  // and no host timezone or DST rule can shift a settlement across a boundary.
  return new Date(`${t}Z`);
}

export function hoursBetween(a: Date, b: Date): number {
  return (b.getTime() - a.getTime()) / 3_600_000;
}

/** Expected settled amount for a gross POS amount, rounded like the source. */
export function settle(amount: Decimal, feeRate: Decimal): Decimal {
  return amount.times(new Decimal(1).minus(feeRate)).toDecimalPlaces(2, HALF_UP);
}

export function emptyPattern(): Pattern {
  return {
    fee_rate: null,
    fee_support: 0,
    fee_coverage: 0,
    offset_hours: null,
    offset_support: 0,
    offset_coverage: 0,
    anchors: 0,
    fee_histogram: [],
    offset_histogram: [],
  };
}

export function feePct(p: Pattern): number | null {
  return p.fee_rate === null ? null : p.fee_rate.times(100).toNumber();
}

/** Strong enough to offer as a global correction. */
export function isConfidentPattern(p: Pattern): boolean {
  return p.anchors >= 12 && p.fee_coverage >= 0.6 && p.offset_coverage >= 0.6;
}

export function describePattern(p: Pattern): string {
  const bits: string[] = [];
  const pct = feePct(p);
  if (pct !== null) {
    bits.push(
      `a fee of ${pct.toFixed(2)}% on ${p.fee_support} of ${p.anchors} anchor pairs ` +
        `(${Math.round(p.fee_coverage * 100)}%)`,
    );
  }
  if (p.offset_hours !== null) {
    bits.push(
      `a time shift of ${p.offset_hours}h on ${p.offset_support} of ${p.anchors} ` +
        `anchor pairs (${Math.round(p.offset_coverage * 100)}%)`,
    );
  }
  return bits.length ? `Detected ${bits.join(" and ")}` : "No repeating pattern detected.";
}

/**
 * Pairs that link on exact structured reference with no contest on either
 * side. Assumed correct and used only to MEASURE the pattern — never to define
 * it circularly, which is why uncertain pairs are excluded.
 */
export function findAnchors(pos: PosRecord[], settlement: SettlementRecord[]): Anchor[] {
  const byPos = new Map<string, PosRecord[]>();
  const byStl = new Map<string, SettlementRecord[]>();
  for (const r of pos) push(byPos, parseReference(r.reference).exact, r);
  for (const r of settlement) push(byStl, parseReference(r.reference).exact, r);

  const anchors: Anchor[] = [];
  for (const [k, ps] of byPos) {
    const ss = byStl.get(k);
    if (ps.length === 1 && ss && ss.length === 1) anchors.push([ps[0], ss[0]]);
  }
  return anchors;
}

function push<T>(m: Map<string, T[]>, k: string, v: T): void {
  const cur = m.get(k);
  if (cur) cur.push(v);
  else m.set(k, [v]);
}

/**
 * Modal value with Python's Counter.most_common semantics: descending count,
 * ties broken by first appearance.
 */
function mostCommon<T>(values: T[], key: (v: T) => string): Array<[T, number]> {
  const seen = new Map<string, { value: T; n: number; order: number }>();
  values.forEach((v) => {
    const k = key(v);
    const e = seen.get(k);
    if (e) e.n++;
    else seen.set(k, { value: v, n: 1, order: seen.size });
  });
  return [...seen.values()]
    .sort((a, b) => b.n - a.n || a.order - b.order)
    .map((e) => [e.value, e.n] as [T, number]);
}

/** Learn fee rate and time offset from anchor pairs. */
export function inferPattern(pos: PosRecord[], settlement: SettlementRecord[]): Pattern {
  const anchors = findAnchors(pos, settlement);
  if (anchors.length === 0) return emptyPattern();

  const fees: Decimal[] = [];
  const offsets: number[] = [];
  for (const [p, s] of anchors) {
    const gross = toDecimal(p.amount_bdt);
    const net = toDecimal(s.amount_bdt);
    if (gross.gt(0)) {
      // Round to 2dp of a percent: absorbs the ±0.001 noise that comes from the
      // settled amount itself being rounded to paisa. This is not fee jitter.
      fees.push(gross.minus(net).div(gross).times(100).toDecimalPlaces(2, HALF_UP));
    }
    offsets.push(pyRound(hoursBetween(parseTime(p.time), parseTime(s.time)), 2));
  }

  const pat = emptyPattern();
  pat.anchors = anchors.length;

  if (fees.length) {
    const hist = mostCommon(fees, (d) => d.toFixed(2));
    pat.fee_histogram = hist.slice(0, 5).map(([v, n]) => [v.toNumber(), n]);
    const [top, support] = hist[0];
    pat.fee_rate = top.div(100);
    pat.fee_support = support;
    pat.fee_coverage = support / fees.length;
  }

  if (offsets.length) {
    const hist = mostCommon(offsets, (v) => String(v));
    pat.offset_histogram = hist.slice(0, 5) as Array<[number, number]>;
    const [top, support] = hist[0];
    pat.offset_hours = top;
    pat.offset_support = support;
    pat.offset_coverage = support / offsets.length;
  }

  return pat;
}

export { CENT, toDecimal };
