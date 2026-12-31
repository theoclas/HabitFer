import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CreditMode,
  CreditOwnership,
  CreditPaymentStatus,
  CreditStatus,
  FinanceAuditAction,
  InstallmentStatus,
  InstallmentSupersededReason,
  type CreditReminderEvery,
  type FinanceAccountType,
  type Prisma,
} from '@prisma/client';
import { localTodayKey, parseDateKey, toDateKey } from '../common/date.utils';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateCreditDto,
  PayInstallmentDto,
  ReplanCreditDto,
  SimplePlanPreviewDto,
  UpdateCreditDto,
  UpdateInstallmentDto,
} from './dto/credit.dto';
import type { GeneralInfoDto } from './dto/credit-finance.dto';
import {
  addMonthsKey,
  capitalProgress,
  cents,
  dec,
  fmtEA,
  fmtEM,
  maxDec,
  ZERO,
  type Dec,
} from './engine';
import {
  daysBetween,
  decimalToNumber,
  generateInstallmentDrafts,
  paidKeyOf,
  planDrafts,
  roundIn,
  roundMoney,
} from './fernance.utils';
import {
  assertExchange,
  assertMinimum,
  creditCurrencyOf,
  fxBaseData,
  newCreditCurrency,
  paymentExchange,
} from './fernance-credit-currency.utils';
import { FernanceAccountsService } from './fernance-accounts.service';
import {
  coverageByInstallment,
  creditPaymentStats,
  paymentsFromOf,
  type Coverage,
} from './fernance-credit-payments.utils';
import {
  isOpenCredit,
  openOwed,
  openPaid,
  serializeOpen,
  whyNotOpen,
} from './fernance-open-credit.utils';

type Tx = Prisma.TransactionClient;

type Num = { toString(): string } | null | undefined;

type InstallmentRow = {
  id: string;
  creditId: string;
  dueDate: Date;
  amount: { toString(): string };
  status: InstallmentStatus;
  paidAt: Date | null;
  paidDate: Date | null;
  paidAmount: { toString(): string } | null;
  paidAccountId: string | null;
  seq?: number | null;
  termsId?: string | null;
  principalPart?: Num;
  interestPart?: Num;
  insurancePart?: Num;
  feesPart?: Num;
  lateInterestPart?: Num;
  openingBalance?: Num;
  closingBalance?: Num;
  supersededAt?: Date | null;
  supersededReason?: string | null;
  supersededCause?: string | null;
  supersededPaymentId?: string | null;
  paidByPayments?: boolean;
  coveredAmount?: Num;
  paidAccountAmount?: Num;
  paidFxRate?: Num;
  paidFxRateDate?: Date | null;
};

export const CREDIT_INCLUDE = {
  account: {
    select: {
      id: true,
      name: true,
      color: true,
      archivedAt: true,
      currency: true,
    },
  },
  // Las cuotas que un pago rehízo (abono, cancelación o pago reversado) se guardan, pero no se cargan aquí: su rastro
  // está en el pago y en el historial. Tampoco las de una corrección con el banco que se deshizo.
  installments: {
    where: {
      OR: [
        { supersededCause: null },
        { status: { not: InstallmentStatus.SKIPPED } },
      ],
      NOT: {
        status: InstallmentStatus.SKIPPED,
        terms: { is: { undoneAt: { not: null } } },
      },
    },
    orderBy: [{ dueDate: 'asc' }, { seq: 'asc' }],
  },
  terms: {
    where: { supersededAt: null },
    orderBy: { version: 'desc' },
    take: 1,
  },
  charges: { where: { archivedAt: null }, orderBy: { createdAt: 'asc' } },
  payments: {
    where: { status: CreditPaymentStatus.ACTIVE },
    orderBy: { createdAt: 'asc' },
    include: { allocations: true },
  },
} satisfies Prisma.CreditInclude;

type CreditRow = Prisma.CreditGetPayload<{ include: typeof CREDIT_INCLUDE }>;
type TermsRow = CreditRow['terms'][number];
type ChargeRow = CreditRow['charges'][number];

export function serializeCharge(c: ChargeRow) {
  return {
    id: c.id,
    name: c.name,
    type: c.type,
    calc: c.calc,
    value: c.value.toString(),
    frequency: c.frequency,
    startDate: c.startDate ? toDateKey(c.startDate) : null,
    endDate: c.endDate ? toDateKey(c.endDate) : null,
    included: c.includedInInstallment,
    accrued:
      c.accruedAtBalance === null ? null : decimalToNumber(c.accruedAtBalance),
  };
}

export { paidKeyOf };

const num = (v: Num): number | null =>
  v === null || v === undefined ? null : decimalToNumber(v);
const dateKeyOrNull = (d: Date | null | undefined) => (d ? toDateKey(d) : null);

export function serializeInstallment(row: InstallmentRow) {
  const amount = decimalToNumber(row.amount);
  const coveredAmount = num(row.coveredAmount) ?? 0;
  return {
    id: row.id,
    creditId: row.creditId,
    dueDate: toDateKey(row.dueDate),
    amount,
    status: row.status,
    paidAt: row.paidAt?.toISOString() ?? null,
    paidDate: paidKeyOf(row),
    paidAmount:
      row.paidAmount === null ? null : decimalToNumber(row.paidAmount),
    paidAccountId: row.paidAccountId,
    /** Pagada desde una cuenta en otra moneda: lo que salió de ella, en su moneda (null = lo mismo que se pagó). */
    paidAccountAmount: num(row.paidAccountAmount),
    /** Pesos por unidad de la otra moneda, y de qué día es esa tasa. */
    paidFxRate: num(row.paidFxRate),
    paidFxRateDate: dateKeyOrNull(row.paidFxRateDate),
    seq: row.seq ?? null,
    termsId: row.termsId ?? null,
    principalPart: num(row.principalPart),
    interestPart: num(row.interestPart),
    insurancePart: num(row.insurancePart),
    feesPart: num(row.feesPart),
    lateInterestPart: num(row.lateInterestPart),
    openingBalance: num(row.openingBalance),
    closingBalance: num(row.closingBalance),
    supersededAt: row.supersededAt?.toISOString() ?? null,
    supersededReason: row.supersededReason ?? null,
    supersededCause: row.supersededCause ?? null,
    supersededPaymentId: row.supersededPaymentId ?? null,
    /** Lo que le faltaba a una cuota que el banco ya da por pagada (una corrección con el extracto la cerró). */
    notCharged: null as number | null,
    /** Pagada con «Registrar pago» (y no con «Pagar» de antes). */
    paidByPayments: row.paidByPayments ?? false,
    /** Lo que los pagos ya cubrieron (si va pagada en parte). */
    coveredAmount,
    /** Lo que falta de esta cuota. */
    remaining:
      row.status === InstallmentStatus.PENDING
        ? Math.max(0, roundMoney(amount - coveredAmount))
        : 0,
  };
}

