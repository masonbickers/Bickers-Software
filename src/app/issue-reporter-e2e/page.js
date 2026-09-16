import { notFound } from "next/navigation";
import IssueReporterHarness from "./IssueReporterHarness";
export const dynamic = "force-dynamic";
export default function IssueReporterE2EPage() {
  if (process.env.NODE_ENV === "production" || process.env.MAINTENANCE_E2E_HARNESS !== "1") notFound();
  return <IssueReporterHarness />;
}
