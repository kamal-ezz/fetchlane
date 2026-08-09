import { api } from "@/lib/api";
import { useEffect, useRef, useState, type ImgHTMLAttributes } from "react";

type SafeRemoteImageProps = Omit<
  ImgHTMLAttributes<HTMLImageElement>,
  "src" | "alt"
> & {
  src: string;
  alt: string;
};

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
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        setVisible(true);
        observer.disconnect();
      },
      { rootMargin: "200px" },
    );
    observer.observe(image);
    return () => observer.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    setDataUrl(null);
    void api
      .loadThumbnail(src)
      .then((loaded) => {
        if (active) setDataUrl(loaded);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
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
