import { createHash } from 'crypto';
import {
  CreditPaymentKind,
  CreditPaymentStatus,
  InstallmentStatus,
  type CreditAllocationPart,
  type CreditExtraStrategy,
} from '@prisma/client';
import { localDateKey, toDateKey } from '../common/date.utils';
import {
  ALLOCATION_BUCKETS,
  cents,
  dec,
  MAX_MONEY,
  maxDec,
  moneyStr,
  ZERO,
  type AllocationBucket,
  type DateKey,
  type Dec,
  type ExtraPaymentSpec,
  type OpenInstallment,
} from './engine';
import { decimalToNumber, roundMoney } from './fernance.utils';

/**
 * Pagos de verdad (fase 2), sin base de datos: los abonos que entran a la tabla, lo que falta de cada cuota, el
 * estado que vio la vista previa y cómo se muestran los pagos.
 *
 * Partes de un reparto: los cinco conceptos de una cuota (plata), OTHER (plata que el banco cobró de más: por una
 * cuota o al cancelar) y WAIVED (no es plata: lo que el banco no cobró). La plata de un pago suma su valor exacto.
 */

type Num = { toString(): string };

export type AllocationRow = {
  installmentId: string | null;
  part: CreditAllocationPart;
  amount: Num;
};

export type PaymentRow = {
  id: string;
  termsId: string | null;
  kind: CreditPaymentKind;
  status: CreditPaymentStatus;
  date: Date;
  amount: Num;
  extraAmount: Num;
  extraDate: Date | null;
  extraStrategy: CreditExtraStrategy | null;
  accountId: string;
  accountAmount?: Num | null;
  fxRate?: Num | null;
  fxRateDate?: Date | null;
  note?: string | null;
  createdAt: Date;
  reversedAt?: Date | null;
  reversalReason?: string | null;
  allocations: AllocationRow[];
};

export type InstallmentLike = {
  id: string;
  status: InstallmentStatus;
  termsId: string | null;
  seq: number | null;
  dueDate: Date;
  amount: Num;
  principalPart: Num | null;
  interestPart: Num | null;
  insurancePart: Num | null;
  feesPart: Num | null;
  lateInterestPart: Num | null;
  coveredAmount: Num;
};

const numOrNull = (v: Num | null | undefined): number | null =>
  v === null || v === undefined ? null : decimalToNumber(v);
const d = (v: Num | null | undefined): Dec =>
  v === null || v === undefined ? ZERO : dec(v.toString());

const byKey = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export const isActivePayment = (p: { status: CreditPaymentStatus }) =>
  p.status === CreditPaymentStatus.ACTIVE;

const isBucket = (part: CreditAllocationPart): part is AllocationBucket =>
  (ALLOCATION_BUCKETS as readonly string[]).includes(part);

/** Los pagos en el orden en que entran a la tabla: por el día de su abono y, el mismo día, el que se anotó primero. */
export function byExtraOrder<
  T extends { extraDate: Date | null; createdAt: Date },
>(a: T, b: T): number {
  return (
    byKey(
      a.extraDate ? toDateKey(a.extraDate) : '',
      b.extraDate ? toDateKey(b.extraDate) : '',
    ) || a.createdAt.getTime() - b.createdAt.getTime()
  );
}

/**
 * Los abonos de los pagos activos hechos con estas condiciones, en el orden en que entran a la tabla. Un pago que
 * canceló el crédito entra como «todo lo que se deba ese día»: la tabla cierra en cero aunque el banco haya cobrado
 * unos pesos más o menos de lo calculado.
 */
export function activeExtras(
  payments: PaymentRow[],
  termsId: string,
  withoutId?: string,
  otherAccrued?: Num | null,
): ExtraPaymentSpec[] {
  return payments
    .filter(
      (p) =>
        isActivePayment(p) &&
        p.termsId === termsId &&
        p.id !== withoutId &&
        p.extraDate !== null &&
        d(p.extraAmount).gt(0),
    )
    .sort(byExtraOrder)
    .map((p) => ({
      date: toDateKey(p.extraDate!),
      amount:
        p.kind === CreditPaymentKind.PAYOFF
          ? MAX_MONEY
          : moneyStr(d(p.extraAmount)),
      mode: p.extraStrategy ?? 'REDUCE_TERM',
      settlesCharges:
        p.kind === CreditPaymentKind.PAYOFF &&
        settledCharges(p, d(otherAccrued)),
    }));
}

