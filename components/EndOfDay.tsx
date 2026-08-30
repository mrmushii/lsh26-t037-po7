"use client";

import type { Decimal } from "@/lib/recon/decimal";
import type { EndOfDay } from "@/lib/recon/summary";
import { Money } from "./primitives";

/**
 * End of day.
 *
 * Leads with the number the accountant signs off on: what is still unexplained.
 * Money the fee accounts for is shown separately from money it does not, and a
 * residual of a few paisa is reported rather than absorbed — a tolerance band
 * that quietly swallows real money is the failure this tool exists to prevent.
 */
export function EndOfDayPanel({ eod, onClose }: { eod: EndOfDay; onClose: () => void }) {
  const clean = eod.total_unexplained.isZero();
  return (
    <div className="sticky top-[7.5rem] xl:top-[3.5rem] border border-rule bg-surface">
      <div className="flex items-baseline justify-between gap-2 border-b border-rule bg-ink px-3 py-2 text-white">
        <h2 className="text-[13px] font-semibold">End of day · {eod.case_id}</h2>
        <button type="button" onClick={onClose} className="eyebrow text-white/70 hover:text-white">
          Close
        </button>
      </div>

      <div className={`px-3 py-3 ${clean ? "bg-settled-soft" : "bg-open-soft"}`}>
        <p className={`eyebrow ${clean ? "text-settled" : "text-open"}`}>Still unexplained</p>
        <Money
          value={eod.total_unexplained}
          className={`block text-[30px] font-semibold leading-tight ${clean ? "text-settled" : "text-open"}`}
        />
        <p className="mt-1 text-[12px] leading-snug text-ink-2">
          {clean
            ? "Every taka of difference between the two reports is attributed."
            : "The difference between the two reports that no fee, shift or pairing accounts for."}
        </p>
      </div>

      <dl className="divide-y divide-rule-soft text-[13px]">
        <Section title="Matched">
          <Line label="Pairings" value={String(eod.matched_count)} />
          <MoneyLine label="POS gross" value={eod.matched_pos_total} />
          <MoneyLine label="Settled net" value={eod.matched_stl_total} />
          <MoneyLine label="Difference" value={eod.matched_delta} strong />
          <MoneyLine label="Explained by the measured fee" value={eod.fee_explained} good />
          <MoneyLine
            label="Not explained by the fee"
            value={eod.unexplained_in_matched}
            bad={!eod.unexplained_in_matched.isZero()}
            strong
          />
        </Section>

        <Section title="Still open">
          <Line label="Awaiting your decision" value={String(eod.pending_count)} />
          <MoneyLine label="Value at risk" value={eod.pending_value_at_risk} />
          <Line label="POS with no settlement" value={String(eod.unmatched_pos_count)} />
          <MoneyLine label="Value" value={eod.unmatched_pos_value} />
          <Line label="Settlement with no POS" value={String(eod.unmatched_stl_count)} />
          <MoneyLine label="Value" value={eod.unmatched_stl_value} />
        </Section>
      </dl>

      <p className="border-t border-rule-soft px-3 py-2 text-[11px] leading-snug text-ink-2">
        {eod.pattern}. No accuracy figure is shown: this data ships without an answer key, so
        precision and recall cannot be computed and any number here would be invented.
      </p>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="px-3 py-2">
      <p className="eyebrow mb-1 text-ink-3">{title}</p>
      <div className="space-y-[2px]">{children}</div>
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-[12px] text-ink-2">{label}</dt>
      <dd className="num text-[13px]">{value}</dd>
    </div>
  );
}

function MoneyLine({
  label,
  value,
  strong,
  good,
  bad,
}: {
  label: string;
  value: Decimal;
  strong?: boolean;
  good?: boolean;
  bad?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className={`text-[12px] ${strong ? "font-semibold text-ink" : "text-ink-2"}`}>{label}</dt>
      <dd>
        <Money
          value={value}
          className={`text-[13px] ${
            bad ? "font-semibold text-open" : good ? "text-settled" : strong ? "font-semibold" : "text-ink-2"
          }`}
        />
      </dd>
    </div>
  );
}
