import type { OutflowFx } from './fernance-credit-currency.utils';
import { isExtraMovement } from './fernance-income.utils';
import { roundMoney } from './fernance.utils';

/**
 * Movimientos de FerFinance como se muestran: los de FinanceTransaction (ingresos, gastos, transferencias y ajustes)
 * y lo pagado a los créditos (cuotas con «Pagar» de antes y pagos con «Registrar pago»), en una sola lista. El efecto de cada uno depende de lo que se mira: una
 * transferencia de Bancolombia a Nequi suma en Nequi, resta en Bancolombia y no mueve nada si se miran las dos.
 */

export type TxType = 'INCOME' | 'EXPENSE' | 'TRANSFER' | 'ADJUSTMENT';
export type MovementType = TxType | 'INSTALLMENT';

/** En qué se fue lo pagado a un crédito: capital, intereses (y mora), seguros y cargos, y lo demás que cobró el banco. */
export type MovementBreakdown = {
  principal: number;
  interest: number;
  charges: number;
  other: number;
  /** No es plata: lo que el banco no cobró. */
  waived: number;
};

export type CreditPaymentKindName = 'INSTALLMENT' | 'EXTRA' | 'PAYOFF';

export type MovementItem = {
  id: string;
  kind: 'tx' | 'installment' | 'payment';
  type: MovementType;
  date: string;
  /** Positivo, salvo en los ajustes (negativo = el saldo bajó). */
  amount: number;
  /** Lo que le hizo a lo que se mira: + entró, − salió, 0 se movió entre tus cuentas. */
  effect: number;
  title: string;
  accountId: string;
  accountName: string;
  accountColor: string | null;
  toAccountId: string | null;
  toAccountName: string | null;
  categoryId: string | null;
  categoryName: string | null;
  categoryIcon: string | null;
  merchant: string | null;
  note: string | null;
  source: string | null;
  needsReview: boolean;
  creditId: string | null;
  creditName: string | null;
  createdAt: string | null;
  /** Lo pagado a un crédito, si se sabe cómo se repartió. */
  breakdown: MovementBreakdown | null;
  /** Solo en los pagos: cuota, abono o cancelación. */
  paymentKind: CreditPaymentKindName | null;
  /** La moneda de la cuenta (la de `amount`). */
  currency: string;
  /** El monto en la moneda de lo que se mira (el mismo si todo es de una moneda; en pesos si se mezclan). */
  baseAmount: number;
  /** Transferencia entre monedas distintas: lo que llegó (en la moneda de la cuenta destino) y la tasa real. */
  toAmount: number | null;
  toCurrency: string | null;
  fxRate: number | null;
  /** Lo pagado a un crédito en otra moneda (o desde una cuenta en otra moneda): en su moneda y con su tasa. */
  creditFx: OutflowFx | null;
  /** Es de antes del saldo inicial de la cuenta: ya está dentro de ese saldo y no lo cambia. */
  history: boolean;
  /** Un ingreso que no es de cada mes (prima, cesantías, una devolución…). */
  extraordinary: boolean;
  /** Lo que marcó la persona (null = automático por la categoría). */
  extraordinaryChoice: boolean | null;
};

export type MovementTx = {
  id: string;
  type: TxType;
  dateKey: string;
  amount: number;
  accountId: string;
  toAccountId: string | null;
  categoryId: string | null;
  merchant: string | null;
  note: string | null;
  source: string | null;
  needsReview: boolean;
  createdAt: string | null;
  /** Transferencia entre monedas: lo que llegó, en la moneda de la cuenta destino. */
  toAmount?: number | null;
  fxRate?: number | null;
  extraordinary?: boolean | null;
};

export type MovementInstallment = {
  id: string;
  creditId: string;
  creditName: string;
  dateKey: string;
  amount: number;
  /** De donde salió el pago. */
  accountId: string;
  /** Las partes de la cuota, si las tiene (créditos con tasa pagados por el valor de la cuota). */
  breakdown?: MovementBreakdown | null;
  fx?: OutflowFx | null;
};

/** Un pago de «Registrar pago»: sale una vez de su cuenta, con su reparto. */
export type MovementPayment = {
  id: string;
  creditId: string;
  creditName: string;
  dateKey: string;
  amount: number;
  accountId: string;
  kind: CreditPaymentKindName;
  /** Lo que se abonó a capital por fuera de las cuotas. */
  extraAmount: number;
  note: string | null;
  createdAt: string | null;
  breakdown: MovementBreakdown;
  fx?: OutflowFx | null;
};

