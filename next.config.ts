import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@prisma/client", "ffmpeg-static", "ffprobe-static"],
};

export default nextConfig;
