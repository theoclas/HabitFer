import { daysBetween, isDateInRange } from './fernance.utils';
import {
  installmentToItem,
  movementTotals,
  paymentToItem,
  sortMovements,
  txToItem,
  type MovementItem,
  type MovementLookups,
  type MovementPayment,
  type MovementTx,
} from './fernance-movements.utils';

export type SummaryInstallment = {
  id: string;
  dueKey: string;
  amount: number;
  status: 'PENDING' | 'PAID' | 'SKIPPED';
  /** Día real del pago (o el día en que se marcó, en pagos viejos). */
  paidKey: string | null;
  /** Valor pagado de verdad; null = el de la cuota. */
  paidAmount: number | null;
  /** Cuenta de donde salió; null = la del crédito. */
  paidAccountId: string | null;
  /** Pagada con «Registrar pago»: cuenta por el pago, no por la cuota. */
  paidByPayments?: boolean;
  /** Lo que los pagos ya cubrieron de una cuota pendiente (pagada en parte). */
  covered?: number;
};

export type SummaryCredit = {
  id: string;
  name: string;
  accountId: string;
  status: 'ACTIVE' | 'PAID_OFF' | 'CANCELLED';
  installments: SummaryInstallment[];
  /** Los pagos activos de «Registrar pago» (cada uno sale una vez de su cuenta). */
  payments?: Omit<MovementPayment, 'creditId' | 'creditName'>[];
  /** Crédito con tasa (`FINANCIAL`): sus cuotas se pagan con «Registrar pago». */
  financial?: boolean;
};

/** Movimientos de la lista vieja del resumen (se conserva para las apps que aún no se actualizan). */
export type Movement = {
  id: string;
  type:
    | 'income'
    | 'installment_paid'
    | 'installment_pending'
    | 'installment_overdue';
  date: string;
  amount: number;
  label: string;
  accountId: string;
  accountName: string;
  creditId?: string;
  creditName?: string;
  installmentId?: string;
  status?: string;
  daysLate?: number;
};

export type DueItem = {
  id: string;
  creditId: string;
  creditName: string;
  accountId: string;
  accountName: string;
  dueDate: string;
  amount: number;
  /** Días de atraso (solo en las vencidas). */
  daysLate?: number;
  /** Cuota de un crédito con tasa: se paga con «Registrar pago», no con «Pagar» (solo si lo es). */
  financial?: boolean;
  /** La moneda del crédito, si no es pesos (`amount` va en esa moneda). */
  currency?: string;
};

export type ProjectionMonth = {
  month: string;
  label: string;
  total: number;
  installments: {
    id: string;
    creditId: string;
    creditName: string;
    dueDate: string;
    amount: number;
  }[];
};

export type SummaryInput = {
  range: { from: string; to: string };
  todayKey: string;
  /** Las cuentas que se miran: una, las de un libro o todas las activas. */
  scope: Set<string>;
  /** La cuenta del filtro (null si se mira un libro o todo). */
  accountId: string | null;
  /** El libro del filtro (null si se mira una cuenta o todo). */
  book: string | null;
  /** Los movimientos del periodo (ya filtrados por fecha). */
  transactions: MovementTx[];
  credits: SummaryCredit[];
  lookups: MovementLookups;
};

const UPCOMING_LIMIT = 6;
const RECENT_LIMIT = 8;
const add = (a: number, b: number) => Math.round((a + b) * 100) / 100;

/**
 * Resumen de un periodo. Reglas:
 * - Ingresos, gastos y ajustes cuentan en su cuenta; una transferencia solo cuenta si cruza el borde de lo que se
 *   mira (de un libro a otro, por ejemplo).
 * - Lo pagado de los créditos cuenta el día real del pago, por el valor que se pagó y en la cuenta de donde salió.
 *   Un pago de «Registrar pago» cuenta una vez (no también por las cuotas que cubrió).
 * - Una cuota pagada en parte solo compromete lo que le falta.
 * - Lo pendiente del periodo es «comprometido». Si el periodo incluye hoy, las vencidas de antes también.
 * - Las vencidas (pendientes con fecha anterior a hoy) salen siempre en su propia lista, sin importar el periodo.
 * - Los créditos cancelados no comprometen nada: sus cuotas pendientes no cuentan.
 */
