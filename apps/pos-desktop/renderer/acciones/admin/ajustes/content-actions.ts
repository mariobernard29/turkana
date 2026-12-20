// Pareja de app/admin/ajustes/content-actions.ts con la sesión de quien entró.
// Escribir en app_settings pide la migración 0045 (sólo administradores).
import * as aj from "@turkana/core/admin-ajustes";
import { db } from "../../../supabase";
import { ctx } from "../../../personal";

export type CollectionContent = aj.CollectionContent;

export async function getHomeContent() {
  return aj.loadHomeContent(db);
}
export async function updateHeroImages(paths: string[]) {
  return aj.updateHeroImages(ctx(), paths);
}
export async function getFeaturedCollectionContent() {
  return aj.loadFeaturedCollectionContent(db);
}
export async function updateFeaturedCollectionContent(input: aj.CollectionContentInput) {
  const { slug: _slug, ...r } = await aj.updateFeaturedCollectionContent(ctx(), input);
  return r;
}
export async function updateBannerSlides(slides: aj.BannerSlide[]) {
  return aj.updateBannerSlides(ctx(), slides);
}