/** Las condiciones vigentes, listas para la pantalla (las tasas en texto exacto y con su etiqueta colombiana). */
export function serializeTerms(t: TermsRow) {
  const ea = t.eaRate === null ? null : t.eaRate.toString();
  return {
    id: t.id,
    version: t.version,
    /** Por qué cambiaron: al crearlo, refinanciación, cambio de tasa, corrección u otro (null en las de antes). */
    reason: t.reason ?? null,
    effectiveFrom: toDateKey(t.effectiveFrom),
    /** Desde qué día se puede anotar un pago (antes de que rijan, si se cambiaron con la cuota del periodo ya pagada). */
    paymentsFrom: paymentsFromOf(t),
    system: t.system,
    periodMonths: t.periodMonths,
    dayCount: t.dayCount,
    hasInterest: t.hasInterest,
    rateType: t.rateType,
    rateInput: num(t.rateInput),
    rateKind: t.rateKind,
    compoundingPerYear: t.compoundingPerYear,
    rateTiming: t.rateTiming,
    eaRate: ea,
    periodicRate: t.periodicRate === null ? null : t.periodicRate.toString(),
    rateSource: t.rateSource,
    rateLabels:
      ea === null
        ? null
        : {
            ea: fmtEA(dec(ea)),
            em: fmtEM(dec(1).plus(ea).pow(dec(1).div(12)).minus(1)),
          },
    startDate: dateKeyOrNull(t.startDate),
    principal: decimalToNumber(t.principal),
    accruedInterest: decimalToNumber(t.accruedInterest),
    lateInterest: decimalToNumber(t.lateInterest),
    otherAccrued: decimalToNumber(t.otherAccrued),
    declaredDebt: num(t.declaredDebt),
    periods: t.periods,
    installment: num(t.installment),
    firstDueDate: toDateKey(t.firstDueDate),
    customPlan: t.customPlan ?? null,
    manualRows: t.manualRows ?? null,
    note: t.note,
    /** Corregidas con el extracto de ese día (null en las demás). */
    balanceDate: dateKeyOrNull(t.balanceDate),
    /** El capital del que salen los cargos que son % del original y el avance, si el crédito no dice el suyo. */
    referencePrincipal: num(t.referencePrincipal),
    /** La primera cuota, si el banco cobra otra solo esa vez. */
    firstInstallment: num(t.firstInstallment),
    principalPart: num(t.principalPart),
    /** Cuotas de antes que seguían sin pagar al corregir. */
    arrearsCount: Array.isArray(t.arrears) ? t.arrears.length : 0,
    createdAt: t.createdAt.toISOString(),
  };
}

type SerializedInstallment = ReturnType<typeof serializeInstallment>;

/**
 * Lo pagado de una cuota que después reemplazó una corrección con el banco: la cuota ya no está, pero esa plata sí se
 * pagó. Se muestra como una cuota pagada con lo que de verdad cubrieron los pagos de cada concepto.
 * - `settled`: el banco la da por pagada. Cuenta como una cuota más.
 * - `carried`: sigue por pagar en una cuota nueva, con lo que le falta. Solo cuenta su plata.
 */
export function paidBeforeCorrection(
  row: Pick<CreditRow, 'accountId' | 'installments' | 'payments'>,
) {
  const settled: SerializedInstallment[] = [];
  const carried: SerializedInstallment[] = [];
  const replaced = row.installments.filter(
    (i) =>
      i.status === InstallmentStatus.SKIPPED &&
      dec(i.coveredAmount.toString()).gt(0),
  );
  if (!replaced.length) return { settled, carried };
  const cov = coverageByInstallment(row.payments);
  for (const i of replaced) {
    const c = cov.get(i.id);
    if (!c || c.money.lte(0)) continue;
    const last = row.payments
      .filter((p) => p.allocations.some((a) => a.installmentId === i.id))
      .sort(
        (a, b) =>
          a.date.getTime() - b.date.getTime() ||
          a.createdAt.getTime() - b.createdAt.getTime(),
      )
      .at(-1);
    const closed =
      i.supersededReason === InstallmentSupersededReason.INCLUDED_IN_BALANCE;
    const part = (v: Dec) => Number(v.toFixed(2));
    (closed ? settled : carried).push({
      ...serializeInstallment(i),
      status: InstallmentStatus.PAID,
      amount: part(c.money),
      coveredAmount: part(c.money),
      principalPart: part(c.parts.PRINCIPAL),
      interestPart: part(c.parts.INTEREST),
      insurancePart: part(c.parts.INSURANCE),
      feesPart: part(c.parts.FEES),
      lateInterestPart: part(c.parts.LATE_INTEREST),
      paidDate: last ? toDateKey(last.date) : null,
      paidAccountId:
        last && last.accountId !== row.accountId ? last.accountId : null,
      paidByPayments: true,
      supersededAt: null,
      supersededReason: null,
      notCharged: closed
        ? part(maxDec(dec(i.amount.toString()).minus(c.money), ZERO))
        : null,
    });
  }
  return { settled, carried };
}

/**
 * Las cuotas del crédito, pagadas y pendientes, sin las reemplazadas. La que una corrección con el banco dio por pagada
 * va como pagada.
 */
export function currentInstallments(
  row: Pick<CreditRow, 'accountId' | 'installments' | 'payments'>,
): SerializedInstallment[] {
  const own = row.installments
    .filter((i) => i.status !== InstallmentStatus.SKIPPED)
    .map(serializeInstallment);
  const { settled } = paidBeforeCorrection(row);
  if (!settled.length) return own;
  return [...settled, ...own].sort(
    (a, b) =>
      a.dueDate.localeCompare(b.dueDate) ||
      Number(b.status === InstallmentStatus.PAID) -
        Number(a.status === InstallmentStatus.PAID),
  );
}

