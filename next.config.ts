import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Allow a cold build to pace Greenhouse list and classification requests.
  staticPageGenerationTimeout: 180,
};

export default nextConfig;
