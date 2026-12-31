import { cyclesFrom, cutoffAfter, cutoffOnOrAfter } from './card-cycle';
import { addMonthsKey, isDateKey, type DateKey } from './dates';
import { cents, dec, decOrNull, moneyStr, ZERO, type DecLike } from './decimal';
import { EngineError, info, warning, type EngineMessage } from './errors';
import { fmtEM, plural } from './format';
import { buildSchedule } from './schedule';

/**
 * Una compra diferida en una tarjeta (o un avance, o un rediferido): sus cuotas, extracto por extracto. Lo usual en
 * Colombia es capital fijo (cada cuota paga la misma parte del capital más los intereses del saldo); también se
 * puede cuota fija. Las fechas salen de los días de corte y de pago de la tarjeta.
 */

export type CardPurchaseSystem = 'GERMAN' | 'FRENCH';

export interface CardPurchaseSpec {
  /** Lo que se difiere, en la moneda de la tarjeta. */
  amount: DecLike;
  date: DateKey;
  installments: number;
  system?: CardPurchaseSystem | null;
  hasInterest: boolean;
  /** Tasa mensual en fracción (0.0215 = 2,15 % M.V.). null con intereses = tasa desconocida. */
  monthlyRate?: DecLike | null;
  /** Anotada a mitad de camino: cuotas ya pagadas… */
  paidInstallmentsDeclared?: number | null;
  /** …y, si se sabe, el capital que faltaba a una fecha (la del extracto). */
  balanceDate?: DateKey | null;
  balanceDeclared?: DecLike | null;
  statementDay?: number | null;
  dueDay?: number | null;
  /** Sin días de corte y de pago: la primera fecha límite que la cobra. */
  firstDueDate?: DateKey | null;
}

export interface CardPurchaseRow {
  seq: number;
  /** El corte que la factura (si se conocen los días de la tarjeta). */
  cutoff: DateKey | null;
  due: DateKey;
  principal: string;
  interest: string;
  payment: string;
  closingBalance: string;
  /** Lo que pagaste de más con esta cuota y bajó el capital (el saldo ya lo descuenta). */
  extra?: string;
}

export interface CardPurchasePlan {
  rows: CardPurchaseRow[];
  /** Capital con el que empiezan las filas (el original, o el que faltaba a la fecha del saldo). */
  startPrincipal: string;
  /** Número de la primera fila (1, o las ya pagadas + 1 si se anotó a mitad de camino). */
  firstSeq: number;
  installments: number;
  /** Tiene intereses pero no se sabe la tasa: las cuotas solo llevan capital. */
  rateUnknown: boolean;
  totalInterest: string;
  messages: EngineMessage[];
  assumptions: string[];
}

export interface CardPurchaseState {
  /** Cuotas que ya se pagaron (declaradas, o con fecha límite ya pasada). */
  paidCount: number;
  /** Cuotas que ya llegaron en un extracto (corte ya pasado). */
  billedCount: number;
  /** Capital que falta. */
  outstanding: string;
  next: CardPurchaseRow | null;
  remaining: number;
  done: boolean;
}

function checkSpec(spec: CardPurchaseSpec) {
  const amount = dec(spec.amount);
  if (amount.lte(0))
    throw new EngineError(
      'INVALID_INPUT',
      'El valor de la compra debe ser mayor que cero.',
      'amount',
    );
  if (!isDateKey(spec.date))
    throw new EngineError(
      'INVALID_DATE',
      'La fecha de la compra no es válida.',
      'date',
    );
  if (
    !Number.isInteger(spec.installments) ||
    spec.installments < 1 ||
    spec.installments > 120
  )
    throw new EngineError(
      'INVALID_INPUT',
      'Las cuotas van de 1 a 120.',
      'installments',
    );
  const paid = spec.paidInstallmentsDeclared ?? 0;
  if (!Number.isInteger(paid) || paid < 0 || paid >= spec.installments)
    throw new EngineError(
      'INVALID_INPUT',
      'Las cuotas ya pagadas deben ser menos que el total de cuotas.',
      'paidInstallmentsDeclared',
    );
  const balance = decOrNull(spec.balanceDeclared ?? null);
  if (balance !== null) {
    if (!spec.balanceDate || !isDateKey(spec.balanceDate))
      throw new EngineError(
        'MISSING_DATA',
        'Falta la fecha del saldo que escribiste.',
        'balanceDate',
      );
    if (spec.balanceDate < spec.date)
      throw new EngineError(
        'DATE_ORDER',
        'La fecha del saldo es antes de la compra.',
        'balanceDate',
      );
    if (balance.lte(0))
      throw new EngineError(
        'INVALID_INPUT',
        'El capital que falta debe ser mayor que cero.',
        'balanceDeclared',
      );
    if (balance.gt(amount))
      throw new EngineError(
        'INCONSISTENT',
        'El capital que falta no puede ser más que el valor de la compra.',
        'balanceDeclared',
      );
    if (!paid)
      throw new EngineError(
        'MISSING_DATA',
        'Con el capital que falta, di también cuántas cuotas ya pagaste.',
        'paidInstallmentsDeclared',
      );
  }
  const rate = decOrNull(spec.monthlyRate ?? null);
  if (rate !== null && (rate.lt(0) || rate.gt('0.2')))
    throw new EngineError(
      'RATE_OUT_OF_RANGE',
      'La tasa mensual debe estar entre 0 % y 20 %.',
      'monthlyRate',
    );
}

