import type { NextConfig } from "next";

const supabaseHost = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname
  : undefined;

const nextConfig: NextConfig = {
  // @turkana/core se consume en TypeScript fuente, sin paso de compilación: lo
  // transpila Next aquí y Vite en el punto de venta de escritorio.
  transpilePackages: ["@turkana/core", "@turkana/pos-ui"],
  images: {
    // Calidades permitidas (Next 16 las restringe). 90 = más nítido para el hero.
    qualities: [75, 85, 90, 100],
    remotePatterns: supabaseHost
      ? [{ protocol: "https", hostname: supabaseHost }]
      : [],
  },
};

export default nextConfig;
