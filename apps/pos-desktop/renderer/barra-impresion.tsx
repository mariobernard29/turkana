// La barra de impresión, debajo del encabezado: lo que el mostrador necesita a
// la mano sin entrar al admin.
//
// · El estado de la impresora (le pregunta a ELLA, no al latido).
// · Reimprimir el último ticket, sea el que sea: venta, abono, corte.
// · Reimprimir una venta por su folio.
// · Página de prueba.
// · La cola: lo que el iPad o la web mandaron y no ha salido, con "reintentar".
import { useCallback, useEffect, useRef, useState } from "react";
import { Printer, RotateCcw, Search, FileText, ListOrdered, X } from "lucide-react";
import { printReceipt } from "@turkana/pos-ui/print-direct";
import { loadOrderByNumber, normalizarFolio, receiptFromOrder } from "@turkana/core/admin-ventas";
import { db } from "./supabase";
import { imprimirDirecto, impresoraDeLaCaja, ultimoTicket, type UltimoTicket } from "./plataforma";

/** Lo que el menú "Impresora" de arriba le pide a esta barra. */
export type AccionImpresora = "ultimo" | "venta" | "prueba";
export function pedirAccionImpresora(a: AccionImpresora) {
  window.dispatchEvent(new CustomEvent<AccionImpresora>("turkana-impresora-accion", { detail: a }));
}

type Estado = { nombre: string | null; contesta: boolean | null; pendientes: number; fallidos: number };

// Página de prueba en ESC/POS, las mismas 42 columnas de los tickets.
function paginaDePrueba(destino: string): string {
  const ESC = 0x1b, GS = 0x1d, W = 42;
  const b: number[] = [];
  const linea = (s = "") => { for (const ch of s.normalize("NFD").replace(/[̀-ͯ]/g, "") + "\n") b.push(ch.charCodeAt(0) & 0xff); };
  b.push(ESC, 0x40, ESC, 0x45, 0x01, ESC, 0x61, 0x01, GS, 0x21, 0x11);
  linea("TURKANA");
  b.push(GS, 0x21, 0x00);
  linea("=".repeat(W));
  linea("PAGINA DE PRUEBA");
  linea();
  linea(new Date().toLocaleString("es-MX"));
  linea(destino);
  linea("=".repeat(W));
  linea("Turkana POS de escritorio");
  linea("imprime directo, sin dialogo.");
  b.push(ESC, 0x45, 0x00, ESC, 0x64, 0x03, GS, 0x56, 0x42, 0x00);
  let bin = "";
  for (const x of b) bin += String.fromCharCode(x);
  return btoa(bin);
}

