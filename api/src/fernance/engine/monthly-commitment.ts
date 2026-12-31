import { type DateKey } from './dates';
import {
  cents,
  dec,
  maxDec,
  minDec,
  moneyStr,
  sumDec,
  ZERO,
  type Dec,
  type DecLike,
} from './decimal';
import { inCurrency, pesosTolerance } from './format';
import type { ProjectionRow } from './plan-projection';

/**
 * El compromiso de un mes con las deudas (auditoría, secciones 4 y 5): por deuda, lo mínimo que pide el contrato, lo
 * que piensas pagar, lo adicional, los abonos únicos, lo ya pagado y lo que falta, con de dónde sale cada valor (las
 * cuotas del mes y los pagos de la proyección de ese mes). Los totales van en pesos y con tu parte de cada deuda.
 *
 * - **Mínimo**: lo ya pagado de las cuotas que vencen ese mes más lo que la proyección pide ese mes (lo que falta de
 *   cada cuota; en una tarjeta, el mínimo). Sin abonos de más es la suma de las cuotas del mes.
 * - **Planeado**: lo ya pagado más lo que presupuestas ese mes (tu plan o tu pago planeado; sin ninguno, el mínimo).
 * - **Se paga**: lo que de verdad sale: nunca menos que lo que pide el contrato (el banco cobra la cuota completa).
 * - **Adicional**: lo que se paga de más que el contrato, sin los abonos únicos del plan (que van aparte).
 * - **Faltante**: lo que tu plan o tu pago planeado no cubre de lo que pide el contrato.
 * - Una deuda sin fecha fija no pide nada: su mínimo es cero y lo que abones (o pienses abonar) es todo adicional.
 * - En el mes de hoy también cuentan las cuotas vencidas de antes que siguen sin pagar («vencido»).
 */

export type CommitmentFrequency =
  'MONTHLY' | 'VARIABLE' | 'ONE_TIME' | 'LAST' | 'OPTIONAL';

export interface CommitmentInstallment {
  seq: number | null;
  dueDate: DateKey;
  /** Valor de la cuota. */
  amount: DecLike;
  /** Lo que ya está pagado de ella (el valor completo si está pagada). */
  covered: DecLike;
}

export type CommitmentRow = Pick<
  ProjectionRow,
  'date' | 'required' | 'planned' | 'payment' | 'oneTime' | 'notes'
>;

export interface CommitmentDebtInput {
  key: string;
  name: string;
  kind: 'credit' | 'card';
  currency: string;
  /** Pesos por cada unidad de la moneda (1 en pesos). null = falta la tasa: la deuda se muestra pero no se suma. */
  factor: DecLike | null;
  /** Tu parte: 1 = toda, 0,5 = la mitad, 0 = de alguien a quien ayudas. */
  share: DecLike;
  /** Una deuda de un solo pago: «pagas $X y queda en cero», no es plata de cada mes. */
  singlePayment: boolean;
  /** Las cuotas del contrato, pagadas y pendientes (una tarjeta no tiene: su mínimo sale de la proyección). */
  installments: CommitmentInstallment[];
  /** La proyección (con el plan o el pago planeado), desde la primera cuota sin pagar. */
  rows: CommitmentRow[];
  payoffDate: DateKey | null;
  /** Tiene plan o pago planeado: si no alcanza para lo que pide el contrato, hay faltante. */
  budgeted: boolean;
  /** Una deuda sin fecha fija: ningún pago es obligatorio. */
  optional?: boolean;
  /** Los abonos hechos que no son de ninguna cuota (deudas sin fecha fija): cuentan como ya pagados en su mes. */
  voluntary?: { date: DateKey; amount: DecLike }[];
}

