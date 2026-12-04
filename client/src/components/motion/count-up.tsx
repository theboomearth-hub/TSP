import { useRef, useState } from "react";
import { useEnterFromBelow } from "./entrance";

interface CountUpProps {
  value: string; // e.g. "10K+", "500K+", "95%"
  className?: string;
}

// Shows the real value from the first render (prerendered HTML, screenshots, reduced motion).
// Only when the number starts below the fold does it briefly count up as it scrolls into view.
export function CountUp({ value, className }: CountUpProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const [counting, setCounting] = useState<string | null>(null);

  const match = value.match(/^([\d.]+)(.*)$/);
  const numeric = match ? Number.parseFloat(match[1]) : null;
  const suffix = match ? match[2] : "";

  useEnterFromBelow(ref, () => {
    if (numeric === null || !Number.isFinite(numeric)) return;
    const duration = 800;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min((now - start) / duration, 1);
      const current = numeric * (1 - (1 - progress) ** 3);
      setCounting(progress < 1 ? `${Number.isInteger(numeric) ? Math.round(current) : current.toFixed(1)}${suffix}` : null);
      if (progress < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  return <span ref={ref} className={className}>{counting ?? value}</span>;
}
