/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@growth-os/shared", "@growth-os/db", "@growth-os/ui", "@growth-os/billing"],
  async redirects() {
    // Content Factory is hidden (2026-12-25). Remove this to bring the screen back.
    return [{ source: "/content", destination: "/review", permanent: false }];
  },
  async headers() {
    return [
      // The background videos (sign-in screens, landing page): kept for a week instead of being asked for again on every visit.
      ...["/auth-videos/:file*", "/landing-videos/:file*"].map((source) => ({
        source,
        headers: [{ key: "Cache-Control", value: "public, max-age=604800, stale-while-revalidate=86400" }],
      })),
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
        ],
      },
    ];
  },
};

export default nextConfig;
