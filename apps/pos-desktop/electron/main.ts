// Proceso principal de Turkana POS.
//
// La regla para repartir el trabajo es una sola: si es una consulta o un
// .rpc(), va en la ventana (renderer), con el JWT de la cajera y bajo RLS; si
// toca disco, la red local o la impresora, va aquí. La llave de servicio no
// existe en esta app.
import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, shell, Tray } from "electron";
import { join } from "node:path";
import { readFileSync, writeFileSync } from "node:fs";
import { almacenSesion, cambiarConfig, leerConfig, type Config } from "./almacen";
import { imprimir, probar } from "./impresora";
import { kv, outbox, type EstadoOp } from "./local";
import { estadoActual, iniciarActualizaciones, instalarAhora, revisarAhora } from "./actualizaciones";

// Sólo para desarrollo: otra carpeta de datos, para probar sin tocar la sesión,
// la caja ni la cola de ventas de la instalación de verdad.
if (process.env.TURKANA_DATOS) app.setPath("userData", process.env.TURKANA_DATOS);

// Una sola instancia: dos ventanas del POS en la misma PC se pelearían la
// impresora y podrían abrir el mismo turno dos veces.
if (!app.requestSingleInstanceLock()) app.quit();

let ventana: BrowserWindow | null = null;
let bandeja: Tray | null = null;
// Cerrar la ventana NO cierra la app: se esconde en la bandeja y sigue
// imprimiendo los tickets del iPad. Sólo "Salir" del menú de la bandeja (o
// apagar la PC) la cierra de verdad.
let saliendo = false;

function mostrar() {
  if (!ventana) return;
  if (ventana.isMinimized()) ventana.restore();
  ventana.show();
  ventana.focus();
}

function crearBandeja() {
  const icono = nativeImage.createFromPath(join(__dirname, "..", "dist", "icono.png")).resize({ width: 16, height: 16 });
  bandeja = new Tray(icono);
  bandeja.setToolTip("Turkana POS · imprimiendo tickets del mostrador");
  bandeja.setContextMenu(Menu.buildFromTemplate([
    { label: "Abrir Turkana POS", click: mostrar },
    { type: "separator" },
    {
      label: "Abrir al encender la PC",
      type: "checkbox",
      checked: app.getLoginItemSettings().openAtLogin,
      enabled: app.isPackaged,
      click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, args: ["--oculta"] }),
    },
    { type: "separator" },
    { label: "Salir (deja de imprimir los tickets del iPad)", click: () => { saliendo = true; app.quit(); } },
  ]));
  bandeja.on("click", mostrar);
}

