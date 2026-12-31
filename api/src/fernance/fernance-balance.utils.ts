import {
  addDaysKey,
  addMonthsKey,
  cents,
  daysBetween,
  dec,
  fmtMoney,
  longDateEs,
  minDec,
  monthYearEs,
  occurrencesBetween,
  weekdayOf,
  ZERO,
  type DateKey,
  type Dec,
  type RecurrenceRule,
} from './engine';
import {
  daysOf,
  daySharesOf,
  sheetOf,
  type DayFlow,
} from './fernance-balance-days.utils';
import { TYPE_LABELS } from './fernance-movements.utils';
import { pendingOccurrences } from './fernance-recurring.service';

/**
 * El balance de FerFinance: lo que entra y lo que sale, cuándo y de qué, como un estado de cuenta que se ve. Aquí se
 * hace todo el cálculo (con decimales exactos y sin base de datos); la web solo lo dibuja.
 *
 * Reglas (las mismas del resumen, para que nada se cuente dos veces):
 * - Ingresos, gastos y ajustes cuentan en su cuenta; una transferencia solo cuenta si cruza el borde de lo que se mira.
 *   Pagar una tarjeta es pasar plata entre tus cuentas: la compra ya contó el día que se hizo.
 * - Lo pagado a un crédito cuenta el día real del pago, por lo que se pagó y en la cuenta de donde salió, una sola vez.
 *   Lo que bajó la deuda (capital) va aparte de lo que costó (intereses, mora, seguros y cargos). Si no se sabe cómo
 *   se repartió (un crédito sin tasa), va «sin desglose»: nunca se inventa.
 * - Fijos: lo pagado de una responsabilidad, o un gasto anotado a mano con la categoría de una responsabilidad activa.
 * - Lo proyectado (de hoy al final del periodo) son las responsabilidades, los ingresos fijos y las cuotas que faltan.
 *   Nunca toca los saldos reales y no adivina el día a día.
 */

export const BALANCE_GROUPS = [
  { key: 'fixed', label: 'Fijos' },
  { key: 'capital', label: 'Deudas: capital' },
  { key: 'costs', label: 'Intereses y seguros' },
  { key: 'unsplit', label: 'Cuotas sin desglose' },
  { key: 'daily', label: 'Día a día' },
] as const;
export type BalanceGroup = (typeof BALANCE_GROUPS)[number]['key'];
export type Groups<T> = Record<BalanceGroup, T>;
const GROUP_KEYS: BalanceGroup[] = BALANCE_GROUPS.map((g) => g.key);

/** El balance llega hasta un año. Por día hasta dos meses; por semana hasta medio año; si no, por mes. */
export const MAX_BALANCE_DAYS = 366;
const MAX_DAY_BUCKETS = 62;
const MAX_WEEK_DAYS = 186;
/** «Mes a mes»: los últimos 6 meses. */
export const BALANCE_MONTHS = 6;
/** La comparación con el periodo anterior es para periodos de hasta 3 meses. */
const MAX_COMPARE_DAYS = 93;
/** Cuántos mensajes de «Lo que te dice tu balance» se muestran. */
const MAX_INSIGHTS = 5;

/** Intereses y mora anotados como gasto (los de una tarjeta, por ejemplo): cuentan como costo de las deudas. */
export const INTEREST_KEYS = new Set(['bancos-intereses']);
/** «Créditos y deudas» anotados como gasto: es deuda, pero no se sabe cuánto fue capital. */
export const DEBT_KEYS = new Set(['deudas']);

export type BalanceGranularity = 'day' | 'week' | 'month';

export type BalanceAccount = {
  id: string;
  name: string;
  currency: string;
  /** Solo para el flujo de caja: a dónde va una transferencia (pagar una tarjeta, ahorrar u otra cuenta). */
  kind?: 'CARD' | 'SAVINGS' | 'CASH';
};

export type BalanceCategory = {
  id: string;
  name: string;
  icon: string | null;
  parentId: string | null;
  systemKey: string | null;
};

export type BalanceTx = {
  id: string;
  type: 'INCOME' | 'EXPENSE' | 'TRANSFER' | 'ADJUSTMENT';
  dateKey: DateKey;
  /** Positivo, salvo en los ajustes (negativo = el saldo bajó). */
  amount: number;
  accountId: string;
  toAccountId: string | null;
  /** Transferencia entre monedas: lo que llegó (en la moneda de la cuenta destino). */
  toAmount: number | null;
  categoryId: string | null;
  merchant: string | null;
  note: string | null;
  /** El fijo que lo creó (al pagar una responsabilidad o confirmar un ingreso fijo). */
  recurringId: string | null;
  /** Un ingreso que no es de cada mes (prima, cesantías, una devolución…). */
  extraordinary?: boolean;
  createdAt: string | null;
};

/** De lo pagado a un crédito: lo que bajó la deuda y lo que costó (intereses, mora, seguros, cargos y lo demás). */
export type DebtParts = { capital: number; costs: number };

/** Un pago de «Registrar pago» o una cuota pagada con «Pagar»: sale una vez de su cuenta. */
export type BalanceDebtPayment = {
  id: string;
  kind: 'payment' | 'installment';
  creditId: string;
  creditName: string;
  dateKey: DateKey;
  amount: number;
  accountId: string;
  /** null = no se sabe cómo se repartió (crédito sin tasa). */
  parts: DebtParts | null;
  /** Los pesos del pago con la tasa que quedó guardada, si el crédito o la cuenta no están en pesos. */
  base?: number | null;
  /** De lo abonado a capital, los pesos que se deben solo a que la tasa cambió (ya están en el capital). */
  fxDiff?: number | null;
  /** De lo que salió, lo que fue abono a capital aparte de las cuotas. */
  extra?: number | null;
  /** Es de alguien a quien ayudas (no es una deuda tuya). */
  helping?: boolean;
  createdAt: string | null;
};

/** Una cuota que falta. */
export type BalancePendingInstallment = {
  id: string;
  creditId: string;
  creditName: string;
  dueKey: DateKey;
  /** El valor de la cuota. */
  amount: number;
  /** Lo que los pagos ya cubrieron (pagada en parte). */
  covered: number;
  /** La cuenta del crédito: de ahí sale la cuota. */
  accountId: string;
  /** Las partes de la cuota según la tabla (null = crédito sin tasa). */
  parts: DebtParts | null;
};

export type BalanceRecurring = {
  id: string;
  name: string;
  type: 'INCOME' | 'EXPENSE' | 'TRANSFER';
  accountId: string;
  toAccountId: string | null;
  amount: number;
  categoryId: string | null;
  estimated: boolean;
  /** Un ingreso que no es de cada mes. */
  extraordinary?: boolean;
  /** Pausado (o su cuenta está archivada): no proyecta, pero lo que ya se pagó conserva su nombre. */
  paused: boolean;
  rule: RecurrenceRule;
  /** Las veces ya confirmadas o saltadas (por la fecha que les tocaba). */
  done: Set<DateKey>;
};

