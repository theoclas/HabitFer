/**
 * Ingresos extraordinarios en los formularios: cómo queda la casilla si la persona no la ha tocado. Es la misma regla
 * automática de la API (`fernance-income.utils.ts`), que es la que decide al calcular.
 */
import type { Recurrence } from "./types";

const RECURRING_KEYS = ["prima", "cesantias"];
const MOVEMENT_KEYS = [...RECURRING_KEYS, "reembolsos", "regalos-recibidos"];

/** Un ingreso fijo: lo de una sola vez o una vez al año, la prima y las cesantías. */
export function autoExtraRecurring(frequency: Recurrence, systemKey: string | null | undefined): boolean {
  return frequency === "ONCE" || frequency === "YEARLY" || RECURRING_KEYS.includes(systemKey ?? "");
}

/** Un ingreso suelto: la prima, las cesantías, los reembolsos y los regalos. */
export function autoExtraMovement(systemKey: string | null | undefined): boolean {
  return MOVEMENT_KEYS.includes(systemKey ?? "");
}
