// Actualizaciones automáticas desde los releases de GitHub.
//
// Como en Vanguard CRM: se publica una versión y cada equipo la recibe solo.
// Aquí hay una diferencia que obliga a más: el POS nunca se cierra (la X lo
// esconde junto al reloj, para que siga imprimiendo los tickets del iPad) y la
// PC se apaga sin cerrarlo. "Instalar al cerrar la app" no llegaba nunca: la
// tienda se quedó en 0.1.2 con la 0.1.3 descargada.
//
// Por eso la versión nueva se baja sola en segundo plano y se instala sola en un
// momento en que nadie está cobrando:
//   · al prender la PC (la app arrancó escondida hace menos de 20 minutos);
//   · de noche, de 10 p.m. a 8 a.m., hora de la tienda;
//   · o cuando alguien toca «Actualizar ahora» (aviso arriba, o Ajustes →
//     Actualizaciones).
// La instalación tarda unos segundos y la app se vuelve a abrir sola. Las
// ventas sin subir viven en la base local y no se pierden.
//
// Si no hay internet o falla algo, no pasa nada: se sigue con la versión
// instalada y se vuelve a intentar. Todo queda anotado en actualizaciones.log
// (carpeta de datos de la app) para poder saber qué pasó en la tienda.
//
// Sólo corre en la app instalada. En desarrollo no hay qué actualizar.
import { app, BrowserWindow } from "electron";
import { appendFileSync, statSync, renameSync } from "node:fs";
import { join } from "node:path";
import { autoUpdater } from "electron-updater";

const REVISAR_CADA_MS = 30 * 60 * 1000;   // buscar versión nueva
const DECIDIR_CADA_MS = 10 * 60 * 1000;   // con una lista, ¿ya es buen momento?
const VENTANA_ARRANQUE_MS = 20 * 60 * 1000;

export type EstadoActualizacion =
  | { estado: "inactivo"; motivo?: string }
  | { estado: "buscando" }
  | { estado: "al-dia"; revisadoEl: string }
  | { estado: "descargando"; version: string; porcentaje: number }
  | { estado: "lista"; version: string; seInstala: string }
  | { estado: "instalando"; version: string }
  | { estado: "error"; mensaje: string; revisadoEl: string };

let estado: EstadoActualizacion = { estado: "inactivo", motivo: "Sólo en la app instalada" };
let versionNueva: string | null = null;
const inicio = Date.now();
const arrancoEscondida = process.argv.includes("--oculta");
// Con una carpeta de datos de prueba (sólo en desarrollo) nunca se instala sola:
// una prueba no debe reemplazar la app de esta computadora.
const autoInstalar = !process.env.TURKANA_DATOS;

function anotar(texto: string) {
  const linea = `${new Date().toISOString()} ${texto}\n`;
  console.log("[actualización]", texto);
  try {
    const ruta = join(app.getPath("userData"), "actualizaciones.log");
    // Que no crezca sin fin: al pasar de 512 KB se guarda uno viejo y se empieza otro.
    try { if (statSync(ruta).size > 512 * 1024) renameSync(ruta, ruta + ".1"); } catch { /* no existe aún */ }
    appendFileSync(ruta, linea);
  } catch { /* sin disco no se detiene nada */ }
}

function avisar(nuevo: EstadoActualizacion) {
  estado = nuevo;
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.webContents.send("actualizacion:estado", estado);
  }
}

// Hora de la tienda (Los Mochis), aunque Windows tenga otra zona.
function horaTienda(): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Mazatlan", hour: "numeric", hourCycle: "h23" }).format(new Date()));
}
const esDeNoche = () => { const h = horaTienda(); return h >= 22 || h < 8; };
const reciénPrendida = () => arrancoEscondida && Date.now() - inicio < VENTANA_ARRANQUE_MS;

export function instalarAhora(porQue: string) {
  if (!versionNueva) return false;
  anotar(`instalando ${versionNueva} (${porQue})`);
  avisar({ estado: "instalando", version: versionNueva });
  // Silencioso y se vuelve a abrir sola al terminar. Un respiro para que la
  // ventana alcance a mostrar «Actualizando…».
  setTimeout(() => autoUpdater.quitAndInstall(true, true), 1500);
  return true;
}

function decidir() {
  if (!versionNueva || estado.estado === "instalando" || !autoInstalar) return;
  if (reciénPrendida()) instalarAhora("recién prendida la PC");
  else if (esDeNoche()) instalarAhora("de noche");
}

export function revisarAhora() {
  if (!app.isPackaged) return;
  if (estado.estado === "descargando" || estado.estado === "instalando" || estado.estado === "lista") return;
  avisar({ estado: "buscando" });
  autoUpdater.checkForUpdates().catch((e) => {
    // El evento "error" ya lo anota; esto sólo evita la promesa sin atrapar.
    void e;
  });
}

export const estadoActual = () => estado;

export function iniciarActualizaciones() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  // Por si acaso la app sí se cierra (Salir del menú, o la PC la cierra bien).
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = {
    info: () => {}, debug: () => {},
    warn: (m: unknown) => anotar(`aviso: ${String(m)}`),
    error: (m: unknown) => anotar(`error: ${String(m)}`),
  };

  autoUpdater.on("update-not-available", () => avisar({ estado: "al-dia", revisadoEl: new Date().toISOString() }));
  autoUpdater.on("update-available", (i) => {
    anotar(`hay versión ${i.version} (instalada ${app.getVersion()}); descargando`);
    avisar({ estado: "descargando", version: i.version, porcentaje: 0 });
  });
  autoUpdater.on("download-progress", (p) => {
    if (estado.estado === "descargando") avisar({ ...estado, porcentaje: Math.round(p.percent) });
  });
  autoUpdater.on("update-downloaded", (i) => {
    versionNueva = i.version;
    anotar(`${i.version} descargada`);
    avisar({
      estado: "lista", version: i.version,
      seInstala: !autoInstalar ? "cuando toques «Actualizar ahora» (prueba)" : reciénPrendida() || esDeNoche() ? "ahora" : "esta noche, o cuando toques «Actualizar ahora»",
    });
    decidir();
  });
  autoUpdater.on("error", (e) => {
    const mensaje = e?.message ?? String(e);
    anotar(`no se pudo actualizar: ${mensaje}`);
    // Con una versión ya descargada, un error al volver a revisar no la borra.
    if (versionNueva) return;
    avisar({ estado: "error", mensaje, revisadoEl: new Date().toISOString() });
  });

  anotar(`arranque ${app.getVersion()}${arrancoEscondida ? " (al prender la PC)" : ""}`);
  // Unos segundos de gracia: primero que cargue la caja y la impresión.
  setTimeout(revisarAhora, 10_000);
  setInterval(revisarAhora, REVISAR_CADA_MS);
  setInterval(decidir, DECIDIR_CADA_MS);
}
