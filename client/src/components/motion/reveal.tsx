import { useRef, type ReactNode } from "react";
import type { Variants } from "framer-motion";
import { fadeUp } from "@/lib/motion";
import { playEntrance, useEnterFromBelow, useStagger, type EntranceOptions } from "./entrance";

/*
 * Content is always rendered visible: in the prerendered HTML, without JavaScript, in a
 * full-page screenshot and for anyone who prefers reduced motion. The only motion is a 240ms
 * fade and 8px rise, played once by the Web Animations API when a section that started below
 * the fold is about to scroll into view (see ./entrance.ts).
 */

/** The start frame of a framer-motion style `hidden` variant (opacity, x, y, scale). */
function fromVariants(variants: Variants): EntranceOptions {
  const hidden = variants.hidden;
  const target = (hidden && typeof hidden === "object" ? hidden : {}) as Record<string, unknown>;
  const number = (value: unknown, fallback: number) => (typeof value === "number" ? value : fallback);
  return { opacity: number(target.opacity, 1), x: number(target.x, 0), y: number(target.y, 0), scale: number(target.scale, 1) };
}

interface RevealProps {
  children: ReactNode;
  variants?: Variants;
  className?: string;
  delay?: number;
  "data-testid"?: string;
}

/** A block that fades up subtly as it scrolls into view; it is never hidden while it waits. */
export function Reveal({ children, variants = fadeUp, className, delay = 0, "data-testid": testId }: RevealProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEnterFromBelow(ref, element => playEntrance(element, { ...fromVariants(variants), delay: delay * 1000 }));
  return <div ref={ref} className={className} data-testid={testId}>{children}</div>;
}

interface StaggerProps {
  children: ReactNode;
  className?: string;
  /** Forwarded so an animated wrapper can still carry the element's test hook. */
  "data-testid"?: string;
}

/** Wraps `StaggerItem` children so the first six fade in 40ms apart. */
export function StaggerGroup({ children, className, "data-testid": testId }: StaggerProps) {
  const ref = useRef<HTMLDivElement>(null);
  useStagger(ref, "[data-stagger-item]");
  return <div ref={ref} className={className} data-testid={testId}>{children}</div>;
}

export function StaggerItem({ children, className, "data-testid": testId }: StaggerProps) {
  return <div className={className} data-testid={testId} data-stagger-item="">{children}</div>;
}

interface StaggerListProps {
  children: ReactNode;
  className?: string;
  /** The list element to render; its direct children are the items. */
  as?: "ul" | "ol" | "dl" | "div";
  "data-testid"?: string;
  "aria-label"?: string;
}

/** A list or grid whose first six items fade up 40ms apart as it scrolls in. */
export function Stagger({ children, className, as: Tag = "ul", "data-testid": testId, "aria-label": label }: StaggerListProps) {
  const ref = useRef<HTMLElement>(null);
  useStagger(ref);
  return <Tag ref={ref as never} className={className} data-testid={testId} aria-label={label}>{children}</Tag>;
}
