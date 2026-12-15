"use server";

// Envolturas de la web sobre @turkana/core/admin-ajustes (contenido de inicio).
import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import * as aj from "@turkana/core/admin-ajustes";
import type { BannerSlide } from "@/lib/site-content";

export type CollectionContent = aj.CollectionContent;

async function ctx() {
  const staff = await requireStaff();
  return { db: createAdminClient(), staffId: staff.id, role: staff.role, fullName: staff.fullName };
}

function revalidate() {
  revalidatePath("/");
  revalidatePath("/admin/ajustes/contenido");
}

// Devuelve los paths crudos para la UI del admin (no las URLs absolutas).
export async function getHomeContent(): Promise<{ heroPaths: string[]; bannerSlides: BannerSlide[] }> {
  await requireStaff();
  return aj.loadHomeContent(createAdminClient());
}

export async function updateHeroImages(paths: string[]): Promise<{ ok: boolean; error?: string }> {
  const r = await aj.updateHeroImages(await ctx(), paths);
  if (r.ok) revalidate();
  return r;
}

export async function getFeaturedCollectionContent(): Promise<CollectionContent | null> {
  await requireStaff();
  return aj.loadFeaturedCollectionContent(createAdminClient());
}

export async function updateFeaturedCollectionContent(input: aj.CollectionContentInput): Promise<{ ok: boolean; error?: string }> {
  const { slug, ...r } = await aj.updateFeaturedCollectionContent(await ctx(), input);
  if (r.ok) {
    revalidate();
    if (slug) revalidatePath(`/coleccion/${slug}`);
  }
  return r;
}

export async function updateBannerSlides(slides: BannerSlide[]): Promise<{ ok: boolean; error?: string }> {
  const r = await aj.updateBannerSlides(await ctx(), slides);
  if (r.ok) revalidate();
  return r;
}