/** Totales de un crédito para la lista: cuánto se pagó, cuánto falta, la próxima cuota y las vencidas. */
export function creditStats(
  installments: SerializedInstallment[],
  todayKey: string,
) {
  // Las sumas van con decimales (auditoría); se devuelven como número de plata.
  let paidCount = 0;
  let paidTotal = ZERO;
  let pendingCount = 0;
  let pendingTotal = ZERO;
  let overdueCount = 0;
  let overdueTotal = ZERO;
  let nextDue: {
    id: string;
    dueDate: string;
    amount: number;
    /** Lo que falta de esa cuota (menos si va pagada en parte). */
    remaining: number;
    daysLate: number;
  } | null = null;
  for (const i of installments) {
    if (i.status === InstallmentStatus.PAID) {
      paidCount++;
      // Lo pagado con «Registrar pago» se suma desde los pagos (incluye los abonos): aquí solo lo de antes.
      if (!i.paidByPayments)
        paidTotal = paidTotal.plus(dec(i.paidAmount ?? i.amount));
    } else if (i.status === InstallmentStatus.PENDING) {
      pendingCount++;
      pendingTotal = pendingTotal.plus(dec(i.remaining));
      if (i.dueDate < todayKey) {
        overdueCount++;
        overdueTotal = overdueTotal.plus(dec(i.remaining));
      }
      if (!nextDue || i.dueDate < nextDue.dueDate) {
        nextDue = {
          id: i.id,
          dueDate: i.dueDate,
          amount: i.amount,
          remaining: i.remaining,
          daysLate: Math.max(0, daysBetween(i.dueDate, todayKey)),
        };
      }
    }
  }
  return {
    paidCount,
    paidTotal: roundMoney(paidTotal.toNumber()),
    pendingCount,
    pendingTotal: roundMoney(pendingTotal.toNumber()),
    overdueCount,
    overdueTotal: roundMoney(overdueTotal.toNumber()),
    nextDue,
  };
}

type OutstandingInstallment = {
  id: string;
  status: string;
  openingBalance?: number | Num;
};

/**
 * Capital que falta: el saldo antes de la primera cuota pendiente, menos lo que los pagos ya abonaron a capital de
 * las cuotas pendientes (una cuota pagada en parte). 0 si ya no hay cuotas; null si el crédito no tiene tabla.
 * Es la única fórmula del capital pendiente: la usan la lista, el resumen, Planear, la tabla y las gráficas.
 */
export function principalOutstanding(
  installments: OutstandingInstallment[],
  coverage?: Map<string, Coverage>,
): number | null {
  const has = (v: number | Num) => v !== null && v !== undefined;
  const pending = installments.filter(
    (i) => i.status === InstallmentStatus.PENDING,
  );
  const first = pending.find((i) => has(i.openingBalance));
  if (first) {
    let paid = ZERO;
    if (coverage)
      for (const i of pending) {
        const c = coverage.get(i.id);
        if (c) paid = paid.plus(c.parts.PRINCIPAL);
      }
    const left = maxDec(
      cents(dec(String(first.openingBalance)).minus(paid)),
      ZERO,
    );
    return left.isZero() ? 0 : left.toNumber();
  }
  const anyFinancial = installments.some((i) => has(i.openingBalance));
  return anyFinancial ? 0 : null;
}

/**
 * La cuota obligatoria de un crédito (la «Cuota» de la lista y del detalle): el mínimo anotado; si no hay, la próxima
 * cuota sin pagar (su valor completo); si no, la cuota de sus condiciones o la cuota guardada. Es la única cuenta: la
 * web la lee de aquí. Un mínimo nunca pide más de lo que falta por pagar (`owed`): el de un extracto viejo puede ser
 * mayor que la deuda después de unos abonos.
 */
export function requiredPaymentOf(
  row: Pick<CreditRow, 'minimumPayment' | 'status' | 'installmentAmount'>,
  termsInstallment: number | null | undefined,
  nextDue: { amount: number } | null,
  owed: number | null = null,
): number | null {
  const minimum = num(row.minimumPayment);
  if (minimum !== null && minimum > 0) {
    if (row.status === CreditStatus.ACTIVE && owed !== null && owed > 0)
      return Math.min(minimum, owed);
    return minimum;
  }
  if (row.status === CreditStatus.ACTIVE && nextDue) return nextDue.amount;
  if (termsInstallment) return termsInstallment;
  const saved = decimalToNumber(row.installmentAmount);
  return saved > 0 ? saved : null;
}