export interface CommitmentLine {
  key: string;
  name: string;
  kind: 'credit' | 'card';
  currency: string;
  /** En la moneda de la deuda y completos (sin tu parte). */
  minimum: string;
  alreadyPaid: string;
  pending: string;
  /** Cuotas vencidas de meses anteriores que siguen sin pagar (solo en el mes de hoy). */
  overdue: string;
  planned: string;
  payment: string;
  additional: string;
  oneTime: string;
  shortfall: string;
  frequency: CommitmentFrequency;
  /** Se suma en los totales (tiene tasa de cambio). */
  counted: boolean;
  share: string;
  /** De dónde sale: las cuotas de ese mes y los pagos de la proyección de ese mes. */
  installments: {
    seq: number | null;
    dueDate: DateKey;
    amount: string;
    covered: string;
  }[];
  payments: {
    date: DateKey;
    required: string;
    planned: string;
    payment: string;
    oneTime: string;
    notes: string[];
  }[];
}

export interface CommitmentTotals {
  minimum: string;
  alreadyPaid: string;
  pending: string;
  overdue: string;
  planned: string;
  payment: string;
  additional: string;
  /** Abonos únicos del plan (prima, cesantías…). */
  oneTime: string;
  /** Deudas de un solo pago. */
  singlePayments: string;
  shortfall: string;
  /** Lo que sale ese mes sin abonos únicos ni deudas de un solo pago: el compromiso de cada mes. */
  recurring: string;
}

export interface MonthlyCommitment {
  month: string;
  lines: CommitmentLine[];
  /** En pesos y con tu parte de cada deuda. */
  totals: CommitmentTotals;
  /** Hay valores de otra moneda pasados a pesos con la tasa de referencia. */
  converted: boolean;
  /** Deudas que no se suman porque falta su tasa de cambio. */
  withoutRate: string[];
}

type TotalKey = Exclude<keyof CommitmentTotals, 'recurring'>;

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const isMonthKey = (m: string) => MONTH.test(m);

const inMonth = (date: DateKey, month: string) => date.slice(0, 7) === month;

/** La frecuencia del pago de una deuda: su último mes, un pago único, o cuotas iguales o distintas. */
function frequencyOf(
  d: CommitmentDebtInput,
  month: string,
): CommitmentFrequency {
  if (d.optional) return 'OPTIONAL';
  if (d.singlePayment) return 'ONE_TIME';
  // Su último pago es este mes (o ya venció y sigue pendiente en el mes de hoy).
  if (d.payoffDate && d.payoffDate.slice(0, 7) <= month) return 'LAST';
  // Sin la primera (puede estar pagada en parte) ni la última (lo que falte): ¿los pagos de en medio cambian?
  const middle = d.rows.length > 2 ? d.rows.slice(1, -1) : [];
  const regular = middle.map((r) => dec(r.payment).minus(r.oneTime));
  const same = inCurrency(d.currency, () => pesosTolerance(1));
  return regular.some((v) => v.minus(regular[0]).abs().gt(same))
    ? 'VARIABLE'
    : 'MONTHLY';
}

