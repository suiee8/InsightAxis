import type { Metadata } from "next";
import { Dashboard } from "@/components/dashboard/Dashboard";

// The root layout's title template only applies to child segments, so this one is absolute.
export const metadata: Metadata = {
  title: { absolute: "Dashboard — InsightAxis" },
};

export default function DashboardPage() {
  return <Dashboard />;
}