/**
 * Una cancelación anotada desde la auditoría de créditos paga también los seguros y cargos ya causados; las de antes
 * no. Se reconoce por lo que pagó fuera de las cuotas: seguros, o más cargos que los «otros cargos pendientes» de las
 * condiciones. Así la tabla de un crédito cancelado antes sigue saliendo igual que cuando se anotó.
 */
function settledCharges(p: PaymentRow, otherAccrued: Dec): boolean {
  let insurance = ZERO;
  let fees = ZERO;
  for (const a of p.allocations) {
    if (a.installmentId !== null) continue;
    if (a.part === 'INSURANCE') insurance = insurance.plus(d(a.amount));
    else if (a.part === 'FEES') fees = fees.plus(d(a.amount));
  }
  return insurance.gt(0) || fees.gt(otherAccrued);
}

type Buckets = Record<AllocationBucket, Dec>;

const emptyBuckets = (): Buckets => ({
  LATE_INTEREST: ZERO,
  INTEREST: ZERO,
  INSURANCE: ZERO,
  FEES: ZERO,
  PRINCIPAL: ZERO,
});

export type Coverage = {
  /** Plata por concepto. */
  parts: Buckets;
  /** Plata para los conceptos de la cuota. */
  money: Dec;
  /** Lo que el banco no cobró. */
  waived: Dec;
  /** Lo que el banco cobró de más por la cuota. */
  charged: Dec;
};

/** Lo que ya cubrieron los pagos activos de cada cuota. */
export function coverageByInstallment(
  payments: PaymentRow[],
): Map<string, Coverage> {
  const out = new Map<string, Coverage>();
  for (const p of payments) {
    if (!isActivePayment(p)) continue;
    for (const a of p.allocations) {
      if (!a.installmentId) continue;
      const c = out.get(a.installmentId) ?? {
        parts: emptyBuckets(),
        money: ZERO,
        waived: ZERO,
        charged: ZERO,
      };
      const v = d(a.amount);
      if (isBucket(a.part)) {
        c.parts[a.part] = c.parts[a.part].plus(v);
        c.money = c.money.plus(v);
      } else if (a.part === 'WAIVED') c.waived = c.waived.plus(v);
      else c.charged = c.charged.plus(v);
      out.set(a.installmentId, c);
    }
  }
  return out;
}

type PartValue = Num | null | undefined;

/** Lo que basta para leer las partes de una cuota: la fila de la base de datos o la cuota ya serializada. */
export type PartsLike = {
  amount: Num;
  principalPart?: PartValue;
  interestPart?: PartValue;
  insurancePart?: PartValue;
  feesPart?: PartValue;
  lateInterestPart?: PartValue;
};

const present = (v: PartValue) => v !== null && v !== undefined;

/** Las partes de una cuota. Sin partes (no debería pasar en las de una tabla), todo es capital. */
export function installmentParts(i: PartsLike): Buckets {
  const hasParts = present(i.principalPart) || present(i.interestPart);
  if (!hasParts) return { ...emptyBuckets(), PRINCIPAL: d(i.amount) };
  return {
    LATE_INTEREST: d(i.lateInterestPart),
    INTEREST: d(i.interestPart),
    INSURANCE: d(i.insurancePart),
    FEES: d(i.feesPart),
    PRINCIPAL: d(i.principalPart),
  };
}

/**
 * Lo que falta de cada concepto de una cuota: sus partes menos lo que ya cubrieron los pagos, nunca negativo. Es la
 * misma cuenta para registrar un pago, para la tabla y para Planear.
 */
export function owedByPart(i: PartsLike, c: Coverage | undefined): Buckets {
  const parts = installmentParts(i);
  const out = emptyBuckets();
  for (const k of ALLOCATION_BUCKETS)
    out[k] = maxDec(parts[k].minus(c ? c.parts[k] : ZERO), ZERO);
  return out;
}

/**
 * Lo que falta de las cuotas pendientes por concepto, con lo que de verdad cubrieron los pagos. Es la única cuenta de lo
 * pendiente (auditoría): la usan la tabla, la vista previa de cambiar condiciones y el detalle. «Seguros y cargos» son
 * los seguros más los cargos; la mora va aparte.
 */
export function pendingByPart(
  pending: (PartsLike & { id: string })[],
  cov: Map<string, Coverage>,
): Buckets {
  const out = emptyBuckets();
  for (const i of pending) {
    const owed = owedByPart(i, cov.get(i.id));
    for (const k of ALLOCATION_BUCKETS) out[k] = out[k].plus(owed[k]);
  }
  return out;
}

