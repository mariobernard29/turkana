// Compila el proceso principal y el preload (TypeScript → CommonJS). La ventana
// la arma Vite (vite.config.mts).
import { build } from "esbuild";

const comun = { bundle: true, platform: "node", format: "cjs", target: "node22", external: ["electron"], sourcemap: true, logLevel: "info" };
await build({ ...comun, entryPoints: ["electron/main.ts"], outfile: "dist-electron/main.cjs" });
await build({ ...comun, entryPoints: ["electron/preload.ts"], outfile: "dist-electron/preload.cjs" });
