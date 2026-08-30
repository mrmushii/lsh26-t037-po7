# Reconcile — POS against settlement (P07)

## What the project does
A working instrument for the accountant who currently reconciles Point of Sale (POS) invoices against settlement records by eye. It processes two daily reports and bands them into three categories: what is settled confidently, what requires human review (e.g., duplicates, mistyped references, indistinguishable candidates), and what is left over. Crucially, it is an "evidence system" — the rationale behind every pairing is reachable in a single click, empowering the accountant to trust the automation rather than relying on a black-box confidence score.

## How to run the project
```bash
npm install
npm run dev         # Starts the application at http://localhost:3000
```
Once running, navigate to `http://localhost:3000/reconcile/PUB-01` to view the first of the 25 provided cases.

You can also run our automated verification gates:
```bash
npm run verify      # Runs parity + shuffle + structural quality gates against the Python oracle
```

## Which parts, services, or features are mocked
- **Backend & Database:** There is no separate backend service or database. The reconciliation engine is a pure TypeScript port that runs entirely within the Next.js application, processing data in-memory. State is kept purely in React.
- **Authentication:** There is no user login or role-based access control.
- **Data Ingestion:** File upload functionality is mocked. The application routes (e.g. `/reconcile/PUB-01`) directly load the 25 provided cases from the bundled `P07_reconciliation_public.json` dataset.
- **One-to-many (Splits):** Because the provided dataset contains zero split settlements (bounded subset-sum returns zero hits in all 25 cases), the `/splits` page runs on a generated mock dataset to demonstrate the feature.

## What the team would build next with more time
- **Real-time Data Ingestion:** Implementing a file upload pipeline to accept and parse raw CSV/Excel bank statements and POS exports.
- **Persistent Audit Log:** Moving the local `decisions` state into a real database to track exactly which accountant confirmed a pairing and when, providing a true enterprise audit trail.
- **Multi-day Reconciliation:** Allowing unmatched records from Monday to seamlessly roll over and be reconciled against Tuesday's settlement file.
- **Multi-tier Fee Inference:** Expanding the engine to detect varying fee tiers (e.g., different rates for different card types) rather than assuming a single modal fee for the entire day.

## How it decides

Three independent signals, combined with explicit weights — reference 0.40,
amount 0.35, time 0.25. No single signal can carry a pair: a perfect reference
with the wrong amount does not reach the confident band, and neither does a
perfect amount against an unrelated reference.

References are parsed into a structured `(year, sequence)` rather than stripped
of punctuation, because the suffixed style writes the sequence *before* the
year (`069080/2026/INV`). Textual comparison scores zero on those five cases
while appearing to work on the other twenty.

The fee and the settlement shift are **measured, not configured**. Pairs that
link on exact reference with no contest on either side are the anchors; the
modal fee and offset across those anchors feed back into scoring, which is what
lets a pair with a mistyped reference still be recognised. Uncertain pairs are
excluded from that measurement — using them would make the inference circular.

Assignment is greedy over a globally sorted edge list, so a settlement row can
be claimed once and the highest-confidence claim wins. Losers fall to review
rather than being deleted.

Nothing contested is ever auto-matched. Exact duplicates score 1.000 and still
go to a human, because no signal can separate twins and the tool should not
pretend otherwise.

## What is verifiable, and what is not

This dataset ships **no answer key**, so precision and recall cannot be
computed. Any such figure would be invented. What `npm run quality` reports
instead is directly checkable:

| | |
|---|---|
| Confident matches | 2049 |
| Needs review | 193 |
| Unmatched POS / settlement | 147 / 161 |
| Confident matches exact on reference + amount + time | 1983 of 2049 |
| Duplicate clusters surfaced to a human | 74 of 74 |
| `unexplained_in_matched`, PUB-01 | ৳0.00 |

A residual of ৳-0.07 on PUB-02 is reported as unexplained, not absorbed into a
tolerance band. The variance decomposition sums exactly to the observed
difference at every node of the trace.

## Gates

`reference/` holds the validated Python implementation and stays in the repo as
the **parity oracle**. It is not a runtime dependency — the app is a single
TypeScript stack with no Python process.

- `npm run parity` — `reference/dump.py` writes `fixtures/parity.json`;
  the port must reproduce identical banding, pattern inference, per-signal
  scores, residuals, explanations and unmatched sets across all 25 cases.
- `npm run shuffle` — 92% of candidate edges tie on score, so both
  implementations sort on a deterministic total order (`-score`, then ids).
  Shuffling both sides with three seeds must not change a single case.
- `npm run quality` — the structural report above.

To regenerate the oracle after touching the Python: `python3 reference/dump.py`.

## Structure

```
lib/recon/
  normalize.ts   reference parsing, blocking keys, similarity
  patterns.ts    per-case fee and offset inference from anchors
  engine.ts      multi-signal scoring, assignment, banding
  summary.ts     derived panels, decisions, end of day
  provenance.ts  the trace tree
  suggest.ts     pattern-based proposals for unmatched rows
  splits.ts      bounded subset-sum for one-to-many
  splitgen.ts    generator for split data (see below)
components/      the workbench
app/reconcile/[caseId]  the three panels
app/splits              one-to-many, on generated data
```

`decisions` is the only stored state. Every panel, count and total is derived on
read — no total is cached anywhere, which is what makes "recalculates
immediately" a structural property rather than a refresh call somebody has to
remember. `reconcile()` is memoised on `case_id` and never on decisions.

## One-to-many

There are no split settlements in the supplied file: bounded subset-sum at two
and three parts over the residual orphans returns zero hits in all 25 cases.
`/splits` therefore runs on a generated case and says so on the page. It
recovers 8 of 8 planted batches with no false positives — a statement about the
search, not about the real data.
