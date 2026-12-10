import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// La ventana de la app. `base: "./"` porque Electron la abre desde disco
// (file://), no desde un servidor.
export default defineConfig({
  root: "renderer",
  base: "./",
  envDir: "..",
  plugins: [react(), tailwindcss()],
  build: { outDir: "../dist", emptyOutDir: true },
});
