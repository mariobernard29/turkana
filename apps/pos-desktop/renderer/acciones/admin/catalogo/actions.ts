import * as c from "@turkana/core/admin-catalogo";
import { ctx } from "../../../personal";

export const createCategory = (input: { name: string; parentId?: string | null }) => c.createCategory(ctx(), input);
export const updateCategory = (input: { id: string; name: string; parentId?: string | null; hiddenOnline?: boolean }) => c.updateCategory(ctx(), input);
export const deleteCategory = (id: string) => c.deleteCategory(ctx(), id);
