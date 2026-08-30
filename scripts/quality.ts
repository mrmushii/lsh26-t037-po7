/**
 * Structural quality report.
 *
 * There is no answer key in this dataset, so precision and recall cannot be
 * computed and are deliberately not reported. What IS verifiable is reported
 * here: how many confident matches agree exactly on all three signals, whether
 * every duplicate cluster reached a human, and how much money is unexplained.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fmtMoney } from "../lib/recon/decimal";
import { reconcile } from "../lib/recon/engine";
import { parseReference } from "../lib/recon/normalize";
import { feePct } from "../lib/recon/patterns";
import { buildState, endOfDay } from "../lib/recon/summary";
import type { Dataset } from "../lib/recon/types";

const data = JSON.parse(
  readFileSync(resolve(__dirname, "../data/P07_reconciliation_public.json"), "utf8"),
) as Dataset;

let matched = 0;
let review = 0;
let unP = 0;
let unS = 0;
let exactOnAll = 0;
let dupTotal = 0;
let dupSurfaced = 0;

const cols = (v: string[]) =>
  v[0].padEnd(9) + v.slice(1, 7).map((x) => x.padStart(8)).join("") + v[7].padStart(15);

console.log(cols(["case", "fee%", "shift", "match", "review", "unPOS", "unSTL", "unexplained"]));

for (const kase of data.cases) {
  const r = reconcile(kase);
  const eod = endOfDay(buildState(kase, r, {}));

  for (const c of r.matched) {
    if (c.ref_digit_distance === 0 && c.signals.amount >= 0.999 && c.signals.time >= 0.999) {
      exactOnAll++;
    }
  }

  // Duplicate clusters: an identical structured reference appearing more than
  // once on a side. Correct behaviour is one match plus one flagged ambiguity —
  // never two matches, never a silent drop.
  const byRef = new Map<string, string[]>();
  for (const x of [...kase.pos, ...kase.settlement]) {
    const k = parseReference(x.reference).exact;
    const cur = byRef.get(k);
    if (cur) cur.push(x.id);
    else byRef.set(k, [x.id]);
  }
  const inMatched = new Set(r.matched.flatMap((c) => [c.pos_id, c.stl_id]));
  const surfaced = new Set([
    ...r.review.flatMap((c) => [c.pos_id, c.stl_id]),
    ...r.unmatched_pos.map((x) => x.id),
    ...r.unmatched_stl.map((x) => x.id),
  ]);
  for (const ids of byRef.values()) {
    const p = ids.filter((i) => i.startsWith("POS"));
    const s = ids.filter((i) => i.startsWith("STL"));
    if (p.length < 2 && s.length < 2) continue;
    dupTotal++;
    if (ids.some((i) => surfaced.has(i))) dupSurfaced++;
    else if (ids.every((i) => inMatched.has(i))) {
      console.error(`  !! ${kase.case_id} duplicate cluster silently matched: ${ids.join(", ")}`);
    }
  }

  console.log(
    cols([
      r.case_id,
      feePct(r.pattern)!.toFixed(2),
      `${r.pattern.offset_hours}h`,
      String(r.matched.length),
      String(r.review.length),
      String(r.unmatched_pos.length),
      String(r.unmatched_stl.length),
      "৳" + fmtMoney(eod.unexplained_in_matched),
    ]),
  );

  matched += r.matched.length;
  review += r.review.length;
  unP += r.unmatched_pos.length;
  unS += r.unmatched_stl.length;
}

console.log(`
TOTAL  matched=${matched} review=${review} unmatchedPOS=${unP} unmatchedSTL=${unS}
Confident matches exact on reference + amount + time: ${exactOnAll} of ${matched}
Duplicate clusters surfaced to a human: ${dupSurfaced} of ${dupTotal}

No precision/recall figure is reported: this dataset ships no answer key, so any
such number would be fabricated. The lines above are directly verifiable.`);
