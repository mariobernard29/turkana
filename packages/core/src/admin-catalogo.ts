// El catálogo del panel admin: productos, tallas, fotos y categorías.
//
// Cada función recibe `ctx` con el cliente de Supabase y quién la llama. La web
// le pasa la llave de servicio (app/admin/productos/actions.ts); la caja de
// escritorio, la sesión de quien entró, y entonces manda la RLS: escribir el
// catálogo pide el permiso inventario.ajustar.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { slugify } from "./slug";
import { fetchAll } from "./paginate";

export type AdminCtx = { db: SupabaseClient<Database>; staffId: string; role?: string | null; fullName?: string };
type Ctx = AdminCtx;
type Res = { ok: boolean; error?: string };

export type VariantInput = {
  id?: string;
  sku: string;
  price: number; // en pesos
  compareAt?: number | null;
  attributes: Record<string, string>;
};

export type ImageInput = {
  id?: string;
  storage_path: string;
  position: number;
};

export type ProductInput = {
  id?: string;
  name: string;
  slug: string;
  sku?: string | null;
  short_description?: string | null;
  long_description?: string | null;
  material?: string | null;
  stone?: string | null;
  weight_grams?: number | null;
  category_id?: string | null;
  collection_id?: string | null;
  tags: string[];
  seo_title?: string | null;
  seo_description?: string | null;
  status: "draft" | "active" | "archived";
  is_featured: boolean;
  hidden_online?: boolean;
  track_inventory?: boolean;
  variants: VariantInput[];
  images: ImageInput[];
  removedVariantIds?: string[];
};

const toCents = (pesos: number) => Math.round(pesos * 100);

// El código es único entre tallas vivas: sin traducir, el choque llega como
// "duplicate key value violates unique constraint", que no dice qué hacer.
function variantError(sku: string, error: { code?: string; message: string }): string {
  if (error.code === "23505") return `El código ${sku} ya lo tiene otra pieza del catálogo`;
  return `Talla ${sku}: ${error.message}`;
}

export async function saveProduct(
  ctx: Ctx,
  input: ProductInput,
): Promise<{ ok: boolean; id?: string; error?: string }> {
  const { db, staffId } = ctx;

  if (!input.name?.trim()) return { ok: false, error: "El nombre es obligatorio" };
  if (!input.slug?.trim()) return { ok: false, error: "El slug es obligatorio" };
  if (input.variants.length === 0)
    return { ok: false, error: "Agrega al menos una variante (SKU + precio)" };
  // Cada talla se identifica por su código: sin él no se puede cobrar ni contar.
  const sinCodigo = input.variants.find((v) => !v.sku?.trim());
  if (sinCodigo)
    return { ok: false, error: `Falta el código de la talla${sinCodigo.attributes?.talla ? ` ${sinCodigo.attributes.talla}` : ""}` };
  const codigos = input.variants.map((v) => v.sku.trim().toUpperCase());
  if (new Set(codigos).size !== codigos.length)
    return { ok: false, error: "Hay dos tallas con el mismo código" };

  const productRow = {
    name: input.name.trim(),
    slug: input.slug.trim(),
    sku: input.sku || null,
    short_description: input.short_description || null,
    long_description: input.long_description || null,
    material: input.material || null,
    stone: input.stone || null,
    weight_grams: input.weight_grams ?? null,
    category_id: input.category_id || null,
    collection_id: input.collection_id || null,
    tags: input.tags ?? [],
    seo_title: input.seo_title || null,
    seo_description: input.seo_description || null,
    status: input.status,
    is_featured: input.is_featured,
    hidden_online: input.hidden_online ?? true,
    track_inventory: input.track_inventory ?? true,
  };

  // ── Producto ───────────────────────────────────────────────
  let productId = input.id;
  if (productId) {
    const { error } = await db.from("products").update(productRow).eq("id", productId);
    if (error) return { ok: false, error: error.message };
  } else {
    const { data, error } = await db
      .from("products")
      .insert({ ...productRow, created_by: staffId })
      .select("id")
      .single();
    if (error) return { ok: false, error: error.message };
    productId = (data as { id: string }).id;
  }

  // ── Almacenes (para crear stock 0 de variantes nuevas) ─────
  const { data: locs } = await db.from("inventory_locations").select("id");
  const locationIds = ((locs as { id: string }[]) ?? []).map((l) => l.id);

  // ── Variantes ──────────────────────────────────────────────
  for (const v of input.variants) {
    const vrow = {
      product_id: productId,
      sku: v.sku.trim(),
      price_cents: toCents(v.price),
      compare_at_cents: v.compareAt ? toCents(v.compareAt) : null,
      attributes: v.attributes ?? {},
    };
    if (v.id) {
      const { error } = await db.from("product_variants").update(vrow).eq("id", v.id);
      if (error) return { ok: false, error: variantError(v.sku, error) };
    } else {
      const { data, error } = await db
        .from("product_variants")
        .insert(vrow)
        .select("id")
        .single();
      if (error) return { ok: false, error: variantError(v.sku, error) };
      // Stock inicial 0 en cada almacén.
      const variantId = (data as { id: string }).id;
      if (locationIds.length) {
        await db.from("stock_levels").upsert(
          locationIds.map((location_id) => ({
            variant_id: variantId,
            location_id,
            quantity: 0,
          })),
          { onConflict: "variant_id,location_id", ignoreDuplicates: true },
        );
      }
    }
  }

  // Variantes eliminadas → desactivar (no borrar, pueden estar en órdenes).
  for (const id of input.removedVariantIds ?? []) {
    await db.from("product_variants")
      .update({ is_active: false, deleted_at: new Date().toISOString() })
      .eq("id", id);
  }

  // ── Imágenes ───────────────────────────────────────────────
  for (const img of input.images) {
    if (img.id) {
      await db.from("product_images").update({ position: img.position }).eq("id", img.id);
    } else {
      await db.from("product_images").insert({
        product_id: productId,
        storage_path: img.storage_path,
        position: img.position,
      });
    }
  }
  return { ok: true, id: productId };
}