export type MovementLookups = {
  accounts: Map<
    string,
    {
      name: string;
      color: string | null;
      currency?: string;
      /** El día del saldo inicial: lo anotado antes es historia. */
      openingKey?: string | null;
    }
  >;
  categories: Map<
    string,
    { name: string; icon: string | null; systemKey?: string | null }
  >;
  /**
   * Solo si lo que se mira mezcla monedas: pasa un valor a pesos con la tasa vigente en su fecha (null = no hay
   * tasa; esa parte no se suma). Sin esto, todo está en una sola moneda y no se convierte nada.
   */
  toBase?:
    | ((amount: number, currency: string, dateKey: string) => number | null)
    | null;
};

const currencyOf = (lookups: MovementLookups, accountId: string | null) =>
  (accountId ? lookups.accounts.get(accountId)?.currency : undefined) ?? 'COP';

/** ¿Es de antes del saldo inicial de todas las cuentas que se miran y que toca? */
function isHistory(
  lookups: MovementLookups,
  scope: Set<string>,
  dateKey: string,
  accountIds: (string | null)[],
): boolean {
  const seen = accountIds.filter(
    (id): id is string => id !== null && scope.has(id),
  );
  return (
    seen.length > 0 &&
    seen.every((id) => {
      const opening = lookups.accounts.get(id)?.openingKey;
      return !!opening && dateKey < opening;
    })
  );
}

/** Un valor en la moneda de lo que se mira (sin conversión si todo es de una moneda). */
function inScopeCurrency(
  lookups: MovementLookups,
  amount: number,
  currency: string,
  dateKey: string,
): number {
  if (!lookups.toBase || currency === 'COP') return amount;
  return lookups.toBase(amount, currency, dateKey) ?? 0;
}

/**
 * Lo pagado a un crédito, en la moneda de lo que se mira: si se mezclan monedas, los pesos de la tasa que quedó guardada
 * en el pago (no la de otro día).
 */
function creditInScope(
  lookups: MovementLookups,
  p: { amount: number; dateKey: string; fx?: OutflowFx | null },
  currency: string,
): number {
  if (!lookups.toBase || currency === 'COP') return p.amount;
  return p.fx?.base ?? inScopeCurrency(lookups, p.amount, currency, p.dateKey);
}

export type MovementTotals = {
  income: number;
  expense: number;
  installments: number;
  transfersIn: number;
  transfersOut: number;
  adjustments: number;
  net: number;
  count: number;
  /** De lo pagado a créditos con reparto conocido: lo que bajó la deuda… */
  creditPrincipal: number;
  /** …y lo que costó (intereses, mora, seguros, cargos y lo demás que cobró el banco). */
  creditCost: number;
  /**
   * De lo que bajó la deuda en otra moneda, los pesos que se deben solo al cambio de la tasa (positivo = costó más). Ya
   * están en `creditPrincipal`: es para verlos aparte. 0 si no hay o si lo que se mira no va en pesos.
   */
  creditFxDiff: number;
};

const add = (a: number, b: number) => roundMoney(a + b);

export const TYPE_LABELS: Record<MovementType, string> = {
  INCOME: 'Ingreso',
  EXPENSE: 'Gasto',
  TRANSFER: 'Transferencia',
  ADJUSTMENT: 'Ajuste de saldo',
  INSTALLMENT: 'Cuota',
};

/**
 * Lo que un movimiento le hace a un grupo de cuentas (una cuenta, un libro o todas). En una transferencia entre
 * monedas, `toAmount` es lo que llegó (por defecto, lo mismo que salió).
 */
export function effectOn(
  type: MovementType,
  accountId: string,
  toAccountId: string | null,
  amount: number,
  scope: Set<string>,
  toAmount: number = amount,
): number {
  const inScope = (id: string | null) => id !== null && scope.has(id);
  switch (type) {
    case 'INCOME':
    case 'ADJUSTMENT':
      return inScope(accountId) ? amount : 0;
    case 'EXPENSE':
    case 'INSTALLMENT':
      return inScope(accountId) ? -amount : 0;
    case 'TRANSFER':
      return add(
        inScope(toAccountId) ? toAmount : 0,
        inScope(accountId) ? -amount : 0,
      );
  }
}

