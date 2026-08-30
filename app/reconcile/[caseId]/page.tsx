import { notFound } from "next/navigation";
import { Workbench } from "@/components/Workbench";
import { getCase, listCases } from "@/lib/recon/dataset";

export async function generateStaticParams() {
  return (await listCases()).map((c) => ({ caseId: c.case_id }));
}

export async function generateMetadata({ params }: { params: Promise<{ caseId: string }> }) {
  const { caseId } = await params;
  return { title: `${caseId} — Reconcile` };
}

export default async function ReconcilePage({
  params,
}: {
  params: Promise<{ caseId: string }>;
}) {
  const { caseId } = await params;
  const [kase, cases] = await Promise.all([getCase(caseId), listCases()]);
  if (!kase) notFound();

  return (
    <Workbench
      kase={kase}
      caseIds={cases.map((c) => ({ case_id: c.case_id, today: c.today }))}
    />
  );
}
