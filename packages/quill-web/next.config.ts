import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

// The app imports the deployment record and workspace packages from the repository root.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");

const config: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR || ".next",
  turbopack: { root },
  outputFileTracingRoot: root,
  // A self-contained server for the Docker image.
  output: process.env.NEXT_STANDALONE ? "standalone" : undefined,
};

export default config;
