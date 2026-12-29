import {
  ALLOCATION_BUCKETS,
  emptyBuckets,
  type AllocationBucket,
  type BucketAmounts,
} from './allocation';
import { longDateEs, type DateKey } from './dates';
import { cents, dec, moneyStr, sumDec, ZERO, type Dec } from './decimal';
import { info, type EngineMessage } from './errors';
import { fmtMoney, inCurrency } from './format';
import { planPayment, type OpenInstallment } from './payment-plan';
import { MAX_MONEY } from './schedule';
import type { LoanSpec } from './types';

/**
 * La posición de una deuda en un día: lo que se debe ese día y lo que falta según el contrato, por concepto.
 *
 * - **Deuda actual**: lo que pide «Cancelar todo» ese día, con la misma función que registra la cancelación (capital,
 *   intereses causados, seguros y cargos causados y mora). No lleva intereses futuros.
 * - **Total proyectado del contrato**: lo que falta de las cuotas pendientes.
 * - **Costo financiero pendiente**: intereses, seguros, cargos y mora que faltan según el contrato, sin lo de hoy.
 *
 * Siempre: deuda actual + costo financiero pendiente (+ la diferencia de capital, que es cero si la tabla guardada
 * coincide con el cálculo) = total proyectado, al centavo.
 */

export interface DebtPositionInput {
  /** El día de la posición (hoy). */
  date: DateKey;
  /** Las cuotas sin pagar del todo de las condiciones vigentes, con lo que falta de cada concepto. */
  open: OpenInstallment[];
  /** El crédito como está, con sus abonos. */
  loan: LoanSpec;
  /** La última cuota que ya se tiene por pagada (un abono no puede ir antes). */
  notBefore?: DateKey | null;
  /** Desde qué día rigen las condiciones. */
  startsOn?: DateKey | null;
  order?: readonly AllocationBucket[];
}

export interface DebtPosition {
  date: DateKey;
  /** Desde qué día cuenta «Cancelar todo»: ese día o, si hay una cuota ya empezada a pagar, la fecha de esa cuota. */
  payoffDate: DateKey | null;
  /** Lo que se debe ese día, por concepto. */
  principal: string;
  /** Intereses causados sin pagar: los de cuotas vencidas o empezadas y los del periodo hasta ese día. */
  interest: string;
  /** Seguros causados sin pagar. */
  insurance: string;
  /** Otros cargos causados sin pagar. */
  fees: string;
  /** Intereses de mora sin pagar. */
  lateInterest: string;
  /** Lo que se debe ese día: lo que pide «Cancelar todo». */
  currentDebt: string;
  /** Lo que falta según el contrato, sin lo de ese día. */
  futureInterest: string;
  futureInsurance: string;
  futureFees: string;
  futureLateInterest: string;
  /** Intereses + seguros + cargos + mora que faltan según el contrato. */
  pendingCost: string;
  /** Lo que falta de las cuotas pendientes (el contrato). */
  projectedTotal: string;
  /** Capital de las cuotas guardadas que no cuadra con el cálculo de hoy (0 si coinciden). */
  principalGap: string;
  /** Lo de ese día incluye intereses que calculó FerFinance hasta ese día (el banco puede dar otro valor). */
  estimated: boolean;
  messages: EngineMessage[];
}

const ownedBuckets = (b: BucketAmounts) =>
  sumDec(ALLOCATION_BUCKETS.map((k) => b[k]));

function owedOf(i: OpenInstallment): BucketAmounts {
  const b = emptyBuckets();
  for (const k of ALLOCATION_BUCKETS) {
    const v = i.owed[k];
    b[k] = v === undefined || v === null ? ZERO : cents(v);
  }
  return b;
}

