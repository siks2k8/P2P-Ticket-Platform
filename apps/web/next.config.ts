import type { NextConfig } from "next";
import path from "node:path";
const nextConfig: NextConfig = {
  transpilePackages: ["@ticket-chain/shared"],
  serverExternalPackages: ["@ticket-chain/database", "@prisma/client", "@prisma/adapter-pg"],
  poweredByHeader: false,
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  webpack(config, { isServer }) {
    config.watchOptions = { ...config.watchOptions, poll: 1000, aggregateTimeout: 200 };
    if (isServer) {
      const databaseFile = path.join(process.env.TICKET_ROOT ?? path.resolve(process.cwd(), "../.."), "packages/database/dist/index.js");
      config.externals.push(({ request }: { request?: string }, callback: (error: null, result?: string) => void) => {
        if (request === "@ticket-chain/database") return callback(null, `commonjs ${databaseFile}`);
        callback(null);
      });
    }
    return config;
  },
};
export default nextConfig;