function crearVentana() {
  ventana = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    title: "Turkana POS",
    backgroundColor: "#e6e2da",
    autoHideMenuBar: true,
    show: false, // se muestra ya pintada (ready-to-show), no en blanco
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // La ventana vacía la cola de ventas sin conexión aunque esté minimizada:
      // sin esto Chromium frena sus temporizadores en segundo plano.
      backgroundThrottling: false,
    },
  });

  if (!process.argv.includes("--oculta")) ventana.once("ready-to-show", () => ventana?.show());

  // La ventana sólo muestra la app. Un enlace externo se abre en el navegador;
  // la única ventana nueva permitida es la del ticket de respaldo (about:blank).
  ventana.webContents.setWindowOpenHandler(({ url }) => {
    if (url === "about:blank" || url === "") {
      return { action: "allow", overrideBrowserWindowOptions: { show: false, width: 380, height: 700 } };
    }
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  // El ticket de respaldo (HTML de 42 columnas, el mismo de la web) cuando la
  // impresora no contesta por la red. En la web abre el diálogo del navegador;
  // aquí sale sin diálogo por la impresora predeterminada de Windows. Sólo si
  // Windows no tiene impresora se muestra el diálogo, como último recurso. Su
  // script de auto-impresión no corre (lo bloquea la política de la ventana), y
  // es justo lo que se quiere: imprime el proceso principal.
  //
  // Se espera un momento en lugar de "did-finish-load": la ventana nace en
  // about:blank (que termina de cargar al instante, vacía) y el ticket se le
  // escribe después con document.write.
  ventana.webContents.on("did-create-window", (hija) => {
    setTimeout(() => {
      if (hija.isDestroyed()) return;
      hija.webContents.print({ silent: true, printBackground: true }, (ok, motivo) => {
        if (ok) { hija.close(); return; }
        console.warn("[ticket] no salió sin diálogo:", motivo);
        hija.show();
        hija.webContents.print({ silent: false }, () => { if (!hija.isDestroyed()) hija.close(); });
      });
    }, 900);
  });

  ventana.on("close", (e) => {
    if (saliendo || process.env.TURKANA_CAPTURA) return;
    e.preventDefault();
    ventana?.hide();
  });

  ventana.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith("file://")) e.preventDefault();
  });

  void ventana.loadFile(join(__dirname, "..", "dist", "index.html"));

  // Sólo para desarrollo: TURKANA_CAPTURA=ruta.png toma una foto de la ventana
  // cuando ya pintó y cierra la app. Sirve para revisar la interfaz sin tener
  // que estar frente a la pantalla.
  const captura = process.env.TURKANA_CAPTURA;
  if (captura) {
    ventana.webContents.once("did-finish-load", () => {
      setTimeout(async () => {
        // TURKANA_CAPTURA_JS: un poco de JavaScript antes de la foto (navegar a una
        // pantalla, abrir un menú). Sólo con TURKANA_CAPTURA, sólo en desarrollo.
        if (process.env.TURKANA_CAPTURA_JS && !app.isPackaged) {
          await ventana!.webContents.executeJavaScript(process.env.TURKANA_CAPTURA_JS).catch((e) => console.warn(e));
          await new Promise((r) => setTimeout(r, Number(process.env.TURKANA_CAPTURA_JS_MS ?? 3000)));
        }
        const img = await ventana!.webContents.capturePage();
        writeFileSync(captura, img.toPNG());
        app.quit();
      }, Number(process.env.TURKANA_CAPTURA_MS ?? 4000));
    });
    ventana.webContents.on("console-message", (e) => console.log(`[ventana:${e.level}] ${e.message}`));
  }
}

app.on("second-instance", mostrar);
app.on("before-quit", () => { saliendo = true; });

// ── Puente con la ventana ───────────────────────────────────────────────────
// Sólo direcciones de la red local, y sólo puertos de impresora: si algo se
// colara en la ventana, que no pueda usar la app para explorar la red.
function direccionDeImpresora(host: unknown, port: unknown): { host: string; port: number } {
  const h = String(host ?? "");
  const p = Number(port ?? 9100);
  const privada = /^(10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|127\.0\.0\.1)$/.test(h);
  if (!privada) throw new Error(`La impresora tiene que estar en la red de la tienda (${h || "sin dirección"})`);
  if (!Number.isInteger(p) || p < 9100 || p > 9109) throw new Error(`Puerto de impresora inválido (${p})`);
  return { host: h, port: p };
}

ipcMain.handle("sesion:get", (_e, k: string) => almacenSesion.get(String(k)));
ipcMain.handle("sesion:set", (_e, k: string, v: string) => almacenSesion.set(String(k), String(v)));
ipcMain.handle("sesion:remove", (_e, k: string) => almacenSesion.remove(String(k)));

ipcMain.handle("config:get", () => leerConfig());
ipcMain.handle("config:set", (_e, cambios: Partial<Config>) => {
  const limpio: Partial<Config> = {};
  if ("registerId" in cambios) limpio.registerId = cambios.registerId ? String(cambios.registerId) : null;
  if ("deviceId" in cambios) limpio.deviceId = cambios.deviceId ? String(cambios.deviceId) : null;
  return cambiarConfig(limpio);
});

