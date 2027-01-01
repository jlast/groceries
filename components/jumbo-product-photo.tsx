"use client";

import { useState } from "react";
import { ShoppingBasket } from "lucide-react";

function photoUrl(image: string | null | undefined) {
  if (!image) return null;
  try {
    const url = new URL(image, image.startsWith("/") ? "https://www.jumbo.com/" : undefined);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

export function JumboProductPhoto({ image }: { image?: string | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  const src = photoUrl(image);
  return <span className="jumbo-product-photo" aria-hidden="true">
    {src && failed !== src
      ? <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(src)} />
      : <ShoppingBasket size={19} />}
  </span>;
}
