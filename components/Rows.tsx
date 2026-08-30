"use client";

import { useState } from "react";
import { toDecimal } from "@/lib/recon/decimal";
import type { Candidate, PosRecord, SettlementRecord } from "@/lib/recon/types";
import { Money, RefDiff, SignalLine, timeOf } from "./primitives";

/**
 * Desktop is a true table — density is the point for someone who does this by
 * eye for four hours a day. Below 1024px the `.rows` rules in globals.css turn
 * each <tbody> into a stacked card, so nothing ever scrolls sideways. One
 * logical row is always one <tbody>, which is what lets a review pair keep its
 * figures and its explanation inside a single card.
 */

export function MatchedRow({
  pair,
  pos,
  stl,
  candidate,
  source,
  onTrace,
}: {
  pair: string;
  pos: PosRecord;
  stl: SettlementRecord | undefined;
  candidate?: Candidate;
  source: string;
  onTrace: () => void;
}) {
  const gross = toDecimal(pos.amount_bdt);
  const net = stl ? toDecimal(stl.amount_bdt) : toDecimal("0");
  return (
    <tbody key={pair} className="border-t border-rule-soft hover:bg-sunk">
      <tr>
      <Cell label="POS">
        <IdRef id={pos.id} reference={pos.reference} time={pos.time} />
      </Cell>
      <Cell align="right" label="Gross">
        <Money value={gross} />
      </Cell>
      <Cell label="Settlement">
        {stl ? (
          <IdRef id={stl.id} reference={stl.reference} time={stl.time} against={pos.reference} />
        ) : (
          <span className="text-ink-3 text-[12px]">—</span>
        )}
      </Cell>
      <Cell align="right" label="Net">
        <Money value={net} />
      </Cell>
      <Cell align="right" label="Delta">
        <Money value={gross.minus(net)} className="text-ink-2" />
      </Cell>
      <Cell>
        {source !== "auto" && (
          <span className="eyebrow text-[9px] bg-accent-soft text-accent px-1 py-[1px]">
            {source === "manual" ? "paired by you" : "accepted by you"}
          </span>
        )}
      </Cell>
      <Cell align="right">
        <TraceButton onClick={onTrace} score={candidate?.score} />
      </Cell>
      </tr>
    </tbody>
  );
}

export type ReviewGroupId = "indistinguishable" | "mistyped_ref" | "signals_disagree";

const CARD_BANNER: Record<ReviewGroupId, string> = {
  indistinguishable:
    "Two indistinguishable records exist. The system will not guess which one belongs to this invoice.",
  mistyped_ref:
    "Amount and time match exactly, but the reference appears to have a mistyped digit. Confirm before accepting.",
  signals_disagree:
    "The evidence is mixed \u2014 some signals agree, others do not.",
};

const CARD_BORDER: Record<ReviewGroupId, string> = {
  indistinguishable: "border-l-review",
  mistyped_ref: "border-l-accent",
  signals_disagree: "border-l-ink-3",
};

const CARD_BG: Record<ReviewGroupId, string> = {
  indistinguishable: "bg-review-soft/60",
  mistyped_ref: "bg-accent-soft/60",
  signals_disagree: "bg-sunk",
};

