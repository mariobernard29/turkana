// Lo único que la ventana puede pedirle al proceso principal. Nada de Node ni de
// ipcRenderer suelto: la ventana corre aislada (contextIsolation + sandbox).
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { EstadoActualizacion } from "./actualizaciones";

const turkana = {
  sesion: {
    get: (k: string): Promise<string | null> => ipcRenderer.invoke("sesion:get", k),
    set: (k: string, v: string): Promise<void> => ipcRenderer.invoke("sesion:set", k, v),
    remove: (k: string): Promise<void> => ipcRenderer.invoke("sesion:remove", k),
  },
  config: {
    get: (): Promise<{ registerId: string | null; deviceId: string | null }> => ipcRenderer.invoke("config:get"),
    set: (c: { registerId?: string | null; deviceId?: string | null }) => ipcRenderer.invoke("config:set", c),
  },
  impresora: {
    imprimir: (host: string, port: number, b64: string): Promise<{ ok: true } | { ok: false; error: string }> =>
      ipcRenderer.invoke("impresora:imprimir", host, port, b64),
    probar: (host: string, port: number): Promise<boolean> => ipcRenderer.invoke("impresora:probar", host, port),
  },
  local: {
    outbox: {
      poner: (op: object): Promise<void> => ipcRenderer.invoke("local:outbox:poner", op),
      pendientes: (): Promise<unknown[]> => ipcRenderer.invoke("local:outbox:pendientes"),
      marcar: (id: string, status: string, error?: string): Promise<void> =>
        ipcRenderer.invoke("local:outbox:marcar", id, status, error),
      conteo: (): Promise<{ pending: number; conflict: number }> => ipcRenderer.invoke("local:outbox:conteo"),
    },
    guardar: (clave: string, valor: unknown): Promise<void> => ipcRenderer.invoke("local:kv:guardar", clave, valor),
    leer: (clave: string): Promise<{ valor: unknown; guardado: string } | null> => ipcRenderer.invoke("local:kv:leer", clave),
  },
  version: (): Promise<string> => ipcRenderer.invoke("app:version"),
  actualizacion: {
    estado: (): Promise<EstadoActualizacion> => ipcRenderer.invoke("actualizacion:estado"),
    revisar: (): Promise<EstadoActualizacion> => ipcRenderer.invoke("actualizacion:revisar"),
    instalar: (): Promise<boolean> => ipcRenderer.invoke("actualizacion:instalar"),
    alCambiar: (fn: (e: EstadoActualizacion) => void) => {
      const h = (_e: IpcRendererEvent, s: EstadoActualizacion) => fn(s);
      ipcRenderer.on("actualizacion:estado", h);
      return () => { ipcRenderer.removeListener("actualizacion:estado", h); };
    },
  },
  manual: {
    abrir: (): Promise<{ ok: boolean; error?: string }> => ipcRenderer.invoke("manual:abrir"),
    guardar: (): Promise<{ ok: boolean; error?: string; cancelado?: boolean; ruta?: string }> => ipcRenderer.invoke("manual:guardar"),
  },
};

contextBridge.exposeInMainWorld("turkana", turkana);

export type Turkana = typeof turkana;