/** El compromiso de un mes («AAAA-MM»). `today` decide qué cuotas vencidas de antes cuentan (solo en su mes). */
export function monthlyCommitment(
  month: string,
  today: DateKey,
  debts: CommitmentDebtInput[],
): MonthlyCommitment {
  const current = today.slice(0, 7) === month;
  const lines: CommitmentLine[] = [];
  const totals: Record<TotalKey, Dec> = {
    minimum: ZERO,
    alreadyPaid: ZERO,
    pending: ZERO,
    overdue: ZERO,
    planned: ZERO,
    payment: ZERO,
    additional: ZERO,
    oneTime: ZERO,
    singlePayments: ZERO,
    shortfall: ZERO,
  };
  let converted = false;
  const withoutRate: string[] = [];

  for (const d of debts) {
    const insts = d.installments.filter((i) => inMonth(i.dueDate, month));
    const monthRows = d.rows.filter((r) => inMonth(r.date, month));
    const lateRows = current
      ? d.rows.filter((r) => r.date.slice(0, 7) < month)
      : [];
    // Con el plan la deuda ya terminó antes de este mes: no hay nada que pagar (salvo lo vencido, en el mes de hoy).
    if (d.payoffDate && d.payoffDate.slice(0, 7) < month && !lateRows.length)
      continue;
    const rows = [...lateRows, ...monthRows];
    const covered = (i: CommitmentInstallment) =>
      minDec(maxDec(dec(i.covered), ZERO), dec(i.amount));
    const sum = (list: CommitmentRow[], pick: (r: CommitmentRow) => string) =>
      sumDec(list.map((r) => dec(pick(r))));
    // Lo planeado de un pago nunca pasa de lo que se paga: el mes en que la deuda termina, lo que falta.
    const plannedOf = (r: CommitmentRow) =>
      moneyStr(minDec(dec(r.planned), dec(r.payment)));

    const paidDues = sumDec(insts.map(covered));
    const alreadyPaid = paidDues.plus(
      sumDec(
        (d.voluntary ?? [])
          .filter((v) => inMonth(v.date, month))
          .map((v) => dec(v.amount)),
      ),
    );
    const pending = sum(monthRows, (r) => r.required);
    const minimum = paidDues.plus(pending);
    const overdue = sum(lateRows, (r) => r.required);
    const planned = alreadyPaid.plus(sum(rows, plannedOf));
    const payment = alreadyPaid.plus(sum(rows, (r) => r.payment));
    const oneTime = sum(rows, (r) => r.oneTime);
    const additional = maxDec(
      payment.minus(oneTime).minus(minimum).minus(overdue),
      ZERO,
    );
    const shortfall = d.budgeted
      ? maxDec(sum(rows, (r) => r.required).minus(sum(rows, plannedOf)), ZERO)
      : ZERO;
    if (minimum.isZero() && payment.isZero() && overdue.isZero()) continue;
    const frequency = frequencyOf(d, month);

    const counted = d.factor !== null;
    const share = dec(d.share);
    if (counted) {
      const factor = dec(d.factor as DecLike);
      if (!factor.eq(1)) converted = true;
      const k = factor.times(share);
      const add = (key: TotalKey, v: Dec) => {
        totals[key] = totals[key].plus(cents(v.times(k)));
      };
      add('minimum', minimum);
      add('alreadyPaid', alreadyPaid);
      add('pending', pending);
      add('overdue', overdue);
      add('planned', planned);
      add('payment', payment);
      add('additional', additional);
      add('oneTime', oneTime);
      add('shortfall', shortfall);
      if (frequency === 'ONE_TIME') add('singlePayments', payment);
    } else withoutRate.push(d.name);

    lines.push({
      key: d.key,
      name: d.name,
      kind: d.kind,
      currency: d.currency,
      minimum: moneyStr(minimum),
      alreadyPaid: moneyStr(alreadyPaid),
      pending: moneyStr(pending),
      overdue: moneyStr(overdue),
      planned: moneyStr(planned),
      payment: moneyStr(payment),
      additional: moneyStr(additional),
      oneTime: moneyStr(oneTime),
      shortfall: moneyStr(shortfall),
      frequency,
      counted,
      share: share.toString(),
      installments: insts.map((i) => ({
        seq: i.seq,
        dueDate: i.dueDate,
        amount: moneyStr(dec(i.amount)),
        covered: moneyStr(covered(i)),
      })),
      payments: rows.map((r) => ({
        date: r.date,
        required: r.required,
        planned: plannedOf(r),
        payment: r.payment,
        oneTime: r.oneTime,
        notes: r.notes,
      })),
    });
  }

  const out = Object.fromEntries(
    Object.entries(totals).map(([k, v]) => [k, moneyStr(v)]),
  ) as Record<TotalKey, string>;
  return {
    month,
    lines,
    totals: {
      ...out,
      recurring: moneyStr(
        maxDec(
          totals.payment.minus(totals.oneTime).minus(totals.singlePayments),
          ZERO,
        ),
      ),
    },
    converted,
    withoutRate,
  };
}