// Eliminar producto (soft delete): lo oculta del catálogo y desactiva variantes.
export async function deleteProduct(
  ctx: Ctx,
  id: string): Promise<{ ok: boolean; error?: string }> {
  const { db } = ctx;
  const now = new Date().toISOString();
  const { error } = await db.from("products").update({ deleted_at: now, status: "archived" }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  await db.from("product_variants").update({ is_active: false, deleted_at: now }).eq("product_id", id);
  return { ok: true };
}

// Suspender / reactivar rápido (cambia el estado sin abrir el formulario).
export async function setProductStatus(
  ctx: Ctx,
  id: string,
  status: "active" | "archived" | "draft",
): Promise<{ ok: boolean; error?: string }> {
  const { db } = ctx;
  const { error } = await db.from("products").update({ status }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function deleteProductImage(
  ctx: Ctx,
  imageId: string,
  storagePath: string,
): Promise<{ ok: boolean }> {
  const { db } = ctx;
  await db.from("product_images").delete().eq("id", imageId);
  await db.storage.from("product-images").remove([storagePath]);
  return { ok: true };
}

// Publicar / quitar de la tienda en línea desde la lista, sin abrir el producto.
// La tienda se llena a mano: todo nace oculto y aquí se va eligiendo qué sale.
//
// Para publicar se exige lo mínimo que la tienda necesita para no verse rota:
// estado activo, al menos una foto y al menos una talla a la venta. Quitar de la
// tienda nunca se bloquea.
export async function setProductOnline(
  ctx: Ctx,
  id: string,
  visible: boolean,
): Promise<{ ok: boolean; error?: string }> {
  const { db } = ctx;

  if (visible) {
    const { data } = await db
      .from("products")
      .select("status, categories(name, hidden_online), product_images(id), product_variants(id, is_active)")
      .eq("id", id)
      .maybeSingle();
    const p = data as unknown as {
      status: string;
      categories: { name: string; hidden_online: boolean } | { name: string; hidden_online: boolean }[] | null;
      product_images: { id: string }[];
      product_variants: { id: string; is_active: boolean }[];
    } | null;
    if (!p) return { ok: false, error: "La pieza ya no existe" };
    if (p.status !== "active")
      return { ok: false, error: "Primero ponla en Activo: en borrador o archivada no sale en la tienda" };
    if ((p.product_images ?? []).length === 0)
      return { ok: false, error: "Súbele al menos una foto antes de publicarla" };
    if (!(p.product_variants ?? []).some((v) => v.is_active))
      return { ok: false, error: "No tiene ninguna talla a la venta" };
    const cat = Array.isArray(p.categories) ? p.categories[0] : p.categories;
    if (cat?.hidden_online)
      return { ok: false, error: `Su categoría “${cat.name}” está oculta en la tienda: muéstrala primero` };
  }

  const { error } = await db.from("products").update({ hidden_online: !visible }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

// ── Categorías ───────────────────────────────────────────────────────────────
export async function createCategory(
  ctx: Ctx,
  input: { name: string; parentId?: string | null }): Promise<Res> {
  const { db } = ctx;
  if (!input.name.trim()) return { ok: false, error: "El nombre es obligatorio" };
  const { error } = await db.from("categories").insert({
    name: input.name.trim(), slug: slugify(input.name), parent_id: input.parentId || null,
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function updateCategory(
  ctx: Ctx,
  input: { id: string; name: string; parentId?: string | null; hiddenOnline?: boolean }): Promise<Res> {
  const { db } = ctx;
  if (!input.name.trim()) return { ok: false, error: "El nombre es obligatorio" };
  const patch = {
    name: input.name.trim(), slug: slugify(input.name), parent_id: input.parentId || null,
    ...(input.hiddenOnline !== undefined ? { hidden_online: input.hiddenOnline } : {}),
  };
  const { error } = await db.from("categories").update(patch).eq("id", input.id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function deleteCategory(
  ctx: Ctx,
  id: string): Promise<Res> {
  const { db } = ctx;
  // Soft delete + desvincula productos de esta categoría.
  await db.from("products").update({ category_id: null }).eq("category_id", id);
  const { error } = await db.from("categories").update({ deleted_at: new Date().toISOString() }).eq("id", id);
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

// ── Lecturas de las pantallas ─────────────────────────────────────────────────
export type ProductFilters = { cat?: string; estado?: string; tienda?: string };
export const PRODUCT_STATUSES = ["draft", "active", "archived"] as const;
export const PRODUCT_STATUS_LABEL: Record<string, string> = { draft: "Borrador", active: "Activo", archived: "Archivado" };

export type ProductListRow = {
  id: string; name: string; sku: string | null; status: string; hidden_online: boolean;
  categories: { name: string } | { name: string }[] | null;
  product_variants: { price_cents: number }[];
  product_images: { id: string }[];
};

// Filtros en la consulta: filtrar después filtraría un conjunto ya truncado y el
// conteo mentiría. Y por páginas: son más de mil piezas.
export async function loadProductsList(db: SupabaseClient<Database>, f: ProductFilters = {}): Promise<ProductListRow[]> {
  return fetchAll<ProductListRow>((from, to) => {
    let q = db
      .from("products")
      .select("id, name, sku, status, hidden_online, categories(name), product_variants(price_cents), product_images(id)")
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .range(from, to);
    if (f.cat) q = q.eq("category_id", f.cat);
    if (f.estado && (PRODUCT_STATUSES as readonly string[]).includes(f.estado)) q = q.eq("status", f.estado);
    if (f.tienda === "publicados") q = q.eq("hidden_online", false);
    if (f.tienda === "ocultos") q = q.eq("hidden_online", true);
    return q;
  });
}

export type CategoryRow = { id: string; name: string; slug: string; parent_id: string | null; hidden_online: boolean };

export async function loadCategories(db: SupabaseClient<Database>): Promise<CategoryRow[]> {
  const { data, error } = await db.from("categories").select("id, name, slug, parent_id, hidden_online").is("deleted_at", null).order("name");
  if (error) throw new Error(error.message);
  return (data as unknown as CategoryRow[]) ?? [];
}

export async function loadProductFormRefs(db: SupabaseClient<Database>) {
  const [cat, col] = await Promise.all([
    db.from("categories").select("id, name").is("deleted_at", null).order("name"),
    db.from("collections").select("id, name").is("deleted_at", null).order("position").limit(1).maybeSingle(),
  ]);
  return {
    categories: (cat.data as unknown as { id: string; name: string }[]) ?? [],
    featuredCollection: (col.data as unknown as { id: string; name: string } | null) ?? null,
  };
}

type RawProduct = {
  id: string; name: string; slug: string; sku: string | null;
  short_description: string | null; long_description: string | null;
  material: string | null; stone: string | null; weight_grams: number | null;
  category_id: string | null; collection_id: string | null; tags: string[] | null;
  seo_title: string | null; seo_description: string | null;
  status: "draft" | "active" | "archived"; is_featured: boolean;
  hidden_online: boolean | null; track_inventory: boolean | null;
  product_variants: { id: string; sku: string; price_cents: number; compare_at_cents: number | null; attributes: Record<string, string> | null; is_active: boolean }[];
  product_images: { id: string; storage_path: string; position: number }[];
};

/** El producto como lo pide el formulario de edición, o null si no existe. */
export async function loadProductForEdit(db: SupabaseClient<Database>, id: string) {
  const { data, error } = await db
    .from("products")
    .select("*, product_variants(id, sku, price_cents, compare_at_cents, attributes, is_active), product_images(id, storage_path, position)")
    .eq("id", id).is("deleted_at", null).maybeSingle();
  if (error) throw new Error(error.message);
  const product = data as unknown as RawProduct | null;
  if (!product) return null;
  return {
    id: product.id, name: product.name, slug: product.slug, sku: product.sku,
    short_description: product.short_description, long_description: product.long_description,
    material: product.material, stone: product.stone, weight_grams: product.weight_grams,
    category_id: product.category_id, collection_id: product.collection_id, tags: product.tags ?? [],
    seo_title: product.seo_title, seo_description: product.seo_description,
    status: product.status, is_featured: product.is_featured,
    hidden_online: product.hidden_online ?? false, track_inventory: product.track_inventory ?? true,
    variants: (product.product_variants ?? []).filter((v) => v.is_active).map((v) => ({
      id: v.id, sku: v.sku, price_cents: v.price_cents, compare_at_cents: v.compare_at_cents, attributes: v.attributes ?? {},
    })),
    images: (product.product_images ?? []).sort((a, b) => a.position - b.position).map((i) => ({ id: i.id, storage_path: i.storage_path })),
  };
}
