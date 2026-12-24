import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@twiggy/core", "@twiggy/genie"],
  // The workspace packages use NodeNext-style "./x.js" specifiers for their .ts sources.
  // Turbopack can't map those yet, so the app builds with webpack and this alias.
  webpack: (cfg) => {
    cfg.resolve.extensionAlias = { ".js": [".ts", ".tsx", ".js"] };
    return cfg;
  },
};

export default config;
