import { api } from "@/lib/api";
import { whileCurrent } from "@/lib/while-current";
import { useEffect, useRef, useState, type ImgHTMLAttributes } from "react";

type SafeRemoteImageProps = Omit<
  ImgHTMLAttributes<HTMLImageElement>,
  "src" | "alt"
> & {
  src: string;
  alt: string;
};

// Calls onVisible once the element comes near the viewport, then stops
// watching. Returns a cleanup that stops watching early.
function whenNearViewport(element: Element, onVisible: () => void): () => void {
  const observer = new IntersectionObserver(
    ([entry]) => {
      if (!entry?.isIntersecting) return;
      onVisible();
      observer.disconnect();
    },
    { rootMargin: "200px" },
  );
  observer.observe(element);
  return () => observer.disconnect();
}

export function SafeRemoteImage({ src, alt, ...props }: SafeRemoteImageProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const imageRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const image = imageRef.current;
    if (!image || visible) return;
    if (!("IntersectionObserver" in window)) {
      setVisible(true);
      return;
    }
    return whenNearViewport(image, () => setVisible(true));
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    setDataUrl(null);
    return whileCurrent(api.loadThumbnail(src), setDataUrl);
  }, [src, visible]);

  return (
    <img
      {...props}
      ref={imageRef}
      src={dataUrl ?? undefined}
      alt={alt}
      loading="lazy"
    />
  );
}
