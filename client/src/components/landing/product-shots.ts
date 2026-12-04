// Real screenshots of the app, made with sample data by script/capture-product-shots.ts (re-run it
// when the UI changes). Each ships in three widths so phones download the small one.
import feed640 from "@/assets/product/feed-640.webp";
import feed960 from "@/assets/product/feed-960.webp";
import feed1280 from "@/assets/product/feed-1280.webp";
import draft640 from "@/assets/product/draft-640.webp";
import draft960 from "@/assets/product/draft-960.webp";
import draft1280 from "@/assets/product/draft-1280.webp";
import plan640 from "@/assets/product/plan-640.webp";
import plan960 from "@/assets/product/plan-960.webp";
import plan1280 from "@/assets/product/plan-1280.webp";
import calendar640 from "@/assets/product/calendar-640.webp";
import calendar960 from "@/assets/product/calendar-960.webp";
import calendar1280 from "@/assets/product/calendar-1280.webp";
import samples640 from "@/assets/product/samples-640.webp";
import samples960 from "@/assets/product/samples-960.webp";
import samples1280 from "@/assets/product/samples-1280.webp";
import sources640 from "@/assets/product/sources-640.webp";
import sources960 from "@/assets/product/sources-960.webp";
import sources1280 from "@/assets/product/sources-1280.webp";
import type { ProductCardKey } from "./landing-content";

export interface ProductShot {
  src: string;
  srcSet: string;
  /** Size of the 1280 file, so the browser reserves the right space. */
  width: number;
  height: number;
}

const shot = (small: string, medium: string, large: string, width: number, height: number): ProductShot =>
  ({ src: medium, srcSet: `${small} 640w, ${medium} 960w, ${large} 1280w`, width, height });

export const PRODUCT_SHOTS: Record<ProductCardKey, ProductShot> = {
  feed: shot(feed640, feed960, feed1280, 1280, 804),
  draft: shot(draft640, draft960, draft1280, 1280, 928),
  plan: shot(plan640, plan960, plan1280, 1280, 804),
  calendar: shot(calendar640, calendar960, calendar1280, 1280, 973),
  samples: shot(samples640, samples960, samples1280, 1280, 696),
  sources: shot(sources640, sources960, sources1280, 1280, 2080),
};
