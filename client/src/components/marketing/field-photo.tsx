import { useRef, type ReactNode } from "react";
import { useFadeInOnLoad } from "@/components/motion/entrance";
import { FIELD_PHOTOS, type FieldPhotoKey } from "./photos";

/** A decorative photo with a small white product card floating over one corner. */
export function PhotoWithCard({ photo, sizes = "(min-width: 1024px) 560px, 100vw", card, eager }: {
  photo: FieldPhotoKey; sizes?: string; card: ReactNode; eager?: boolean;
}) {
  const image = FIELD_PHOTOS[photo];
  const ref = useRef<HTMLImageElement>(null);
  useFadeInOnLoad(ref);
  return (
    <div className="relative pb-24 sm:pb-16 lg:pb-10 lg:pl-10">
      <img ref={ref} src={image.src} srcSet={image.srcSet} sizes={sizes} width={image.width} height={image.height} alt=""
        loading={eager ? "eager" : "lazy"} decoding="async"
        className="block aspect-[4/3] h-auto w-full rounded-card bg-muted object-cover" />
      <div className="absolute bottom-0 left-4 right-4 sm:left-auto sm:right-6 sm:w-80 lg:left-0 lg:right-auto lg:w-80">{card}</div>
    </div>
  );
}
