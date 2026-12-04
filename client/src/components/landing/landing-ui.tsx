import { useRef } from "react";
import { cn } from "@/lib/utils";
import { useFadeInOnLoad } from "@/components/motion/entrance";
import { PRESS, UNDERLINE_ON_HOVER } from "@/components/motion/tokens";
import { PHOTOS, type PhotoKey } from "./landing-photos";

/** One container, one section rhythm and two heading sizes for the whole home page. */
export const CONTAINER = "mx-auto w-full min-w-0 max-w-7xl px-4 sm:px-6 lg:px-8";
export const SECTION = "py-20 md:py-28";
export const H1 = "font-heading text-[clamp(2.75rem,6vw,4.5rem)] font-semibold leading-[1.02] tracking-[-0.03em] text-foreground text-balance";
export const H2 = "font-heading text-[clamp(2rem,3.5vw,3rem)] font-semibold leading-[1.08] tracking-[-0.02em] text-foreground text-balance";
/** Supporting line under a heading: 18px, muted, one sentence. */
export const SUBLINE = "text-lg leading-[1.55] text-muted-foreground";
/** Card and tile labels. */
export const LABEL = "text-[0.9375rem] font-semibold leading-6 text-foreground";
export const SMALL = "text-[0.8125rem] leading-5 text-muted-foreground";
export const QUIET_LINK = `inline-flex min-h-11 items-center gap-1.5 rounded-full text-[0.9375rem] font-medium text-primary ${UNDERLINE_ON_HOVER} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2`;
export const TINY_LINK = `inline-flex min-h-11 items-center rounded-full px-1 text-sm text-muted-foreground hover:text-foreground ${UNDERLINE_ON_HOVER} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`;
/** The home page's call-to-action pill (with Button size="lg"): colours ease, and it presses in slightly. */
export const CTA_PILL = `h-12 rounded-full px-7 text-base ${PRESS}`;

/** Cards are flat: a hairline border, a solid surface and 6px corners (the rounded-card token). No shadows. */
export const CARD = "rounded-card border border-border/70 bg-card";
/** Small pieces of product UI inside the visuals. */
export const UI_PILL = "inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[0.8125rem] leading-5 [&>svg]:shrink-0";

/** The hero's "What do you do?" box. */
export const HERO_FOCUS_ID = "what-do-you-do";

/** A decorative photo: empty alt, reserved space, responsive widths, lazy unless it's on screen at load. Fades in (240ms) when it finishes loading late. */
export function Photo({ name, sizes, className, eager = false }: { name: PhotoKey; sizes: string; className?: string; eager?: boolean }) {
  const photo = PHOTOS[name];
  const ref = useRef<HTMLImageElement>(null);
  useFadeInOnLoad(ref);
  return (
    <img
      ref={ref}
      src={photo.src}
      srcSet={photo.srcSet}
      sizes={sizes}
      width={photo.width}
      height={photo.height}
      alt=""
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      className={cn("block h-auto w-full rounded-card bg-muted object-cover", className)}
    />
  );
}