export function txToItem(
  tx: MovementTx,
  lookups: MovementLookups,
  scope: Set<string>,
): MovementItem {
  const account = lookups.accounts.get(tx.accountId);
  const to = tx.toAccountId ? lookups.accounts.get(tx.toAccountId) : undefined;
  const category = tx.categoryId
    ? lookups.categories.get(tx.categoryId)
    : undefined;
  const fromCur = currencyOf(lookups, tx.accountId);
  const toCur = tx.toAccountId ? currencyOf(lookups, tx.toAccountId) : null;
  const arrived = tx.type === 'TRANSFER' ? (tx.toAmount ?? tx.amount) : null;
  // En pesos, una transferencia con pesos de un lado ya dice cuánto vale el otro lado (su tasa real).
  const fromBase =
    lookups.toBase && fromCur !== 'COP' && toCur === 'COP' && arrived !== null
      ? arrived
      : inScopeCurrency(lookups, tx.amount, fromCur, tx.dateKey);
  const toBase =
    arrived === null || toCur === null
      ? fromBase
      : lookups.toBase && toCur !== 'COP' && fromCur === 'COP'
        ? tx.amount
        : inScopeCurrency(lookups, arrived, toCur, tx.dateKey);
  return {
    id: tx.id,
    kind: 'tx',
    type: tx.type,
    date: tx.dateKey,
    amount: tx.amount,
    effect: effectOn(
      tx.type,
      tx.accountId,
      tx.toAccountId,
      fromBase,
      scope,
      toBase,
    ),
    title: tx.note || tx.merchant || category?.name || TYPE_LABELS[tx.type],
    accountId: tx.accountId,
    accountName: account?.name ?? 'Cuenta',
    accountColor: account?.color ?? null,
    toAccountId: tx.toAccountId,
    toAccountName: tx.toAccountId ? (to?.name ?? 'Cuenta') : null,
    categoryId: category ? tx.categoryId : null,
    categoryName: category?.name ?? null,
    categoryIcon: category?.icon ?? null,
    merchant: tx.merchant,
    note: tx.note,
    source: tx.source,
    needsReview: tx.needsReview,
    creditId: null,
    creditName: null,
    createdAt: tx.createdAt,
    breakdown: null,
    paymentKind: null,
    currency: fromCur,
    baseAmount: fromBase,
    toAmount: tx.type === 'TRANSFER' && toCur !== fromCur ? arrived : null,
    toCurrency: tx.type === 'TRANSFER' ? toCur : null,
    fxRate: tx.fxRate ?? null,
    creditFx: null,
    extraordinary: isExtraMovement(tx, category),
    extraordinaryChoice: tx.extraordinary ?? null,
    history: isHistory(lookups, scope, tx.dateKey, [
      tx.accountId,
      tx.toAccountId,
    ]),
  };
}

export function installmentToItem(
  inst: MovementInstallment,
  lookups: MovementLookups,
  scope: Set<string>,
): MovementItem {
  const account = lookups.accounts.get(inst.accountId);
  const currency = currencyOf(lookups, inst.accountId);
  const baseAmount = creditInScope(lookups, inst, currency);
  return {
    id: inst.id,
    kind: 'installment',
    type: 'INSTALLMENT',
    date: inst.dateKey,
    amount: inst.amount,
    effect: effectOn('INSTALLMENT', inst.accountId, null, baseAmount, scope),
    title: `Cuota: ${inst.creditName}`,
    accountId: inst.accountId,
    accountName: account?.name ?? 'Cuenta',
    accountColor: account?.color ?? null,
    toAccountId: null,
    toAccountName: null,
    categoryId: null,
    categoryName: null,
    categoryIcon: null,
    merchant: null,
    note: null,
    source: null,
    needsReview: false,
    creditId: inst.creditId,
    creditName: inst.creditName,
    createdAt: null,
    breakdown: inst.breakdown ?? null,
    paymentKind: null,
    currency,
    baseAmount,
    toAmount: null,
    toCurrency: null,
    fxRate: inst.fx?.rate ?? null,
    creditFx: inst.fx ?? null,
    history: isHistory(lookups, scope, inst.dateKey, [inst.accountId]),
    extraordinary: false,
    extraordinaryChoice: null,
  };
}

const PAYMENT_TITLES: Record<CreditPaymentKindName, string> = {
  INSTALLMENT: 'Cuota',
  EXTRA: 'Abono',
  PAYOFF: 'Cancelación',
};

