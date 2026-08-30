"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useReducer, useRef, useState } from "react";
import { ZERO, fmtMoney, toDecimal } from "@/lib/recon/decimal";
import { reconcile } from "@/lib/recon/engine";
import { feePct, findAnchors } from "@/lib/recon/patterns";
import { tracePair, traceUnmatched } from "@/lib/recon/provenance";
import { suggestByPattern } from "@/lib/recon/suggest";
import {
  buildState,
  endOfDay,
  panels as derivePanels,
  pending,
  resolvedPairs,
  unmatched as deriveUnmatched,
} from "@/lib/recon/summary";
import type { Case, Candidate, TraceNode } from "@/lib/recon/types";
import { EndOfDayPanel } from "./EndOfDay";
import { MatchedRow, ReviewCard, UnmatchedRow, type ReviewGroupId } from "./Rows";
import { TraceRoot } from "./TraceTree";
import { decisionReducer, emptyLog } from "./reducer";
import { Money } from "./primitives";

type TabId = "matched" | "review" | "unmatched";

export function Workbench({
  kase,
  caseIds,
}: {
  kase: Case;
  caseIds: Array<{ case_id: string; today: string }>;
}) {
  // Candidate generation and pattern inference are functions of the CASE, not of
  // the decision log. Memoising on case_id is a correctness requirement: if this
  // re-ran on every accept it would rebuild the list the accountant is editing.
  const result = useMemo(() => reconcile(kase), [kase.case_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const anchors = useMemo(() => findAnchors(kase.pos, kase.settlement), [kase.case_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const base = useMemo(() => buildState(kase, result, {}), [kase.case_id, result]); // eslint-disable-line react-hooks/exhaustive-deps

  const [log, dispatch] = useReducer(decisionReducer, emptyLog);
  const [tab, setTab] = useState<TabId>("review");
  const [drawer, setDrawer] = useState<{ title: string; node: TraceNode } | null>(null);
  const [showEod, setShowEod] = useState(false);
  const [pickPos, setPickPos] = useState<string | null>(null);
  const [pickStl, setPickStl] = useState<string | null>(null);
  const asideRef = useRef<HTMLElement>(null);

  // Below the two-column breakpoint the evidence panel sits under the table, so
  // opening a trace has to bring it into view or the click looks like a no-op.
  const revealAside = useCallback(() => {
    if (window.matchMedia("(min-width: 1280px)").matches) return;
    asideRef.current?.scrollIntoView({
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      block: "start",
    });
  }, []);

  // Everything below is DERIVED on every render. No total is stored anywhere.
  const st = { ...base, decisions: log.decisions };
  const p = derivePanels(st);
  const pairs = resolvedPairs(st);
  const review = pending(st);
  const open = deriveUnmatched(st);
  const eod = endOfDay(st);
  // Derived like everything else: a handful of unmatched rows on each side.
  const suggestions = suggestByPattern(open.pos, open.stl, st.pattern);

  function openTrace(c: Candidate, decision: "accepted" | "manual" | null = null) {
    setShowEod(false);
    setDrawer({
      title: `${c.pos_id} ↔ ${c.stl_id}`,
      node: tracePair(c, st.pos_by_id, st.stl_by_id, st.pattern, anchors, decision, 0),
    });
    revealAside();
  }

  function openUnmatchedTrace(id: string, side: "POS" | "Settlement") {
    const rec = (side === "POS" ? st.pos_by_id : st.stl_by_id).get(id)!;
    setShowEod(false);
    setDrawer({
      title: `${id} — no counterpart`,
      node: traceUnmatched(
        rec,
        side,
        st.pattern,
        side === "POS" ? (st.candidates.get(id) ?? []) : [],
      ),
    });
    revealAside();
  }

  const tabs: Array<{
    id: TabId;
    band: "settled" | "review" | "open";
    label: string;
    count: number;
    figures: React.ReactNode;
  }> = [
    {
      id: "matched",
      band: "settled",
      label: "Matched",
      count: p.matched.count,
      figures: (
        <>
          <Figure label="POS gross" value={p.matched.pos_total} />
          <Figure label="Settled net" value={p.matched.stl_total} />
          <Figure label="Delta" value={p.matched.delta} emphasis />
        </>
      ),
    },
    {
      id: "review",
      band: "review",
      label: "Needs review",
      count: p.review.count,
      figures: (
        <>
          <Figure label="POS gross" value={p.review.pos_total} />
          <Figure label="Settled net" value={p.review.stl_total} />
          <Figure label="Delta" value={p.review.delta} emphasis />
        </>
      ),
    },
    {
      id: "unmatched",
      band: "open",
      label: "Unmatched",
      count: p.unmatchedPos.count + p.unmatchedStl.count,
      figures: (
        <>
          <Figure label={`${p.unmatchedPos.count} POS`} value={p.unmatchedPos.pos_total} />
          <Figure
            label={`${p.unmatchedStl.count} settlement`}
            value={p.unmatchedStl.stl_total}
          />
          <Figure label="Difference" value={p.unmatchedPos.pos_total.minus(p.unmatchedStl.stl_total)} emphasis />
        </>
      ),
    },
  ];

  return (
    <div className="min-h-screen">
      <Header
        kase={kase}
        caseIds={caseIds}
        decided={Object.keys(log.decisions).length}
        canUndo={log.history.length > 0}
        onUndo={() => dispatch({ type: "undo" })}
        onReset={() => dispatch({ type: "reset" })}
        onEod={() => {
          setDrawer(null);
          setShowEod((v) => !v);
          revealAside();
        }}
        eodOpen={showEod}
        unexplained={eod.total_unexplained}
      />

      <div className="mx-auto max-w-[1600px] px-3 pb-24 lg:px-5">
        <PatternBanner
          pattern={st.pattern}
          suggestions={suggestions.length}
          onReview={() => setTab("unmatched")}
        />

        {/*
          Three panels, each with a count and a total, recalculated on every
          render. Below 640px they collapse to a segmented control with the
          active panel's figures pinned under the header — the accountant works
          one panel at a time, and the instant-recalculation behaviour has to
          stay visible without scrolling.
        */}
        <div className="sticky top-11 z-10 -mx-3 bg-paper px-3 pb-2 sm:static sm:mx-0 sm:px-0 sm:pb-0">
          <div
            role="tablist"
            aria-label="Reconciliation panels"
            className="flex gap-px border border-ink sm:hidden"
          >
            {tabs.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={`flex-1 px-2 py-[6px] text-center ${
                  tab === t.id ? "bg-ink text-white" : "bg-surface text-ink-2"
                }`}
              >
                <span className="eyebrow block text-[9px] leading-tight">{t.label}</span>
                <span className="num text-[15px] font-semibold leading-none">{t.count}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 border border-t-0 border-rule bg-surface px-2 py-[6px] sm:hidden">
            {tabs.find((t) => t.id === tab)!.figures}
          </div>

          <div
            role="tablist"
            aria-label="Reconciliation panels"
            className="hidden grid-cols-3 gap-2 sm:grid"
          >
            {tabs.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={`group relative overflow-hidden border bg-surface px-3 py-2 text-left transition-colors ${
                  tab === t.id ? "border-ink" : "border-rule hover:border-ink-3"
                }`}
              >
                <span
                  aria-hidden
                  className={`absolute inset-y-0 left-0 w-[3px] ${
                    t.band === "settled"
                      ? "bg-settled"
                      : t.band === "review"
                        ? "bg-review"
                        : "bg-open"
                  }`}
                />
                <span className="flex items-baseline justify-between gap-2 pl-2">
                  <span
                    className={`eyebrow ${
                      t.band === "settled"
                        ? "text-settled"
                        : t.band === "review"
                          ? "text-review"
                          : "text-open"
                    }`}
                  >
                    {t.label}
                  </span>
                  <span className="num text-[22px] font-semibold leading-none">{t.count}</span>
                </span>
                <span className="mt-1 flex flex-wrap gap-x-4 gap-y-[2px] pl-2">{t.figures}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3 grid gap-3 xl:grid-cols-[minmax(0,1fr)_400px]">
          <section className="min-w-0 border border-rule bg-surface">
            {tab === "matched" && (
              <MatchedPanel
                st={st}
                pairs={pairs}
                onTrace={openTrace}
              />
            )}
            {tab === "review" && (
              <GroupedReviewPanel
                st={st}
                review={review}
                onAccept={(c) => dispatch({ type: "accept", pos: c.pos_id, stl: c.stl_id })}
                onReject={(c) => dispatch({ type: "reject", pos: c.pos_id })}
                onTrace={openTrace}
              />
            )}
            {tab === "unmatched" && (
              <UnmatchedPanel
                pos={open.pos}
                stl={open.stl}
                suggestions={suggestions}
                pickPos={pickPos}
                pickStl={pickStl}
                setPickPos={setPickPos}
                setPickStl={setPickStl}
                onPair={(a, b) => {
                  dispatch({ type: "manual", st, pos: a, stl: b });
                  setPickPos(null);
                  setPickStl(null);
                  setTab("matched");
                }}
                onTrace={openUnmatchedTrace}
              />
            )}
          </section>

          <aside ref={asideRef} className="min-w-0 scroll-mt-[7.5rem]">
            {showEod ? (
              <EndOfDayPanel eod={eod} onClose={() => setShowEod(false)} />
            ) : drawer ? (
              <div className="sticky top-[7.5rem] xl:top-[3.5rem] border border-rule bg-surface">
                <div className="flex items-baseline justify-between gap-2 border-b border-rule bg-ink px-3 py-2 text-white">
                  <h2 className="num text-[13px] font-semibold">{drawer.title}</h2>
                  <button
                    type="button"
                    onClick={() => setDrawer(null)}
                    className="eyebrow text-white/70 hover:text-white"
                  >
                    Close
                  </button>
                </div>
                <p className="border-b border-rule-soft px-3 py-[6px] text-[11px] leading-snug text-ink-2">
                  Every claim below bottoms out in a raw record or an honest dead end. Expand a
                  measured value to see the invoices that produced it.
                </p>
                <div className="max-h-[70vh] overflow-auto px-2 py-2">
                  <TraceRoot node={drawer.node} pattern={st.pattern} anchors={anchors} />
                </div>
              </div>
            ) : (
              <div className="sticky top-[7.5rem] xl:top-[3.5rem] border border-dashed border-rule bg-sunk px-3 py-4">
                <p className="eyebrow text-ink-3">Evidence</p>
                <p className="mt-1 text-[13px] leading-snug text-ink-2">
                  Choose <span className="font-semibold text-ink">Evidence</span> on any row to see why
                  it was paired — down to the raw fields and the invoices that measured this
                  day&rsquo;s fee.
                </p>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}

// -- header ----------------------------------------------------------------

function Header({
  kase,
  caseIds,
  decided,
  canUndo,
  onUndo,
  onReset,
  onEod,
  eodOpen,
  unexplained,
}: {
  kase: Case;
  caseIds: Array<{ case_id: string; today: string }>;
  decided: number;
  canUndo: boolean;
  onUndo: () => void;
  onReset: () => void;
  onEod: () => void;
  eodOpen: boolean;
  unexplained: import("@/lib/recon/decimal").Decimal;
}) {
  const router = useRouter();
  return (
    <header className="sticky top-0 z-20 border-b border-rule bg-ink text-white">
      <div className="mx-auto flex h-11 max-w-[1600px] items-center gap-x-2 px-3 lg:gap-x-4 lg:px-5">
        <span className="flex items-baseline gap-2">
          <span className="num text-[17px] font-semibold leading-none">৳</span>
          <span className="hidden text-[15px] font-semibold tracking-tight sm:inline">Reconcile</span>
        </span>

        <label className="flex items-center gap-2">
          <span className="sr-only">Business day</span>
          <select
            value={kase.case_id}
            onChange={(e) => router.push(`/reconcile/${e.target.value}`)}
            className="num max-w-[7.5rem] border border-white/25 bg-white/10 px-1 py-1 text-[12px] text-white sm:max-w-none sm:px-2"
          >
            {caseIds.map((c) => (
              <option key={c.case_id} value={c.case_id} className="text-ink">
                {c.case_id} · {c.today}
              </option>
            ))}
          </select>
        </label>

        <span className="num hidden text-[12px] text-white/55 sm:inline">
          {kase.pos.length} POS · {kase.settlement.length} settlement
        </span>

        <Link
          href="/splits"
          className="hidden text-[12px] text-white/55 underline-offset-2 hover:text-white hover:underline lg:inline"
        >
          Split settlements
        </Link>

        <span className="ml-auto flex shrink-0 items-center gap-2">
          <span className="num hidden text-[12px] text-white/55 md:inline">
            {decided} decision{decided === 1 ? "" : "s"}
          </span>
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            className="border border-white/25 px-2 py-1 text-[12px] font-medium enabled:hover:bg-white/15 disabled:opacity-35"
          >
            Undo
          </button>
          <button
            type="button"
            onClick={onReset}
            disabled={!decided}
            className="hidden border border-white/25 px-2 py-1 text-[12px] font-medium enabled:hover:bg-white/15 disabled:opacity-35 sm:inline-block"
          >
            Start over
          </button>
          <button
            type="button"
            onClick={onEod}
            aria-expanded={eodOpen}
            className="shrink-0 whitespace-nowrap border border-white bg-white px-2 py-1 text-[12px] font-semibold text-ink hover:bg-white/85"
          >
            <span className="hidden sm:inline">End of day</span>
            <span className="sm:hidden">Day</span>
            <span className="num ml-2 font-semibold">
              {unexplained.isZero() ? "৳0.00" : `৳${fmtMoney(unexplained)}`}
            </span>
          </button>
        </span>
      </div>
    </header>
  );
}

function Figure({
  label,
  value,
  emphasis,
}: {
  label: string;
  value: import("@/lib/recon/decimal").Decimal;
  emphasis?: boolean;
}) {
  return (
    <span className="flex flex-col">
      <span className="text-[10px] uppercase tracking-wider text-ink-3">{label}</span>
      <Money
        value={value}
        className={`text-[13px] ${emphasis ? "font-semibold text-ink" : "text-ink-2"}`}
      />
    </span>
  );
}

// -- pattern banner --------------------------------------------------------

function PatternBanner({
  pattern,
  suggestions,
  onReview,
}: {
  pattern: import("@/lib/recon/types").Pattern;
  suggestions: number;
  onReview: () => void;
}) {
  const pct = feePct(pattern);
  if (pct === null || pattern.offset_hours === null) return null;
  return (
    <div className="my-3 flex flex-wrap items-center gap-x-5 gap-y-2 border border-accent/35 bg-accent-soft px-3 py-2">
      <p className="min-w-0 flex-1 text-[13px] leading-snug text-ink">
        <span className="eyebrow mr-2 bg-accent px-[5px] py-[2px] text-white">Measured</span>
        A fee of <strong className="num font-semibold">{pct.toFixed(2)}%</strong> and a time shift of{" "}
        <strong className="num font-semibold">{pattern.offset_hours}h</strong>, inferred from{" "}
        <strong className="num font-semibold">
          {pattern.fee_support} of {pattern.anchors}
        </strong>{" "}
        invoice pairs. This pattern was derived automatically from this day&rsquo;s data.
      </p>
      {suggestions > 0 ? (
        <button
          type="button"
          onClick={onReview}
          className="shrink-0 border border-accent bg-accent px-3 py-1 text-[12px] font-semibold text-white hover:bg-ink"
        >
          Review {suggestions} pairing{suggestions === 1 ? "" : "s"} this pattern suggests
        </button>
      ) : (
        <span className="shrink-0 text-[12px] text-ink-2">
          Applying it to the unmatched records suggests nothing further.
        </span>
      )}
    </div>
  );
}

// -- panels ----------------------------------------------------------------

function PanelHead({
  columns,
  note,
}: {
  columns: Array<[string, "left" | "right"]>;
  note?: string;
}) {
  return (
    <thead className="eyebrow bg-sunk">
      <tr>
        {columns.map(([c, a]) => (
          <th key={c} data-align={a}>
            {c || <span className="sr-only">{note ?? "actions"}</span>}
          </th>
        ))}
      </tr>
    </thead>
  );
}

function MatchedPanel({
  st,
  pairs,
  onTrace,
}: {
  st: import("@/lib/recon/summary").ReconState;
  pairs: import("@/lib/recon/summary").ResolvedPair[];
  onTrace: (c: Candidate, d: "accepted" | "manual" | null) => void;
}) {
  if (!pairs.length) {
    return (
      <Empty
        title="Nothing settled yet"
        body="Accept a pairing in Needs review, or pair two records by hand in Unmatched, and it lands here."
      />
    );
  }
  return (
    <table className="rows text-[13px]">
      <PanelHead
        columns={[
          ["POS record", "left"],
          ["Gross", "right"],
          ["Settlement record", "left"],
          ["Net", "right"],
          ["Delta", "right"],
          ["", "left"],
          ["", "right"],
        ]}
      />
      {pairs.map((pair) => (
        <MatchedRow
          key={pair.pos_id}
          pair={pair.pos_id}
          pos={st.pos_by_id.get(pair.pos_id)!}
          stl={st.stl_by_id.get(pair.stl_id)}
          candidate={pair.candidate}
          source={pair.source}
          onTrace={() => {
            const c =
              pair.candidate ??
              ({
                pos_id: pair.pos_id,
                stl_id: pair.stl_id,
                score: 1,
                signals: { reference: 0, amount: 0, time: 0 },
                fee_residual: toDecimal("0"),
                time_residual_h: 0,
                ref_digit_distance: null,
                reasons: ["paired by hand"],
              } satisfies Candidate);
            onTrace(
              { ...c, pos_id: pair.pos_id, stl_id: pair.stl_id },
              pair.source === "auto" ? null : (pair.source as "accepted" | "manual"),
            );
          }}
        />
      ))}
    </table>
  );
}

// -- review grouping -------------------------------------------------------

const GROUP_ORDER: ReviewGroupId[] = [
  "indistinguishable",
  "mistyped_ref",
  "signals_disagree",
];

const GROUP_HEADING: Record<
  ReviewGroupId,
  { heading: string; subtitle: string; eyebrow: string; bg: string }
> = {
  indistinguishable: {
    heading: "Indistinguishable records",
    subtitle:
      "A close alternative exists on one or both sides. The evidence is strong, but the records are too similar to choose between.",
    eyebrow: "text-review",
    bg: "bg-review-soft",
  },
  mistyped_ref: {
    heading: "Reference appears mistyped",
    subtitle:
      "Amount and time agree exactly, but the reference has one or more differing digits. Verify before accepting.",
    eyebrow: "text-accent",
    bg: "bg-accent-soft",
  },
  signals_disagree: {
    heading: "Signals disagree",
    subtitle: "The evidence is mixed. Some signals point to a match, others do not.",
    eyebrow: "text-ink-3",
    bg: "bg-sunk",
  },
};

function classifyReview(c: Candidate): ReviewGroupId {
  const held = c.reasons.find((r) => r.startsWith("held for review:"));
  if (!held) return "signals_disagree";
  if (held.includes("mistyped")) return "mistyped_ref";
  if (held.includes("close alternative")) return "indistinguishable";
  return "signals_disagree";
}

function GroupedReviewPanel({
  st,
  review,
  onAccept,
  onReject,
  onTrace,
}: {
  st: import("@/lib/recon/summary").ReconState;
  review: Candidate[];
  onAccept: (c: Candidate) => void;
  onReject: (c: Candidate) => void;
  onTrace: (c: Candidate) => void;
}) {
  if (!review.length) {
    return (
      <Empty
        title="Every uncertain pairing has been ruled on"
        body="Open End of day to sign off, or use Undo to revisit a decision."
      />
    );
  }

  const bestByStl = new Map<string, Candidate[]>();
  for (const lst of st.candidates.values()) {
    for (const cand of lst) {
      const cur = bestByStl.get(cand.stl_id);
      if (cur) cur.push(cand);
      else bestByStl.set(cand.stl_id, [cand]);
    }
  }

  const CONTEST_MARGIN = 0.08;
  function getRival(c: Candidate): Candidate | undefined {
    if (c.score < 0.5) return undefined; // only makes sense for confident/review bands
    
    // 1. Same POS, different STL (POS-side contest)
    const own = st.candidates.get(c.pos_id) ?? [];
    if (own.length > 1 && c.score - own[1].score < CONTEST_MARGIN) {
      return own[1];
    }
    
    // 2. Different POS, same STL (STL-side contest)
    for (const alt of bestByStl.get(c.stl_id) ?? []) {
      if (alt.pos_id !== c.pos_id && c.score - alt.score < CONTEST_MARGIN) {
        return alt;
      }
    }
    return undefined;
  }

  const buckets: Record<ReviewGroupId, Candidate[]> = {
    indistinguishable: [],
    mistyped_ref: [],
    signals_disagree: [],
  };
  for (const c of review) buckets[classifyReview(c)].push(c);

  const groups = GROUP_ORDER.filter((id) => buckets[id].length > 0).map((id) => {
    let posTotal = ZERO;
    let stlTotal = ZERO;
    for (const c of buckets[id]) {
      posTotal = posTotal.plus(toDecimal(st.pos_by_id.get(c.pos_id)!.amount_bdt));
      stlTotal = stlTotal.plus(toDecimal(st.stl_by_id.get(c.stl_id)!.amount_bdt));
    }
    return { id, items: buckets[id], posTotal, stlTotal };
  });

  return (
    <div>
      {groups.map((g) => {
        const meta = GROUP_HEADING[g.id];
        return (
          <div key={g.id} className="border-b-2 border-rule last:border-b-0">
            <div className={`${meta.bg} px-3 py-2 border-b border-rule-soft`}>
              <div className="flex items-baseline justify-between gap-2">
                <h3 className={`text-[14px] font-semibold ${meta.eyebrow}`}>{meta.heading}</h3>
                <span className={`num text-[18px] font-semibold ${meta.eyebrow}`}>
                  {g.items.length}
                </span>
              </div>
              <p className="mt-[2px] max-w-[72ch] text-[12px] leading-snug text-ink-2">
                {meta.subtitle}
              </p>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                <Figure label="POS gross" value={g.posTotal} />
                <Figure label="Settled net" value={g.stlTotal} />
                <Figure label="Delta" value={g.posTotal.minus(g.stlTotal)} emphasis />
              </div>
            </div>
            {g.items.map((c) => {
              const rival = getRival(c);
              return (
                <ReviewCard
                  key={`${c.pos_id}-${c.stl_id}`}
                  c={c}
                  group={g.id}
                  pos={st.pos_by_id.get(c.pos_id)!}
                  stl={st.stl_by_id.get(c.stl_id)!}
                  rival={rival}
                  rivalPos={rival ? st.pos_by_id.get(rival.pos_id)! : undefined}
                  rivalStl={rival ? st.stl_by_id.get(rival.stl_id)! : undefined}
                  onAccept={(cand) => onAccept(cand || c)}
                  onReject={() => onReject(c)}
                  onTrace={(cand) => onTrace(cand || c)}
                />
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function UnmatchedPanel({
  pos,
  stl,
  suggestions,
  pickPos,
  pickStl,
  setPickPos,
  setPickStl,
  onPair,
  onTrace,
}: {
  pos: import("@/lib/recon/types").PosRecord[];
  stl: import("@/lib/recon/types").SettlementRecord[];
  suggestions: import("@/lib/recon/suggest").Suggestion[];
  pickPos: string | null;
  pickStl: string | null;
  setPickPos: (v: string) => void;
  setPickStl: (v: string) => void;
  onPair: (pos: string, stl: string) => void;
  onTrace: (id: string, side: "POS" | "Settlement") => void;
}) {
  if (!pos.length && !stl.length) {
    return <Empty title="Both reports are fully accounted for" body="No record is left over on either side." />;
  }
  return (
    <div>
      {suggestions.length > 0 && (
        <div className="border-b border-accent/30 bg-accent-soft px-3 py-2 text-[12px]">
          The measured fee and shift line up on {suggestions.length} of these, despite the
          references not corresponding. Select the pair and confirm it below.
        </div>
      )}
      <div className="grid gap-0 md:grid-cols-2">
        <div className="min-w-0 border-b border-rule md:border-b-0 md:border-r">
          <h3 className="eyebrow border-b border-rule bg-open px-3 py-[5px] text-white">
            POS with no settlement · {pos.length}
          </h3>
          {pos.length ? (
            <table className="rows text-[13px]">
              <PanelHead columns={[["POS record", "left"], ["Amount", "right"], ["", "right"]]} />
              {pos.map((r) => (
                <UnmatchedRow
                  key={r.id}
                  rec={r}
                  side="POS"
                  selected={pickPos === r.id}
                  onSelect={() => setPickPos(r.id)}
                  onTrace={() => onTrace(r.id, "POS")}
                />
              ))}
            </table>
          ) : (
            <Empty title="Every POS record is accounted for" body="Nothing left on this side." small />
          )}
        </div>
        <div className="min-w-0">
          <h3 className="eyebrow border-b border-rule bg-open px-3 py-[5px] text-white">
            Settlement with no POS · {stl.length}
          </h3>
          {stl.length ? (
            <table className="rows text-[13px]">
              <PanelHead columns={[["Settlement record", "left"], ["Amount", "right"], ["", "right"]]} />
              {stl.map((r) => (
                <UnmatchedRow
                  key={r.id}
                  rec={r}
                  side="Settlement"
                  selected={pickStl === r.id}
                  onSelect={() => setPickStl(r.id)}
                  onTrace={() => onTrace(r.id, "Settlement")}
                />
              ))}
            </table>
          ) : (
            <Empty title="Every settlement record is accounted for" body="Nothing left on this side." small />
          )}
        </div>
      </div>

      <div className="sticky bottom-0 flex flex-wrap items-center gap-3 border-t border-rule bg-sunk px-3 py-2">
        <p className="num text-[12px] text-ink-2">
          {pickPos ?? "select a POS record"} <span aria-hidden>↔</span>{" "}
          {pickStl ?? "select a settlement record"}
        </p>
        <button
          type="button"
          disabled={!pickPos || !pickStl}
          onClick={() => pickPos && pickStl && onPair(pickPos, pickStl)}
          className="ml-auto border border-ink bg-ink px-3 py-1 text-[12px] font-semibold text-white enabled:hover:bg-settled enabled:hover:border-settled disabled:opacity-35"
        >
          Pair these two
        </button>
      </div>
    </div>
  );
}

function Empty({
  title,
  body,
  small,
}: {
  title: string;
  body: string;
  small?: boolean;
}) {
  return (
    <div className={`px-4 ${small ? "py-6" : "py-12"} text-center`}>
      <p className="text-[14px] font-semibold text-ink">{title}</p>
      <p className="mx-auto mt-1 max-w-[46ch] text-[13px] leading-snug text-ink-2">{body}</p>
    </div>
  );
}