/** Las cuotas sin pagar del todo de estas condiciones, con lo que falta de cada concepto. */
export function openInstallments(
  installments: InstallmentLike[],
  termsId: string,
  payments: PaymentRow[],
): OpenInstallment[] {
  const cov = coverageByInstallment(payments);
  return installments
    .filter(
      (i) => i.status === InstallmentStatus.PENDING && i.termsId === termsId,
    )
    .map((i) => {
      const c = cov.get(i.id);
      const left = owedByPart(i, c);
      const owed: Partial<Record<AllocationBucket, string>> = {};
      for (const k of ALLOCATION_BUCKETS) owed[k] = moneyStr(left[k]);
      return {
        id: i.id,
        seq: i.seq,
        dueDate: toDateKey(i.dueDate),
        amount: moneyStr(d(i.amount)),
        owed,
        partial: !!c && c.money.gt(0),
      };
    });
}

/**
 * Un abono no puede caer antes de la última cuota que ya se tiene por pagada en estas condiciones: las anotadas como
 * pagadas y las de la tabla anteriores a la primera guardada (no se anotaron porque ya habían pasado).
 */
export function notBeforeOf(
  installments: InstallmentLike[],
  termsId: string,
  scheduleDates: DateKey[],
): DateKey | null {
  let last: DateKey | null = null;
  let firstStored: DateKey | null = null;
  for (const i of installments) {
    if (i.termsId !== termsId) continue;
    const k = toDateKey(i.dueDate);
    if (!firstStored || k < firstStored) firstStored = k;
    if (i.status === InstallmentStatus.PAID && (!last || k > last)) last = k;
  }
  if (firstStored)
    for (const k of scheduleDates)
      if (k < firstStored && (!last || k > last)) last = k;
  return last;
}

/**
 * Desde qué día se puede anotar un pago con estas condiciones: desde que rigen, o desde el día en que se anotaron si
 * empiezan más adelante (se cambiaron después de pagar por adelantado la cuota del periodo). Si se corrigieron con un
 * extracto, el día que cuenta es el del extracto. Un pago de antes ya está incluido en ellas: lo que debías ese día.
 */
export function paymentsFromOf(terms: {
  effectiveFrom: Date;
  createdAt: Date;
  balanceDate: Date | null;
}): DateKey {
  const from = toDateKey(terms.effectiveFrom);
  const known = terms.balanceDate
    ? toDateKey(terms.balanceDate)
    : localDateKey(terms.createdAt);
  return known < from ? known : from;
}

/**
 * Huella de lo que importa para repartir un pago: las condiciones, las cuotas y los pagos activos. Si cambia entre
 * la vista previa y la confirmación, el reparto podría ser otro: la API responde 409 y la web vuelve a mostrarlo.
 */
export function stateTokenOf(credit: {
  terms: { id: string; version: number }[];
  installments: { id: string; status: string; coveredAmount: Num }[];
  payments: { id: string; status: CreditPaymentStatus }[];
  /** Sin fecha fija: de cuánto parte la deuda. */
  mode?: string;
  openBase?: Num | null;
}): string {
  const t = credit.terms[0];
  const inst = credit.installments
    .filter((i) => i.status !== InstallmentStatus.SKIPPED)
    .map((i) => `${i.id}:${i.status}:${i.coveredAmount.toString()}`)
    .sort()
    .join(',');
  const pays = credit.payments
    .filter(isActivePayment)
    .map((p) => p.id)
    .sort()
    .join(',');
  return createHash('sha1')
    .update(
      `${credit.mode === 'OPEN' ? `open:${credit.openBase?.toString() ?? ''}` : t ? `${t.id}@${t.version}` : ''}|${inst}|${pays}`,
    )
    .digest('hex')
    .slice(0, 24);
}

export type PaymentTotals = {
  /** Capital de las cuotas. */
  principal: number;
  /** Abono a capital por fuera de las cuotas («lo que adelantas»). */
  extraPrincipal: number;
  /** Intereses corrientes y de mora. */
  interest: number;
  /** Seguros y cargos de las cuotas. */
  charges: number;
  /** Lo que el banco cobró de más (por una cuota o al cancelar). */
  other: number;
  /** Lo que el banco no cobró (no es plata). */
  waived: number;
};

const toNum = (x: Dec) => decimalToNumber(cents(x).toFixed(2));

