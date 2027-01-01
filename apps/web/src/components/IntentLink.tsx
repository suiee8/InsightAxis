"use client";

import Link from "next/link";
import { PUBLIC_LIVE } from "@/lib/config";
import { useState, type ComponentProps } from "react";

export function IntentLink({ onFocus, onMouseEnter, onTouchStart, warm = false, ...props }: Omit<ComponentProps<typeof Link>, "prefetch"> & { warm?: boolean }) {
  const [intent, setIntent] = useState(false);
  return <Link {...props} prefetch={PUBLIC_LIVE && (warm || intent) ? true : intent ? null : false}
    onTouchStart={(event) => { setIntent(true); onTouchStart?.(event); }}
    onFocus={(event) => { setIntent(true); onFocus?.(event); }}
    onMouseEnter={(event) => { setIntent(true); onMouseEnter?.(event); }}
  />;
}
