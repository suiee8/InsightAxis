import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DesignShowcase } from "@/components/design/DesignShowcase";
import { PUBLIC_MODE } from "@/lib/config";

export const metadata: Metadata = {
  title: "Design system",
  robots: { index: false, follow: false },
};

export default function DesignPage() {
  if (PUBLIC_MODE === "private-host") notFound();
  return <DesignShowcase />;
}