ipcMain.handle("impresora:imprimir", async (_e, host: string, port: number, b64: string) => {
  try {
    const d = direccionDeImpresora(host, port);
    await imprimir(d.host, d.port, Buffer.from(String(b64), "base64"));
    return { ok: true as const };
  } catch (e) {
    return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
  }
});

ipcMain.handle("impresora:probar", async (_e, host: string, port: number) => {
  try {
    const d = direccionDeImpresora(host, port);
    return await probar(d.host, d.port);
  } catch {
    return false;
  }
});

// ── Base local (electron/local.ts) ──────────────────────────────────────────
ipcMain.handle("local:outbox:poner", (_e, op) => outbox.poner(op));
ipcMain.handle("local:outbox:pendientes", () => outbox.pendientes());
ipcMain.handle("local:outbox:marcar", (_e, id: string, status: EstadoOp, error?: string) => outbox.marcar(id, status, error));
ipcMain.handle("local:outbox:conteo", () => outbox.conteo());
// Sólo estas claves: la ventana no puede usar la base local como almacén libre.
const CLAVES = /^(catalogo|impresora|ultimo-ticket|pantalla:[0-9a-f-]{36}|perfil:[0-9a-f-]{36})$/;
ipcMain.handle("local:kv:guardar", (_e, clave: string, valor: unknown) => {
  if (!CLAVES.test(String(clave))) throw new Error(`Clave no permitida: ${clave}`);
  kv.guardar(clave, valor);
});
ipcMain.handle("local:kv:leer", (_e, clave: string) => (CLAVES.test(String(clave)) ? kv.leer(clave) : null));

ipcMain.handle("app:version", () => app.getVersion());
ipcMain.handle("actualizacion:estado", () => estadoActual());
ipcMain.handle("actualizacion:revisar", () => { revisarAhora(); return estadoActual(); });
ipcMain.handle("actualizacion:instalar", () => instalarAhora("lo pidió alguien en la app"));

// El manual de uso en PDF viaja dentro de la app, para que se abra aunque no
// haya internet. Dentro del paquete (asar) Windows no lo puede abrir, así que
// se copia a la carpeta temporal y se abre con el visor de PDF de la PC.
const MANUAL = () => readFileSync(join(__dirname, "..", "dist", "manual-de-uso.pdf"));
ipcMain.handle("manual:abrir", async () => {
  try {
    const destino = join(app.getPath("temp"), "Manual de uso - Turkana.pdf");
    writeFileSync(destino, MANUAL());
    const error = await shell.openPath(destino);
    return error ? { ok: false, error } : { ok: true };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
});
// Guardar una copia donde se quiera (una USB, el escritorio) para imprimirla.
ipcMain.handle("manual:guardar", async () => {
  try {
    const r = await dialog.showSaveDialog(ventana!, {
      title: "Guardar el manual de uso",
      defaultPath: join(app.getPath("desktop"), "Manual de uso - Turkana.pdf"),
      filters: [{ name: "PDF", extensions: ["pdf"] }],
    });
    if (r.canceled || !r.filePath) return { ok: false, cancelado: true };
    writeFileSync(r.filePath, MANUAL());
    return { ok: true, ruta: r.filePath };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
});

app.whenReady().then(() => {
  try { outbox.limpiar(); } catch (e) { console.warn("[local] no se pudo limpiar la cola:", e); }
  // La primera vez que se instala, que abra sola al encender la PC: la cola de
  // impresión del iPad depende de que esta app esté corriendo. Se puede quitar
  // desde el menú de la bandeja.
  if (app.isPackaged && !leerConfig().autoarranqueConfigurado) {
    app.setLoginItemSettings({ openAtLogin: true, args: ["--oculta"] });
    cambiarConfig({ autoarranqueConfigurado: true });
  }
  crearVentana();
  crearBandeja();
  iniciarActualizaciones();
});
// Con la ventana escondida en la bandeja la app sigue viva; sólo "Salir" la cierra.
app.on("window-all-closed", () => { if (saliendo) app.quit(); });
