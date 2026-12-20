// Productos e inventario. Las pantallas son las del admin web
// (apps/web/components/admin) tal cual; aquí sólo se cargan sus datos con la
// sesión de quien entró, como hacían las páginas de servidor de la web.
import { useState } from "react";
import { ChevronLeft, Plus } from "lucide-react";
import {
  loadCategories, loadProductForEdit, loadProductFormRefs, loadProductsList,
  PRODUCT_STATUS_LABEL, PRODUCT_STATUSES, type ProductFilters,
} from "@turkana/core/admin-catalogo";
import { loadInventory } from "@turkana/core/admin-inventario";
import { useLiveRefresh } from "@turkana/pos-ui/plataforma";
import { CategoriesManager } from "@/components/admin/categories-manager";
import { ProductsTable, type ProductRow } from "@/components/admin/products-table";
import { ProductsExcel } from "@/components/admin/products-excel";
import { ProductForm } from "@/components/admin/product-form";
import { InventoryManager } from "@/components/admin/inventory-manager";
import Link from "../shims/next-link";
import { db } from "../supabase";
import { navegar } from "../eventos";
import { Cargando, useDatos } from "./comun";

const inputCls = "rounded-lg border border-ink/15 bg-white px-3 py-2 text-sm outline-none focus:border-gold";

export function Productos({ params }: { params: URLSearchParams }) {
  useLiveRefresh(["products", "product_variants", "categories", "stock_levels"]);
  const f: ProductFilters = { cat: params.get("cat") ?? undefined, estado: params.get("estado") ?? undefined, tienda: params.get("tienda") ?? undefined };
  const clave = params.toString();
  const { datos, error } = useDatos(() => Promise.all([loadProductsList(db, f), loadCategories(db)]), [clave]);
  const [borrador, setBorrador] = useState<ProductFilters>(f);
  if (!datos) return <Cargando error={error} />;
  const [products, categories] = datos;
  const filtrado = Boolean(f.cat || f.estado || f.tienda);
  const publicados = products.filter((p) => !p.hidden_online).length;

  const filtrar = (e: React.FormEvent) => {
    e.preventDefault();
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(borrador)) if (v) q.set(k, v);
    navegar(`/admin/productos${q.size ? `?${q}` : ""}`);
  };

  return (
    <div>
      <details className="mb-8 rounded-2xl border border-ink/10 bg-white p-4">
        <summary className="cursor-pointer select-none text-sm font-medium text-ink">
          Categorías <span className="text-muted">({categories.length})</span>
        </summary>
        <div className="mt-4"><CategoriesManager categories={categories} /></div>
      </details>

      <div className="mb-8 flex items-center justify-between">
        <div>
          <h1 className="text-3xl text-ink">Productos</h1>
          <p className="mt-1 text-sm text-muted">
            {products.length} piezas {filtrado ? "en el filtro" : "en catálogo"} · <span className={publicados > 0 ? "text-ink" : undefined}>{publicados} en la tienda en línea</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ProductsExcel />
          <Link href="/admin/productos/nuevo" className="flex items-center gap-2 rounded-full bg-ink px-5 py-2.5 text-sm uppercase tracking-widest text-cream transition-colors hover:bg-gold-dark">
            <Plus className="h-4 w-4" /> Nuevo
          </Link>
        </div>
      </div>

      <form onSubmit={filtrar} className="mb-6 flex flex-wrap items-end gap-3">
        <div>
          <label className="mb-1 block text-xs uppercase tracking-wider text-muted">Categoría</label>
          <select value={borrador.cat ?? ""} onChange={(e) => setBorrador({ ...borrador, cat: e.target.value })} className={inputCls}>
            <option value="">Todas</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs uppercase tracking-wider text-muted">Estado</label>
          <select value={borrador.estado ?? ""} onChange={(e) => setBorrador({ ...borrador, estado: e.target.value })} className={inputCls}>
            <option value="">Todos</option>
            {PRODUCT_STATUSES.map((s) => <option key={s} value={s}>{PRODUCT_STATUS_LABEL[s]}</option>)}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs uppercase tracking-wider text-muted">Tienda en línea</label>
          <select value={borrador.tienda ?? ""} onChange={(e) => setBorrador({ ...borrador, tienda: e.target.value })} className={inputCls}>
            <option value="">Todas</option>
            <option value="publicados">Publicadas</option>
            <option value="ocultos">Ocultas</option>
          </select>
        </div>
        <button type="submit" className="rounded-full bg-ink px-6 py-2 text-sm uppercase tracking-widest text-cream hover:bg-gold-dark">Filtrar</button>
        {filtrado && <button type="button" onClick={() => { setBorrador({}); navegar("/admin/productos"); }} className="px-2 py-2 text-sm text-muted hover:text-ink">Limpiar</button>}
      </form>

      {products.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-ink/15 bg-white p-16 text-center">
          <p className="font-serif text-xl text-ink">{filtrado ? "Sin productos en este filtro" : "Aún no hay productos"}</p>
        </div>
      ) : (
        <ProductsTable products={products as unknown as ProductRow[]} />
      )}
    </div>
  );
}

export function ProductoEditar({ id }: { id: string }) {
  const { datos, error } = useDatos(() => Promise.all([loadProductForEdit(db, id), loadProductFormRefs(db)]), [id]);
  if (!datos) return <Cargando error={error} />;
  const [initial, refs] = datos;
  if (!initial) return <p className="text-sm text-muted">Ese producto ya no existe.</p>;
  return (
    <div>
      <Link href="/admin/productos" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ChevronLeft className="h-4 w-4" /> Productos
      </Link>
      <h1 className="mb-8 text-3xl text-ink">{initial.name}</h1>
      {/* key: si llega otra versión del producto, el formulario arranca de cero con ella. */}
      <ProductForm key={initial.id} initial={initial} categories={refs.categories} featuredCollection={refs.featuredCollection} />
    </div>
  );
}

export function ProductoNuevo() {
  const { datos, error } = useDatos(() => loadProductFormRefs(db), []);
  if (!datos) return <Cargando error={error} />;
  return (
    <div>
      <Link href="/admin/productos" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ChevronLeft className="h-4 w-4" /> Productos
      </Link>
      <h1 className="mb-8 text-3xl text-ink">Nuevo producto</h1>
      <ProductForm categories={datos.categories} featuredCollection={datos.featuredCollection} />
    </div>
  );
}

export function Inventario() {
  useLiveRefresh(["stock_levels", "product_variants", "products"]);
  const { datos: rows, error } = useDatos(() => loadInventory(db), []);
  if (!rows) return <Cargando error={error} />;
  const totalUnits = rows.reduce((s, r) => s + r.stock, 0);
  return (
    <div>
      <h1 className="mb-1 text-3xl text-ink">Inventario</h1>
      <p className="mb-8 text-sm text-muted">
        {rows.length} variantes · {totalUnits} piezas en total · un solo almacén para el mostrador y la tienda en línea
      </p>
      <InventoryManager rows={rows} />
    </div>
  );
}
