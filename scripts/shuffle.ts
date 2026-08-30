/**
 * Shuffle test: input order must not change the answer.
 *
 * 92% of candidate edges tie on score, so before the tie-break keys were added
 * the winner among duplicate twins was decided by whichever record happened to
 * load first. Shuffling both sides with three seeds must now leave matched,
 * review and unmatched byte-identical on all 25 cases.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { reconcile } from "../lib/recon/engine";
import type { Case, Dataset } from "../lib/recon/types";

const data = JSON.parse(
  readFileSync(resolve(__dirname, "../data/P07_reconciliation_public.json"), "utf8"),
) as Dataset;

/** mulberry32 — small, seeded, reproducible. */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(xs: T[], rand: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function fingerprint(kase: Case): string {
  const r = reconcile(kase);
  // Order is compared, not just membership: the accepted-edge order is itself
  // a product of the sort and must be stable too. Unmatched lists follow input
  // order by construction, so those are compared as sets.
  const pairs = (cs: typeof r.matched) =>
    cs.map((c) => `${c.pos_id}>${c.stl_id}@${c.score}`).join("|");
  return JSON.stringify({
    fee: r.pattern.fee_rate?.toString() ?? null,
    offset: r.pattern.offset_hours,
    anchors: r.pattern.anchors,
    matched: pairs(r.matched),
    review: pairs(r.review),
    unP: r.unmatched_pos.map((x) => x.id).sort().join(","),
    unS: r.unmatched_stl.map((x) => x.id).sort().join(","),
  });
}

const SEEDS = [1, 20260830, 987654321];
let failed = 0;

for (const kase of data.cases) {
  const base = fingerprint(kase);
  for (const seed of SEEDS) {
    const rand = rng(seed);
    const shuffledCase: Case = {
      ...kase,
      pos: shuffled(kase.pos, rand),
      settlement: shuffled(kase.settlement, rand),
    };
    if (fingerprint(shuffledCase) !== base) {
      failed++;
      console.error(`  ${kase.case_id}: output changed under seed ${seed}`);
    }
  }
}

if (failed) {
  console.error(`\nSHUFFLE TEST FAILED — ${failed} of ${data.cases.length * SEEDS.length} runs diverged`);
  process.exit(1);
}
console.log(
  `SHUFFLE OK — ${data.cases.length}/${data.cases.length} cases identical across ${SEEDS.length} seeds`,
);