function zeroPosition(date: DateKey): DebtPosition {
  return {
    date,
    payoffDate: null,
    principal: '0.00',
    interest: '0.00',
    insurance: '0.00',
    fees: '0.00',
    lateInterest: '0.00',
    currentDebt: '0.00',
    futureInterest: '0.00',
    futureInsurance: '0.00',
    futureFees: '0.00',
    futureLateInterest: '0.00',
    pendingCost: '0.00',
    projectedTotal: '0.00',
    principalGap: '0.00',
    estimated: false,
    messages: [],
  };
}

/** La posición de un crédito con tabla en un día. Usa el mismo cálculo que «Cancelar todo». */
export function debtPosition(input: DebtPositionInput): DebtPosition {
  return inCurrency(input.loan.currency, () => positionOf(input));
}

function positionOf(input: DebtPositionInput): DebtPosition {
  const open = input.open.filter((i) => ownedBuckets(owedOf(i)).gt(0));
  if (!open.length) return zeroPosition(input.date);

  // Todo lo que falta de las cuotas pendientes, por concepto: el total proyectado del contrato.
  const all = emptyBuckets();
  for (const i of open) {
    const o = owedOf(i);
    for (const k of ALLOCATION_BUCKETS) all[k] = all[k].plus(o[k]);
  }

  // Lo de hoy: cancelar con plata de sobra y ver cómo se reparte (sin lo que sobra, que va aparte).
  const plan = planPayment({
    kind: 'PAYOFF',
    date: input.date,
    amount: MAX_MONEY,
    open,
    loan: input.loan,
    notBefore: input.notBefore,
    startsOn: input.startsOn,
    order: input.order,
  });
  const now = emptyBuckets();
  for (const a of plan.allocations) {
    if (a.part === 'OTHER' || a.part === 'WAIVED') continue;
    now[a.part] = now[a.part].plus(dec(a.amount));
  }
  const currentDebt = ownedBuckets(now);
  const future = emptyBuckets();
  for (const k of ALLOCATION_BUCKETS) future[k] = all[k].minus(now[k]);
  const pendingCost = future.INTEREST.plus(future.INSURANCE)
    .plus(future.FEES)
    .plus(future.LATE_INTEREST);

  const messages: EngineMessage[] = plan.messages.filter(
    (m) => m.code === 'INSURANCE_IN_PROGRESS',
  );
  const lastTarget = plan.installments.length
    ? plan.installments[plan.installments.length - 1].dueDate
    : null;
  const payoffDate =
    plan.extra?.date ??
    (lastTarget && lastTarget > input.date ? lastTarget : input.date);
  if (payoffDate > input.date)
    messages.push(
      info(
        'DERIVED_VALUE',
        `«Cancelar todo» cuenta desde el ${longDateEs(payoffDate)}: la cuota de ese día ya está pagada en parte, con sus intereses.`,
      ),
    );
  const gap = future.PRINCIPAL;
  if (gap.abs().gte('0.01'))
    messages.push(
      info(
        'DERIVED_VALUE',
        `La tabla guardada y el cálculo de hoy no coinciden en el capital por ${fmtMoney(gap.abs())}: revisa las condiciones con el extracto del banco.`,
      ),
    );

  const extraInterest: Dec = plan.extra ? dec(plan.extra.interest) : ZERO;
  return {
    date: input.date,
    payoffDate,
    principal: moneyStr(now.PRINCIPAL),
    interest: moneyStr(now.INTEREST),
    insurance: moneyStr(now.INSURANCE),
    fees: moneyStr(now.FEES),
    lateInterest: moneyStr(now.LATE_INTEREST),
    currentDebt: moneyStr(currentDebt),
    futureInterest: moneyStr(future.INTEREST),
    futureInsurance: moneyStr(future.INSURANCE),
    futureFees: moneyStr(future.FEES),
    futureLateInterest: moneyStr(future.LATE_INTEREST),
    pendingCost: moneyStr(pendingCost),
    projectedTotal: moneyStr(ownedBuckets(all)),
    principalGap: moneyStr(gap),
    estimated: extraInterest.gt(0),
    messages,
  };
}