export function serializeCredit(row: CreditRow, todayKey: string) {
  // Las cuotas reemplazadas (SKIPPED) se guardan, pero van aparte: ya no son parte del plan.
  const installments = currentInstallments(row);
  const shown = new Set(installments.map((i) => i.id));
  const replacedInstallments = row.installments
    .filter((i) => i.status === InstallmentStatus.SKIPPED && !shown.has(i.id))
    .map(serializeInstallment);
  // Sin fecha fija no hay condiciones vigentes (si tuvo, se guardan por si vuelve a sus cuotas) ni nada que venza.
  const open = serializeOpen(row, todayKey);
  const terms = !open && row.terms[0] ? serializeTerms(row.terms[0]) : null;
  const outstanding = open
    ? open.owed
    : row.mode === CreditMode.FINANCIAL
      ? principalOutstanding(installments, coverageByInstallment(row.payments))
      : null;
  const original =
    num(row.originalPrincipal) ??
    terms?.referencePrincipal ??
    terms?.principal ??
    open?.base ??
    null;
  const stats = {
    ...creditStats(installments, todayKey),
    ...(open ? { pendingTotal: open.owed } : {}),
  };
  const payments = {
    ...creditPaymentStats(row.payments),
    // Un abono a una deuda sin fecha fija no adelanta cuotas: es la manera de pagarla.
    ...(open ? { extraPrincipalTotal: 0 } : {}),
  };
  const credit = {
    id: row.id,
    userId: row.userId,
    accountId: row.accountId,
    name: row.name,
    totalAmount: decimalToNumber(row.totalAmount),
    installmentAmount: decimalToNumber(row.installmentAmount),
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    account: {
      id: row.account.id,
      name: row.account.name,
      color: row.account.color,
      archived: row.account.archivedAt !== null,
      currency: row.account.currency,
    },
    mode: row.mode,
    kind: row.kind,
    lenderType: row.lenderType,
    ownership: row.ownership,
    ownSharePct: num(row.ownSharePct),
    institution: row.institution,
    reference: row.reference,
    description: row.description,
    holderName: row.holderName,
    /** La moneda del crédito: todos sus valores van en ella. */
    currency: creditCurrencyOf(row),
    /** En otra moneda: la tasa con que se anotó la deuda (pesos por unidad) y de qué día es. */
    fxBaseRate: num(row.fxBaseRate),
    fxBaseDate: dateKeyOrNull(row.fxBaseDate),
    /** El crédito de antes, si este lo reemplazó al pasarlo a otra moneda. */
    replacesCreditId: row.replacesCreditId ?? null,
    originalPrincipal: num(row.originalPrincipal),
    disbursementDate: dateKeyOrNull(row.disbursementDate),
    originalTermPeriods: row.originalTermPeriods,
    installmentsPaidDeclared: row.installmentsPaidDeclared,
    minimumPayment: open ? null : num(row.minimumPayment),
    /** Lo que piensa pagar al mes. Sin fecha fija es solo una sugerencia. */
    plannedPayment: num(row.plannedPayment),
    paymentDay: row.paymentDay,
    /** Sin fecha fija: lo que se debe, lo abonado y su recordatorio (null en los demás). */
    open,
    legacyTotalMeaning: row.legacyTotalMeaning,
    financialSince: row.financialSince?.toISOString() ?? null,
    terms,
    charges: row.charges.map(serializeCharge),
    principalOutstanding: outstanding,
    requiredPayment: open
      ? null
      : requiredPaymentOf(
          row,
          terms?.installment,
          stats.nextDue,
          stats.pendingTotal,
        ),
    capitalProgress:
      outstanding === null || original === null
        ? null
        : capitalProgress(original, outstanding),
    installments,
    replacedInstallments,
    /** Lo ya pagado de cuotas que una corrección con el banco volvió a armar con lo que les falta. */
    carriedInstallments: paidBeforeCorrection(row).carried,
    ...stats,
    paidTotal: roundMoney(stats.paidTotal + payments.paymentsTotal),
    ...payments,
  };
  /** ¿Se le pueden quitar las cuotas y dejarla sin fecha fija? */
  return { ...credit, canBeOpen: whyNotOpen(credit) === null };
}

export const OPEN_NO_PLAN =
  'Esta deuda no tiene fecha fija ni cuotas: anota lo que pagues con «Abonar».';

/** Las cuotas de un crédito con tasa salen de su tabla: no se editan ni se borran una por una. */
function assertSimple(mode: CreditMode) {
  if (mode === CreditMode.OPEN) throw new BadRequestException(OPEN_NO_PLAN);
  if (mode === CreditMode.FINANCIAL)
    throw new BadRequestException(
      'Las cuotas de este crédito salen de su tabla de amortización: cambia sus condiciones en «Condiciones».',
    );
}

/**
 * En un crédito con tasa, los pagos nuevos van por «Registrar pago» (se reparten entre capital e intereses y un abono
 * rehace la tabla). «Pagar» de antes solo cambia los datos de las cuotas que ya se pagaron así.
 */
function assertLegacyPayment(inst: {
  status: InstallmentStatus;
  paidByPayments: boolean;
  credit: { mode: CreditMode };
}) {
  if (inst.paidByPayments)
    throw new BadRequestException(
      'Esta cuota se pagó con «Registrar pago»: cambia ese pago en el historial de pagos.',
    );
  if (
    inst.credit.mode === CreditMode.FINANCIAL &&
    inst.status === InstallmentStatus.PENDING
  )
    throw new BadRequestException(
      'En este crédito los pagos se anotan con «Registrar pago»: así se reparten entre capital e intereses y un abono rehace la tabla.',
    );
}

function assertNotReplaced(status: InstallmentStatus) {
  if (status === InstallmentStatus.SKIPPED)
    throw new BadRequestException(
      'Esa cuota fue reemplazada por las condiciones nuevas del crédito: ya no se paga.',
    );
}

/** Los datos generales que se pueden agregar o cambiar sin recalcular nada. `null` borra el dato. */
export function generalInfoData(dto: GeneralInfoDto) {
  const nullable = <T>(v: T | null | undefined) =>
    v === undefined ? undefined : v;
  // Solo una deuda compartida tiene «tu parte».
  const sharePct =
    dto.ownership && dto.ownership !== CreditOwnership.SHARED
      ? null
      : nullable(dto.ownSharePct);
  return {
    kind: nullable(dto.kind),
    lenderType: nullable(dto.lenderType),
    ownership: dto.ownership ?? undefined,
    ownSharePct: sharePct,
    institution: nullable(cleanOptional(dto.institution)),
    reference: nullable(cleanOptional(dto.reference)),
    description: nullable(cleanOptional(dto.description)),
    holderName: nullable(cleanOptional(dto.holderName)),
    minimumPayment:
      dto.minimumPayment === undefined
        ? undefined
        : dto.minimumPayment === null
          ? null
          : roundMoney(dto.minimumPayment),
    plannedPayment:
      dto.plannedPayment === undefined
        ? undefined
        : dto.plannedPayment === null
          ? null
          : roundMoney(dto.plannedPayment),
    paymentDay: nullable(dto.paymentDay),
    originalPrincipal:
      dto.originalPrincipal === undefined
        ? undefined
        : dto.originalPrincipal === null
          ? null
          : roundMoney(dto.originalPrincipal),
    disbursementDate:
      dto.disbursementDate === undefined
        ? undefined
        : dto.disbursementDate === null
          ? null
          : parseDateKey(dto.disbursementDate),
    originalTermPeriods: nullable(dto.originalTermPeriods),
    installmentsPaidDeclared: nullable(dto.installmentsPaidDeclared),
  };
}