/** A qué se fue un pago, sumado por concepto. */
export function paymentTotals(allocations: AllocationRow[]): PaymentTotals {
  let principal = ZERO;
  let extraPrincipal = ZERO;
  let interest = ZERO;
  let charges = ZERO;
  let other = ZERO;
  let waived = ZERO;
  for (const a of allocations) {
    const v = d(a.amount);
    if (a.part === 'PRINCIPAL') {
      if (a.installmentId) principal = principal.plus(v);
      else extraPrincipal = extraPrincipal.plus(v);
    } else if (a.part === 'INTEREST' || a.part === 'LATE_INTEREST')
      interest = interest.plus(v);
    else if (a.part === 'INSURANCE' || a.part === 'FEES')
      charges = charges.plus(v);
    else if (a.part === 'WAIVED') waived = waived.plus(v);
    else other = other.plus(v);
  }
  return {
    principal: toNum(principal),
    extraPrincipal: toNum(extraPrincipal),
    interest: toNum(interest),
    charges: toNum(charges),
    other: toNum(other),
    waived: toNum(waived),
  };
}

/** Lo de todos los pagos activos de un crédito: cuántos, cuánto y cuánto se adelantó a capital. */
export function creditPaymentStats(payments: PaymentRow[]) {
  let count = 0;
  let total = 0;
  let extraPrincipal = 0;
  let interest = 0;
  let lastDate: string | null = null;
  for (const p of payments) {
    if (!isActivePayment(p)) continue;
    count++;
    total = roundMoney(total + decimalToNumber(p.amount));
    const t = paymentTotals(p.allocations);
    extraPrincipal = roundMoney(extraPrincipal + t.extraPrincipal);
    interest = roundMoney(interest + t.interest);
    const k = toDateKey(p.date);
    if (!lastDate || k > lastDate) lastDate = k;
  }
  return {
    paymentsCount: count,
    paymentsTotal: total,
    extraPrincipalTotal: extraPrincipal,
    interestPaidByPayments: interest,
    lastPaymentDate: lastDate,
  };
}

export function serializePayment(
  p: PaymentRow,
  installments: Map<string, { seq: number | null; dueDate: DateKey }>,
) {
  return {
    id: p.id,
    kind: p.kind,
    status: p.status,
    date: toDateKey(p.date),
    amount: decimalToNumber(p.amount),
    accountId: p.accountId,
    /** Desde una cuenta en otra moneda: lo que salió de ella, en su moneda (null = lo mismo que `amount`). */
    accountAmount: numOrNull(p.accountAmount),
    /** Pesos por unidad de la otra moneda, y de qué día es la tasa. */
    fxRate: numOrNull(p.fxRate),
    fxRateDate: p.fxRateDate ? toDateKey(p.fxRateDate) : null,
    termsId: p.termsId,
    extraAmount: decimalToNumber(p.extraAmount),
    extraDate: p.extraDate ? toDateKey(p.extraDate) : null,
    extraStrategy: p.extraStrategy,
    note: p.note ?? null,
    createdAt: p.createdAt.toISOString(),
    reversedAt: p.reversedAt?.toISOString() ?? null,
    reversalReason: p.reversalReason ?? null,
    totals: paymentTotals(p.allocations),
    allocations: p.allocations.map((a) => {
      const inst = a.installmentId ? installments.get(a.installmentId) : null;
      return {
        installmentId: a.installmentId,
        seq: inst?.seq ?? null,
        dueDate: inst?.dueDate ?? null,
        part: a.part,
        amount: decimalToNumber(a.amount),
      };
    }),
  };
}

/** Lo que los pagos ya cubrieron de una cuota, listo para guardarlo en ella (sin base de datos). */
export function installmentSync(
  inst: { amount: Num; paidAt: Date | null },
  cov: Coverage | undefined,
  lastPayment: { date: Date; accountId: string } | null,
  creditAccountId: string,
  now: Date,
) {
  const amount = d(inst.amount);
  const money = cov?.money ?? ZERO;
  const waived = cov?.waived ?? ZERO;
  const charged = cov?.charged ?? ZERO;
  const covered = money.plus(waived);
  if (cov && lastPayment && amount.gt(0) && covered.gte(amount)) {
    const paid = money.plus(charged);
    return {
      status: InstallmentStatus.PAID,
      paidByPayments: true,
      coveredAmount: covered.toFixed(2),
      paidAt: inst.paidAt ?? now,
      paidDate: lastPayment.date,
      // Para que una versión anterior de la app reste lo mismo de la cuenta: lo que de verdad salió por esta cuota.
      paidAmount: paid.eq(amount) ? null : paid.toFixed(2),
      paidAccountId:
        lastPayment.accountId !== creditAccountId
          ? lastPayment.accountId
          : null,
    };
  }
  return {
    status: InstallmentStatus.PENDING,
    paidByPayments: false,
    coveredAmount: covered.toFixed(2),
    paidAt: null,
    paidDate: null,
    paidAmount: null,
    paidAccountId: null,
  };
}
