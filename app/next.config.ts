import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  // Bundle the sample notes and the editable rules read at runtime.
  outputFileTracingIncludes: {
    "/**/*": ["./test-data/**/*", "./config/**/*"],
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
