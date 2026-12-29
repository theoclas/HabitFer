import { daysInMonth, isDateKey, type DateKey } from './dates';
import { cents, dec, moneyStr, ZERO, type Dec, type DecLike } from './decimal';
import { EngineError } from './errors';
import { occurrencesBetween, type RecurrenceRule } from './recurrence';

/**
 * El presupuesto de un mes: lo que entra, los gastos fijos, el ahorro y los pagos de deudas, y lo que te queda. Cada
 * línea es un fijo (con su regla de fechas) o un valor con fechas dadas (las cuotas de un crédito, el pago de una
 * tarjeta). Solo cuenta lo que cae en ese mes: la prima de junio suma en junio.
 */

export const BUDGET_KINDS = ['INCOME', 'EXPENSE', 'SAVINGS', 'DEBT'] as const;
export type BudgetKind = (typeof BUDGET_KINDS)[number];

export interface BudgetLine {
  name: string;
  kind: BudgetKind;
  /** Valor de cada vez. */
  amount: DecLike;
  /** Un fijo: cuándo se repite. */
  rule?: RecurrenceRule | null;
  /** O fechas dadas (cuotas, pagos de tarjeta), con su valor si cambia. */
  dates?: { date: DateKey; amount?: DecLike | null }[];
  /** En las deudas: si es una tarjeta (para «sin las tarjetas te quedarían…»). */
  card?: boolean;
  /** Un ingreso que no es de cada mes (prima, cesantías…). */
  extra?: boolean;
  estimated?: boolean;
  ref?: string;
}

export interface BudgetLineOut {
  name: string;
  kind: BudgetKind;
  /** Lo de ese mes (valor × veces). */
  total: string;
  times: number;
  dates: DateKey[];
  card: boolean;
  extra: boolean;
  estimated: boolean;
  ref?: string;
}

export interface MonthBudget {
  month: string;
  income: string;
  /** De los ingresos, lo extraordinario. */
  extraIncome: string;
  expense: string;
  savings: string;
  debt: string;
  /** De las deudas, lo que va a tarjetas. */
  debtCards: string;
  /** Lo que te queda: ingresos − gastos − ahorro − deudas. */
  available: string;
  /** Lo que te quedaría sin los pagos de las tarjetas. */
  availableWithoutCards: string;
  lines: BudgetLineOut[];
}

/** «2027-06» → del 1 al 30 de junio. */
export function monthRange(month: string): { from: DateKey; to: DateKey } {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12)
    throw new EngineError(
      'INVALID_DATE',
      'El mes no es válido (usa AAAA-MM).',
      'month',
    );
  const y = Number(m[1]);
  const mo = Number(m[2]);
  return {
    from: `${month}-01`,
    to: `${month}-${String(daysInMonth(y, mo - 1)).padStart(2, '0')}`,
  };
}

export function monthBudget(lines: BudgetLine[], month: string): MonthBudget {
  const { from, to } = monthRange(month);
  const sums: Record<BudgetKind, Dec> = {
    INCOME: ZERO,
    EXPENSE: ZERO,
    SAVINGS: ZERO,
    DEBT: ZERO,
  };
  let debtCards = ZERO;
  let extraIncome = ZERO;
  const out: BudgetLineOut[] = [];
  for (const line of lines) {
    if (!(BUDGET_KINDS as readonly string[]).includes(line.kind))
      throw new EngineError(
        'INVALID_INPUT',
        'Una línea del presupuesto no es válida.',
        'kind',
      );
    const each = cents(line.amount);
    let total = ZERO;
    const dates: DateKey[] = [];
    if (line.rule) {
      for (const o of occurrencesBetween(line.rule, from, to)) {
        dates.push(o.date);
        total = total.plus(each);
      }
    }
    for (const d of line.dates ?? []) {
      if (!isDateKey(d.date) || d.date < from || d.date > to) continue;
      dates.push(d.date);
      total = total.plus(
        d.amount !== null && d.amount !== undefined ? cents(d.amount) : each,
      );
    }
    if (!dates.length) continue;
    sums[line.kind] = sums[line.kind].plus(total);
    if (line.kind === 'DEBT' && line.card) debtCards = debtCards.plus(total);
    if (line.kind === 'INCOME' && line.extra)
      extraIncome = extraIncome.plus(total);
    out.push({
      name: line.name,
      kind: line.kind,
      total: moneyStr(total),
      times: dates.length,
      dates: dates.sort(),
      card: Boolean(line.card),
      extra: Boolean(line.extra),
      estimated: Boolean(line.estimated),
      ...(line.ref ? { ref: line.ref } : {}),
    });
  }
  const available = sums.INCOME.minus(sums.EXPENSE)
    .minus(sums.SAVINGS)
    .minus(sums.DEBT);
  return {
    month,
    income: moneyStr(sums.INCOME),
    extraIncome: moneyStr(extraIncome),
    expense: moneyStr(sums.EXPENSE),
    savings: moneyStr(sums.SAVINGS),
    debt: moneyStr(sums.DEBT),
    debtCards: moneyStr(debtCards),
    available: moneyStr(available),
    availableWithoutCards: moneyStr(available.plus(debtCards)),
    lines: out.sort(
      (a, b) =>
        BUDGET_KINDS.indexOf(a.kind) - BUDGET_KINDS.indexOf(b.kind) ||
        dec(b.total).comparedTo(dec(a.total)),
    ),
  };
}
