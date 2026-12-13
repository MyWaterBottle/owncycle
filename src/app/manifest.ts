import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "OwnCycle",
    short_name: "OwnCycle",
    description: "Privacy-first period tracker with optional partner sharing.",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    background_color: "#FAF9F7",
    theme_color: "#A63D38",
    icons: [
      {
        src: "/icons/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
    ],
  };
}
