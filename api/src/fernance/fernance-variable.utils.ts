import { toDateKey } from '../common/date.utils';
import type { DateKey } from './engine';
import { DEBT_KEYS, INTEREST_KEYS } from './fernance-balance.utils';
import { occurrenceFor, ruleOf } from './fernance-recurrence.utils';
import { decimalToNumber } from './fernance.utils';

/** Hasta cuánto puede variar un gasto frente al fijo que paga (la luz sube y baja; un café no es el arriendo). */
const MAX_DIFF = 0.5;

type Category = {
  systemKey?: string | null;
  parent?: { systemKey?: string | null } | null;
} | null;

export type VariableTx = {
  id: string;
  amount: Parameters<typeof decimalToNumber>[0];
  date: Date;
  categoryId?: string | null;
  category?: Category;
  account?: { currency: string } | null;
};

export type VariableRecurring = Parameters<typeof ruleOf>[0] & {
  id: string;
  type: string;
  amount: Parameters<typeof decimalToNumber>[0];
  categoryId: string | null;
  occurrences: { dueDate: Date }[];
};

const isDebt = (c: Category | undefined) =>
  [c?.systemKey, c?.parent?.systemKey].some(
    (k) => !!k && (DEBT_KEYS.has(k) || INTEREST_KEYS.has(k)),
  );

/**
 * De los gastos sueltos, cuáles son del día a día. No lo son (ya se cuentan en otra parte):
 * - el pago de un fijo anotado a mano: misma categoría, cerca de una vez que falta por marcar y de un valor parecido.
 *   Cada vez se empareja con un solo gasto, el de valor más cercano;
 * - los que van con la categoría de deudas o de intereses y mora: las deudas ya cuentan con sus cuotas.
 */
export function splitVariable<T extends VariableTx>(
  rows: T[],
  recurrings: VariableRecurring[],
): {
  daily: T[];
  fixed: T[];
  debts: T[];
  /** Cada pago a mano con la vez del fijo que cubre. */
  matched: { tx: T; recurringId: string; dueDate: DateKey }[];
} {
  const matched: { tx: T; recurringId: string; dueDate: DateKey }[] = [];
  const debts = rows.filter((r) => isDebt(r.category));
  const rest = rows.filter((r) => !isDebt(r.category));
  const fixed = new Set<string>();
  const expenses = recurrings.filter(
    (r) => r.type === 'EXPENSE' && r.categoryId,
  );
  const done = new Map(
    expenses.map((r) => [
      r.id,
      new Set<DateKey>(r.occurrences.map((o) => toDateKey(o.dueDate))),
    ]),
  );
  const pairs = rest
    .flatMap((t) =>
      expenses
        .filter((r) => r.categoryId === t.categoryId)
        .map((r) => {
          const expected = decimalToNumber(r.amount);
          const diff = Math.abs(decimalToNumber(t.amount) - expected);
          return { t, r, diff, ratio: expected > 0 ? diff / expected : 1 };
        }),
    )
    .filter((p) => p.ratio <= MAX_DIFF)
    .sort(
      (a, b) =>
        a.diff - b.diff ||
        a.t.date.getTime() - b.t.date.getTime() ||
        a.t.id.localeCompare(b.t.id),
    );
  for (const { t, r } of pairs) {
    if (fixed.has(t.id)) continue;
    const taken = done.get(r.id) as Set<DateKey>;
    const o = occurrenceFor(ruleOf(r), taken, toDateKey(t.date));
    if (!o) continue;
    taken.add(o.dueDate);
    fixed.add(t.id);
    matched.push({ tx: t, recurringId: r.id, dueDate: o.dueDate });
  }
  return {
    daily: rest.filter((r) => !fixed.has(r.id)),
    fixed: rest.filter((r) => fixed.has(r.id)),
    debts,
    matched,
  };
}
