import type { Metadata } from "next";

import { LearnView } from "@/components/learn/LearnView";

export const metadata: Metadata = {
  title: "How it works · Methane Monitor",
  description: "From a satellite image to a methane emission rate, step by step on a real scene.",
};

/** How it works (spec T2-11). */
export default function LearnPage() {
  return <LearnView />;
}
