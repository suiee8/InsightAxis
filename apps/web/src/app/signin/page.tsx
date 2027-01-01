import { PrivateFeature } from "@/components/PrivateFeature";
import { appMode } from "@/server/mode";
import Link from "next/link";
import { PageTitle } from "@/components/PageTitle";
import type { Metadata } from "next";
import { Suspense } from "react";
export const metadata: Metadata = { title: "Sign in", robots: { index: false, follow: false } };

async function SignInFeedback({ searchParams }: Pick<PageProps<"/signin">, "searchParams">) {
  const { refused } = await searchParams;
  if (!refused) return null;
  return <p role="alert">{refused==="busy" ? "Sign-in is temporarily unavailable. Wait a minute and try again." :
    refused==="fresh" ? "Google did not confirm a recent sign-in with the same account. Sensitive actions remain locked." :
    "We could not verify your sign-in. Try again with an approved account."}</p>;
}

export default function SignIn({ searchParams }: PageProps<"/signin">) {
  if (appMode() === "demo") {
    return <PrivateFeature title="Sign in">
      The public site works without an account. To sign in, use the private workspace address provided by your host.
    </PrivateFeature>;
  }
  return <div className="wrap"><section className="evidence-panel"><p className="project-eyebrow">InsightAxis · Private workspace</p>
    <PageTitle primary="Sign in to" accent="InsightAxis" />
    <p>Access is limited to Google accounts approved by the host.</p>
    <Suspense><SignInFeedback searchParams={searchParams} /></Suspense>
    <form action="/auth/google" method="post"><button type="submit" className="button primary">Sign in with Google</button></form>
    <p><Link href="/privacy">Privacy policy</Link> &middot; <Link href="/terms">Terms of use</Link> &middot; <Link href="/risk-disclaimer">Risk disclaimer</Link></p>
    </section>
  </div>;
}
