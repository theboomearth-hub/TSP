// Licensed Unsplash photos (photographers in assets/landing/CREDITS.md), each in three widths so
// phones download the small one. They are decorative: always alt="" and never captioned, so no
// one pictured reads as a customer or as someone endorsing the product.
import hero540 from "@/assets/landing/hero-540.webp";
import hero810 from "@/assets/landing/hero-810.webp";
import hero1080 from "@/assets/landing/hero-1080.webp";
import technology600 from "@/assets/landing/technology-600.webp";
import technology900 from "@/assets/landing/technology-900.webp";
import technology1200 from "@/assets/landing/technology-1200.webp";
import media600 from "@/assets/landing/media-600.webp";
import media900 from "@/assets/landing/media-900.webp";
import media1200 from "@/assets/landing/media-1200.webp";
import finance600 from "@/assets/landing/finance-600.webp";
import finance900 from "@/assets/landing/finance-900.webp";
import finance1200 from "@/assets/landing/finance-1200.webp";
import healthcare600 from "@/assets/landing/healthcare-600.webp";
import healthcare900 from "@/assets/landing/healthcare-900.webp";
import healthcare1200 from "@/assets/landing/healthcare-1200.webp";
import consulting600 from "@/assets/landing/consulting-600.webp";
import consulting900 from "@/assets/landing/consulting-900.webp";
import consulting1200 from "@/assets/landing/consulting-1200.webp";

export interface LandingPhoto {
  src: string;
  srcSet: string;
  /** Intrinsic size of the largest file, so the browser reserves the right space. */
  width: number;
  height: number;
}

function photo(files: Record<number, string>, width: number, height: number): LandingPhoto {
  const widths = Object.keys(files).map(Number).sort((a, b) => a - b);
  return {
    src: files[widths[1] ?? widths[0]],
    srcSet: widths.map(size => `${files[size]} ${size}w`).join(", "),
    width,
    height,
  };
}

export const PHOTOS = {
  hero: photo({ 540: hero540, 810: hero810, 1080: hero1080 }, 1080, 1350),
  technology: photo({ 600: technology600, 900: technology900, 1200: technology1200 }, 1200, 900),
  media: photo({ 600: media600, 900: media900, 1200: media1200 }, 1200, 900),
  finance: photo({ 600: finance600, 900: finance900, 1200: finance1200 }, 1200, 900),
  healthcare: photo({ 600: healthcare600, 900: healthcare900, 1200: healthcare1200 }, 1200, 900),
  consulting: photo({ 600: consulting600, 900: consulting900, 1200: consulting1200 }, 1200, 900),
} satisfies Record<string, LandingPhoto>;

export type PhotoKey = keyof typeof PHOTOS;
