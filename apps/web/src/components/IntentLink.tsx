"use client";

import Link from "next/link";
import { useState, type ComponentProps } from "react";

export function IntentLink({ onFocus, onMouseEnter, ...props }: Omit<ComponentProps<typeof Link>, "prefetch">) {
  const [intent, setIntent] = useState(false);
  return <Link {...props} prefetch={intent ? null : false}
    onFocus={(event) => { setIntent(true); onFocus?.(event); }}
    onMouseEnter={(event) => { setIntent(true); onMouseEnter?.(event); }}
  />;
}