export function ReviewCard({
  c,
  group,
  pos,
  stl,
  rival,
  rivalPos,
  rivalStl,
  onAccept,
  onReject,
  onTrace,
}: {
  c: Candidate;
  group: ReviewGroupId;
  pos: PosRecord;
  stl: SettlementRecord;
  rival?: Candidate;
  rivalPos?: PosRecord;
  rivalStl?: SettlementRecord;
  onAccept: (cand?: Candidate) => void;
  onReject: () => void;
  onTrace: (cand?: Candidate) => void;
}) {
  const gross = toDecimal(pos.amount_bdt);
  const net = toDecimal(stl.amount_bdt);
  const signalReasons = c.reasons.filter((r) => !r.startsWith("held for review:"));

  const [pickRival, setPickRival] = useState(false);
  const activeCand = (pickRival && rival) ? rival : c;

  const isStlConflict = rival && rival.pos_id === c.pos_id;
  const isPosConflict = rival && rival.stl_id === c.stl_id;

  const renderPos = (
    r: PosRecord,
    label: string = "POS",
    isRival: boolean = false,
    selectable: boolean = false
  ) => {
    const isSelected = selectable && (isRival ? pickRival : !pickRival);
    return (
      <div
        className={`p-2 border rounded-sm transition-colors ${
          selectable ? "cursor-pointer" : ""
        } ${
          isSelected
            ? "border-accent bg-accent/5"
            : "border-transparent hover:border-rule-soft"
        }`}
        onClick={() => {
          if (selectable) {
            setPickRival(isRival);
            onTrace(isRival ? rival : c);
          }
        }}
      >
        <span className={`eyebrow block mb-[2px] ${isSelected ? "text-accent font-semibold" : "text-ink-3"}`}>{label}</span>
        <span className="block leading-[1.3]">
          <span className="num text-[12px] font-semibold text-ink">{r.id}</span>{" "}
          <span className="num text-[12px] text-ink-2">{r.reference}</span>
        </span>
        <Money value={toDecimal(r.amount_bdt)} className="text-[13px]" />
        <span className="num block text-[11px] text-ink-3">{timeOf(r.time)}</span>
        {selectable && isSelected && (
           <span className="mt-2 text-[10px] uppercase font-semibold tracking-wider text-accent block">✓ Selected</span>
        )}
      </div>
    );
  };

  const renderStl = (
    r: SettlementRecord,
    label: string = "Settlement",
    isRival: boolean = false,
    selectable: boolean = false,
    againstRef?: string
  ) => {
    const isSelected = selectable && (isRival ? pickRival : !pickRival);
    return (
      <div
        className={`p-2 border rounded-sm transition-colors ${
          selectable ? "cursor-pointer" : ""
        } ${
          isSelected
            ? "border-accent bg-accent/5"
            : "border-transparent hover:border-rule-soft"
        }`}
        onClick={() => {
          if (selectable) {
            setPickRival(isRival);
            onTrace(isRival ? rival : c);
          }
        }}
      >
        <span className={`eyebrow block mb-[2px] ${isSelected ? "text-accent font-semibold" : "text-ink-3"}`}>{label}</span>
        <span className="block leading-[1.3]">
          <span className="num text-[12px] font-semibold text-ink">{r.id}</span>{" "}
          {againstRef ? (
            <RefDiff value={r.reference} against={againstRef} />
          ) : (
            <span className="num text-[12px] text-ink-2">{r.reference}</span>
          )}
        </span>
        <Money value={toDecimal(r.amount_bdt)} className="text-[13px]" />
        <span className="num block text-[11px] text-ink-3">{timeOf(r.time)}</span>
        {selectable && isSelected && (
           <span className="mt-2 text-[10px] uppercase font-semibold tracking-wider text-accent block">✓ Selected</span>
        )}
      </div>
    );
  };

  return (
    <div className={`border-b border-rule-soft last:border-b-0 border-l-[3px] ${CARD_BORDER[group]}`}>
      {/* 1. Reason banner */}
      <div className={`px-3 py-2 text-[13px] leading-snug text-ink ${CARD_BG[group]}`}>
        {CARD_BANNER[group]}
      </div>

      {/* 2. Records */}
      {isStlConflict ? (
        <div className="px-1 py-1 border-b border-rule-soft bg-sunk/30">
          <div className="mb-1 px-2">{renderPos(pos, "Shared POS record")}</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-2 gap-y-3">
            {renderStl(stl, "Option A", false, true, pos.reference)}
            {renderStl(rivalStl!, "Option B", true, true, pos.reference)}
          </div>
        </div>
      ) : isPosConflict ? (
        <div className="px-1 py-1 border-b border-rule-soft bg-sunk/30">
          <div className="mb-1 px-2">{renderStl(stl, "Shared Settlement record")}</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-2 gap-y-3">
            {renderPos(pos, "Option A", false, true)}
            {renderPos(rivalPos!, "Option B", true, true)}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 px-3 py-2 border-b border-rule-soft">
          {renderPos(pos)}
          {renderStl(stl, "Settlement", false, false, pos.reference)}
        </div>
      )}

      {/* 3. Signal explanations with glyphs */}
      <div className="px-3 py-2 border-b border-rule-soft space-y-[3px]">
        {rival && <div className="text-[12px] font-medium text-ink-2 mb-1">Both records have:</div>}
        {signalReasons[0] != null && <SignalLine value={c.signals.reference} reason={signalReasons[0]} />}
        {signalReasons[1] != null && <SignalLine value={c.signals.amount} reason={signalReasons[1]} />}
        {signalReasons[2] != null && <SignalLine value={c.signals.time} reason={signalReasons[2]} />}
      </div>

      {/* 4. Confidence + 5. Actions + 6. View evidence */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <span className="num text-[13px] text-ink-2">
          Confidence <span className="font-semibold text-ink">{activeCand.score.toFixed(3)}</span>
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => onAccept(activeCand)}
            className="px-3 py-1 text-[12px] font-semibold bg-settled text-white hover:bg-ink"
          >
            Accept {rival ? "selection" : ""}
          </button>
          <button
            type="button"
            onClick={onReject}
            className="px-3 py-1 text-[12px] font-semibold border border-rule bg-surface text-ink hover:border-open hover:text-open"
          >
            Reject
          </button>
          <button
            type="button"
            onClick={() => onTrace(activeCand)}
            className="num inline-flex items-center gap-1 border border-rule bg-surface px-[6px] py-[2px] text-[11px] text-ink-2 hover:border-accent hover:text-accent"
          >
            View evidence
          </button>
        </div>
      </div>
    </div>
  );
}

