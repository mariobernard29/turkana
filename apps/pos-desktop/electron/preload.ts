// Lo único que la ventana puede pedirle al proceso principal. Nada de Node ni de
// ipcRenderer suelto: la ventana corre aislada (contextIsolation + sandbox).
import { contextBridge, ipcRenderer } from "electron";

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
  version: (): Promise<string> => ipcRenderer.invoke("app:version"),
};

contextBridge.exposeInMainWorld("turkana", turkana);

export type Turkana = typeof turkana;