export function BarraImpresion() {
  const [estado, setEstado] = useState<Estado>({ nombre: null, contesta: null, pendientes: 0, fallidos: 0 });
  const [ultimo, setUltimo] = useState<UltimoTicket | null>(null);
  const [aviso, setAviso] = useState<{ ok: boolean; texto: string } | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [folio, setFolio] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const avisar = (ok: boolean, texto: string) => {
    setAviso({ ok, texto });
    setTimeout(() => setAviso((a) => (a?.texto === texto ? null : a)), 6000);
  };

  const revisar = useCallback(async () => {
    setUltimo(await ultimoTicket());
    const imp = await impresoraDeLaCaja();
    if (!imp) { setEstado({ nombre: null, contesta: null, pendientes: 0, fallidos: 0 }); return; }
    const contesta = await window.turkana.impresora.probar(imp.host, imp.port);
    let pendientes = 0, fallidos = 0;
    if (navigator.onLine) {
      const [p, f] = await Promise.all([
        db.from("print_jobs").select("id", { count: "exact", head: true }).eq("printer_id", imp.id).in("status", ["pending", "printing"]),
        db.from("print_jobs").select("id", { count: "exact", head: true }).eq("printer_id", imp.id).eq("status", "error"),
      ]);
      pendientes = p.count ?? 0;
      fallidos = f.count ?? 0;
    }
    setEstado({ nombre: imp.name, contesta, pendientes, fallidos });
  }, []);

  useEffect(() => {
    void revisar();
    const t = setInterval(() => void revisar(), 30_000);
    const h = () => void revisar();
    window.addEventListener("turkana-print", h);
    window.addEventListener("online", h);
    return () => { clearInterval(t); window.removeEventListener("turkana-print", h); window.removeEventListener("online", h); };
  }, [revisar]);

  async function conOcupado(fn: () => Promise<void>) {
    setOcupado(true);
    try { await fn(); } catch (e) { avisar(false, e instanceof Error ? e.message : String(e)); } finally { setOcupado(false); void revisar(); }
  }

  const reimprimirUltimo = () => conOcupado(async () => {
    const u = await ultimoTicket();
    if (!u) { avisar(false, "Todavía no ha salido ningún ticket en esta caja."); return; }
    const r = await imprimirDirecto(u.payloadB64);
    if (r.ok) avisar(true, `Reimpreso: ${u.label}`);
    else avisar(false, `No salió: ${r.error}`);
  });

  const prueba = () => conOcupado(async () => {
    const imp = await impresoraDeLaCaja();
    const r = await imprimirDirecto(paginaDePrueba(imp ? `${imp.name} · ${imp.host}:${imp.port}` : ""));
    if (r.ok) avisar(true, "Página de prueba enviada.");
    else avisar(false, `No salió: ${r.error}`);
  });

  const reimprimirVenta = (e: React.FormEvent) => {
    e.preventDefault();
    void conOcupado(async () => {
      const order = await loadOrderByNumber(db, folio);
      if (!order) { avisar(false, `No hay ninguna venta con el folio ${normalizarFolio(folio)}.`); return; }
      const r = await printReceipt(receiptFromOrder(order));
      avisar(true, r.fallback ? `Ticket de ${order.order_number} por la impresora de Windows.` : `Reimpreso: ${order.order_number}`);
      setBuscando(false);
      setFolio("");
    });
  };

  // El menú de arriba y las teclas F llegan por aquí.
  const acciones = useRef({ reimprimirUltimo, prueba });
  acciones.current = { reimprimirUltimo, prueba };
  useEffect(() => {
    const h = (e: Event) => {
      const a = (e as CustomEvent<AccionImpresora>).detail;
      if (a === "ultimo") void acciones.current.reimprimirUltimo();
      else if (a === "prueba") void acciones.current.prueba();
      else setBuscando(true);
    };
    window.addEventListener("turkana-impresora-accion", h);
    return () => window.removeEventListener("turkana-impresora-accion", h);
  }, []);

  const reintentarFallidos = () => conOcupado(async () => {
    const imp = await impresoraDeLaCaja();
    if (!imp) return;
    const { error } = await db.from("print_jobs")
      .update({ status: "pending", attempts: 0, error: null })
      .eq("printer_id", imp.id).eq("status", "error");
    if (error) throw new Error(error.message);
    avisar(true, "Los tickets fallidos volvieron a la cola.");
  });

  const boton = "flex items-center gap-1.5 px-2.5 py-1 text-xs text-ink/70 transition-colors hover:bg-sand hover:text-ink disabled:opacity-40";
  const punto = estado.contesta === null ? "bg-ink/20" : estado.contesta ? "bg-emerald-500" : "bg-red-500";

  return (
    <div className="relative flex items-center gap-1 border-b border-ink/10 bg-white px-4 py-1">
      <span className="flex items-center gap-2 pr-3 text-xs text-muted">
        <span className={`h-2 w-2 rounded-full ${punto}`} />
        <Printer className="h-3.5 w-3.5" strokeWidth={1.5} />
        {estado.nombre
          ? `${estado.nombre} · ${estado.contesta ? "lista" : estado.contesta === false ? "no contesta" : "…"}`
          : "Sin impresora con IP"}
      </span>
      <span className="h-4 w-px bg-ink/10" />
      <button onClick={reimprimirUltimo} disabled={ocupado || !ultimo} className={boton} title={ultimo ? `${ultimo.label} · ${new Date(ultimo.impresoEl).toLocaleTimeString("es-MX")}` : ""}>
        <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} /> Reimprimir último
      </button>
      <button onClick={() => setBuscando((v) => !v)} disabled={ocupado} className={boton}>
        <Search className="h-3.5 w-3.5" strokeWidth={1.5} /> Reimprimir venta…
      </button>
      <button onClick={prueba} disabled={ocupado} className={boton}>
        <FileText className="h-3.5 w-3.5" strokeWidth={1.5} /> Página de prueba
      </button>
      <span className="h-4 w-px bg-ink/10" />
      <span className="flex items-center gap-1.5 px-2.5 text-xs text-muted">
        <ListOrdered className="h-3.5 w-3.5" strokeWidth={1.5} />
        Cola: {estado.pendientes} pendiente{estado.pendientes === 1 ? "" : "s"}
        {estado.fallidos > 0 && <span className="text-red-700"> · {estado.fallidos} fallido{estado.fallidos === 1 ? "" : "s"}</span>}
      </span>
      {estado.fallidos > 0 && (
        <button onClick={reintentarFallidos} disabled={ocupado} className={boton}>Reintentar</button>
      )}
      {aviso && (
        <span className={`ml-auto text-xs ${aviso.ok ? "text-emerald-700" : "text-red-700"}`}>{aviso.texto}</span>
      )}

      {buscando && (
        <form onSubmit={reimprimirVenta} className="absolute left-60 top-full z-20 mt-1 flex items-center gap-2 border border-ink/10 bg-white p-3 shadow-lg">
          <input
            autoFocus value={folio} onChange={(e) => setFolio(e.target.value)}
            placeholder="Folio (TK-000123 o sólo 123)"
            className="w-64 border border-sand bg-cream px-3 py-2 text-sm uppercase outline-none focus:border-gold"
          />
          <button type="submit" disabled={ocupado || !folio.trim()} className="bg-ink px-4 py-2 text-xs uppercase tracking-wider text-cream disabled:opacity-50">
            Imprimir
          </button>
          <button type="button" onClick={() => setBuscando(false)} className="p-1 text-muted hover:text-ink"><X className="h-4 w-4" /></button>
        </form>
      )}
    </div>
  );
}
