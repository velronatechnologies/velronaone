import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${process.env.API_INTERNAL_URL || "https://velronaone-api.onrender.com"}/:path*`,
      },
    ];
  },
};
export default nextConfig;
