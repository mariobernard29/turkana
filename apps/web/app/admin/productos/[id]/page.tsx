import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";
import { createAdminClient } from "@/lib/supabase/admin";
import { ProductForm } from "@/components/admin/product-form";
import { loadProductForEdit, loadProductFormRefs } from "@turkana/core/admin-catalogo";

export const dynamic = "force-dynamic";

export default async function EditProductPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const db = createAdminClient();
  const [initial, { categories, featuredCollection }] = await Promise.all([
    loadProductForEdit(db, id).catch(() => null),
    loadProductFormRefs(db),
  ]);
  if (!initial) notFound();
  const product = initial;

  return (
    <div>
      <Link href="/admin/productos" className="mb-4 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ChevronLeft className="h-4 w-4" /> Productos
      </Link>
      <h1 className="mb-8 text-3xl text-ink">{product.name}</h1>
      <ProductForm initial={initial} categories={categories} featuredCollection={featuredCollection} />
    </div>
  );
}
