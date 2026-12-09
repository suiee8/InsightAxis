import type { Metadata } from "next";
export function pageMetadata(title: string, description: string): Metadata {
  return {title, description, openGraph: { title: title+" — InsightAxis", description, siteName: "InsightAxis", type: "website" }};
}