/**
 * El recordatorio de una deuda sin fecha fija. Sin frecuencia no hay recordatorio; si no se dice desde cuándo, queda el
 * día que tenía o, la primera vez, dentro de un mes.
 */
export function reminderData(
  dto: {
    reminderEvery?: CreditReminderEvery | null;
    reminderFrom?: string | null;
  },
  before: { reminderFrom: Date | null } | null,
  today: string,
) {
  if (dto.reminderEvery === undefined && dto.reminderFrom === undefined)
    return {};
  if (dto.reminderEvery === null)
    return { reminderEvery: null, reminderFrom: null };
  const from = dto.reminderFrom ? parseDateKey(dto.reminderFrom) : null;
  return {
    reminderEvery: dto.reminderEvery,
    reminderFrom:
      from ?? before?.reminderFrom ?? parseDateKey(addMonthsKey(today, 1)),
  };
}

/** Las cuotas de un plan, resumidas: cuántas, de cuánto, la última y cuándo empieza y termina. */
const draftsSummary = (drafts: { dueDate: Date; amount: number }[]) => ({
  count: drafts.length,
  amount: drafts[0]?.amount ?? 0,
  last: drafts[drafts.length - 1]?.amount ?? 0,
  firstKey: drafts.length ? toDateKey(drafts[0].dueDate) : null,
  lastKey: drafts.length ? toDateKey(drafts[drafts.length - 1].dueDate) : null,
  total: roundMoney(drafts.reduce((s, d) => s + d.amount, 0)),
});

/** Texto opcional: vacío = borrar (null); undefined = no cambiar. */
function cleanOptional(
  v: string | null | undefined,
): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  const t = v.trim();
  return t ? t : null;
}

@Injectable()
export class FernanceCreditsService {
  constructor(
    private prisma: PrismaService,
    private accounts: FernanceAccountsService,
  ) {}

  async list(
    userId: string,
    accountId?: string,
    status?: CreditStatus,
    book?: FinanceAccountType,
  ) {
    if (accountId) await this.accounts.assertAccount(userId, accountId);
    const rows = await this.prisma.credit.findMany({
      where: {
        userId,
        ...(accountId
          ? { accountId }
          : { account: { archivedAt: null, ...(book ? { type: book } : {}) } }),
        ...(status ? { status } : {}),
      },
      orderBy: { createdAt: 'desc' },
      include: CREDIT_INCLUDE,
    });
    const today = localTodayKey();
    return rows.map((r) => serializeCredit(r, today));
  }

  async getOne(userId: string, id: string) {
    const row = await this.prisma.credit.findFirst({
      where: { id, userId },
      include: CREDIT_INCLUDE,
    });
    if (!row) throw new NotFoundException('No encontré ese crédito.');
    return serializeCredit(row, localTodayKey());
  }

  /** Las cuotas de un crédito sin tasa, con la misma regla con que se guardan. */
  previewSimple(dto: SimplePlanPreviewDto) {
    return draftsSummary(
      generateInstallmentDrafts(
        dto.totalAmount,
        dto.installmentAmount,
        parseDateKey(dto.firstDueDate),
        dto.currency,
      ),
    );
  }

  /** Las cuotas que quedarían al rehacer el plan, con la misma regla con que se guardan. */
  previewReplan(dto: ReplanCreditDto) {
    return draftsSummary(
      planDrafts(
        dto.count,
        dto.amount,
        parseDateKey(dto.firstDueDate),
        dto.lastAmount,
        dto.currency,
      ),
    );
  }

  async create(userId: string, dto: CreateCreditDto) {
    const account = await this.accounts.assertActiveAccount(
      userId,
      dto.accountId,
    );
    const today = localTodayKey();
    const money = await newCreditCurrency(
      this.prisma,
      userId,
      account.currency,
      dto,
      today,
    );
    const drafts = generateInstallmentDrafts(
      dto.totalAmount,
      dto.installmentAmount,
      parseDateKey(dto.firstDueDate),
      money.currency,
    );
    const row = await this.prisma.$transaction(async (tx) => {
      const created = await tx.credit.create({
        data: {
          userId,
          accountId: dto.accountId,
          name: dto.name.trim(),
          ...money,
          totalAmount: roundMoney(drafts.reduce((s, d) => s + d.amount, 0)),
          installmentAmount: roundIn(money.currency, dto.installmentAmount),
          datesCheckedAt: new Date(),
          installments: {
            create: drafts.map((d) => ({
              dueDate: d.dueDate,
              amount: d.amount,
            })),
          },
        },
        include: CREDIT_INCLUDE,
      });
      if (!dto.replacesCreditId) return created;
      await this.replace(tx, userId, dto.replacesCreditId, {
        id: created.id,
        currency: money.currency,
      });
      return { ...created, replacesCreditId: dto.replacesCreditId };
    });
    return serializeCredit(row, today);
  }

  /**
   * Pasar un crédito a otra moneda: el de antes queda cancelado, con todos sus pagos y su historia, y el nuevo lo
   * reemplaza. Va en la misma transacción que crea el nuevo; se deshace con `undoReplacement`.
   */
  async replace(
    tx: Tx,
    userId: string,
    oldId: string,
    created: { id: string; currency: string },
  ) {
    await tx.$queryRaw`
      SELECT id FROM \`Credit\` WHERE id = ${oldId} AND userId = ${userId} FOR UPDATE`;
    const old = await tx.credit.findFirst({
      where: { id: oldId, userId },
      include: { account: { select: { currency: true } } },
    });
    if (!old) throw new NotFoundException('No encontré ese crédito.');
    if (old.status !== CreditStatus.ACTIVE)
      throw new BadRequestException(
        `«${old.name}» ya no está activo: no hay nada que pasar a otra moneda.`,
      );
    const from = creditCurrencyOf(old);
    if (from === created.currency)
      throw new BadRequestException(
        `«${old.name}» ya está en ${from}: para corregirlo usa «Cambiar condiciones».`,
      );
    await tx.credit.update({
      where: { id: oldId },
      data: { status: CreditStatus.CANCELLED },
    });
    await tx.credit.update({
      where: { id: created.id },
      data: { replacesCreditId: oldId },
    });
    await tx.financeAudit.create({
      data: {
        userId,
        creditId: oldId,
        action: FinanceAuditAction.TERMS_CHANGED,
        detail: {
          change: 'CURRENCY',
          from,
          to: created.currency,
          replacedBy: created.id,
        },
      },
    });
  }