export type BalanceInput = {
  range: { from: DateKey; to: DateKey };
  today: DateKey;
  /** Las cuentas que se miran. */
  scope: Set<string>;
  /** La moneda de los totales: la de las cuentas, o pesos si se mezclan. */
  currency: string;
  /** Lo que se mira mezcla monedas (los totales van en pesos). */
  mixed: boolean;
  accounts: Map<string, BalanceAccount>;
  categories: Map<string, BalanceCategory>;
  /** El saldo de cada cuenta que se mira al final del día anterior a `range.from`, en su moneda. */
  opening: Map<string, number>;
  /** Un movimiento en la moneda de lo que se mira, con la tasa de su fecha (null = falta la tasa: no se suma). */
  toView: (amount: number, currency: string, dateKey: DateKey) => number | null;
  /** Un saldo en la moneda de lo que se mira, con la tasa más reciente (null = falta la tasa). */
  balanceToView: (amount: number, currency: string) => number | null;
  /** Los movimientos desde `balanceWindow(...).from` hasta el final del periodo. */
  transactions: BalanceTx[];
  debtPayments: BalanceDebtPayment[];
  /** Las cuotas pendientes de los créditos que no están cancelados. */
  pendingInstallments: BalancePendingInstallment[];
  /** Los fijos (ingresos, responsabilidades y transferencias), también los pausados (por sus nombres). */
  recurrings: BalanceRecurring[];
  /** Devuelve también el flujo de caja de cada mes (cuentas de plata, con `kind` en las cuentas). */
  cashflow?: boolean;
};

type Section =
  'income' | 'fixed' | 'debts' | 'daily' | 'transfer' | 'adjustment';

/** La fila de «De dónde entra» o «En qué se va» a la que va un movimiento. */
type Row = {
  key: string;
  label: string;
  icon: string | null;
  categoryId: string | null;
  recurringId: string | null;
  creditId: string | null;
  /** Ingresos extraordinarios: van en su propia fila, aparte de los de cada mes. */
  extra?: boolean;
};

type Flow = {
  id: string;
  source: 'tx' | 'payment' | 'installment' | 'recurring' | 'pending';
  date: DateKey;
  /** Lo que se espera (de un fijo o una cuota): no es plata que ya se movió. */
  projected: boolean;
  /** Ya pasó su fecha y sigue sin pagarse: se cuenta hoy. */
  late: boolean;
  /** El valor cambia cada vez (luz, agua…). */
  estimated: boolean;
  section: Section;
  income: Dec;
  out: Groups<Dec>;
  /** Transferencias que cruzan el borde de lo que se mira: + entra, − sale. */
  transfer: Dec;
  adjustment: Dec;
  /** Lo que cambió el saldo de cada cuenta, en su moneda. */
  deltas: { accountId: string; amount: number }[];
  title: string;
  /** El nombre corto, sin «Pago:» ni «Cuota:» (para «Día a día»). */
  name?: string;
  /** Su categoría, y el comercio si el título ya es la nota (el porqué del movimiento). */
  category?: string | null;
  detail?: string | null;
  icon: string | null;
  accountId: string;
  creditId: string | null;
  row: Row | null;
  order: string;
  /** Una transferencia: lo que se movió (aunque no cambie lo que se mira). */
  shown?: Dec;
  /** Pago de un crédito en otra moneda: la diferencia en cambio, en pesos. */
  fxDiff?: Dec;
  /** Una transferencia: qué cuenta está al otro lado y si es de un fijo. */
  other?: BalanceAccount['kind'];
  fromRecurring?: boolean;
  /** De un pago a un crédito, lo que fue abono; o que la deuda es de alguien a quien ayudas. */
  extraPaid?: Dec;
  helping?: boolean;
};

const money = (d: Dec) => Number(cents(d).toFixed(2));
const zeroGroups = (): Groups<Dec> => ({
  fixed: ZERO,
  capital: ZERO,
  costs: ZERO,
  unsplit: ZERO,
  daily: ZERO,
});
const sumGroups = (g: Groups<Dec>) =>
  GROUP_KEYS.reduce((s, k) => s.plus(g[k]), ZERO);
const addGroups = (a: Groups<Dec>, b: Groups<Dec>): Groups<Dec> => ({
  fixed: a.fixed.plus(b.fixed),
  capital: a.capital.plus(b.capital),
  costs: a.costs.plus(b.costs),
  unsplit: a.unsplit.plus(b.unsplit),
  daily: a.daily.plus(b.daily),
});
const moneyGroups = (g: Groups<Dec>): Groups<number> => ({
  fixed: money(g.fixed),
  capital: money(g.capital),
  costs: money(g.costs),
  unsplit: money(g.unsplit),
  daily: money(g.daily),
});
const maxZero = (d: Dec) => (d.isNegative() ? ZERO : d);
/** Un porcentaje con un decimal (null si la base es 0). */
const pctOf = (part: Dec, base: Dec): number | null =>
  base.isZero() ? null : Number(part.div(base).times(100).toFixed(1));
/** «13,5 %» */
const fmtPct = (p: number) =>
  `${(Math.round(p * 10) / 10).toString().replace('.', ',')} %`;

const monthEnd = (month: string): DateKey =>
  addDaysKey(addMonthsKey(`${month}-01`, 1), -1);
/** «13 de diciembre» (con el año si no es el de `today`). */
const dayLabel = (key: DateKey, today: DateKey) =>
  key.slice(0, 4) === today.slice(0, 4)
    ? longDateEs(key).replace(/ de \d{4}$/, '')
    : longDateEs(key);
/** «noviembre» (con el año si no es el de `today`). */
const monthName = (month: string, today: DateKey) =>
  month.slice(0, 4) === today.slice(0, 4)
    ? monthYearEs(month).replace(/ de \d{4}$/, '')
    : monthYearEs(month);

const isWholeMonth = (range: { from: DateKey; to: DateKey }) =>
  range.from.endsWith('-01') && range.to === monthEnd(range.from.slice(0, 7));

/** Por día hasta dos meses; por semana hasta medio año; si no, por mes. */
export function granularityOf(from: DateKey, to: DateKey): BalanceGranularity {
  const days = daysBetween(from, to) + 1;
  if (days <= MAX_DAY_BUCKETS) return 'day';
  return days <= MAX_WEEK_DAYS ? 'week' : 'month';
}

/** Los tramos del periodo: cada día, cada semana (de lunes a domingo) o cada mes, recortados al periodo. */
export function bucketsOf(
  from: DateKey,
  to: DateKey,
  granularity: BalanceGranularity,
): { key: string; from: DateKey; to: DateKey }[] {
  const out: { key: string; from: DateKey; to: DateKey }[] = [];
  let start = from;
  while (start <= to) {
    let end: DateKey;
    if (granularity === 'day') end = start;
    else if (granularity === 'week')
      end = addDaysKey(start, (7 - weekdayOf(start)) % 7);
    else end = monthEnd(start.slice(0, 7));
    if (end > to) end = to;
    out.push({
      key: granularity === 'month' ? start.slice(0, 7) : start,
      from: start,
      to: end,
    });
    start = addDaysKey(end, 1);
  }
  return out;
}

/**
 * El periodo con que se compara: el mes anterior (o, si el mes va en curso, el mes anterior hasta el mismo día) o los
 * mismos días justo antes. Solo para periodos de hasta 3 meses.
 */
