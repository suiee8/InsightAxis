"use client";

import { useLayoutEffect, useRef } from "react";
import { motionDisabled } from "@/lib/motion";

const formatter = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });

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

    const animation = node.animate([
      { transform: `translateY(${up ? 5 : -5}px)`, opacity: .75 },
      { transform: "translateY(0)", opacity: 1, offset: .55 },
      { transform: "translateY(0)", opacity: 1 },
    ], { duration: 440, easing: "cubic-bezier(.2,.75,.35,1)" });
    animation.onfinish = () => { delete node.dataset.move; };
    return () => {
      animation.cancel();
      delete node.dataset.move;
    };
  }, [animate, value]);

  return <span className="animated-price" ref={element} data-price={value}>{formatter.format(value)}</span>;
}
