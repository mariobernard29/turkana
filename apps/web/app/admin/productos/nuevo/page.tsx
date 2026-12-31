import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/admin";
import { ProductForm } from "@/components/admin/product-form";
import { loadProductFormRefs } from "@turkana/core/admin-catalogo";

export const dynamic = "force-dynamic";

export default async function NewProductPage() {
  const { categories, featuredCollection } = await loadProductFormRefs(createAdminClient());
  return (
    <div>
      <Link href="/admin/productos" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ChevronLeft className="h-4 w-4" /> Productos
      </Link>
      <h1 className="mb-8 text-3xl text-ink">Nuevo producto</h1>
      <ProductForm categories={categories} featuredCollection={featuredCollection} />
    </div>
  );
}