  /**
   * Deshacer el paso a otra moneda: el crédito de antes vuelve a quedar activo, como estaba, y el nuevo se quita. Solo
   * mientras el nuevo no tenga pagos (también los reversados: son historia).
   */
  async undoReplacement(userId: string, id: string) {
    const oldId = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM \`Credit\` WHERE id = ${id} AND userId = ${userId} FOR UPDATE`;
      const credit = await tx.credit.findFirst({
        where: { id, userId },
        include: {
          account: { select: { currency: true } },
          _count: {
            select: {
              payments: true,
              installments: { where: { status: InstallmentStatus.PAID } },
            },
          },
        },
      });
      if (!credit) throw new NotFoundException('No encontré ese crédito.');
      const old = credit.replacesCreditId
        ? await tx.credit.findFirst({
            where: { id: credit.replacesCreditId, userId },
          })
        : null;
      if (!old)
        throw new BadRequestException(
          'Este crédito no viene de otro en otra moneda: no hay nada que deshacer.',
        );
      if (credit._count.payments || credit._count.installments)
        throw new BadRequestException(
          'Este crédito ya tiene pagos: si se deshace, se pierden. Si algo quedó mal, usa «Cambiar condiciones».',
        );
      if (old.status !== CreditStatus.CANCELLED)
        throw new BadRequestException(
          `«${old.name}» ya no está cancelado: revísalo antes de deshacer.`,
        );
      await tx.credit.delete({ where: { id } });
      await tx.credit.update({
        where: { id: old.id },
        data: { status: CreditStatus.ACTIVE },
      });
      await this.refresh(tx, old.id);
      await tx.financeAudit.create({
        data: {
          userId,
          creditId: old.id,
          action: FinanceAuditAction.TERMS_CHANGED,
          detail: {
            change: 'CURRENCY_UNDONE',
            from: creditCurrencyOf(credit),
            removed: id,
          },
        },
      });
      return old.id;
    });
    return this.getOne(userId, oldId);
  }

  async update(userId: string, id: string, dto: UpdateCreditDto) {
    const existing = await this.prisma.credit.findFirst({
      where: { id, userId },
      include: {
        installments: { select: { status: true } },
        account: { select: { currency: true } },
        payments: {
          where: { status: CreditPaymentStatus.ACTIVE },
          include: { allocations: true },
        },
      },
    });
    if (!existing) throw new NotFoundException('No encontré ese crédito.');
    const currency = creditCurrencyOf(existing);
    const target =
      dto.accountId && dto.accountId !== existing.accountId
        ? await this.accounts.assertActiveAccount(userId, dto.accountId)
        : null;
    const { fxBaseRate, fxBaseDate, reminderEvery, reminderFrom, ...info } =
      dto;
    const open = isOpenCredit(existing);
    if (!open && (reminderEvery || reminderFrom))
      throw new BadRequestException(
        'El recordatorio de abonar es para las deudas sin fecha fija: esta ya avisa antes de cada cuota.',
      );
    if (open && dto.minimumPayment)
      throw new BadRequestException(
        'Una deuda sin fecha fija no tiene pago mínimo: escribe un pago sugerido.',
      );
    const base =
      fxBaseRate || fxBaseDate
        ? await fxBaseData(
            this.prisma,
            userId,
            currency,
            { fxBaseRate, fxBaseDate },
            existing.fxBaseDate
              ? toDateKey(existing.fxBaseDate)
              : localTodayKey(),
          )
        : {};

    let status: CreditStatus | undefined;
    if (
      dto.status === CreditStatus.ACTIVE &&
      existing.status === CreditStatus.CANCELLED
    ) {
      // Si pasó a otra moneda, reactivarlo contaría la misma deuda dos veces.
      const heir = await this.prisma.credit.findFirst({
        where: {
          userId,
          replacesCreditId: id,
          status: { not: CreditStatus.CANCELLED },
        },
        select: { name: true },
      });
      if (heir)
        throw new BadRequestException(
          `Esta deuda ya está en «${heir.name}», en otra moneda: si la reactivas, cuenta dos veces. Para volver a esta, deshaz el cambio de moneda allá.`,
        );
    }
    if (dto.status) {
      const pending = open
        ? Number(openOwed(existing).gt(0))
        : existing.installments.filter(
            (i) => i.status === InstallmentStatus.PENDING,
          ).length;
      if (dto.status === CreditStatus.CANCELLED)
        status = CreditStatus.CANCELLED;
      else if (dto.status === CreditStatus.ACTIVE)
        status = pending > 0 ? CreditStatus.ACTIVE : CreditStatus.PAID_OFF;
      else if (pending > 0) {
        throw new BadRequestException(
          open
            ? 'Todavía debes plata de esta deuda: anota un abono por lo que falta.'
            : `Todavía ${pending === 1 ? 'queda 1 cuota' : `quedan ${pending} cuotas`} por pagar: márcalas o rehaz el plan.`,
        );
      } else status = CreditStatus.PAID_OFF;
    }

    const moving = target !== null;
    const financial = existing.mode === CreditMode.FINANCIAL;
    await this.prisma.$transaction(async (tx) => {
      // Los pagos que ya se hicieron salieron de la cuenta de antes: se deja anotada esa cuenta para que mover el
      // crédito no cambie saldos pasados.
      if (moving)
        await tx.creditInstallment.updateMany({
          where: {
            creditId: id,
            status: InstallmentStatus.PAID,
            paidAccountId: null,
          },
          data: { paidAccountId: existing.accountId },
        });
      await tx.credit.update({
        where: { id },
        data: {
          name: dto.name?.trim(),
          accountId: dto.accountId,
          status,
          installmentAmount:
            dto.installmentAmount !== undefined
              ? financial
                ? roundMoney(dto.installmentAmount)
                : roundIn(currency, dto.installmentAmount)
              : undefined,
          // Un crédito de antes está en la moneda de su cuenta: al pasarlo a una de otra moneda, conserva la suya.
          ...(target && !existing.currencySet && target.currency !== currency
            ? { currency, currencySet: true }
            : {}),
          ...base,
          ...generalInfoData(info),
          ...(open
            ? reminderData(
                { reminderEvery, reminderFrom },
                existing,
                localTodayKey(),
              )
            : {}),
        },
      });
    });
    return this.getOne(userId, id);
  }

  /** Rehacer las cuotas que faltan: borra las pendientes y crea el plan nuevo. Las pagadas no se tocan. */
  async replan(userId: string, id: string, dto: ReplanCreditDto) {
    const existing = await this.prisma.credit.findFirst({
      where: { id, userId },
      include: { account: { select: { currency: true } } },
    });
    if (!existing) throw new NotFoundException('No encontré ese crédito.');
    if (existing.mode === CreditMode.FINANCIAL)
      throw new BadRequestException(
        'Este crédito tiene tasa y tabla de amortización: cambia sus condiciones en «Condiciones».',
      );
    if (isOpenCredit(existing)) throw new BadRequestException(OPEN_NO_PLAN);
    const currency = creditCurrencyOf(existing);
    const drafts = planDrafts(
      dto.count,
      dto.amount,
      parseDateKey(dto.firstDueDate),
      dto.lastAmount,
      currency,
    );
    await this.prisma.$transaction(async (tx) => {
      await tx.creditInstallment.deleteMany({
        where: { creditId: id, status: InstallmentStatus.PENDING },
      });
      await tx.creditInstallment.createMany({
        data: drafts.map((d) => ({
          creditId: id,
          dueDate: d.dueDate,
          amount: d.amount,
        })),
      });
      await tx.credit.update({
        where: { id },
        data: {
          status: CreditStatus.ACTIVE,
          installmentAmount: roundIn(currency, dto.amount),
          datesCheckedAt: new Date(),
        },
      });
      await this.refresh(tx, id);
    });
    return this.getOne(userId, id);
  }

  /**
   * Borrar un crédito borra también sus pagos y sus cuotas pagadas: los saldos de tus cuentas cambiarían hacia atrás.
   * Con pagos que movieron plata se bloquea (auditoría): para cerrarlo sin perder la historia está «Cancelar crédito».
   */
  async remove(userId: string, id: string) {
    const existing = await this.prisma.credit.findFirst({
      where: { id, userId },
      select: {
        id: true,
        _count: {
          select: {
            payments: { where: { status: CreditPaymentStatus.ACTIVE } },
            installments: {
              where: {
                status: InstallmentStatus.PAID,
                paidAccountId: { not: null },
              },
            },
          },
        },
      },
    });
    if (!existing) throw new NotFoundException('No encontré ese crédito.');
    const paid = existing._count.payments + existing._count.installments;
    if (paid > 0)
      throw new BadRequestException(
        `Este crédito tiene ${paid === 1 ? 'un pago anotado' : `${paid} pagos anotados`}: si lo borras, se pierde${paid === 1 ? '' : 'n'} y cambian los saldos de tus cuentas hacia atrás. Para cerrarlo sin perder la historia, usa «Cancelar crédito». Si lo anotaste por error, primero reversa o desmarca sus pagos.`,
      );
    await this.prisma.credit.delete({ where: { id } });
    return { ok: true };
  }

  private async assertInstallment(userId: string, installmentId: string) {
    const inst = await this.prisma.creditInstallment.findFirst({
      where: { id: installmentId, credit: { userId } },
      include: {
        credit: { include: { account: { select: { currency: true } } } },
      },
    });
    if (!inst) throw new NotFoundException('No encontré esa cuota.');
    return inst;
  }

  /**
   * Total = suma de las cuotas vigentes (de las reemplazadas, solo lo que ya se había pagado de ellas); estado según lo
   * que falte (un crédito cancelado sigue cancelado). Sin fecha fija: lo ya pagado de sus cuotas de antes más lo que se
   * debía al quitárselas (o al anotarla), y queda pagada cuando sus abonos llegan a ese valor.
   */
  async refresh(tx: Tx, creditId: string) {
    const [credit, installments] = await Promise.all([
      tx.credit.findUniqueOrThrow({ where: { id: creditId } }),
      tx.creditInstallment.findMany({
        where: {
          creditId,
          OR: [
            { status: { not: InstallmentStatus.SKIPPED } },
            { coveredAmount: { gt: 0 } },
          ],
        },
        select: { amount: true, status: true, coveredAmount: true },
      }),
    ]);
    const open = isOpenCredit(credit)
      ? {
          base: dec(credit.openBase?.toString() ?? 0),
          payments: await tx.creditPayment.findMany({
            where: { creditId, status: CreditPaymentStatus.ACTIVE },
            include: { allocations: true },
          }),
        }
      : null;
    const total = roundMoney(
      installments
        .reduce(
          (s, i) =>
            s.plus(
              dec(
                (i.status === InstallmentStatus.SKIPPED
                  ? i.coveredAmount
                  : i.amount
                ).toString(),
              ),
            ),
          open?.base ?? ZERO,
        )
        .toNumber(),
    );
    const pending = open
      ? Number(open.base.gt(openPaid(open.payments)))
      : installments.filter((i) => i.status === InstallmentStatus.PENDING)
          .length;
    const status =
      credit.status === CreditStatus.CANCELLED
        ? CreditStatus.CANCELLED
        : pending === 0
          ? CreditStatus.PAID_OFF
          : CreditStatus.ACTIVE;
    await tx.credit.update({
      where: { id: creditId },
      data: { totalAmount: total, status },
    });
  }

  async updateInstallment(
    userId: string,
    installmentId: string,
    dto: UpdateInstallmentDto,
  ) {
    const inst = await this.assertInstallment(userId, installmentId);
    if (inst.status !== InstallmentStatus.PENDING) {
      throw new BadRequestException(
        'Solo se cambian las cuotas pendientes. Para una pagada, cambia los datos del pago.',
      );
    }
    assertSimple(inst.credit.mode);
    await this.prisma.$transaction(async (tx) => {
      await tx.creditInstallment.update({
        where: { id: installmentId },
        data: {
          dueDate: dto.dueDate ? parseDateKey(dto.dueDate) : undefined,
          amount:
            dto.amount !== undefined
              ? roundIn(creditCurrencyOf(inst.credit), dto.amount)
              : undefined,
        },
      });
      await this.refresh(tx, inst.creditId);
    });
    return this.getOne(userId, inst.creditId);
  }

  async removeInstallment(userId: string, installmentId: string) {
    const inst = await this.assertInstallment(userId, installmentId);
    if (inst.status !== InstallmentStatus.PENDING)
      throw new BadRequestException('Solo se borran cuotas pendientes.');
    assertSimple(inst.credit.mode);
    const count = await this.prisma.creditInstallment.count({
      where: {
        creditId: inst.creditId,
        status: { not: InstallmentStatus.SKIPPED },
      },
    });
    if (count <= 1)
      throw new BadRequestException(
        'Un crédito necesita al menos una cuota. Si ya no aplica, cancélalo o bórralo.',
      );
    await this.prisma.$transaction(async (tx) => {
      await tx.creditInstallment.delete({ where: { id: installmentId } });
      await this.refresh(tx, inst.creditId);
    });
    return this.getOne(userId, inst.creditId);
  }

  /** Marcar pagada (o cambiar los datos de un pago): día, valor y cuenta reales. */
  async payInstallment(
    userId: string,
    installmentId: string,
    dto: PayInstallmentDto = {},
  ) {
    const inst = await this.assertInstallment(userId, installmentId);
    assertNotReplaced(inst.status);
    assertLegacyPayment(inst);
    const today = localTodayKey();
    const paidKey =
      dto.paidDate ??
      (inst.status === InstallmentStatus.PAID
        ? (paidKeyOf(inst) ?? today)
        : today);
    if (daysBetween(today, paidKey) > 1)
      throw new BadRequestException('La fecha del pago no puede ser futura.');
    const currency = creditCurrencyOf(inst.credit);
    const accountId =
      dto.accountId !== undefined ? dto.accountId : inst.paidAccountId;
    const payer = accountId ?? inst.credit.accountId;
    const account = dto.accountId
      ? await this.accounts.assertActiveAccount(userId, dto.accountId)
      : payer === inst.credit.accountId
        ? inst.credit.account
        : await this.accounts.assertAccount(userId, payer);
    const amount = decimalToNumber(inst.amount);
    const round = (v: number) =>
      inst.credit.mode === CreditMode.FINANCIAL
        ? roundMoney(v)
        : roundIn(currency, v);
    const paidAmount =
      dto.paidAmount !== undefined
        ? round(dto.paidAmount)
        : inst.paidAmount === null
          ? null
          : decimalToNumber(inst.paidAmount);
    assertMinimum(paidAmount ?? amount, currency);
    const exchange = await this.installmentExchange(
      userId,
      inst,
      dto,
      { payer, currency, accountCurrency: account.currency },
      paidAmount ?? amount,
      paidKey,
    );

    await this.prisma.$transaction(async (tx) => {
      await tx.creditInstallment.update({
        where: { id: installmentId },
        data: {
          status: InstallmentStatus.PAID,
          paidAt: inst.paidAt ?? new Date(),
          paidDate: parseDateKey(paidKey),
          paidAmount:
            paidAmount === null || paidAmount === amount ? null : paidAmount,
          paidAccountId:
            accountId && accountId !== inst.credit.accountId ? accountId : null,
          ...exchange,
        },
      });
      await this.refresh(tx, inst.creditId);
    });
    return this.getOne(userId, inst.creditId);
  }

  /**
   * El cambio de una cuota pagada con «Pagar». Si ya estaba pagada y no cambia nada de la plata, queda como estaba: la
   * tasa de un pago no se vuelve a calcular.
   */
  private async installmentExchange(
    userId: string,
    inst: Awaited<ReturnType<FernanceCreditsService['assertInstallment']>>,
    dto: PayInstallmentDto,
    m: { payer: string; currency: string; accountCurrency: string },
    paid: number,
    dateKey: string,
  ) {
    const wasPaid = inst.status === InstallmentStatus.PAID;
    const before = decimalToNumber(inst.paidAmount ?? inst.amount);
    const typed = dto.accountAmount !== undefined || dto.fxRate !== undefined;
    if (
      wasPaid &&
      !typed &&
      paid === before &&
      m.payer === (inst.paidAccountId ?? inst.credit.accountId) &&
      dateKey === paidKeyOf(inst)
    )
      return {};
    // Solo cambió el día y ya había una tasa real: lo que salió de la cuenta es lo mismo.
    const same =
      wasPaid &&
      !typed &&
      paid === before &&
      m.payer === (inst.paidAccountId ?? inst.credit.accountId);
    if (same && !inst.paidFxRate && !inst.credit.currencySet) return {};
    const e = await paymentExchange(this.prisma, userId, {
      creditCurrency: m.currency,
      accountCurrency: m.accountCurrency,
      amount: paid,
      accountAmount:
        dto.accountAmount ??
        (same ? (inst.paidAccountAmount?.toString() ?? null) : null),
      fxRate: dto.fxRate,
      date: dateKey,
    });
    assertExchange(e);
    return {
      paidAccountAmount: e.accountAmount,
      paidFxRate: e.rate,
      paidFxRateDate: e.rateDate ? parseDateKey(e.rateDate) : null,
    };
  }

  async unpayInstallment(userId: string, installmentId: string) {
    const inst = await this.assertInstallment(userId, installmentId);
    assertNotReplaced(inst.status);
    if (isOpenCredit(inst.credit))
      throw new BadRequestException(
        'Esta deuda ya no tiene cuotas: para desmarcar una de antes, primero vuelve a ponerle sus cuotas.',
      );
    if (inst.paidByPayments)
      throw new BadRequestException(
        'Esta cuota se pagó con «Registrar pago»: para deshacerlo, reversa ese pago en el historial de pagos.',
      );
    await this.prisma.$transaction(async (tx) => {
      await tx.creditInstallment.update({
        where: { id: installmentId },
        data: {
          status: InstallmentStatus.PENDING,
          paidAt: null,
          paidDate: null,
          paidAmount: null,
          paidAccountId: null,
          paidAccountAmount: null,
          paidFxRate: null,
          paidFxRateDate: null,
        },
      });
      await this.refresh(tx, inst.creditId);
    });
    return this.getOne(userId, inst.creditId);
  }
}
