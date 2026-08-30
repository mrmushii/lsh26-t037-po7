import { redirect } from "next/navigation";
import { listCases } from "@/lib/recon/dataset";

export default async function Home() {
  const cases = await listCases();
  redirect(`/reconcile/${cases[0]?.case_id ?? "PUB-01"}`);
}
