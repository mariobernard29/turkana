// La pareja de apps/web/app/admin/productos/actions.ts en la caja de escritorio:
// las mismas funciones, con la sesión de quien entró (manda la RLS).
import * as c from "@turkana/core/admin-catalogo";
import { ctx } from "../../../personal";

export type { VariantInput, ImageInput, ProductInput } from "@turkana/core/admin-catalogo";

export const saveProduct = (input: c.ProductInput) => c.saveProduct(ctx(), input);
export const deleteProduct = (id: string) => c.deleteProduct(ctx(), id);
export const setProductStatus = (id: string, status: "active" | "archived" | "draft") => c.setProductStatus(ctx(), id, status);
export const deleteProductImage = (imageId: string, storagePath: string) => c.deleteProductImage(ctx(), imageId, storagePath);
export const setProductOnline = (id: string, visible: boolean) => c.setProductOnline(ctx(), id, visible);