export function UnmatchedRow({
  rec,
  side,
  selected,
  onSelect,
  onTrace,
}: {
  rec: PosRecord;
  side: "POS" | "Settlement";
  selected: boolean;
  onSelect: () => void;
  onTrace: () => void;
}) {
  return (
    <tbody
      className={`border-t border-rule-soft ${selected ? "bg-accent-soft" : "hover:bg-sunk"}`}
    >
      <tr>
      <Cell>
        <label className="flex cursor-pointer items-start gap-2">
          <input
            type="radio"
            name={`pick-${side}`}
            checked={selected}
            onChange={onSelect}
            className="mt-[3px] accent-[#17479e]"
          />
          <IdRef id={rec.id} reference={rec.reference} time={rec.time} />
        </label>
      </Cell>
      <Cell align="right" label="Amount">
        <Money value={toDecimal(rec.amount_bdt)} />
      </Cell>
      <Cell align="right">
        <TraceButton onClick={onTrace} />
      </Cell>
      </tr>
    </tbody>
  );
}

// -- shared bits ------------------------------------------------------------

/** `label` is the column name the card layout prints when the header is gone. */
function Cell({
  children,
  align = "left",
  label,
}: {
  children: React.ReactNode;
  align?: "left" | "right";
  label?: string;
}) {
  return (
    <td
      data-label={label}
      className={`px-3 py-[6px] align-top ${align === "right" ? "text-right" : ""}`}
    >
      {children}
    </td>
  );
}

function IdRef({
  id,
  reference,
  time,
  against,
}: {
  id: string;
  reference: string;
  time: string;
  against?: string;
}) {
  return (
    <span className="block leading-[1.3]">
      <span className="num text-[12px] font-semibold text-ink">{id}</span>{" "}
      {against ? <RefDiff value={reference} against={against} /> : (
        <span className="num text-[12px] text-ink-2">{reference}</span>
      )}
      <span className="num block text-[11px] text-ink-3">{timeOf(time)}</span>
    </span>
  );
}

function TraceButton({ onClick, score }: { onClick: () => void; score?: number }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="num inline-flex items-center gap-1 border border-rule bg-surface px-[6px] py-[2px] text-[11px] text-ink-2 hover:border-accent hover:text-accent"
    >
      {score !== undefined && <span className="font-semibold text-ink">{score.toFixed(3)}</span>}
      Evidence
    </button>
  );
}