export function previousRange(
  range: { from: DateKey; to: DateKey },
  today: DateKey,
): {
  from: DateKey;
  to: DateKey;
  partial: boolean;
  month: string | null;
} | null {
  const days = daysBetween(range.from, range.to) + 1;
  if (days > MAX_COMPARE_DAYS) return null;
  const partial = range.from <= today && today < range.to;
  if (isWholeMonth(range)) {
    const from = addMonthsKey(range.from, -1);
    const month = from.slice(0, 7);
    const end = monthEnd(month);
    if (!partial) return { from, to: end, partial: false, month };
    const sameDay = addMonthsKey(today, -1);
    return {
      from,
      to: sameDay < end ? sameDay : end,
      partial: true,
      month,
    };
  }
  const from = addDaysKey(range.from, -days);
  if (!partial)
    return {
      from,
      to: addDaysKey(range.from, -1),
      partial: false,
      month: null,
    };
  return {
    from,
    to: addDaysKey(from, daysBetween(range.from, today)),
    partial: true,
    month: null,
  };
}

/** Los meses de «Mes a mes»: los 6 que terminan en el del final del periodo (o en el de hoy, si va en curso). */
export function monthsOf(
  range: { from: DateKey; to: DateKey },
  today: DateKey,
): string[] {
  const last = (range.to < today ? range.to : today).slice(0, 7);
  const out: string[] = [];
  for (let i = BALANCE_MONTHS - 1; i >= 0; i--)
    out.push(addMonthsKey(`${last}-01`, -i).slice(0, 7));
  return out;
}

/** Lo que hay que leer de la base: el periodo, los meses de «Mes a mes» y el periodo con que se compara. */
export function balanceWindow(
  range: { from: DateKey; to: DateKey },
  today: DateKey,
) {
  const months = monthsOf(range, today);
  const previous = previousRange(range, today);
  let from = range.from;
  const first = `${months[0]}-01`;
  if (first < from) from = first;
  if (previous && previous.from < from) from = previous.from;
  return { from, to: range.to, months, previous };
}

/**
 * Lo que falta de una cuota y cómo se reparte: lo que ya se pagó cubrió primero los intereses y los cargos (el orden en
 * que los bancos aplican un pago), y lo demás es capital. Sin partes conocidas, todo va «sin desglose».
 */
export function pendingParts(i: {
  amount: number;
  covered: number;
  parts: DebtParts | null;
}): { capital: Dec; costs: Dec; unsplit: Dec; remaining: Dec } {
  const remaining = maxZero(dec(i.amount).minus(i.covered));
  if (!i.parts)
    return { capital: ZERO, costs: ZERO, unsplit: remaining, remaining };
  const costs = minDec(maxZero(dec(i.parts.costs).minus(i.covered)), remaining);
  const capital = minDec(
    maxZero(remaining.minus(costs)),
    maxZero(dec(i.parts.capital)),
  );
  return {
    capital,
    costs,
    unsplit: maxZero(remaining.minus(costs).minus(capital)),
    remaining,
  };
}

type Totals = {
  income: Dec;
  out: Groups<Dec>;
  transfersIn: Dec;
  transfersOut: Dec;
  adjustments: Dec;
  count: number;
};

function totalsOf(flows: Flow[]): Totals {
  const t: Totals = {
    income: ZERO,
    out: zeroGroups(),
    transfersIn: ZERO,
    transfersOut: ZERO,
    adjustments: ZERO,
    count: 0,
  };
  for (const f of flows) {
    t.count++;
    t.income = t.income.plus(f.income);
    t.out = addGroups(t.out, f.out);
    if (f.transfer.isPositive() && !f.transfer.isZero())
      t.transfersIn = t.transfersIn.plus(f.transfer);
    else if (f.transfer.isNegative())
      t.transfersOut = t.transfersOut.minus(f.transfer);
    t.adjustments = t.adjustments.plus(f.adjustment);
  }
  return t;
}

/** El flujo de caja de un mes (o de lo que falta de él), en la moneda de lo que se mira. */
export type CashParts = {
  /** Ingresos de cada mes y extraordinarios. */
  income: number;
  extraIncome: number;
  /** Lo que sacaste de tus ahorros e inversiones (más de lo que apartaste). */
  fromSavings: number;
  /** Gastos del día a día. */
  personal: number;
  /** Responsabilidades y lo que ayudas a pagar. */
  responsibilities: number;
  /** Cuotas de créditos y pagos a tarjetas, con sus intereses y seguros. */
  installments: number;
  /** Abonos aparte de las cuotas. */
  extraPayments: number;
  /** Lo que apartaste para ahorrar o invertir. */
  savings: number;
};

/**
 * El flujo de caja de unos movimientos: las reglas del Balance, pero mirando solo la plata que se mueve. Comprar con una
 * tarjeta no saca plata; pagarla, sí: por eso lo que se mira son las cuentas de plata, sin tarjetas ni inversiones, y
 * una transferencia a una tarjeta cuenta con las cuotas.
 */
function cashOf(flows: Flow[]): CashParts {
  let income = ZERO;
  let extraIncome = ZERO;
  let personal = ZERO;
  let responsibilities = ZERO;
  let installments = ZERO;
  let extraPayments = ZERO;
  let savings = ZERO;
  for (const f of flows) {
    if (f.row?.extra) extraIncome = extraIncome.plus(f.income);
    else income = income.plus(f.income);
    personal = personal.plus(f.out.daily);
    responsibilities = responsibilities.plus(f.out.fixed);
    const debt = f.out.capital.plus(f.out.costs).plus(f.out.unsplit);
    if (f.helping) responsibilities = responsibilities.plus(debt);
    else {
      const extra = f.extraPaid ?? ZERO;
      extraPayments = extraPayments.plus(extra);
      installments = installments.plus(debt.minus(extra));
    }
    if (f.other === 'CARD') installments = installments.minus(f.transfer);
    else if (f.other === 'SAVINGS') savings = savings.minus(f.transfer);
    else if (f.fromRecurring && f.transfer.isNegative())
      responsibilities = responsibilities.minus(f.transfer);
  }
  return {
    income: money(income),
    extraIncome: money(extraIncome),
    fromSavings: money(maxZero(savings.neg())),
    personal: money(personal),
    responsibilities: money(responsibilities),
    installments: money(installments),
    extraPayments: money(extraPayments),
    savings: money(maxZero(savings)),
  };
}

