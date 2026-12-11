import type { NextConfig } from "next";

/**
 * Serve the app under a sub-path, e.g. BASE_PATH=/intergroup for https://ls-l.work/intergroup.
 * Read at build time: rebuild after changing it. APP_URL must include it too.
 */
const basePath = (process.env.BASE_PATH ?? "").replace(/\/+$/, "");

const nextConfig: NextConfig = {
  ...(basePath ? { basePath } : {}),
  // Available to client and server code alike, for the few URLs built by hand (lib/format.ts withBase).
  env: { NEXT_PUBLIC_BASE_PATH: basePath },
  // node:sqlite is a Node built-in; keep it out of the bundle.
  serverExternalPackages: ["nodemailer"],
  experimental: {
    // The Imports page uploads feed files and district CSVs.
    serverActions: { bodySizeLimit: "20mb" },
  },
  cacheComponents: true,
  partialPrefetching: true,
  // Sign-in moved from /login to the home page; keep old links (and ?expired=1) working.
  async redirects() {
    return [{ source: "/login", destination: "/", permanent: false }];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
