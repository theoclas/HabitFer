/**
 * Ingresos de cada mes frente a ingresos extraordinarios (primas, cesantías, un CDT que se liquida, una devolución).
 * Lo extraordinario no cuenta al medir cuánto puedes pagar cada mes. La marca de la persona manda; sin marca, la regla
 * es automática. Pasar plata desde una inversión no es un ingreso: es una transferencia entre tus cuentas.
 */

/** Categorías que por sí solas son extraordinarias en un ingreso fijo. */
const RECURRING_KEYS = new Set(['prima', 'cesantias']);
/** Y en un movimiento suelto, también lo que llega de vez en cuando. */
const MOVEMENT_KEYS = new Set([
  ...RECURRING_KEYS,
  'reembolsos',
  'regalos-recibidos',
]);

type Category = { systemKey?: string | null } | null | undefined;

/**
 * Un ingreso fijo: lo que llega una sola vez siempre es extraordinario; lo demás, lo que marcó la persona o, sin marca,
 * lo que llega una vez al año, la prima y las cesantías.
 */
export function isExtraRecurring(r: {
  type: string;
  frequency: string;
  extraordinary?: boolean | null;
  category?: Category;
}): boolean {
  if (r.type !== 'INCOME') return false;
  if (r.frequency === 'ONCE') return true;
  if (typeof r.extraordinary === 'boolean') return r.extraordinary;
  return (
    r.frequency === 'YEARLY' || RECURRING_KEYS.has(r.category?.systemKey ?? '')
  );
}

/** Un movimiento de ingreso: lo que marcó la persona o, sin marca, por su categoría. */
export function isExtraMovement(
  t: { type: string; extraordinary?: boolean | null },
  category: Category,
): boolean {
  if (t.type !== 'INCOME') return false;
  if (typeof t.extraordinary === 'boolean') return t.extraordinary;
  return MOVEMENT_KEYS.has(category?.systemKey ?? '');
}
