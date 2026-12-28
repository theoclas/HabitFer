import {
  allocate,
  ALLOCATION_BUCKETS,
  DEFAULT_ALLOCATION_ORDER,
  emptyBuckets,
  type AllocationBucket,
  type BucketAmounts,
} from './allocation';
import type { DateKey } from './dates';
import { debtPosition, type DebtPosition } from './debt-position';
import {
  cents,
  dec,
  moneyStr,
  sumDec,
  ZERO,
  type Dec,
  type DecLike,
} from './decimal';
import type { OpenInstallment } from './payment-plan';
import { buildSchedule } from './schedule';
import type {
  ExtraPaymentSpec,
  LoanSpec,
  ScheduleResult,
  ScheduleRow,
} from './types';

/**
 * Cómo estaba un crédito en un día: con los pagos que ya se habían hecho y sin los de después. Sirve para comparar con
 * un extracto del banco, que casi siempre es de hace unos días. No guarda nada.
 */

/** Un pago registrado, con lo que hace falta para volver a armar el crédito como estaba en un día. */
export interface RecordedPayment {
  id: string;
  /** El día en que salió la plata. */
  date: DateKey;
  amount: DecLike;
  /** Lo que cubrió de cada cuota, que se reconoce por su fecha. */
  covers: {
    dueDate: DateKey;
    parts: Partial<Record<AllocationBucket, DecLike>>;
    /** Lo que el banco no cobró: con eso la cuota quedó pagada. */
    waived?: DecLike | null;
  }[];
  /** Lo que fue a capital por fuera de las cuotas. */
  extra?: ExtraPaymentSpec | null;
  /** Lo que fue a intereses y a capital: sin mora, seguros ni otros cargos. */
  toLoan: DecLike;
  /** Canceló el crédito. */
  paysOff?: boolean;
}

/** Unas condiciones y todo lo que se pagó con ellas. */
export interface LoanHistory {
  /** El crédito sin abonos. */
  loan: LoanSpec;
  /** Desde qué día rigen las condiciones. */
  startsOn: DateKey;
  /**
   * Desde qué día se puede comparar, si es antes de que rijan: pasa cuando se anotaron con la cuota del periodo ya
   * pagada y empiezan en la fecha de esa cuota.
   */
  knownFrom?: DateKey | null;
  /** Los pagos activos hechos con estas condiciones, en el orden en que entran a la tabla. */
  payments: RecordedPayment[];
  /** Cuotas que se tienen por pagadas sin un pago registrado: su fecha y el día en que se pagaron. */
  closed: { dueDate: DateKey; on: DateKey }[];
}

export interface LoanState {
  date: DateKey;
  /** El crédito con los abonos de los pagos que ya se habían hecho. */
  loan: LoanSpec;
  schedule: ScheduleResult;
  /** Las cuotas sin pagar del todo, con lo que faltaba de cada concepto. */
  open: OpenInstallment[];
  /** Las cuotas ya pagadas, por su fecha. */
  complete: ReadonlySet<DateKey>;
  notBefore: DateKey | null;
  startsOn: DateKey;
  /** Los pagos que ya se habían hecho. */
  payments: RecordedPayment[];
}

const total = (b: BucketAmounts): Dec =>
  sumDec(ALLOCATION_BUCKETS.map((k) => b[k]));

function rowParts(r: ScheduleRow): BucketAmounts {
  return {
    LATE_INTEREST: dec(r.lateInterest),
    INTEREST: dec(r.interest),
    INSURANCE: dec(r.insurance),
    FEES: dec(r.fees),
    PRINCIPAL: dec(r.principal),
  };
}

/**
 * Lo que falta de una cuota. Si se prueba con otras condiciones, lo pagado puede no caber en un concepto (menos
 * intereses, por ejemplo): lo que sobra cubre los demás en el orden de siempre.
 */
function leftOf(parts: BucketAmounts, paid: BucketAmounts): BucketAmounts {
  const left = emptyBuckets();
  let over = ZERO;
  for (const k of ALLOCATION_BUCKETS) {
    const rest = parts[k].minus(paid[k]);
    if (rest.isNegative()) over = over.plus(rest.neg());
    else left[k] = rest;
  }
  if (over.gt(0)) {
    const { applied } = allocate(over, left, DEFAULT_ALLOCATION_ORDER);
    for (const k of ALLOCATION_BUCKETS) left[k] = left[k].minus(applied[k]);
  }
  return left;
}

/**
 * El crédito como estaba al terminar el día `date`: cuentan los pagos hasta ese día (incluido) y la tabla se vuelve a
 * armar con sus abonos. `complete`: cuotas que se tienen por pagadas aunque con otras condiciones faltaran unos pesos
 * (sirve para probar «¿y si el banco cuenta los días de otra forma?»).
 */
export function stateAt(
  history: LoanHistory,
  date: DateKey,
  complete: ReadonlySet<DateKey> = new Set(),
): LoanState {
  const payments = history.payments.filter((p) => p.date <= date);
  const extras = payments.flatMap((p) => (p.extra ? [p.extra] : []));
  const loan: LoanSpec = extras.length
    ? { ...history.loan, extraPayments: extras }
    : history.loan;
  const schedule = buildSchedule(loan);

  const done = new Set<DateKey>(complete);
  for (const c of history.closed) if (c.on <= date) done.add(c.dueDate);
  const paid = new Map<DateKey, { parts: BucketAmounts; waived: boolean }>();
  for (const p of payments)
    for (const c of p.covers) {
      const acc = paid.get(c.dueDate) ?? {
        parts: emptyBuckets(),
        waived: false,
      };
      for (const k of ALLOCATION_BUCKETS)
        acc.parts[k] = acc.parts[k].plus(cents(c.parts[k] ?? 0));
      if (c.waived && dec(c.waived).gt(0)) acc.waived = true;
      paid.set(c.dueDate, acc);
    }
  const paidOff = payments.some((p) => p.paysOff);

  const open: OpenInstallment[] = [];
  let notBefore: DateKey | null = null;
  for (const r of schedule.rows) {
    if (r.kind !== 'INSTALLMENT' || dec(r.payment).lte(0)) continue;
    const cover = paid.get(r.date);
    const left =
      paidOff || done.has(r.date) || cover?.waived
        ? null
        : cover
          ? leftOf(rowParts(r), cover.parts)
          : rowParts(r);
    if (!left || total(left).lte(0)) {
      done.add(r.date);
      if (!notBefore || r.date > notBefore) notBefore = r.date;
      continue;
    }
    const owed: Partial<Record<AllocationBucket, string>> = {};
    for (const k of ALLOCATION_BUCKETS) owed[k] = moneyStr(left[k]);
    open.push({
      id: r.date,
      seq: r.seq,
      dueDate: r.date,
      amount: r.payment,
      owed,
      partial: !!cover && total(cover.parts).gt(0),
    });
  }
  return {
    date,
    loan,
    schedule,
    open,
    complete: done,
    notBefore,
    startsOn: history.startsOn,
    payments,
  };
}

/** Lo que se debía ese día, por concepto: con el mismo cálculo de «Cancelar todo». */
export function positionOf(state: LoanState): DebtPosition {
  return debtPosition({
    date: state.date,
    open: state.open,
    loan: state.loan,
    notBefore: state.notBefore,
    startsOn: state.startsOn,
  });
}
