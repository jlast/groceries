import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return { name: "Weektable", short_name: "Weektable", lang: "nl", description: "Maaltijden en boodschappen, samen geregeld.", start_url: "/", display: "standalone", background_color: "#f6f7f2", theme_color: "#355a43", icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }] };
}