export function paymentToItem(
  p: MovementPayment,
  lookups: MovementLookups,
  scope: Set<string>,
): MovementItem {
  const account = lookups.accounts.get(p.accountId);
  const currency = currencyOf(lookups, p.accountId);
  const baseAmount = creditInScope(lookups, p, currency);
  const label =
    p.kind === 'INSTALLMENT' && p.extraAmount > 0
      ? 'Cuota y abono'
      : PAYMENT_TITLES[p.kind];
  return {
    id: p.id,
    kind: 'payment',
    type: 'INSTALLMENT',
    date: p.dateKey,
    amount: p.amount,
    effect: effectOn('INSTALLMENT', p.accountId, null, baseAmount, scope),
    title: `${label}: ${p.creditName}`,
    accountId: p.accountId,
    accountName: account?.name ?? 'Cuenta',
    accountColor: account?.color ?? null,
    toAccountId: null,
    toAccountName: null,
    categoryId: null,
    categoryName: null,
    categoryIcon: null,
    merchant: null,
    note: p.note,
    source: null,
    needsReview: false,
    creditId: p.creditId,
    creditName: p.creditName,
    createdAt: p.createdAt,
    breakdown: p.breakdown,
    paymentKind: p.kind,
    currency,
    baseAmount,
    toAmount: null,
    toCurrency: null,
    fxRate: p.fx?.rate ?? null,
    creditFx: p.fx ?? null,
    history: isHistory(lookups, scope, p.dateKey, [p.accountId]),
    extraordinary: false,
    extraordinaryChoice: null,
  };
}

/** Lo más reciente primero; el mismo día, lo último que se anotó primero. */
export function sortMovements(items: MovementItem[]): MovementItem[] {
  return [...items].sort(
    (a, b) =>
      b.date.localeCompare(a.date) ||
      (b.createdAt ?? '').localeCompare(a.createdAt ?? '') ||
      b.id.localeCompare(a.id),
  );
}

export function movementTotals(
  items: MovementItem[],
  /** La moneda de los totales: la diferencia en cambio siempre va en pesos. */
  currency = 'COP',
): MovementTotals {
  const t: MovementTotals = {
    income: 0,
    expense: 0,
    installments: 0,
    transfersIn: 0,
    transfersOut: 0,
    adjustments: 0,
    net: 0,
    count: items.length,
    creditPrincipal: 0,
    creditCost: 0,
    creditFxDiff: 0,
  };
  for (const m of items) {
    t.net = add(t.net, m.effect);
    if (m.effect === 0) continue;
    // En la moneda de lo que se mira (en pesos si se mezclan monedas).
    const amount = m.baseAmount ?? m.amount;
    const k = m.amount ? amount / m.amount : 1;
    if (m.breakdown) {
      t.creditPrincipal = add(t.creditPrincipal, m.breakdown.principal * k);
      t.creditCost = add(
        t.creditCost,
        add(add(m.breakdown.interest, m.breakdown.charges), m.breakdown.other) *
          k,
      );
    }
    if (currency === 'COP' && m.creditFx?.diff)
      t.creditFxDiff = add(t.creditFxDiff, m.creditFx.diff);
    if (m.type === 'INCOME') t.income = add(t.income, amount);
    else if (m.type === 'EXPENSE') t.expense = add(t.expense, amount);
    else if (m.type === 'INSTALLMENT')
      t.installments = add(t.installments, amount);
    else if (m.type === 'ADJUSTMENT')
      t.adjustments = add(t.adjustments, m.effect);
    else if (m.effect > 0) t.transfersIn = add(t.transfersIn, m.effect);
    else t.transfersOut = add(t.transfersOut, -m.effect);
  }
  return t;
}

/** Saldo de cada cuenta: lo inicial, más lo que entró, menos lo que salió (también las cuotas pagadas desde ella). */
export function combineBalances(
  openings: { id: string; openingBalance: number }[],
  sums: { accountId: string; type: TxType; sum: number }[],
  transfersIn: { accountId: string; sum: number }[],
  installmentsPaid: { accountId: string; amount: number }[],
): Map<string, number> {
  const balances = new Map<string, number>();
  for (const a of openings) balances.set(a.id, a.openingBalance);
  const move = (id: string, delta: number) => {
    if (balances.has(id)) balances.set(id, add(balances.get(id) ?? 0, delta));
  };
  for (const s of sums) {
    if (s.type === 'INCOME' || s.type === 'ADJUSTMENT')
      move(s.accountId, s.sum);
    else move(s.accountId, -s.sum);
  }
  for (const t of transfersIn) move(t.accountId, t.sum);
  for (const i of installmentsPaid) move(i.accountId, -i.amount);
  return balances;
}
