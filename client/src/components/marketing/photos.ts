// The licensed Unsplash photos in assets/landing (photographers in assets/landing/CREDITS.md).
// Decorative only: always alt="" and never captioned, so no one pictured reads as a customer.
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

export interface FieldPhoto { src: string; srcSet: string; width: number; height: number }

const photo = (small: string, medium: string, large: string): FieldPhoto => ({
  src: medium, srcSet: `${small} 600w, ${medium} 900w, ${large} 1200w`, width: 1200, height: 900,
});

export const FIELD_PHOTOS = {
  technology: photo(technology600, technology900, technology1200),
  media: photo(media600, media900, media1200),
  finance: photo(finance600, finance900, finance1200),
  healthcare: photo(healthcare600, healthcare900, healthcare1200),
  consulting: photo(consulting600, consulting900, consulting1200),
} satisfies Record<string, FieldPhoto>;

export type FieldPhotoKey = keyof typeof FIELD_PHOTOS;

/** Role and industry pages that match a photo; every other page shows a product vignette instead. */
const PHOTO_BY_PAGE: Record<string, FieldPhotoKey> = {
  "industries/technology-saas": "technology",
  "industries/advertising-media": "media",
  "industries/marketing-technology": "media",
  "roles/marketing-professionals": "media",
  "roles/agency-leaders": "media",
  "industries/financial-services": "finance",
  "roles/analysts-investors": "finance",
  "industries/healthcare-life-sciences": "healthcare",
  "industries/consulting-professional-services": "consulting",
  "roles/consultants": "consulting",
  "industries/legal-services": "consulting",
};

export function photoForPage(kind: string, slug: string): FieldPhotoKey | undefined {
  return PHOTO_BY_PAGE[`${kind}/${slug}`];
}