export function buildSummary(input: SummaryInput) {
  const { range, todayKey, scope, lookups } = input;
  const includesToday = isDateInRange(todayKey, range.from, range.to);
  const nameOf = (id: string) => lookups.accounts.get(id)?.name ?? 'Cuenta';
  const currencyOf = (id: string) =>
    lookups.accounts.get(id)?.currency ?? 'COP';
  // Si se mezclan monedas, los totales van en pesos (con la tasa vigente en la fecha de la cuota).
  const toScope = (amount: number, currency: string, dateKey: string) =>
    lookups.toBase && currency !== 'COP'
      ? (lookups.toBase(amount, currency, dateKey) ?? 0)
      : amount;

  let committed = 0;
  let overdueTotal = 0;
  const legacy: Movement[] = [];
  const items: MovementItem[] = [];
  const overdue: DueItem[] = [];
  const upcoming: DueItem[] = [];
  const projection = new Map<string, ProjectionMonth>();

  for (const tx of input.transactions) {
    if (!isDateInRange(tx.dateKey, range.from, range.to)) continue;
    if (
      !scope.has(tx.accountId) &&
      !(tx.toAccountId && scope.has(tx.toAccountId))
    )
      continue;
    const item = txToItem(tx, lookups, scope);
    items.push(item);
    if (tx.type === 'INCOME') {
      legacy.push({
        id: tx.id,
        type: 'income',
        date: tx.dateKey,
        amount: tx.amount,
        label: item.title,
        accountId: tx.accountId,
        accountName: item.accountName,
      });
    }
  }

  for (const credit of input.credits) {
    for (const p of credit.payments ?? []) {
      if (!scope.has(p.accountId)) continue;
      if (!isDateInRange(p.dateKey, range.from, range.to)) continue;
      const item = paymentToItem(
        { ...p, creditId: credit.id, creditName: credit.name },
        lookups,
        scope,
      );
      items.push(item);
      legacy.push({
        id: p.id,
        type: 'installment_paid',
        date: p.dateKey,
        amount: -p.amount,
        label: item.title,
        accountId: p.accountId,
        accountName: nameOf(p.accountId),
        creditId: credit.id,
        creditName: credit.name,
        status: 'PAID',
      });
    }
    for (const inst of credit.installments) {
      if (inst.status === 'PAID' && inst.paidByPayments) continue;
      if (inst.status === 'PAID') {
        const payAccount = inst.paidAccountId ?? credit.accountId;
        if (!scope.has(payAccount)) continue;
        const key = inst.paidKey ?? inst.dueKey;
        if (!isDateInRange(key, range.from, range.to)) continue;
        const amount = inst.paidAmount ?? inst.amount;
        items.push(
          installmentToItem(
            {
              id: inst.id,
              creditId: credit.id,
              creditName: credit.name,
              dateKey: key,
              amount,
              accountId: payAccount,
            },
            lookups,
            scope,
          ),
        );
        legacy.push({
          id: inst.id,
          type: 'installment_paid',
          date: key,
          amount: -amount,
          label: `Cuota: ${credit.name}`,
          accountId: payAccount,
          accountName: nameOf(payAccount),
          creditId: credit.id,
          creditName: credit.name,
          installmentId: inst.id,
          status: 'PAID',
        });
        continue;
      }
      if (inst.status !== 'PENDING' || credit.status === 'CANCELLED') continue;
      if (!scope.has(credit.accountId)) continue;
      // Lo que falta de la cuota (menos si va pagada en parte).
      const due = add(inst.amount, -(inst.covered ?? 0));
      if (due <= 0) continue;

      const currency = currencyOf(credit.accountId);
      const dueInScope = toScope(due, currency, inst.dueKey);
      const item: DueItem = {
        id: inst.id,
        creditId: credit.id,
        creditName: credit.name,
        accountId: credit.accountId,
        accountName: nameOf(credit.accountId),
        dueDate: inst.dueKey,
        amount: due,
        ...(credit.financial ? { financial: true } : {}),
        ...(currency !== 'COP' ? { currency } : {}),
      };
      const late = inst.dueKey < todayKey;
      if (late) {
        const daysLate = daysBetween(inst.dueKey, todayKey);
        overdue.push({ ...item, daysLate });
        overdueTotal = add(overdueTotal, dueInScope);
      } else {
        upcoming.push(item);
      }

      const inRange = isDateInRange(inst.dueKey, range.from, range.to);
      const carriedOver = late && includesToday && inst.dueKey < range.from;
      if (inRange || carriedOver) {
        committed = add(committed, dueInScope);
        legacy.push({
          id: inst.id,
          type: late ? 'installment_overdue' : 'installment_pending',
          date: inst.dueKey,
          amount: -due,
          label: late
            ? `Cuota vencida: ${credit.name}`
            : `Cuota pendiente: ${credit.name}`,
          accountId: credit.accountId,
          accountName: nameOf(credit.accountId),
          creditId: credit.id,
          creditName: credit.name,
          installmentId: inst.id,
          status: 'PENDING',
          ...(late ? { daysLate: daysBetween(inst.dueKey, todayKey) } : {}),
        });
      } else if (inst.dueKey > range.to) {
        const month = inst.dueKey.slice(0, 7);
        const bucket = projection.get(month) ?? {
          month,
          label: month,
          total: 0,
          installments: [],
        };
        bucket.total = add(bucket.total, dueInScope);
        bucket.installments.push({
          id: inst.id,
          creditId: credit.id,
          creditName: credit.name,
          dueDate: inst.dueKey,
          amount: due,
        });
        projection.set(month, bucket);
      }
    }
  }

  legacy.sort(
    (a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type),
  );
  overdue.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  upcoming.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const sorted = sortMovements(items);
  const flows = movementTotals(sorted);

  return {
    from: range.from,
    to: range.to,
    accountId: input.accountId,
    book: input.book,
    today: todayKey,
    totals: {
      income: flows.income,
      expense: flows.expense,
      paidInstallments: flows.installments,
      transfersIn: flows.transfersIn,
      transfersOut: flows.transfersOut,
      adjustments: flows.adjustments,
      /** De lo pagado a créditos (con reparto conocido): lo que bajó la deuda y lo que costó. */
      creditPrincipal: flows.creditPrincipal,
      creditCost: flows.creditCost,
      /** Lo que quedó del periodo: entró menos salió. */
      net: flows.net,
      /** Igual a `net` (nombre de antes). */
      available: flows.net,
      committed,
      overdue: overdueTotal,
    },
    /** Lo último del periodo (todos los tipos). */
    recent: sorted.slice(0, RECENT_LIMIT),
    movementCount: sorted.length,
    /** Lista de antes: ingresos y cuotas. */
    movements: legacy,
    overdue,
    upcoming: upcoming.slice(0, UPCOMING_LIMIT),
    projection: [...projection.values()].sort((a, b) =>
      a.month.localeCompare(b.month),
    ),
  };
}

export type FinanceSummary = ReturnType<typeof buildSummary>;
