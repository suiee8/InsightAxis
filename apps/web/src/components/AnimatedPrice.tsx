"use client";

import { useLayoutEffect, useRef } from "react";
import { motionDisabled } from "@/lib/motion";

const formatter = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });

export function AnimatedPrice({ value, animate = true }: { value: number; animate?: boolean }) {
  const element = useRef<HTMLSpanElement>(null);
  const previous = useRef<number | null>(null);

  useLayoutEffect(() => {
    const node = element.current;
    const before = previous.current;
    previous.current = animate ? value : null;
    if (!node || !animate || before === null || formatter.format(before) === formatter.format(value)) return;
    const up = value > before;
    node.dataset.move = up ? "up" : "down";
    if (motionDisabled()) return () => { delete node.dataset.move; };

    // Use the existing change color without shifting the digits on each trade.
    const timer = setTimeout(() => { delete node.dataset.move; }, 440);
    return () => {
      clearTimeout(timer);
      delete node.dataset.move;
    };
  }, [animate, value]);

  return <span className="animated-price" ref={element} data-price={value}>{formatter.format(value)}</span>;
}
