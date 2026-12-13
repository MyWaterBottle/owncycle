import type { NextConfig } from "next";
import { SECURITY_HEADERS } from "./src/lib/security-headers";

const NO_STORE_HEADER = [{ key: "Cache-Control", value: "no-store" }];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [...SECURITY_HEADERS],
      },
      // Explicit Cache-Control: no-store on authenticated HTML/RSC pages
      // (defense in depth so decrypted privateNote payloads are never cached).
      { source: "/dashboard/:path*", headers: NO_STORE_HEADER },
      { source: "/history/:path*", headers: NO_STORE_HEADER },
      { source: "/periods/:path*", headers: NO_STORE_HEADER },
      { source: "/sharing/:path*", headers: NO_STORE_HEADER },
      { source: "/account/:path*", headers: NO_STORE_HEADER },
      { source: "/partner/:path*", headers: NO_STORE_HEADER },
      // Tokenized invite links must never be cached by browsers or CDNs.
      { source: "/invite/:path*", headers: NO_STORE_HEADER },
      // Service worker must always revalidate so push/security updates ship promptly.
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
};

export default nextConfig;