/** Las fechas de cada cuota: de los ciclos de la tarjeta o, sin ellos, mes a mes desde la primera fecha límite. */
function dueDates(
  spec: CardPurchaseSpec,
  from: DateKey,
  inclusive: boolean,
  count: number,
) {
  if (spec.statementDay && spec.dueDay) {
    const first = inclusive
      ? cutoffOnOrAfter(from, spec.statementDay)
      : cutoffAfter(from, spec.statementDay);
    return cyclesFrom(first, spec.statementDay, spec.dueDay, count).map(
      (c) => ({ cutoff: c.cutoff as DateKey | null, due: c.due }),
    );
  }
  if (spec.firstDueDate && isDateKey(spec.firstDueDate)) {
    const first = spec.firstDueDate;
    return Array.from({ length: count }, (_, k) => ({
      cutoff: null as DateKey | null,
      due: addMonthsKey(first, k),
    }));
  }
  throw new EngineError(
    'MISSING_DATA',
    'Faltan los días de corte y de pago de la tarjeta (o la fecha de la primera cuota de esta compra).',
    'statementDay',
  );
}

export function purchaseSchedule(spec: CardPurchaseSpec): CardPurchasePlan {
  checkSpec(spec);
  const messages: EngineMessage[] = [];
  const assumptions: string[] = [];
  const paid = spec.paidInstallmentsDeclared ?? 0;
  const declared = decOrNull(spec.balanceDeclared ?? null);
  const midway = declared !== null;
  const principal = midway ? cents(declared) : cents(spec.amount);
  const count = midway ? spec.installments - paid : spec.installments;
  const firstSeq = midway ? paid + 1 : 1;
  const rate = decOrNull(spec.monthlyRate ?? null);
  // A una cuota no se cobran intereses si se paga el total del extracto.
  const oneShot = spec.installments === 1;
  const charges = spec.hasInterest && !oneShot;
  const rateUnknown = charges && rate === null;
  const zero = !charges || rate === null || rate.isZero();
  const system = spec.system ?? 'GERMAN';

  const dates = midway
    ? dueDates(spec, spec.balanceDate as DateKey, false, count)
    : dueDates(spec, spec.date, true, count);

  const schedule = buildSchedule({
    system: zero ? 'ZERO_INTEREST' : system,
    principal,
    rate: zero
      ? null
      : { percent: (rate as NonNullable<typeof rate>).times(100), kind: 'EM' },
    firstDueDate: dates[0].due,
    periods: count,
  });
  const installments = schedule.rows.filter((r) => r.kind === 'INSTALLMENT');
  const rows: CardPurchaseRow[] = installments.map((r, k) => ({
    seq: firstSeq + k,
    cutoff: dates[k]?.cutoff ?? null,
    due: dates[k]?.due ?? r.date,
    principal: r.principal,
    interest: r.interest,
    payment: r.payment,
    closingBalance: r.closingBalance,
  }));
  const totalInterest = rows.reduce((s, r) => s.plus(r.interest), ZERO);

  if (oneShot)
    assumptions.push(
      'A una cuota no cobra intereses si pagas el total del extracto.',
    );
  else if (!spec.hasInterest)
    assumptions.push('Compra sin intereses: cada cuota es solo capital.');
  else if (rateUnknown) {
    messages.push(
      warning(
        'RATE_UNKNOWN',
        'No sabemos la tasa de esta compra: las cuotas muestran solo el capital. Escríbela para ver los intereses.',
        'monthlyRate',
      ),
    );
  } else {
    assumptions.push(
      system === 'GERMAN'
        ? `Capital fijo: cada cuota paga la misma parte del capital más los intereses del saldo (${fmtEM(rate as NonNullable<typeof rate>)}).`
        : `Cuota fija con la tasa de ${fmtEM(rate as NonNullable<typeof rate>)}.`,
    );
    assumptions.push(
      'Cada cuota cobra un mes completo de intereses; el banco puede cobrar por días.',
    );
  }
  if (midway)
    messages.push(
      info(
        'DERIVED_VALUE',
        `Desde el saldo del extracto: faltan ${plural(count, 'cuota', 'cuotas')} sobre ${moneyStr(principal)}.`,
      ),
    );
  return {
    rows,
    startPrincipal: moneyStr(principal),
    firstSeq,
    installments: spec.installments,
    rateUnknown,
    totalInterest: moneyStr(totalInterest),
    messages,
    assumptions,
  };
}

/**
 * Cómo va una compra a una fecha: se da por pagada cada cuota cuya fecha límite ya pasó (la tarjeta al día) y las
 * que se declararon pagadas. Lo que falta de capital es el saldo después de la última pagada.
 */
export function purchaseStateAt(
  plan: CardPurchasePlan,
  today: DateKey,
): CardPurchaseState {
  let paidCount = plan.firstSeq - 1;
  let billedCount = plan.firstSeq - 1;
  let outstanding = dec(plan.startPrincipal);
  let next: CardPurchaseRow | null = null;
  for (const r of plan.rows) {
    if ((r.cutoff ?? r.due) <= today) billedCount = r.seq;
    if (r.due < today) {
      paidCount = r.seq;
      outstanding = dec(r.closingBalance);
    } else if (!next) next = r;
  }
  const remaining = plan.installments - paidCount;
  return {
    paidCount,
    billedCount,
    outstanding: moneyStr(outstanding),
    next,
    remaining,
    done: remaining <= 0,
  };
}

/** Lo que llega de una compra en un extracto (por la fecha límite), o null si no le toca. */
export function purchaseRowForDue(
  plan: CardPurchasePlan,
  due: DateKey,
): CardPurchaseRow | null {
  return plan.rows.find((r) => r.due === due) ?? null;
}