export function buildBalance(input: BalanceInput) {
  const { range, today, scope, accounts, categories } = input;
  const window = balanceWindow(range, today);
  const granularity = granularityOf(range.from, range.to);
  const hasFuture = range.to >= today;
  const curOf = (id: string) => accounts.get(id)?.currency ?? 'COP';
  const nameOf = (id: string) => accounts.get(id)?.name ?? 'Cuenta';
  // En pesos, sin centavos (como se ve todo el Balance); en otras monedas, con centavos.
  const fm = (d: Dec | number) =>
    fmtMoney(
      input.currency === 'COP' ? dec(d).toDecimalPlaces(0) : d,
      input.currency,
    );
  const view = (amount: number, accountId: string, date: DateKey) => {
    const v = input.toView(amount, curOf(accountId), date);
    return v === null ? null : dec(v);
  };
  const catOf = (id: string | null) =>
    id ? (categories.get(id) ?? null) : null;
  const rootOf = (id: string | null) => {
    const c = catOf(id);
    if (!c) return null;
    return (c.parentId ? categories.get(c.parentId) : undefined) ?? c;
  };
  const hasKey = (id: string | null, keys: Set<string>) => {
    const c = catOf(id);
    if (!c) return false;
    if (c.systemKey && keys.has(c.systemKey)) return true;
    const parent = c.parentId ? categories.get(c.parentId) : undefined;
    return !!parent?.systemKey && keys.has(parent.systemKey);
  };
  const categoryRow = (id: string | null): Row => {
    const root = rootOf(id);
    return root
      ? {
          key: `cat:${root.id}`,
          label: root.name,
          icon: root.icon,
          categoryId: root.id,
          recurringId: null,
          creditId: null,
        }
      : {
          key: 'none',
          label: 'Sin categoría',
          icon: null,
          categoryId: null,
          recurringId: null,
          creditId: null,
        };
  };
  const recurringRow = (r: BalanceRecurring): Row => ({
    key: `rec:${r.id}`,
    label: r.name,
    icon: catOf(r.categoryId)?.icon ?? null,
    categoryId: r.categoryId,
    recurringId: r.id,
    creditId: null,
  });
  const creditRow = (creditId: string, name: string): Row => ({
    key: `credit:${creditId}`,
    label: name,
    icon: null,
    categoryId: null,
    recurringId: null,
    creditId,
  });
  /** El ingreso de un fijo va con su categoría (para juntarse con lo que ya llegó); sin categoría, con su nombre. */
  const incomeRow = (
    categoryId: string | null,
    r: BalanceRecurring | undefined,
    extra: boolean,
  ): Row => {
    const row =
      rootOf(categoryId) || !r ? categoryRow(categoryId) : recurringRow(r);
    return extra ? { ...row, key: `${row.key}:extra`, extra: true } : row;
  };

  const recurringById = new Map(input.recurrings.map((r) => [r.id, r]));
  // Las categorías de las responsabilidades activas (si dos comparten categoría, la primera por nombre).
  const fixedByCategory = new Map<string, BalanceRecurring>();
  for (const r of [...input.recurrings].sort((a, b) =>
    a.name.localeCompare(b.name, 'es'),
  ))
    if (
      r.type === 'EXPENSE' &&
      !r.paused &&
      r.categoryId &&
      !fixedByCategory.has(r.categoryId)
    )
      fixedByCategory.set(r.categoryId, r);

  const base = (f: {
    id: string;
    source: Flow['source'];
    date: DateKey;
    section: Section;
    title: string;
    accountId: string;
    order?: string;
  }): Flow => ({
    projected: false,
    late: false,
    estimated: false,
    income: ZERO,
    out: zeroGroups(),
    transfer: ZERO,
    adjustment: ZERO,
    deltas: [],
    icon: null,
    creditId: null,
    row: null,
    order: '',
    ...f,
  });

  const flows: Flow[] = [];
  let matchedByCategory = false;

  // ---------------------------------------------------------------- lo que pasó: movimientos
  for (const tx of input.transactions) {
    if (tx.dateKey < window.from || tx.dateKey > range.to) continue;
    const fromIn = scope.has(tx.accountId);
    const toIn = !!tx.toAccountId && scope.has(tx.toAccountId);
    if (!fromIn && !toIn) continue;
    const cat = catOf(tx.categoryId);
    const common = {
      id: tx.id,
      source: 'tx' as const,
      date: tx.dateKey,
      accountId: tx.accountId,
      order: tx.createdAt ?? '',
    };
    if (tx.type === 'TRANSFER') {
      const arrived = tx.toAmount ?? tx.amount;
      const f = base({
        ...common,
        section: 'transfer',
        title:
          tx.note ||
          (tx.toAccountId
            ? `De ${nameOf(tx.accountId)} a ${nameOf(tx.toAccountId)}`
            : TYPE_LABELS.TRANSFER),
      });
      if (fromIn)
        f.deltas.push({ accountId: tx.accountId, amount: -tx.amount });
      if (toIn && tx.toAccountId)
        f.deltas.push({ accountId: tx.toAccountId, amount: arrived });
      // Lo que se movió (para la lista del día), aunque sea entre tus cuentas y no cambie el total.
      f.other = accounts.get(
        (fromIn ? tx.toAccountId : tx.accountId) ?? '',
      )?.kind;
      f.fromRecurring = tx.recurringId !== null;
      f.shown = view(tx.amount, tx.accountId, tx.dateKey) ?? ZERO;
      if (fromIn && !toIn) f.transfer = f.shown.neg();
      else if (toIn && !fromIn && tx.toAccountId) {
        const v = view(arrived, tx.toAccountId, tx.dateKey);
        if (v) f.transfer = v;
      }
      flows.push(f);
      continue;
    }
    if (!fromIn) continue;
    const v = view(tx.amount, tx.accountId, tx.dateKey) ?? ZERO;
    const title =
      tx.note ||
      tx.merchant ||
      cat?.name ||
      TYPE_LABELS[tx.type] ||
      'Movimiento';
    const f = base({ ...common, section: 'daily', title });
    f.icon = cat?.icon ?? null;
    f.category = cat?.name ?? null;
    if (tx.note && tx.merchant && tx.note !== tx.merchant)
      f.detail = tx.merchant;
    f.deltas.push({
      accountId: tx.accountId,
      amount: tx.type === 'EXPENSE' ? -tx.amount : tx.amount,
    });
    if (tx.type === 'ADJUSTMENT') {
      f.section = 'adjustment';
      f.adjustment = v;
    } else if (tx.type === 'INCOME') {
      f.section = 'income';
      f.income = v;
      const r = tx.recurringId ? recurringById.get(tx.recurringId) : undefined;
      f.row = incomeRow(tx.categoryId, r, !!tx.extraordinary);
    } else {
      const linked = tx.recurringId
        ? recurringById.get(tx.recurringId)
        : undefined;
      const byCategory =
        !linked && tx.categoryId
          ? fixedByCategory.get(tx.categoryId)
          : undefined;
      const fixed = linked?.type === 'EXPENSE' ? linked : byCategory;
      if (fixed) {
        if (byCategory) matchedByCategory = true;
        f.section = 'fixed';
        f.out.fixed = v;
        f.row = recurringRow(fixed);
        if (!f.row.icon) f.row.icon = cat?.icon ?? null;
      } else if (hasKey(tx.categoryId, INTEREST_KEYS)) {
        f.section = 'debts';
        f.out.costs = v;
        f.row = {
          key: 'manual-costs',
          label: 'Intereses y mora anotados como gasto',
          icon: cat?.icon ?? null,
          categoryId: tx.categoryId,
          recurringId: null,
          creditId: null,
        };
      } else if (hasKey(tx.categoryId, DEBT_KEYS)) {
        f.section = 'debts';
        f.out.unsplit = v;
        f.row = {
          key: 'manual-debts',
          label: 'Deudas anotadas como gasto',
          icon: cat?.icon ?? null,
          categoryId: tx.categoryId,
          recurringId: null,
          creditId: null,
        };
      } else {
        f.out.daily = v;
        f.row = categoryRow(tx.categoryId);
      }
    }
    flows.push(f);
  }

  // ---------------------------------------------------------------- lo que pasó: lo pagado a los créditos
  for (const p of input.debtPayments) {
    if (!scope.has(p.accountId)) continue;
    if (p.dateKey < window.from || p.dateKey > range.to) continue;
    const f = base({
      id: p.id,
      source: p.kind,
      date: p.dateKey,
      section: 'debts',
      title: `${p.kind === 'payment' ? 'Pago' : 'Cuota'}: ${p.creditName}`,
      accountId: p.accountId,
      order: p.createdAt ?? '',
    });
    f.name = p.creditName;
    f.creditId = p.creditId;
    f.row = creditRow(p.creditId, p.creditName);
    f.deltas.push({ accountId: p.accountId, amount: -p.amount });
    // Los pesos de un pago son los de su tasa (la que quedó guardada), no los de la tasa de otro día.
    const v =
      input.mixed && p.base !== null && p.base !== undefined
        ? dec(p.base)
        : view(p.amount, p.accountId, p.dateKey);
    if (input.currency === 'COP' && p.fxDiff) f.fxDiff = dec(p.fxDiff);
    f.helping = !!p.helping;
    if (v && p.amount > 0) {
      if (p.extra)
        f.extraPaid = minDec(cents(v.times(p.extra).div(p.amount)), v);
      if (p.parts) {
        // En la moneda de lo que se mira, con la misma tasa del pago (sin conversión, las partes quedan exactas).
        const k = v.div(p.amount);
        const costs = minDec(maxZero(dec(p.parts.costs).times(k)), v);
        const capital = minDec(
          maxZero(dec(p.parts.capital).times(k)),
          v.minus(costs),
        );
        f.out.capital = capital;
        f.out.costs = costs;
        f.out.unsplit = maxZero(v.minus(costs).minus(capital));
      } else f.out.unsplit = v;
    }
    flows.push(f);
  }

  // ---------------------------------------------------------------- lo que viene (de hoy al final del periodo)
  if (hasFuture) {
    for (const r of input.recurrings) {
      if (r.paused) continue;
      const fromIn = scope.has(r.accountId);
      const toIn = !!r.toAccountId && scope.has(r.toAccountId);
      if (r.type === 'TRANSFER' ? fromIn === toIn : !fromIn) continue;
      const out = r.type === 'EXPENSE' || (r.type === 'TRANSFER' && fromIn);
      const times: { date: DateKey; dueDate: DateKey; late: boolean }[] =
        occurrencesBetween(r.rule, today, range.to)
          .filter((o) => !r.done.has(o.dueDate))
          .map((o) => ({ date: o.date, dueDate: o.dueDate, late: false }));
      // Lo que ya pasó sin pagar se cuenta hoy; un ingreso sin confirmar no (no se sabe si llegó).
      if (out)
        for (const o of pendingOccurrences(r.rule, r.done, today))
          times.push({ date: today, dueDate: o.dueDate, late: true });
      const account =
        r.type === 'TRANSFER' && !fromIn
          ? (r.toAccountId ?? r.accountId)
          : r.accountId;
      for (const o of times) {
        const f = base({
          id: `${r.id}:${o.dueDate}`,
          source: 'recurring',
          date: o.date,
          section:
            r.type === 'INCOME'
              ? 'income'
              : r.type === 'EXPENSE'
                ? 'fixed'
                : 'transfer',
          title: o.late ? `Pendiente: ${r.name}` : r.name,
          accountId: account,
          order: o.dueDate,
        });
        f.name = r.name;
        f.projected = true;
        f.late = o.late;
        f.estimated = r.estimated;
        f.icon = catOf(r.categoryId)?.icon ?? null;
        f.category = catOf(r.categoryId)?.name ?? null;
        f.deltas.push({
          accountId: account,
          amount: out ? -r.amount : r.amount,
        });
        const v = view(r.amount, r.accountId, o.date) ?? ZERO;
        if (r.type === 'INCOME') {
          f.income = v;
          f.row = incomeRow(r.categoryId, r, !!r.extraordinary);
        } else if (r.type === 'EXPENSE') {
          f.out.fixed = v;
          f.row = recurringRow(r);
        } else {
          f.shown = v;
          f.transfer = out ? v.neg() : v;
          f.other = accounts.get(
            (out ? r.toAccountId : r.accountId) ?? '',
          )?.kind;
          f.fromRecurring = true;
        }
        flows.push(f);
      }
    }
    for (const i of input.pendingInstallments) {
      if (!scope.has(i.accountId) || i.dueKey > range.to) continue;
      const parts = pendingParts(i);
      if (parts.remaining.isZero()) continue;
      const late = i.dueKey < today;
      const date = late ? today : i.dueKey;
      const f = base({
        id: i.id,
        source: 'pending',
        date,
        section: 'debts',
        title: `${late ? 'Cuota vencida' : 'Cuota'}: ${i.creditName}`,
        accountId: i.accountId,
        order: i.dueKey,
      });
      f.name = i.creditName;
      f.projected = true;
      f.late = late;
      f.creditId = i.creditId;
      f.row = creditRow(i.creditId, i.creditName);
      f.deltas.push({
        accountId: i.accountId,
        amount: -Number(parts.remaining),
      });
      const v = view(Number(parts.remaining), i.accountId, date);
      if (v) {
        const k = v.div(parts.remaining);
        f.out.capital = parts.capital.times(k);
        f.out.costs = parts.costs.times(k);
        f.out.unsplit = maxZero(v.minus(f.out.capital).minus(f.out.costs));
      }
      flows.push(f);
    }
  }

  const inRange = flows.filter(
    (f) => f.date >= range.from && f.date <= range.to,
  );
  const real = inRange.filter((f) => !f.projected);
  const projected = inRange.filter((f) => f.projected);
  const realTotals = totalsOf(real);
  const projTotals = totalsOf(projected);
  const realOut = sumGroups(realTotals.out);
  const projOut = sumGroups(projTotals.out);
  const left = realTotals.income.minus(realOut);
  const extraOf = (list: Flow[]) =>
    list.reduce((s, f) => (f.row?.extra ? s.plus(f.income) : s), ZERO);
  const extraIncome = extraOf(real);
  const recurringIncome = realTotals.income.minus(extraIncome);
  const leftRecurring = left.minus(extraIncome);

  // ---------------------------------------------------------------- tramos y saldo día a día
  const buckets = bucketsOf(range.from, range.to, granularity);
  const bucketOf = new Map<DateKey, number>();
  buckets.forEach((b, i) => {
    for (let d = b.from; d <= b.to; d = addDaysKey(d, 1)) bucketOf.set(d, i);
  });
  const byDay = new Map<DateKey, Flow[]>();
  for (const f of inRange) {
    const list = byDay.get(f.date) ?? [];
    list.push(f);
    byDay.set(f.date, list);
  }

  const balances = new Map<string, Dec>();
  for (const id of scope) balances.set(id, dec(input.opening.get(id) ?? 0));
  const apply = (state: Map<string, Dec>, f: Flow) => {
    for (const d of f.deltas)
      if (state.has(d.accountId))
        state.set(d.accountId, (state.get(d.accountId) ?? ZERO).plus(d.amount));
  };
  const totalOf = (state: Map<string, Dec>) => {
    let t = ZERO;
    for (const [id, v] of state) {
      const x = input.balanceToView(Number(v), curOf(id));
      if (x !== null) t = t.plus(x);
    }
    return t;
  };
  const opening = totalOf(balances);
  const realLast = range.to < today ? range.to : today;
  const realAt = new Map<DateKey, Dec>();
  const projAt = new Map<DateKey, Dec>();
  let lowestReal: { date: DateKey; balance: Dec } | null = null;
  let lowestProjected: { date: DateKey; balance: Dec } | null = null;
  for (let d = range.from; d <= realLast; d = addDaysKey(d, 1)) {
    for (const f of byDay.get(d) ?? []) if (!f.projected) apply(balances, f);
    const t = totalOf(balances);
    realAt.set(d, t);
    if (!lowestReal || t.lessThan(lowestReal.balance))
      lowestReal = { date: d, balance: t };
  }
  if (hasFuture) {
    const state = new Map(balances);
    for (let d = today; d <= range.to; d = addDaysKey(d, 1)) {
      // Lo real de hoy ya está en el saldo de hoy; lo de después (anotado con fecha futura) y lo esperado, no.
      for (const f of byDay.get(d) ?? [])
        if (f.projected || d > today) apply(state, f);
      const t = totalOf(state);
      projAt.set(d, t);
      if (!lowestProjected || t.lessThan(lowestProjected.balance))
        lowestProjected = { date: d, balance: t };
    }
  }

  const bucketTotals = buckets.map(() => ({
    real: [] as Flow[],
    projected: [] as Flow[],
  }));
  for (const f of inRange) {
    const i = bucketOf.get(f.date);
    if (i === undefined) continue;
    (f.projected ? bucketTotals[i].projected : bucketTotals[i].real).push(f);
  }
  const bucketsOut = buckets.map((b, i) => {
    const r = totalsOf(bucketTotals[i].real);
    const p = totalsOf(bucketTotals[i].projected);
    const realKey = b.to <= realLast ? b.to : realLast;
    return {
      key: b.key,
      from: b.from,
      to: b.to,
      income: money(r.income),
      outflow: money(sumGroups(r.out)),
      groups: moneyGroups(r.out),
      transfers: money(r.transfersIn.minus(r.transfersOut)),
      adjustments: money(r.adjustments),
      count: r.count,
      projectedIncome: money(p.income),
      projectedOutflow: money(sumGroups(p.out)),
      projectedGroups: moneyGroups(p.out),
      projectedCount: p.count,
      /** El saldo al final del tramo (o al final de hoy, si el tramo va en curso). */
      balance:
        b.from <= realLast ? money(realAt.get(realKey) ?? opening) : null,
      /** El saldo esperado al final del tramo: lo real más lo que se espera (sin el día a día que falta). */
      projectedBalance:
        hasFuture && b.to >= today ? money(projAt.get(b.to) ?? ZERO) : null,
    };
  });

  // ---------------------------------------------------------------- de dónde entra y en qué se va
  type RowAcc = Row & {
    amount: Dec;
    projected: Dec;
    capital: Dec;
    costs: Dec;
    unsplit: Dec;
    projectedCapital: Dec;
    projectedCosts: Dec;
    projectedUnsplit: Dec;
    count: number;
    projectedCount: number;
    dates: Set<DateKey>;
    projectedDates: Set<DateKey>;
  };
  const collect = (list: Flow[], section: Section) => {
    const rows = new Map<string, RowAcc>();
    for (const f of list) {
      if (f.section !== section || !f.row) continue;
      const acc =
        rows.get(f.row.key) ??
        ({
          ...f.row,
          amount: ZERO,
          projected: ZERO,
          capital: ZERO,
          costs: ZERO,
          unsplit: ZERO,
          projectedCapital: ZERO,
          projectedCosts: ZERO,
          projectedUnsplit: ZERO,
          count: 0,
          projectedCount: 0,
          dates: new Set<DateKey>(),
          projectedDates: new Set<DateKey>(),
        } satisfies RowAcc);
      const value = section === 'income' ? f.income : sumGroups(f.out);
      if (f.projected) {
        acc.projected = acc.projected.plus(value);
        acc.projectedCapital = acc.projectedCapital.plus(f.out.capital);
        acc.projectedCosts = acc.projectedCosts.plus(f.out.costs);
        acc.projectedUnsplit = acc.projectedUnsplit.plus(f.out.unsplit);
        acc.projectedCount++;
        acc.projectedDates.add(f.date);
      } else {
        acc.amount = acc.amount.plus(value);
        acc.capital = acc.capital.plus(f.out.capital);
        acc.costs = acc.costs.plus(f.out.costs);
        acc.unsplit = acc.unsplit.plus(f.out.unsplit);
        acc.count++;
        acc.dates.add(f.date);
      }
      rows.set(f.row.key, acc);
    }
    return [...rows.values()].sort(
      (a, b) =>
        Number(b.amount.plus(b.projected).minus(a.amount.plus(a.projected))) ||
        a.label.localeCompare(b.label, 'es'),
    );
  };
  const rowOut = (r: RowAcc) => ({
    key: r.key,
    label: r.label,
    icon: r.icon,
    categoryId: r.categoryId,
    recurringId: r.recurringId,
    creditId: r.creditId,
    amount: money(r.amount),
    projected: money(r.projected),
    count: r.count,
    projectedCount: r.projectedCount,
    dates: [...r.dates].sort(),
    projectedDates: [...r.projectedDates].sort(),
  });

  const incomeRows = collect(inRange, 'income').map((r) => ({
    ...rowOut(r),
    extra: !!r.extra,
  }));
  const fixedRows = collect(inRange, 'fixed').map(rowOut);
  const debtRows = collect(inRange, 'debts').map((r) => ({
    ...rowOut(r),
    capital: money(r.capital),
    costs: money(r.costs),
    unsplit: money(r.unsplit),
    projectedCapital: money(r.projectedCapital),
    projectedCosts: money(r.projectedCosts),
    projectedUnsplit: money(r.projectedUnsplit),
  }));
  const daily = realTotals.out.daily;
  const dailyRows = collect(real, 'daily').map((r) => ({
    ...rowOut(r),
    pct: pctOf(r.amount, daily),
  }));

  // ---------------------------------------------------------------- de cada $ 100
  const base100 = realTotals.income.greaterThanOrEqualTo(realOut)
    ? realTotals.income
    : realOut;
  const share = base100.isZero()
    ? null
    : {
        /** Sobre lo que entró o, si salió más de lo que entró, sobre lo que salió. */
        base: realTotals.income.greaterThanOrEqualTo(realOut)
          ? ('income' as const)
          : ('outflow' as const),
        total: money(base100),
        parts: [
          ...BALANCE_GROUPS.map((g) => ({
            key: g.key as BalanceGroup | 'left',
            label: g.label,
            amount: money(realTotals.out[g.key]),
            pct: pctOf(realTotals.out[g.key], base100) ?? 0,
          })),
          ...(left.isPositive() && !left.isZero()
            ? [
                {
                  key: 'left' as const,
                  label: 'Te quedó',
                  amount: money(left),
                  pct: pctOf(left, base100) ?? 0,
                },
              ]
            : []),
        ].filter((p) => p.amount !== 0),
        /** Lo que salió de más (de lo que ya tenías). */
        shortfall: left.isNegative() ? money(left.neg()) : 0,
      };

  // ---------------------------------------------------------------- mes a mes
  const months = window.months.map((month) => {
    const from = `${month}-01`;
    const to = monthEnd(month);
    const t = totalsOf(
      flows.filter((f) => !f.projected && f.date >= from && f.date <= to),
    );
    const outflow = sumGroups(t.out);
    const kept = t.income.minus(outflow);
    return {
      month,
      income: money(t.income),
      outflow: money(outflow),
      groups: moneyGroups(t.out),
      left: money(kept),
      leftPct: pctOf(kept, t.income),
      /** El mes va en curso (hoy está en él). */
      partial: from <= today && today < to,
      count: t.count,
    };
  });

  // ---------------------------------------------------------------- flujo de caja (tablero de créditos)
  const cashflow = input.cashflow
    ? {
        months: window.months.map((month) => {
          const list = flows.filter(
            (f) => !f.projected && f.date.slice(0, 7) === month,
          );
          return { month, count: list.length, ...cashOf(list) };
        }),
        /** Lo que se espera de hoy al final del periodo, sin las cuotas: esas salen de tus planes. */
        expected: cashOf(projected.filter((f) => f.section !== 'debts')),
      }
    : undefined;

  // ---------------------------------------------------------------- comparado con el periodo anterior
  const prevRange = window.previous;
  const previous = prevRange
    ? (() => {
        const t = totalsOf(
          flows.filter(
            (f) =>
              !f.projected &&
              f.date >= prevRange.from &&
              f.date <= prevRange.to,
          ),
        );
        const outflow = sumGroups(t.out);
        const kept = t.income.minus(outflow);
        const change = (now: Dec, before: Dec) =>
          before.isZero()
            ? null
            : Number(now.minus(before).div(before).times(100).toFixed(1));
        return {
          from: prevRange.from,
          to: prevRange.to,
          partial: prevRange.partial,
          month: prevRange.month,
          income: money(t.income),
          outflow: money(outflow),
          left: money(kept),
          leftPct: pctOf(kept, t.income),
          /** Cambio en % frente a ese periodo (null si allá fue 0). */
          incomeChange: change(realTotals.income, t.income),
          outflowChange: change(realOut, outflow),
        };
      })()
    : null;

  // ---------------------------------------------------------------- lo que te dice tu balance
  type Insight = {
    key: string;
    tone: 'good' | 'warn' | 'info';
    text: string;
    action?: {
      kind: 'add' | 'credits' | 'credit' | 'responsibilities';
      id?: string;
      label: string;
    };
  };
  const insights: Insight[] = [];
  const periodLabel = isWholeMonth(range)
    ? monthName(range.from.slice(0, 7), today)
    : 'este periodo';
  const projIncome = projTotals.income;
  if (realOut.greaterThan(realTotals.income) && !realOut.isZero()) {
    const gap = realOut.minus(realTotals.income);
    insights.push({
      key: 'shortfall',
      tone: 'warn',
      text: realTotals.income.isZero()
        ? `En ${periodLabel} todavía no ha entrado plata y ya salieron ${fm(realOut)}.`
        : hasFuture
          ? `Por ahora salió más de lo que entró: ${fm(gap)} salieron de lo que ya tenías${projIncome.isZero() ? '' : `. Faltan ${fm(projIncome)} por entrar`}.`
          : `Salió más de lo que entró: ${fm(gap)} salieron de lo que ya tenías.`,
    });
  }
  if (
    lowestProjected &&
    lowestProjected.balance.isNegative() &&
    (!lowestReal || lowestProjected.balance.lessThan(lowestReal.balance))
  )
    insights.push({
      key: 'projected-low',
      tone: 'warn',
      text: `Ojo: si todo sale como está planeado, el ${dayLabel(lowestProjected.date, today)} tus cuentas quedarían en ${fm(lowestProjected.balance)}.`,
    });
  const unsplit = realTotals.out.unsplit;
  if (unsplit.greaterThan(0)) {
    const names = debtRows
      .filter((r) => r.unsplit > 0 && r.creditId)
      .map((r) => r.label);
    const ids = debtRows
      .filter((r) => r.unsplit > 0 && r.creditId)
      .map((r) => r.creditId as string);
    insights.push({
      key: 'unsplit',
      tone: 'info',
      text: names.length
        ? `${fm(unsplit)} de lo que pagaste a créditos no tiene desglose (${names.join(', ')}): con la tasa de cada uno verías cuánto fue capital y cuánto intereses.`
        : `${fm(unsplit)} de lo que pagaste a deudas no tiene desglose: no se sabe cuánto fue capital y cuánto intereses.`,
      ...(ids.length === 1
        ? {
            action: {
              kind: 'credit' as const,
              id: ids[0],
              label: 'Completar ese crédito',
            },
          }
        : ids.length > 1
          ? { action: { kind: 'credits' as const, label: 'Ver mis créditos' } }
          : {}),
    });
  }
  const top = dailyRows[0];
  if (top && daily.greaterThan(0))
    insights.push({
      key: 'daily-top',
      tone: 'info',
      text:
        top.key === 'none'
          ? `${fm(top.amount)} de tu día a día no tiene categoría${top.pct === null ? '' : ` (${fmtPct(top.pct)})`}: ponles una y verás en qué se va tu plata.`
          : `En el día a día, lo que más pesó fue ${top.label}: ${fm(top.amount)}${top.pct === null ? '' : ` (${fmtPct(top.pct)} de tu día a día)`}.`,
    });
  else if (daily.isZero())
    insights.push({
      key: 'no-daily',
      tone: 'info',
      text: `No hay gastos del día a día anotados en ${periodLabel}. Anota el mercado, la comida o el transporte y aquí verás en qué se va tu plata.`,
      action: { kind: 'add', label: 'Anotar un gasto' },
    });
  if (lowestReal && daysBetween(range.from, realLast) >= 2)
    insights.push({
      key: 'lowest',
      tone: lowestReal.balance.isNegative() ? 'warn' : 'info',
      text: `Tu punto más bajo ${realLast < today || lowestReal.date < today ? 'fue' : 'es'} el ${dayLabel(lowestReal.date, today)}: ${fm(lowestReal.balance)} en tus cuentas.`,
    });
  // Solo si te quedó algo (si no, ya lo dice «salió más de lo que entró»).
  if (
    previous &&
    previous.leftPct !== null &&
    previous.leftPct >= 0 &&
    !realTotals.income.isZero() &&
    !left.isNegative()
  ) {
    const nowPct = pctOf(left, realTotals.income) ?? 0;
    const when = previous.month
      ? `${previous.partial ? 'a esta altura de' : 'en'} ${monthName(previous.month, today)}`
      : previous.partial
        ? 'a esta altura del periodo anterior'
        : 'en el periodo anterior';
    insights.push({
      key: 'left-vs-previous',
      tone: nowPct >= previous.leftPct ? 'good' : 'warn',
      text: `Te quedó el ${fmtPct(nowPct)} de lo que entró; ${when}, el ${fmtPct(previous.leftPct)}.`,
    });
  }
  const complete = months.filter(
    (m) => !m.partial && m.groups.costs > 0 && `${m.month}-01` <= today,
  );
  if (complete.length >= 2) {
    const first = complete[0];
    const last = complete[complete.length - 1];
    const change =
      (last.groups.costs - first.groups.costs) / first.groups.costs;
    if (Math.abs(change) >= 0.01)
      insights.push({
        key: 'costs-trend',
        tone: change < 0 ? 'good' : 'warn',
        text: `Lo que pagas en intereses y seguros viene ${change < 0 ? 'bajando' : 'subiendo'}: de ${fm(first.groups.costs)} en ${monthName(first.month, today)} a ${fm(last.groups.costs)} en ${monthName(last.month, today)}.`,
      });
  }
  if (hasFuture && projOut.greaterThan(0)) {
    const late = projected.filter((f) => f.late && !sumGroups(f.out).isZero());
    insights.push({
      key: 'coming',
      tone: late.length ? 'warn' : 'info',
      text: `Antes del ${dayLabel(range.to, today)} faltan ${fm(projOut)} en fijos y cuotas${projIncome.isZero() ? '' : ` y entran ${fm(projIncome)}`}${late.length ? ` (${late.length === 1 ? 'uno ya pasó su fecha' : `${late.length} ya pasaron su fecha`})` : ''}.`,
      ...(late.some((f) => f.section === 'fixed')
        ? {
            action: {
              kind: 'responsibilities' as const,
              label: 'Ver responsabilidades',
            },
          }
        : {}),
    });
  }

  // ---------------------------------------------------------------- los movimientos de cada día
  const ordered = [...inRange].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      Number(a.projected) - Number(b.projected) ||
      a.order.localeCompare(b.order) ||
      a.id.localeCompare(b.id),
  );
  const dayFlows = ordered.map((f): DayFlow => ({
    date: f.date,
    projected: f.projected,
    section: f.section,
    income: f.income,
    out: sumGroups(f.out),
    other: f.transfer.plus(f.adjustment),
    label: f.name ?? f.title,
    row: f.row,
    extra: !!f.row?.extra,
    icon: f.icon,
  }));
  const shares = granularity === 'day' ? daySharesOf(dayFlows) : [];
  const movements =
    granularity === 'day'
      ? ordered.map((f, index) => {
          const outTotal = sumGroups(f.out);
          const amount = !f.income.isZero()
            ? f.income
            : !outTotal.isZero()
              ? outTotal
              : f.section === 'transfer'
                ? (f.shown ?? f.transfer.abs())
                : f.adjustment.abs();
          return {
            id: f.id,
            source: f.source,
            date: f.date,
            section: f.section,
            title: f.title,
            icon: f.icon,
            accountName: nameOf(f.accountId),
            /** + entró, − salió, 0 se movió entre tus cuentas. */
            effect: money(
              f.income.minus(outTotal).plus(f.transfer).plus(f.adjustment),
            ),
            amount: money(amount),
            groups: moneyGroups(f.out),
            projected: f.projected,
            late: f.late,
            estimated: f.estimated,
            creditId: f.creditId,
            recurringId: f.row?.recurringId ?? null,
            /** El nombre corto y el porqué: su categoría, el comercio y cuánto pesó ese día. */
            name: f.name ?? f.title,
            category: f.category ?? null,
            detail: f.detail ?? null,
            dayPct: shares[index] ?? null,
          };
        })
      : [];
  const days =
    granularity === 'day'
      ? daysOf(dayFlows, {
          today,
          opening,
          before: (d) => addDaysKey(d, -1),
          realAt,
          projAt,
        })
      : [];
  const sheet = sheetOf(dayFlows, buckets, granularity === 'day');

  const notes: string[] = [];
  if (hasFuture)
    notes.push(
      'Lo proyectado sale de tus responsabilidades, tus ingresos fijos y las cuotas que faltan: no cuenta el día a día que aún no anotas y nunca cambia tus saldos reales.',
    );
  notes.push(
    'Las compras con tarjeta cuentan el día de la compra; pagar la tarjeta es pasar plata entre tus cuentas, así que no se cuenta otra vez.',
  );
  if (matchedByCategory)
    notes.push(
      'Un gasto anotado a mano con la categoría de una responsabilidad activa cuenta como fijo.',
    );
  if (input.mixed)
    notes.push(
      'Lo que está en otra moneda se suma en pesos: cada movimiento con la tasa de su fecha y los saldos con la más reciente.',
    );

  const todayBalance = realAt.get(today);
  return {
    from: range.from,
    to: range.to,
    today,
    currency: input.currency,
    granularity,
    /** El periodo llega a hoy o después: hay una parte proyectada. */
    hasFuture,
    totals: {
      income: money(realTotals.income),
      outflow: money(realOut),
      groups: moneyGroups(realTotals.out),
      /** Te quedó: lo que entró menos lo que salió. */
      left: money(left),
      leftPct: pctOf(left, realTotals.income),
      /** De lo que entró, lo extraordinario; y lo que te quedó sin contarlo (sobre los ingresos de cada mes). */
      extraIncome: money(extraIncome),
      leftRecurring: money(leftRecurring),
      leftRecurringPct: pctOf(leftRecurring, recurringIncome),
      /** Lo que se movió con otro libro u otra cuenta que no se mira, y los cuadres con el banco. */
      transfersIn: money(realTotals.transfersIn),
      transfersOut: money(realTotals.transfersOut),
      adjustments: money(realTotals.adjustments),
      count: realTotals.count,
      /** El saldo de tus cuentas al empezar el periodo (al final del día anterior). */
      opening: money(opening),
      /** El saldo al final de hoy (si hoy está en el periodo). */
      today: todayBalance === undefined ? null : money(todayBalance),
      /** El saldo al final del periodo (si ya terminó). */
      closing: range.to < today ? money(realAt.get(range.to) ?? opening) : null,
      projected: hasFuture
        ? {
            income: money(projTotals.income),
            extraIncome: money(extraOf(projected)),
            outflow: money(projOut),
            groups: moneyGroups(projTotals.out),
            transfers: money(
              projTotals.transfersIn.minus(projTotals.transfersOut),
            ),
            count: projTotals.count,
            /** Cuántas ya pasaron su fecha y siguen sin pagarse (se cuentan hoy). */
            late: projected.filter((f) => f.late).length,
            estimated: projected.some((f) => f.estimated),
            /** El saldo esperado al final del periodo, sin el día a día que falta. */
            closing: money(projAt.get(range.to) ?? ZERO),
          }
        : null,
    },
    previous,
    share,
    buckets: bucketsOut,
    lowest: lowestReal
      ? { date: lowestReal.date, balance: money(lowestReal.balance) }
      : null,
    lowestProjected: lowestProjected
      ? { date: lowestProjected.date, balance: money(lowestProjected.balance) }
      : null,
    incomes: incomeRows,
    outflows: {
      fixed: {
        total: money(realTotals.out.fixed),
        projected: money(projTotals.out.fixed),
        items: fixedRows,
      },
      debts: {
        total: money(
          realTotals.out.capital
            .plus(realTotals.out.costs)
            .plus(realTotals.out.unsplit),
        ),
        capital: money(realTotals.out.capital),
        costs: money(realTotals.out.costs),
        unsplit: money(realTotals.out.unsplit),
        /**
         * Créditos en otra moneda: de lo abonado a capital, los pesos que se deben solo a que la tasa cambió desde que
         * se anotó la deuda (positivo = costó más). Ya están en `capital`: no son intereses ni bajan más la deuda.
         */
        fxDiff: money(real.reduce((s, f) => s.plus(f.fxDiff ?? ZERO), ZERO)),
        projected: money(
          projTotals.out.capital
            .plus(projTotals.out.costs)
            .plus(projTotals.out.unsplit),
        ),
        projectedCapital: money(projTotals.out.capital),
        projectedCosts: money(projTotals.out.costs),
        projectedUnsplit: money(projTotals.out.unsplit),
        items: debtRows,
      },
      daily: {
        total: money(daily),
        items: dailyRows,
      },
    },
    months,
    ...(cashflow ? { cashflow } : {}),
    movements,
    /** «Día a día»: solo cuando se mira por días. La hoja va en cualquier periodo. */
    days,
    sheet,
    insights: insights.slice(0, MAX_INSIGHTS),
    notes,
  };
}

export type FinanceBalance = ReturnType<typeof buildBalance>;
