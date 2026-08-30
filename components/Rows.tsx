"use client";

import { toDecimal } from "@/lib/recon/decimal";
import type { Candidate, PosRecord, SettlementRecord } from "@/lib/recon/types";
import { Money, RefDiff, SignalBar, timeOf } from "./primitives";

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

export function ReviewRow({
  c,
  pos,
  stl,
  onAccept,
  onReject,
  onTrace,
}: {
  c: Candidate;
  pos: PosRecord;
  stl: SettlementRecord;
  onAccept: () => void;
  onReject: () => void;
  onTrace: () => void;
}) {
  const gross = toDecimal(pos.amount_bdt);
  const net = toDecimal(stl.amount_bdt);
  return (
    <tbody className="border-t-2 border-review/40">
      <tr>
        <Cell label="POS">
          <IdRef id={pos.id} reference={pos.reference} time={pos.time} />
        </Cell>
        <Cell align="right" label="Gross">
          <Money value={gross} />
        </Cell>
        <Cell label="Settlement">
          <IdRef id={stl.id} reference={stl.reference} time={stl.time} against={pos.reference} />
        </Cell>
        <Cell align="right" label="Net">
          <Money value={net} />
        </Cell>
        <Cell align="right" label="Delta">
          <Money value={gross.minus(net)} className="text-ink-2" />
        </Cell>
        <Cell label="Signals">
          <div className="flex items-center gap-2">
            <SignalBar signals={c.signals} />
            <span className="num text-[13px] font-semibold">{c.score.toFixed(3)}</span>
          </div>
        </Cell>
        <Cell align="right">
          <TraceButton onClick={onTrace} />
        </Cell>
      </tr>
      <tr className="bg-review-soft/45">
        <td colSpan={7} className="px-3 pb-2 pt-0 align-top">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <ul className="max-w-[78ch] space-y-[1px]">
              {c.reasons.map((r, i) => (
                <li key={i} className="text-[12px] leading-[1.45] text-ink-2 flex gap-[6px]">
                  <span aria-hidden className="text-review select-none">
                    ▪
                  </span>
                  <span>{r}</span>
                </li>
              ))}
            </ul>
            <div className="flex shrink-0 gap-2">
              <button
                type="button"
                onClick={onAccept}
                className="px-3 py-1 text-[12px] font-semibold bg-settled text-white hover:bg-ink"
              >
                Accept
              </button>
              <button
                type="button"
                onClick={onReject}
                className="px-3 py-1 text-[12px] font-semibold border border-rule bg-surface text-ink hover:border-open hover:text-open"
              >
                Reject
              </button>
            </div>
          </div>
        </td>
      </tr>
    </tbody>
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
      Trace
    </button>
  );
}
