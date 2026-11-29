import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // sharp ships native binaries; keep it out of the bundle so standalone copies it as-is.
  serverExternalPackages: ["sharp"],
  images: {
    // Photos are served through an auth-checked route (/api/uploads/*) and are already
    // resized by sharp at upload time, so the built-in optimizer adds nothing.
    unoptimized: true,
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // Deliberately not a script-src policy: Next's inline bootstrap scripts would need
          // per-request nonces. These three directives cost nothing and block <base> hijacking,
          // plugins and framing.
          { key: "Content-Security-Policy", value: "base-uri 'self'; object-src 'none'; frame-ancestors 'none'" },
        ],
      },
    ];
  },
  experimental: {
    // proxy.ts buffers request bodies and silently truncates them at 10MB by default.
    // Five photos (shrunk in the browser to ~1MB each) fit easily; this matches nginx's
    // client_max_body_size for this vhost (20m).
    proxyClientMaxBodySize: "20mb",
  },
};

export default nextConfig;
