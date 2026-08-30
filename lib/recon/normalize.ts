/**
 * Reference normalisation for POS <-> settlement reconciliation.
 *
 * The settlement side rewrites POS references in one of three styles per case.
 * Crucially the `suffixed` style REVERSES field order (sequence before year),
 * so naive punctuation-stripping silently fails on those cases.
 *
 * We parse every reference into a structured RefKey (year, sequence) so that
 * comparison is semantic rather than textual, and expose blocking keys that
 * tolerate the single-digit corruption present in the data.
 */
import type { RefStyle } from "./types";

// Ordered most-specific first. "ys" = (year, seq); "sy" = (seq, year).
const PATTERNS: Array<[RegExp, RefStyle, "ys" | "sy"]> = [
  [/^INV[-_](\d{4})[-_](\d+)$/i, "pos_canonical", "ys"],
  [/^(\d+)\s*\/\s*(\d{4})\s*\/\s*INV$/i, "suffixed", "sy"],
  [/^INV(\d{4})(\d+)$/i, "concat_prefixed", "ys"],
  [/^(\d{4})(\d{6})$/, "digits", "ys"],
];

// Plausible invoice years. Guards the bare-digits branch from splitting a
// 10-digit string in the wrong place if the generator ever changes width.
const YEAR_LO = 2000;
const YEAR_HI = 2099;

export class RefKey {
  constructor(
    readonly year: number | null,
    readonly seq: number | null,
    readonly style: RefStyle,
    readonly raw: string,
  ) {}

  get parsed(): boolean {
    return this.year !== null && this.seq !== null;
  }

  /** Canonical key. Equal across styles for an uncorrupted pair. */
  get exact(): string {
    if (!this.parsed) return `RAW:${this.raw.trim().toLowerCase()}`;
    return `${this.year}-${this.seq}`;
  }

  /** Sequence as digits, zero-padded to 6 (the generator's native width). */
  get seqStr(): string {
    return this.seq === null ? "" : String(this.seq).padStart(6, "0");
  }

  /**
   * Cheap candidate-generation keys. Two references that differ by a single
   * digit substitution always share at least one of these, because masking
   * each position in turn is guaranteed to mask the corrupt digit.
   */
  blockingKeys(): string[] {
    if (!this.parsed) return [this.exact];
    const s = this.seqStr;
    const keys = [`E:${this.year}-${this.seq}`];
    for (let i = 0; i < s.length; i++) {
      keys.push(`M${i}:${this.year}-${s.slice(0, i)}_${s.slice(i + 1)}`);
    }
    return keys;
  }
}

const cache = new Map<string, RefKey>();

export function parseReference(ref: string): RefKey {
  const hit = cache.get(ref);
  if (hit) return hit;
  const key = parseUncached(ref);
  cache.set(ref, key);
  return key;
}

function parseUncached(ref: string): RefKey {
  const s = (ref ?? "").trim();
  for (const [pattern, style, order] of PATTERNS) {
    const m = pattern.exec(s);
    if (!m) continue;
    const [a, b] = [m[1], m[2]];
    const [yearS, seqS] = order === "ys" ? [a, b] : [b, a];
    const year = Number(yearS);
    const seq = Number(seqS);
    if (!Number.isInteger(year) || !Number.isInteger(seq)) continue;
    if (year < YEAR_LO || year > YEAR_HI) continue;
    return new RefKey(year, seq, style, s);
  }

  // Last resort: pull a 4-digit year-looking run plus the remaining digits.
  const digits = s.replace(/\D/g, "");
  if (digits.length >= 8) {
    const year = Number(digits.slice(0, 4));
    if (year >= YEAR_LO && year <= YEAR_HI) {
      return new RefKey(year, Number(digits.slice(4)), "salvaged", s);
    }
  }
  return new RefKey(null, null, "unparsed", s);
}

/**
 * Number of differing digit positions between two sequences of equal width,
 * null if not comparable, 99 for differing widths so callers read it as 'far'.
 */
export function digitDistance(a: RefKey, b: RefKey): number | null {
  if (!(a.parsed && b.parsed)) return null;
  if (a.year !== b.year) return null;
  const x = a.seqStr;
  const y = b.seqStr;
  if (x.length !== y.length) return 99;
  let d = 0;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) d++;
  return d;
}

const REF_SCORE: Record<number, number> = { 0: 1.0, 1: 0.62, 2: 0.22 };

/**
 * Reference signal in [0, 1]. A single corrupted digit still carries real
 * evidence, so it scores well above zero rather than being discarded — that is
 * what lets amount and time confirm a true match damaged in transit.
 */
export function referenceSimilarity(a: RefKey, b: RefKey): number {
  if (!(a.parsed && b.parsed)) return a.exact === b.exact ? 1.0 : 0.0;
  if (a.year !== b.year) return 0.0;
  const d = digitDistance(a, b);
  if (d === null || d >= 99) return 0.0;
  return REF_SCORE[d] ?? 0.0;
}

/** Modal style across a list of raw reference strings. */
export function detectStyle(references: string[]): RefStyle | "unknown" {
  const counts = new Map<RefStyle, number>();
  for (const r of references) {
    const s = parseReference(r).style;
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  let best: RefStyle | "unknown" = "unknown";
  let bestN = -1;
  for (const [k, n] of counts) if (n > bestN) [best, bestN] = [k, n];
  return best;
}
