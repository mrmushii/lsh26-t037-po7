import Decimal from "decimal.js";

// Mirror CPython's default decimal context so that quantisation and division
// round identically on both sides of the parity harness.
Decimal.set({ precision: 28, rounding: Decimal.ROUND_HALF_EVEN, toExpNeg: -28, toExpPos: 28 });

export const HALF_UP = Decimal.ROUND_HALF_UP;
export const HALF_EVEN = Decimal.ROUND_HALF_EVEN;

export const ZERO = new Decimal("0.00");
export const CENT = new Decimal("0.01");

/** Decimal(str(x)) — amounts arrive as strings and must never touch a float. */
export function toDecimal(x: string | number | Decimal): Decimal {
  return x instanceof Decimal ? x : new Decimal(String(x));
}

/** Python's `Decimal.quantize(Decimal('0.01'), ROUND_HALF_UP)`. */
export function q2up(d: Decimal): Decimal {
  return d.toDecimalPlaces(2, HALF_UP);
}

/** Python's `Decimal.quantize(Decimal('1'))` under the default HALF_EVEN context. */
export function q0(d: Decimal): Decimal {
  return d.toDecimalPlaces(0, HALF_EVEN);
}

/** Python's `round(x, n)` for floats: half-to-even at n decimal places. */
export function pyRound(x: number, n: number): number {
  return new Decimal(x).toDecimalPlaces(n, HALF_EVEN).toNumber();
}

/** Python's `f"{x:+.Nf}"` for a Decimal or float. */
export function fmtSigned(x: Decimal | number, n: number): string {
  const d = x instanceof Decimal ? x : new Decimal(x);
  const s = d.toFixed(n, HALF_EVEN);
  return d.isNegative() || s.startsWith("-") ? s : `+${s}`;
}

/** Thousands-separated money, always 2dp. */
export function fmtMoney(x: Decimal | number, n = 2): string {
  const d = x instanceof Decimal ? x : new Decimal(x);
  const s = d.toFixed(n, HALF_UP);
  const neg = s.startsWith("-");
  const [int, frac] = (neg ? s.slice(1) : s).split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "-" : ""}${grouped}${frac ? "." + frac : ""}`;
}

export { Decimal };
