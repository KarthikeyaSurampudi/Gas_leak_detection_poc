import type { Metadata } from "next";

import { ReportView } from "@/components/report/ReportView";

import "./report.css";

export const metadata: Metadata = { title: "Methane site report" };

/** Printable report of the current Monitor analysis (spec T2-8). */
export default function ReportPage() {
  return <ReportView />;
}
