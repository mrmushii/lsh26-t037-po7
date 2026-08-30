/**
 * Parity harness: the Python reference implementation is the oracle.
 *
 * `reference/dump.py` writes fixtures/parity.json. This runs the TypeScript
 * port over the same dataset and asserts identical banding, identical pattern
 * inference and identical per-pair scoring for all 25 cases.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { reconcile } from "../lib/recon/engine";
import { feePct } from "../lib/recon/patterns";
import type { Candidate, Dataset } from "../lib/recon/types";

const root = resolve(__dirname, "..");
const data = JSON.parse(
  readFileSync(resolve(root, "data/P07_reconciliation_public.json"), "utf8"),
) as Dataset;
const oracle = JSON.parse(readFileSync(resolve(root, "fixtures/parity.json"), "utf8"));

const failures: string[] = [];
const check = (cond: boolean, msg: string) => {
  if (!cond) failures.push(msg);
};

const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;

function pairKey(c: Candidate) {
  return `${c.pos_id}->${c.stl_id}@${c.score}`;
}

const totals = { matched: 0, review: 0, unmatched_pos: 0, unmatched_stl: 0 };

data.cases.forEach((kase, i) => {
  const want = oracle.cases[i];
  const got = reconcile(kase);
  const id = kase.case_id;
  check(want.case_id === id, `${id}: case order mismatch`);

  // -- pattern -------------------------------------------------------
  const wp = want.pattern;
  check(
    (wp.fee_rate === null) === (got.pattern.fee_rate === null) &&
      (wp.fee_rate === null || got.pattern.fee_rate!.eq(wp.fee_rate)),
    `${id}: fee_rate ${got.pattern.fee_rate?.toString()} != ${wp.fee_rate}`,
  );
  check(
    got.pattern.offset_hours === wp.offset_hours,
    `${id}: offset ${got.pattern.offset_hours} != ${wp.offset_hours}`,
  );
  check(got.pattern.anchors === wp.anchors, `${id}: anchors ${got.pattern.anchors} != ${wp.anchors}`);
  check(
    got.pattern.fee_support === wp.fee_support && got.pattern.offset_support === wp.offset_support,
    `${id}: pattern support mismatch`,
  );
  check(
    near(got.pattern.fee_coverage, wp.fee_coverage) &&
      near(got.pattern.offset_coverage, wp.offset_coverage),
    `${id}: pattern coverage mismatch`,
  );
  check(feePct(got.pattern) === wp.fee_pct, `${id}: fee_pct ${feePct(got.pattern)} != ${wp.fee_pct}`);

  // -- banding -------------------------------------------------------
  for (const band of ["matched", "review"] as const) {
    const w: Candidate[] = want[band];
    const g = got[band];
    check(g.length === w.length, `${id}: ${band} count ${g.length} != ${w.length}`);
    const ws = new Set(w.map(pairKey));
    const gs = new Set(g.map(pairKey));
    const missing = [...ws].filter((k) => !gs.has(k));
    check(missing.length === 0, `${id}: ${band} pairs missing ${missing.slice(0, 3).join(", ")}`);
  }

  // -- per-pair detail ----------------------------------------------
  const byKey = new Map(got.matched.concat(got.review).map((c) => [`${c.pos_id}->${c.stl_id}`, c]));
  for (const w of (want.matched as Candidate[]).concat(want.review)) {
    const g = byKey.get(`${w.pos_id}->${w.stl_id}`);
    if (!g) continue;
    check(
      g.fee_residual.eq(String(w.fee_residual)),
      `${id}: ${w.pos_id} fee_residual ${g.fee_residual} != ${w.fee_residual}`,
    );
    check(
      g.time_residual_h === w.time_residual_h,
      `${id}: ${w.pos_id} time_residual ${g.time_residual_h} != ${w.time_residual_h}`,
    );
    check(
      g.ref_digit_distance === w.ref_digit_distance,
      `${id}: ${w.pos_id} digit distance mismatch`,
    );
    check(
      near(g.signals.reference, w.signals.reference, 1e-6) &&
        near(g.signals.amount, w.signals.amount, 1e-6) &&
        near(g.signals.time, w.signals.time, 1e-6),
      `${id}: ${w.pos_id} signal mismatch`,
    );
    check(
      // The port upgrades "--" to a real em dash; that is presentation, not behaviour.
      JSON.stringify(g.reasons).replace(/—/g, "--") === JSON.stringify(w.reasons),
      `${id}: ${w.pos_id} reasons mismatch\n    py ${JSON.stringify(w.reasons)}\n    ts ${JSON.stringify(g.reasons)}`,
    );
  }

  // -- unmatched -----------------------------------------------------
  const eqIds = (a: string[], b: string[]) =>
    a.length === b.length && a.every((x, j) => x === b[j]);
  check(
    eqIds(got.unmatched_pos.map((r) => r.id), want.unmatched_pos),
    `${id}: unmatched POS ${got.unmatched_pos.length} != ${want.unmatched_pos.length}`,
  );
  check(
    eqIds(got.unmatched_stl.map((r) => r.id), want.unmatched_stl),
    `${id}: unmatched settlement ${got.unmatched_stl.length} != ${want.unmatched_stl.length}`,
  );

  totals.matched += got.matched.length;
  totals.review += got.review.length;
  totals.unmatched_pos += got.unmatched_pos.length;
  totals.unmatched_stl += got.unmatched_stl.length;
});

check(
  JSON.stringify(totals) === JSON.stringify(oracle.totals),
  `totals ${JSON.stringify(totals)} != ${JSON.stringify(oracle.totals)}`,
);

if (failures.length) {
  console.error(`PARITY FAILED — ${failures.length} discrepancies\n`);
  for (const f of failures.slice(0, 40)) console.error("  " + f);
  process.exit(1);
}
console.log("PARITY OK — 25/25 cases identical to the Python reference");
console.log("  ", JSON.stringify(totals));
