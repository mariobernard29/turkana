import { applyMovement as aplicar, type MovementInput } from "@turkana/core/admin-inventario";
import { ctx } from "../../../personal";

export const applyMovement = (input: MovementInput) => aplicar(ctx(), input);
