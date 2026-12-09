import type { Metadata } from "next";
import { Suspense } from "react";
export const metadata: Metadata = { title: "Sign in", robots: { index: false, follow: false } };

async function SignInFeedback({ searchParams }: Pick<PageProps<"/signin">, "searchParams">) {
  const { refused } = await searchParams;
  return refused ? <p role="alert">This sign-in could not be verified. Retry with an approved account.</p> : null;
}

export default function SignIn({ searchParams }: PageProps<"/signin">) {
  return <div className="wrap">
    <h1 className="page-title">Sign in to InsightAxis</h1>
    <p>Access is limited to Google accounts approved by the host.</p>
    <Suspense><SignInFeedback searchParams={searchParams} /></Suspense>
    <form action="/auth/google" method="get"><button type="submit" className="button primary">Sign in with Google</button></form>
  </div>;
}
