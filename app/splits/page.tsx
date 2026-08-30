import Link from "next/link";
import { fmtMoney, toDecimal } from "@/lib/recon/decimal";
import { reconcile } from "@/lib/recon/engine";
import { feePct } from "@/lib/recon/patterns";
import { generateSplitCase } from "@/lib/recon/splitgen";
import { MAX_PARTS, findSplits } from "@/lib/recon/splits";

export const metadata = { title: "Split settlements — Reconcile" };

export default function SplitsPage() {
  const { kase, truth } = generateSplitCase();
  const result = reconcile(kase);
  const splits = findSplits(result.unmatched_pos, result.unmatched_stl, result.pattern);
  const posById = new Map(kase.pos.map((r) => [r.id, r]));

  const key = (stl: string, ids: string[]) => `${stl}:${[...ids].sort().join("+")}`;
  const planted = new Set(truth.map((t) => key(t.stl_id, t.pos_ids)));
  const recovered = splits.filter((s) => planted.has(key(s.stl_id, s.pos_ids)));
  const spurious = splits.length - recovered.length;

  return (
    <main className="mx-auto max-w-[1100px] px-4 py-6">
      <Link href="/reconcile/PUB-01" className="eyebrow text-accent hover:underline">
        ← Back to reconciliation
      </Link>

      <div className="mt-3 border-l-[3px] border-open bg-open-soft px-3 py-2">
        <p className="eyebrow text-open">Generated data</p>
        <p className="mt-1 max-w-[80ch] text-[13px] leading-snug text-ink">
          This page does not run on the supplied file. Bounded subset-sum at two and three parts
          over the residual orphans returns <strong>zero</strong> hits in all 25 real cases — there
          are no split settlements in that data. To exercise the search at all, the case below is
          synthesised: {truth.length} settlements each covering two or three sales, mixed into{" "}
          {kase.pos.length - truth.reduce((a, t) => a + t.pos_ids.length, 0)} ordinary ones.
        </p>
      </div>

      <section className="mt-4 grid gap-3 sm:grid-cols-3">
        <Stat label="Batches planted" value={String(truth.length)} />
        <Stat label="Recovered by the search" value={`${recovered.length} of ${truth.length}`} />
        <Stat label="False positives" value={String(spurious)} tone={spurious ? "open" : "settled"} />
      </section>

      <p className="mt-4 max-w-[80ch] text-[13px] leading-snug text-ink-2">
        The engine paired the {result.matched.length} ordinary sales on reference, amount and time
        as usual, and measured a fee of {feePct(result.pattern)!.toFixed(2)}% and a{" "}
        {result.pattern.offset_hours}h shift from them. The batched settlements carry the
        processor&rsquo;s own batch reference, so the reference signal is worth nothing here — the
        search runs on money and clock alone, over at most {MAX_PARTS} sales from the same day
        inside the settlement&rsquo;s window.
      </p>

      <table className="rows mt-4 text-[13px]">
        <thead className="eyebrow bg-sunk">
          <tr>
            <th>Settlement</th>
            <th>Covers</th>
            <th data-align="right">Gross combined</th>
            <th data-align="right">Expected net</th>
            <th data-align="right">Settled</th>
            <th data-align="right">Residual</th>
          </tr>
        </thead>
        {splits.map((s) => (
          <tbody key={s.stl_id} className="border-t border-rule-soft">
            <tr>
              <td data-label="Settlement" className="px-3 py-[6px] align-top">
                <span className="num font-semibold">{s.stl_id}</span>
              </td>
              <td data-label="Covers" className="px-3 py-[6px] align-top">
                {s.pos_ids.map((id) => (
                  <span key={id} className="num mr-2 whitespace-nowrap text-[12px] text-ink-2">
                    {id} ৳{fmtMoney(toDecimal(posById.get(id)!.amount_bdt))}
                  </span>
                ))}
              </td>
              <td data-label="Gross" className="num px-3 py-[6px] text-right align-top">
                ৳{fmtMoney(s.gross_total)}
              </td>
              <td data-label="Expected" className="num px-3 py-[6px] text-right align-top">
                ৳{fmtMoney(s.expected_net)}
              </td>
              <td data-label="Settled" className="num px-3 py-[6px] text-right align-top">
                ৳{fmtMoney(s.actual_net)}
              </td>
              <td
                data-label="Residual"
                className={`num px-3 py-[6px] text-right align-top ${
                  s.residual.isZero() ? "text-ink-3" : "font-semibold text-open"
                }`}
              >
                ৳{fmtMoney(s.residual)}
              </td>
            </tr>
          </tbody>
        ))}
      </table>
    </main>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "settled" | "open";
}) {
  return (
    <div className="border border-rule bg-surface px-3 py-2">
      <p className="eyebrow text-ink-3">{label}</p>
      <p
        className={`num text-[22px] font-semibold ${
          tone === "open" ? "text-open" : tone === "settled" ? "text-settled" : "text-ink"
        }`}
      >
        {value}
      </p>
    </div>
  );
}
