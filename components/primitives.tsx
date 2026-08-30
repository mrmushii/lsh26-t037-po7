import type { Decimal } from "@/lib/recon/decimal";
import { fmtMoney } from "@/lib/recon/decimal";
import { parseReference } from "@/lib/recon/normalize";

/** Money is always mono, tabular, right-aligned, 2dp. Never proportional. */
export function Money({
  value,
  className = "",
  sign = false,
}: {
  value: Decimal;
  className?: string;
  sign?: boolean;
}) {
  const neg = value.isNegative();
  const body = fmtMoney(value.abs());
  return (
    <span className={`num tabular-nums ${className}`}>
      {neg ? "−" : sign ? "+" : ""}৳{body}
    </span>
  );
}

export type Band = "settled" | "review" | "open";

export const bandRail: Record<Band, string> = {
  settled: "bg-settled",
  review: "bg-review",
  open: "bg-open",
};

export const bandText: Record<Band, string> = {
  settled: "text-settled",
  review: "text-review",
  open: "text-open",
};

export const bandSoft: Record<Band, string> = {
  settled: "bg-settled-soft",
  review: "bg-review-soft",
  open: "bg-open-soft",
};

/**
 * The signature element: three stacked tracks for the three signals that must
 * agree. A pair carried by one field alone is visibly lopsided, which is the
 * whole premise of the rule made legible at a glance.
 */
export function SignalBar({
  signals,
  size = "sm",
}: {
  signals: { reference: number; amount: number; time: number };
  size?: "sm" | "lg";
}) {
  const rows: Array<[string, string, number]> = [
    ["R", "reference", signals.reference],
    ["A", "amount", signals.amount],
    ["T", "time", signals.time],
  ];
  const w = size === "lg" ? "w-16" : "w-9";
  return (
    <span
      className="inline-flex flex-col gap-[2px] align-middle"
      role="img"
      aria-label={rows.map(([, n, v]) => `${n} ${Math.round(v * 100)}%`).join(", ")}
    >
      {rows.map(([k, , v]) => (
        <span key={k} className="flex items-center gap-1">
          <span className="num text-[9px] leading-none text-ink-3 w-2">{k}</span>
          <span className={`${w} h-[3px] bg-rule-soft overflow-hidden`}>
            <span
              className={`block h-full ${v >= 0.99 ? "bg-settled" : v >= 0.5 ? "bg-review" : "bg-open"}`}
              style={{ width: `${Math.max(v * 100, v > 0 ? 4 : 0)}%` }}
            />
          </span>
        </span>
      ))}
    </span>
  );
}

export function Ref({ value }: { value: string }) {
  return <span className="num text-[12px] text-ink-2">{value}</span>;
}

/**
 * Highlights the digits of the invoice sequence that differ between two
 * references, so a transcription error is visible rather than merely asserted.
 *
 * Diffing the raw strings would be wrong: the suffixed style writes the
 * sequence before the year, so a character-wise comparison of the raw text
 * marks almost every digit. We locate each reference's sequence run and compare
 * only that.
 */
export function RefDiff({ value, against }: { value: string; against: string }) {
  const mine = parseReference(value);
  const other = parseReference(against);
  if (!mine.parsed || !other.parsed) return <Ref value={value} />;

  // The sequence as it is actually written in this reference.
  const run = [...value.matchAll(/\d+/g)].find((m) => Number(m[0]) === mine.seq);
  if (!run || run.index === undefined) return <Ref value={value} />;
  const theirs = other.seqStr.padStart(run[0].length, "0").slice(-run[0].length);
  const start = run.index;

  return (
    <span className="num text-[12px] text-ink-2">
      {value.slice(0, start)}
      {[...run[0]].map((ch, i) => (
        <span
          key={i}
          className={ch !== theirs[i] ? "bg-open text-white px-[1px] font-semibold" : undefined}
        >
          {ch}
        </span>
      ))}
      {value.slice(start + run[0].length)}
    </span>
  );
}

export function timeOf(iso: string) {
  return iso.replace("T", " ").slice(0, 16);
}

/** One signal explanation line with a status glyph: ✓ strong, ⚠ partial, ✗ weak. */
export function SignalLine({ value, reason }: { value: number; reason?: string }) {
  const glyph = value >= 0.99 ? "✓" : value >= 0.5 ? "⚠" : "✗";
  const color = value >= 0.99 ? "text-settled" : value >= 0.5 ? "text-review" : "text-open";
  const text = reason ? reason.replace(/^./, (ch) => ch.toUpperCase()) : "";
  return (
    <div className="flex items-start gap-2 text-[13px] leading-snug">
      <span className={`${color} font-semibold shrink-0 w-4 text-center`} aria-hidden>
        {glyph}
      </span>
      <span className="text-ink-2">{text}</span>
    </div>
  );
}
