/**
 * Generator for split-settlement data.
 *
 * The supplied dataset contains no one-to-many pairings, so this builds a case
 * that does: some POS sales settle individually, others are batched two or
 * three at a time into a single settlement row. Same fee, same shift, same
 * reference styles as the real file — only the batching is new.
 */
import { Decimal, toDecimal } from "./decimal";
import { parseTime, settle } from "./patterns";
import type { Case, PosRecord, SettlementRecord } from "./types";

export interface GeneratedSplits {
  kase: Case;
  /** The batches actually planted, for checking what the search recovers. */
  truth: Array<{ stl_id: string; pos_ids: string[] }>;
}

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateSplitCase({
  seed = 7,
  singles = 40,
  batches = 8,
  feePct = 2.5,
  offsetHours = 6,
  day = "2026-08-30",
}: Partial<{
  seed: number;
  singles: number;
  batches: number;
  feePct: number;
  offsetHours: number;
  day: string;
}> = {}): GeneratedSplits {
  const rand = mulberry32(seed);
  const feeRate = new Decimal(feePct).div(100);

  const pos: PosRecord[] = [];
  const settlement: SettlementRecord[] = [];
  const truth: Array<{ stl_id: string; pos_ids: string[] }> = [];
  let seq = 400000;
  let sIdx = 0;

  const makePos = (): PosRecord => {
    const id = `POS-${String(pos.length + 1).padStart(3, "0")}`;
    const amount = new Decimal(Math.floor(rand() * 480000 + 12000)).div(100).toFixed(2);
    const hour = 9 + Math.floor(rand() * 9);
    const minute = Math.floor(rand() * 60);
    const rec: PosRecord = {
      id,
      reference: `INV-2026-${seq++}`,
      amount_bdt: amount,
      time: `${day}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00`,
    };
    pos.push(rec);
    return rec;
  };

  const settleFor = (parts: PosRecord[], reference: string) => {
    const gross = parts.reduce((a, p) => a.plus(toDecimal(p.amount_bdt)), new Decimal(0));
    const last = parts.reduce(
      (a, p) => (parseTime(p.time) > parseTime(a.time) ? p : a),
      parts[0],
    );
    const t = new Date(parseTime(last.time).getTime() + offsetHours * 3_600_000);
    const rec: SettlementRecord = {
      id: `STL-${String(++sIdx).padStart(3, "0")}`,
      reference,
      amount_bdt: settle(gross, feeRate).toFixed(2),
      time: t.toISOString().slice(0, 19),
    };
    settlement.push(rec);
    return rec;
  };

  for (let i = 0; i < singles; i++) {
    const p = makePos();
    settleFor([p], p.reference.toLowerCase().replace(/-/g, "_"));
  }

  for (let i = 0; i < batches; i++) {
    const n = rand() < 0.5 ? 2 : 3;
    const parts = Array.from({ length: n }, makePos);
    // A batched settlement carries the processor's own batch reference, which
    // corresponds to no single invoice — the reference signal is no help here.
    const s = settleFor(parts, `BATCH_${day.replace(/-/g, "")}_${String(i + 1).padStart(3, "0")}`);
    truth.push({ stl_id: s.id, pos_ids: parts.map((p) => p.id) });
  }

  return {
    kase: { case_id: "GEN-SPLIT", today: day, pos, settlement },
    truth,
  };
}
