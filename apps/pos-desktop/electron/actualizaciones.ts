// Actualizaciones automáticas desde los releases de GitHub.
//
// La versión nueva se baja sola en segundo plano y se instala al cerrar la app,
// nunca a media venta: reiniciar el POS con una clienta enfrente es peor que
// esperar a la noche. Si no hay internet o falla la descarga, no pasa nada: se
// sigue con la versión instalada y se vuelve a intentar más tarde.
//
// Sólo corre en la app instalada. En desarrollo (`npm run dev`) no hay qué
// actualizar.
import { app } from "electron";
import { autoUpdater } from "electron-updater";

const CADA_MS = 4 * 60 * 60 * 1000;

export function iniciarActualizaciones() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = {
    info: (m: unknown) => console.log("[actualización]", m),
    warn: (m: unknown) => console.warn("[actualización]", m),
    error: (m: unknown) => console.warn("[actualización]", m),
    debug: () => {},
  };
  autoUpdater.on("update-downloaded", (i) => console.log(`[actualización] ${i.version} lista; se instala al cerrar la app`));
  const revisar = () => autoUpdater.checkForUpdates().catch((e) => console.warn("[actualización] no se pudo revisar:", e?.message ?? e));
  void revisar();
  setInterval(revisar, CADA_MS);
}
