import type { NextConfig } from "next";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = dirname(fileURLToPath(import.meta.url));

const nextConfig: NextConfig = {
  // Production (Cloudflare Pages) ships as a static export — the app is fully
  // client-rendered and talks to Supabase + an external auth service. We keep
  // this in dev too; local auth runs as a standalone server (see
  // scripts/local-auth-server.mjs) that the client calls via
  // NEXT_PUBLIC_AUTH_BASE.
  output: "export",
  images: { unoptimized: true },
  // Pin the Turbopack workspace root to this app folder. Without this, Next 16
  // walks up to the outer git repo (MindBridge) and fails to resolve
  // `tailwindcss` from app/globals.css.
  turbopack: { root: projectRoot },
};

export default nextConfig;
