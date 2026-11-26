import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "COD Master",
    short_name: "COD Master",
    description: "Evidence-led COD order and reconciliation platform",
    start_url: "/",
    display: "standalone",
    background_color: "#f6f8fc",
    theme_color: "#102143",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }]
  };
}
