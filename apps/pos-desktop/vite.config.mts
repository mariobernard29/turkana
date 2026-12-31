import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

const aqui = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// La ventana de la app. `base: "./"` porque Electron la abre desde disco
// (file://), no desde un servidor.
//
// Los alias dejan usar TAL CUAL los componentes del admin web
// (apps/web/components/admin): lo que en la web es una server action
// (@/app/…/actions) aquí es renderer/acciones/…, con la sesión de quien entró;
// next/link, next/image y next/navigation son renderer/shims. El orden importa:
// gana el primero que coincide.
export default defineConfig(({ mode }) => ({
  root: "renderer",
  base: "./",
  envDir: "..",
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: [
      { find: /^@\/app\/(.*)$/, replacement: aqui("./renderer/acciones/$1") },
      { find: /^@\/lib\/print-direct$/, replacement: aqui("./renderer/shims/print-direct.ts") },
      { find: /^@\/lib\/pos-plataforma$/, replacement: aqui("./renderer/shims/pos-plataforma.ts") },
      { find: /^@\/components\/pos$/, replacement: aqui("./renderer/shims/components-pos.ts") },
      { find: /^@\/lib\/supabase\/client$/, replacement: aqui("./renderer/shims/supabase-client.ts") },
      { find: /^next\/navigation$/, replacement: aqui("./renderer/shims/next-navigation.ts") },
      { find: /^next\/link$/, replacement: aqui("./renderer/shims/next-link.tsx") },
      { find: /^next\/image$/, replacement: aqui("./renderer/shims/next-image.tsx") },
      { find: /^@\/(.*)$/, replacement: aqui("../web/$1") },
    ],
  },
  // lib/utils de la web arma las URL de Storage con la variable de Next.
  define: {
    "process.env.NEXT_PUBLIC_SUPABASE_URL": JSON.stringify(loadEnv(mode, aqui("."), "VITE_").VITE_SUPABASE_URL ?? ""),
  },
  build: { outDir: "../dist", emptyOutDir: true },
}));
