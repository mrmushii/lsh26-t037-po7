import type { Decimal } from "./decimal";

export interface PosRecord {
  id: string;
  reference: string;
  amount_bdt: string;
  time: string;
}

export type SettlementRecord = PosRecord;
export type ReconRecord = PosRecord;

export interface Case {
  case_id: string;
  today: string;
  pos: PosRecord[];
  settlement: SettlementRecord[];
}

export interface Dataset {
  schema_version?: string;
  problem_id?: string;
  format_note?: string;
  cases: Case[];
}

export type RefStyle =
  | "pos_canonical"
  | "suffixed"
  | "concat_prefixed"
  | "digits"
  | "salvaged"
  | "unparsed";

export interface Signals {
  reference: number;
  amount: number;
  time: number;
}

export interface Candidate {
  pos_id: string;
  stl_id: string;
  score: number;
  signals: Signals;
  /** actual net minus expected net */
  fee_residual: Decimal;
  /** actual gap minus inferred offset, hours */
  time_residual_h: number;
  ref_digit_distance: number | null;
  reasons: string[];
}

export interface Pattern {
  fee_rate: Decimal | null;
  fee_support: number;
  fee_coverage: number;
  offset_hours: number | null;
  offset_support: number;
  offset_coverage: number;
  anchors: number;
  fee_histogram: Array<[number, number]>;
  offset_histogram: Array<[number, number]>;
}

export type Anchor = [PosRecord, SettlementRecord];

export type TraceKind =
  | "record"
  | "pairing"
  | "signal"
  | "pattern"
  | "anchor"
  | "variance"
  | "decision"
  | "root"
  | "dead_end";

export interface TraceNode {
  kind: TraceKind;
  title: string;
  detail?: string;
  /** currency attributable to this node */
  amount?: Decimal | null;
  evidence?: Record<string, string | number | null>;
  children: TraceNode[];
  terminal?: boolean;
  /** set on collapsed pattern nodes so the UI can fetch anchors on click */
  expandable?: { pattern: "fee" | "offset"; anchors: number };
}

export type Verdict = "accepted" | "rejected" | "manual";
export type Decision = { verdict: Verdict; stl_id: string | null };
export type Decisions = Record<string, Decision>;
