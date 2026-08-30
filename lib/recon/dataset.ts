import "server-only";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Case, Dataset } from "./types";

const FILE = resolve(process.cwd(), "data/P07_reconciliation_public.json");

let cached: Promise<Dataset> | null = null;

/** Parsed once per server process; the file is static. */
export function loadDataset(): Promise<Dataset> {
  cached ??= readFile(FILE, "utf8").then((t) => JSON.parse(t) as Dataset);
  return cached;
}

export async function listCases(): Promise<Array<{ case_id: string; today: string; pos: number; settlement: number }>> {
  const d = await loadDataset();
  return d.cases.map((c) => ({
    case_id: c.case_id,
    today: c.today,
    pos: c.pos.length,
    settlement: c.settlement.length,
  }));
}

export async function getCase(caseId: string): Promise<Case | undefined> {
  const d = await loadDataset();
  return d.cases.find((c) => c.case_id === caseId);
}
