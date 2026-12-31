import {
  CreditAmortizationSystem,
  CreditChargeCalc,
  CreditChargeFrequency,
  CreditChargeType,
  CreditDayCount,
  CreditKind,
  CreditLegacyTotalMeaning,
  CreditLenderType,
  CreditOwnership,
  CreditRateKind,
  CreditRateSource,
  CreditAllocationPart,
  CreditExtraStrategy,
  CreditPaymentKind,
  CreditPaymentStatus,
  CreditRateTiming,
  CreditRateType,
  CreditReminderEvery,
  CreditTermsReason,
  InstallmentStatus,
  InstallmentSupersededCause,
  InstallmentSupersededReason,
  Prisma,
} from '@prisma/client';
import { parseDateKey } from '../common/date.utils';
import { cleanText, validDateKey } from '../export/export.utils';
import { looksLikeCardNumber } from './dto/validators';
import {
  reconciliationsFrom,
  type ReconciliationImport,
} from './finance-backup-reconcile';
import { MAX_AMOUNT } from './fernance.utils';
import {
  coverageByInstallment,
  installmentSync,
  type PaymentRow,
} from './fernance-credit-payments.utils';

/**
 * Lectura de los créditos de un respaldo v3 o posterior: los datos generales y, para los que tienen tabla, sus condiciones,
 * cargos, cuotas y (v4) pagos con su reparto. Todo se revisa campo por campo; lo que no sirve se descarta (y si las condiciones no sirven, el
 * crédito entra como uno sencillo con sus cuotas). Nunca guarda un número de tarjeta.
 */

type Obj = Record<string, unknown>;
const MAX_DATE = '2200-12-31';
const MAX_PERIODS = 600;

const isObj = (v: unknown): v is Obj =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const pick = <T extends string>(v: unknown, options: Record<string, T>) =>
  typeof v === 'string' && (Object.values(options) as string[]).includes(v)
    ? (v as T)
    : null;
const pickNum = (v: unknown, options: readonly number[]) =>
  typeof v === 'number' && options.includes(v) ? v : null;
const int = (v: unknown, min: number, max: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
    ? v
    : null;
const nonNeg = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= MAX_AMOUNT
    ? Math.round(v * 100) / 100
    : null;
const positive = (v: unknown) => {
  const n = nonNeg(v);
  return n !== null && n >= 0.01 ? n : null;
};
const decText = (v: unknown, re: RegExp): string | null => {
  const s =
    typeof v === 'number' && Number.isFinite(v)
      ? String(v)
      : typeof v === 'string'
        ? v.trim()
        : null;
  return s && re.test(s) ? s : null;
};
const MONEY_TEXT = /^\d{1,12}(\.\d{1,2})?$/;
const RATE_INPUT = /^\d{1,6}(\.\d{1,6})?$/;
const RATE_FRACTION = /^-?\d{1,4}(\.\d{1,16})?$/;
const CHARGE_VALUE = /^\d{1,10}(\.\d{1,6})?$/;
const dateKey = (v: unknown) => validDateKey(v, MAX_DATE);
const dateOrNull = (v: unknown) => {
  const k = dateKey(v);
  return k ? parseDateKey(k) : null;
};
const instant = (v: unknown): Date | null => {
  if (typeof v !== 'string') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const moneyText = (v: unknown): string | null => {
  const s = decText(v, MONEY_TEXT);
  return s === null ? null : Number(s).toFixed(2);
};

const RATE_FX = /^\d{3,6}(\.\d{1,4})?$/;
/** Pesos por unidad de otra moneda. */
const fxRateText = (v: unknown): string | null => {
  const s = decText(v, RATE_FX);
  return s !== null && Number(s) >= 100 && Number(s) <= 100_000 ? s : null;
};

/** El cambio de una cuota pagada (v10). Si su cuenta no vino en el respaldo, lo que salió de ella no se sabe. */
export function paidExchangeFrom(i: Obj, known: boolean) {
  const rate = known ? fxRateText(i.paidFxRate) : null;
  return {
    paidAccountAmount: known ? positive(i.paidAccountAmount) : null,
    paidFxRate: rate,
    paidFxRateDate: rate ? dateOrNull(i.paidFxRateDate) : null,
  };
}

/** Los datos generales de un crédito (también de los sencillos). */
export function importedCreditFields(r: Obj) {
  const fxBaseRate = fxRateText(r.fxBaseRate);
  const reference = cleanText(r.reference, 40);
  const ownership = pick(r.ownership, CreditOwnership) ?? CreditOwnership.OWN;
  const share =
    typeof r.ownSharePct === 'number' &&
    r.ownSharePct >= 0.01 &&
    r.ownSharePct <= 100
      ? Math.round(r.ownSharePct * 100) / 100
      : null;
  return {
    kind: pick(r.kind, CreditKind),
    lenderType: pick(r.lenderType, CreditLenderType),
    ownership,
    ownSharePct: ownership === CreditOwnership.SHARED ? share : null,
    institution: cleanText(r.institution, 80),
    reference: reference && !looksLikeCardNumber(reference) ? reference : null,
    description: cleanText(r.description, 300),
    holderName: cleanText(r.holderName, 120),
    currency:
      typeof r.currency === 'string' && /^[A-Z]{3}$/.test(r.currency)
        ? r.currency
        : 'COP',
    // Hasta el respaldo v9, la moneda de un crédito era la de su cuenta.
    currencySet: r.currencySet === true,
    fxBaseRate,
    fxBaseDate: fxBaseRate ? dateOrNull(r.fxBaseDate) : null,
    originalPrincipal: positive(r.originalPrincipal),
    disbursementDate: dateOrNull(r.disbursementDate),
    originalTermPeriods: int(r.originalTermPeriods, 1, MAX_PERIODS),
    installmentsPaidDeclared: int(r.installmentsPaidDeclared, 0, MAX_PERIODS),
    minimumPayment: positive(r.minimumPayment),
    plannedPayment: positive(r.plannedPayment),
    paymentDay: int(r.paymentDay, 1, 31),
    legacyTotalMeaning: pick(r.legacyTotalMeaning, CreditLegacyTotalMeaning),
  };
}

function customPlanFrom(v: unknown) {
  if (!isObj(v)) return null;
  const payments = (Array.isArray(v.payments) ? v.payments : [])
    .filter(isObj)
    .flatMap((p) => {
      const d = dateKey(p.dueDate);
      const a = moneyText(p.amount);
      return d && a !== null ? [{ dueDate: d, amount: a }] : [];
    })
    .slice(0, MAX_PERIODS);
  const def = moneyText(v.default);
  if (!payments.length && def === null) return null;
  return { payments, default: def };
}

function manualRowsFrom(v: unknown) {
  if (!Array.isArray(v)) return null;
  const rows = v
    .filter(isObj)
    .flatMap((r) => {
      const d = dateKey(r.dueDate);
      const a = moneyText(r.amount);
      if (!d || a === null) return [];
      return [
        {
          dueDate: d,
          amount: a,
          principal: moneyText(r.principal),
          interest: moneyText(r.interest),
          insurance: moneyText(r.insurance),
          fees: moneyText(r.fees),
        },
      ];
    })
    .slice(0, MAX_PERIODS);
  return rows.length ? rows : null;
}

function arrearsFrom(v: unknown) {
  if (!Array.isArray(v)) return null;
  const rows = v
    .filter(isObj)
    .flatMap((a) => {
      const d = dateKey(a.dueDate);
      const principal = moneyText(a.principal);
      if (!d || principal === null) return [];
      return [
        {
          dueDate: d,
          principal,
          interest: moneyText(a.interest) ?? '0.00',
          insurance: moneyText(a.insurance) ?? '0.00',
          fees: moneyText(a.fees) ?? '0.00',
          late: moneyText(a.late) ?? '0.00',
        },
      ];
    })
    .slice(0, MAX_PERIODS);
  return rows.length ? rows : null;
}

type TermsImport = Omit<Prisma.CreditTermsUncheckedCreateInput, 'creditId'> & {
  backupId: string | null;
};

function termsFrom(t: Obj): TermsImport | null {
  const version = int(t.version, 1, 10_000);
  const effective = dateOrNull(t.effectiveFrom);
  const system = pick(t.system, CreditAmortizationSystem);
  const principal = positive(t.principal);
  const firstDue = dateOrNull(t.firstDueDate);
  if (!version || !effective || !system || principal === null || !firstDue)
    return null;
  const rateInput = decText(t.rateInput, RATE_INPUT);
  const rateKind = pick(t.rateKind, CreditRateKind);
  const customPlan = customPlanFrom(t.customPlan);
  const manualRows = manualRowsFrom(t.manualRows);
  if (system === CreditAmortizationSystem.CUSTOM && !customPlan) return null;
  if (system === CreditAmortizationSystem.MANUAL && !manualRows) return null;
  const hasRate = rateInput !== null && rateKind !== null;
  return {
    backupId: typeof t.id === 'string' ? t.id : null,
    version,
    reason: pick(t.reason, CreditTermsReason),
    effectiveFrom: effective,
    system,
    periodMonths: pickNum(t.periodMonths, [1, 2, 3, 6, 12]) ?? 1,
    dayCount:
      pick(t.dayCount, CreditDayCount) ?? CreditDayCount.MONTHLY_UNIFORM,
    hasInterest: typeof t.hasInterest === 'boolean' ? t.hasInterest : hasRate,
    rateType: pick(t.rateType, CreditRateType) ?? CreditRateType.FIXED,
    rateInput: hasRate ? rateInput : null,
    rateKind: hasRate ? rateKind : null,
    compoundingPerYear:
      hasRate && rateKind === CreditRateKind.NOMINAL
        ? (pickNum(t.compoundingPerYear, [12, 6, 4, 2, 1]) ?? 12)
        : null,
    rateTiming: hasRate
      ? (pick(t.rateTiming, CreditRateTiming) ?? CreditRateTiming.VENCIDA)
      : null,
    eaRate: decText(t.eaRate, RATE_FRACTION),
    periodicRate: decText(t.periodicRate, RATE_FRACTION),
    rateSource: pick(t.rateSource, CreditRateSource) ?? CreditRateSource.NONE,
    startDate: dateOrNull(t.startDate),
    principal,
    accruedInterest: nonNeg(t.accruedInterest) ?? 0,
    lateInterest: nonNeg(t.lateInterest) ?? 0,
    otherAccrued: nonNeg(t.otherAccrued) ?? 0,
    declaredDebt: nonNeg(t.declaredDebt),
    periods: int(t.periods, 1, MAX_PERIODS),
    installment: positive(t.installment),
    firstDueDate: firstDue,
    customPlan: customPlan ?? Prisma.JsonNull,
    manualRows: manualRows ?? Prisma.JsonNull,
    note: cleanText(t.note, 300),
    dueDay: int(t.dueDay, 1, 31),
    principalPart: positive(t.principalPart),
    firstInstallment: nonNeg(t.firstInstallment),
    referencePrincipal: positive(t.referencePrincipal),
    accruedSince: dateOrNull(t.accruedSince),
    balanceDate: dateOrNull(t.balanceDate),
    arrears: arrearsFrom(t.arrears) ?? Prisma.JsonNull,
    undoneAt: instant(t.undoneAt),
    supersededAt: instant(t.supersededAt),
  };
}

function chargeFrom(
  c: Obj,
): Omit<Prisma.CreditChargeCreateManyInput, 'creditId'> | null {
  const name = cleanText(c.name, 80);
  const value = decText(c.value, CHARGE_VALUE);
  if (!name || value === null) return null;
  return {
    name,
    type: pick(c.type, CreditChargeType) ?? CreditChargeType.OTHER,
    calc: pick(c.calc, CreditChargeCalc) ?? CreditChargeCalc.FIXED,
    value,
    frequency:
      pick(c.frequency, CreditChargeFrequency) ??
      CreditChargeFrequency.EVERY_PERIOD,
    startDate: dateOrNull(c.startDate),
    endDate: dateOrNull(c.endDate),
    includedInInstallment: typeof c.included === 'boolean' ? c.included : true,
    accruedAtBalance: nonNeg(c.accrued),
    archivedAt: instant(c.archivedAt),
  };
}

type InstallmentImport = Omit<
  Prisma.CreditInstallmentCreateManyInput,
  'creditId' | 'termsId'
> & {
  backupTermsId: string | null;
  /** El id que tenía en el respaldo (v4): con él se unen los pagos a sus cuotas. */
  backupId: string | null;
  backupSupersededPaymentId: string | null;
};

function installmentFrom(
  i: Obj,
  accountMap: Map<string, string>,
): InstallmentImport | null {
  const due = dateOrNull(i.dueDate);
  const amount = positive(i.amount);
  if (!due || amount === null) return null;
  const status = pick(i.status, InstallmentStatus) ?? InstallmentStatus.PENDING;
  const paid = status === InstallmentStatus.PAID;
  const skipped = status === InstallmentStatus.SKIPPED;
  const paidKey = paid ? dateKey(i.paidDate) : null;
  return {
    backupTermsId: typeof i.termsId === 'string' ? i.termsId : null,
    backupId: typeof i.id === 'string' ? i.id : null,
    backupSupersededPaymentId:
      skipped && typeof i.supersededPaymentId === 'string'
        ? i.supersededPaymentId
        : null,
    paidByPayments: paid && i.paidByPayments === true,
    coveredAmount: nonNeg(i.coveredAmount) ?? 0,
    supersededCause: skipped
      ? pick(i.supersededCause, InstallmentSupersededCause)
      : null,
    dueDate: due,
    amount,
    status,
    paidAt: paid
      ? (instant(i.paidAt) ?? (paidKey ? parseDateKey(paidKey) : new Date()))
      : null,
    paidDate: paidKey ? parseDateKey(paidKey) : null,
    paidAmount: paid ? positive(i.paidAmount) : null,
    paidAccountId:
      paid && typeof i.paidAccountId === 'string'
        ? (accountMap.get(i.paidAccountId) ?? null)
        : null,
    ...paidExchangeFrom(
      i,
      paid &&
        (typeof i.paidAccountId !== 'string' ||
          accountMap.has(i.paidAccountId)),
    ),
    seq: int(i.seq, 1, MAX_PERIODS),
    principalPart: nonNeg(i.principalPart),
    interestPart: nonNeg(i.interestPart),
    insurancePart: nonNeg(i.insurancePart),
    feesPart: nonNeg(i.feesPart),
    lateInterestPart: nonNeg(i.lateInterestPart),
    openingBalance: nonNeg(i.openingBalance),
    closingBalance: nonNeg(i.closingBalance),
    supersededAt: skipped ? (instant(i.supersededAt) ?? new Date()) : null,
    supersededReason: skipped
      ? (pick(i.supersededReason, InstallmentSupersededReason) ??
        InstallmentSupersededReason.REPLACED_BY_TERMS)
      : null,
  };
}

export type AllocationImport = {
  backupInstallmentId: string | null;
  part: CreditAllocationPart;
  amount: number;
};

export type PaymentImport = {
  backupId: string;
  backupTermsId: string | null;
  kind: CreditPaymentKind;
  status: CreditPaymentStatus;
  date: Date;
  amount: number;
  extraAmount: number;
  extraDate: Date | null;
  extraStrategy: CreditExtraStrategy | null;
  /** Ya traducida a la cuenta nueva; null = la del crédito. */
  accountId: string | null;
  /** Lo que salió de la cuenta en su moneda y la tasa del pago (v10). */
  accountAmount: number | null;
  fxRate: string | null;
  fxRateDate: Date | null;
  note: string | null;
  createdAt: Date | null;
  reversedAt: Date | null;
  reversalReason: string | null;
  allocations: AllocationImport[];
};

const cents = (n: number) => Math.round(n * 100);

/**
 * Un pago del respaldo, solo si cuadra: sus partes con plata suman el pago al centavo y cada parte de una cuota apunta
 * a una cuota que viene en el respaldo. Si no cuadra se descarta (y sus cuotas quedan como pendientes).
 */
function paymentFrom(
  p: Obj,
  accountMap: Map<string, string>,
  installmentIds: Set<string>,
): PaymentImport | null {
  const backupId = typeof p.id === 'string' ? p.id : null;
  const kind = pick(p.kind, CreditPaymentKind);
  const date = dateOrNull(p.date);
  const amount = positive(p.amount);
  if (!backupId || !kind || !date || amount === null) return null;
  if (!Array.isArray(p.allocations) || p.allocations.length > 2_000)
    return null;
  const allocations: AllocationImport[] = [];
  let money = 0;
  for (const raw of p.allocations) {
    if (!isObj(raw)) return null;
    const part = pick(raw.part, CreditAllocationPart);
    const value = positive(raw.amount);
    if (!part || value === null) return null;
    const ref =
      typeof raw.installmentId === 'string' ? raw.installmentId : null;
    if (ref !== null && !installmentIds.has(ref)) return null;
    allocations.push({ backupInstallmentId: ref, part, amount: value });
    if (part !== CreditAllocationPart.WAIVED) money += cents(value);
  }
  if (money !== cents(amount)) return null;
  const extraAmount = nonNeg(p.extraAmount) ?? 0;
  const extraDate = extraAmount > 0 ? dateOrNull(p.extraDate) : null;
  if (extraAmount > 0 && !extraDate) return null;
  const status =
    pick(p.status, CreditPaymentStatus) ?? CreditPaymentStatus.ACTIVE;
  const accountId =
    typeof p.accountId === 'string'
      ? (accountMap.get(p.accountId) ?? null)
      : null;
  const fxRate = accountId ? fxRateText(p.fxRate) : null;
  return {
    backupId,
    backupTermsId: typeof p.termsId === 'string' ? p.termsId : null,
    kind,
    status,
    date,
    amount,
    extraAmount,
    extraDate,
    extraStrategy: extraDate
      ? (pick(p.extraStrategy, CreditExtraStrategy) ??
        CreditExtraStrategy.REDUCE_TERM)
      : null,
    accountId,
    accountAmount: accountId ? positive(p.accountAmount) : null,
    fxRate,
    fxRateDate: fxRate ? dateOrNull(p.fxRateDate) : null,
    note: cleanText(p.note, 300),
    createdAt: instant(p.createdAt),
    reversedAt:
      status === CreditPaymentStatus.REVERSED
        ? (instant(p.reversedAt) ?? new Date())
        : null,
    reversalReason:
      status === CreditPaymentStatus.REVERSED
        ? cleanText(p.reversalReason, 300)
        : null,
    allocations,
  };
}

/**
 * Deja las cuotas como dicen los pagos que sí entraron: las que cubrieron del todo quedan pagadas (con el día y la
 * cuenta del último pago), las demás pendientes con lo que les falte. Las pagadas con «Pagar» de antes y las
 * reemplazadas no se tocan. Cambia `f.installments` en su sitio.
 */
export function reconcileImportedPayments(
  f: ImportedFinancial,
  creditAccountId: string,
  now: Date,
) {
  const rows: PaymentRow[] = f.payments.map((p) => ({
    id: p.backupId,
    termsId: p.backupTermsId,
    kind: p.kind,
    status: p.status,
    date: p.date,
    amount: p.amount,
    extraAmount: p.extraAmount,
    extraDate: p.extraDate,
    extraStrategy: p.extraStrategy,
    accountId: p.accountId ?? creditAccountId,
    createdAt: p.createdAt ?? now,
    allocations: p.allocations.map((a) => ({
      installmentId: a.backupInstallmentId,
      part: a.part,
      amount: a.amount,
    })),
  }));
  const cov = coverageByInstallment(rows);
  for (const inst of f.installments) {
    if (inst.status === InstallmentStatus.SKIPPED) continue;
    if (inst.status === InstallmentStatus.PAID && !inst.paidByPayments)
      continue;
    const id = inst.backupId;
    const c = id ? cov.get(id) : undefined;
    const last =
      rows
        .filter(
          (p) =>
            p.status === CreditPaymentStatus.ACTIVE &&
            p.allocations.some((a) => a.installmentId === id),
        )
        .sort(
          (a, b) =>
            a.date.getTime() - b.date.getTime() ||
            a.createdAt.getTime() - b.createdAt.getTime(),
        )
        .pop() ?? null;
    Object.assign(
      inst,
      installmentSync(
        {
          amount: inst.amount,
          paidAt: (inst.paidAt as Date) ?? null,
        },
        c,
        last ? { date: last.date, accountId: last.accountId } : null,
        creditAccountId,
        now,
      ),
    );
  }
}

export interface ImportedFinancial {
  terms: TermsImport[];
  charges: Omit<Prisma.CreditChargeCreateManyInput, 'creditId'>[];
  installments: InstallmentImport[];
  /** Los pagos que cuadran (v4), con lo que se repartió a cada cuota. */
  payments: PaymentImport[];
  /** Las conciliaciones con el banco (v8). */
  reconciliations: ReconciliationImport[];
  /** Una deuda sin fecha fija (v12): lo que se debía y su recordatorio. Null en las demás. */
  open: ImportedOpen | null;
}

export interface ImportedOpen {
  base: number;
  since: Date;
  reminderEvery: CreditReminderEvery | null;
  reminderFrom: Date | null;
}

/** Lo de una deuda sin fecha fija; null si no lo es o si no dice cuánto se debía. */
function openFrom(r: Obj): ImportedOpen | null {
  const base = r.mode === 'OPEN' ? positive(r.openBase) : null;
  if (base === null) return null;
  const every = pick(r.reminderEvery, CreditReminderEvery);
  const from = dateOrNull(r.reminderFrom);
  return {
    base,
    since: instant(r.openSince) ?? new Date(),
    reminderEvery: every && from ? every : null,
    reminderFrom: every && from ? from : null,
  };
}

/** Lo que se debe de una deuda sin fecha fija con los abonos que sí entraron. */
export const importedOpenOwed = (f: ImportedFinancial, base: number) =>
  (cents(base) -
    f.payments
      .filter(
        (p) =>
          p.status === CreditPaymentStatus.ACTIVE &&
          p.backupTermsId === null &&
          p.allocations.every((a) => a.backupInstallmentId === null),
      )
      .reduce((s, p) => s + cents(p.amount), 0)) /
  100;

/** Lo financiero de un crédito del respaldo, o null si no tiene (o si sus condiciones no sirven). */
export function importedFinancial(
  r: Obj,
  accountMap: Map<string, string>,
): ImportedFinancial | null {
  const open = openFrom(r);
  if (!open && (r.mode !== 'FINANCIAL' || !Array.isArray(r.terms))) return null;
  const seen = new Set<number>();
  const terms = (Array.isArray(r.terms) ? r.terms : [])
    .filter(isObj)
    .map(termsFrom)
    .filter((t): t is TermsImport => {
      if (!t || seen.has(t.version)) return false;
      seen.add(t.version);
      return true;
    })
    .sort((a, b) => a.version - b.version);
  if (!terms.length && !open) return null;
  // Solo una queda vigente: la última, salvo que una corrección con el banco se haya deshecho (vuelve la de antes).
  const now = new Date();
  const kept = terms.filter((t) => !t.undoneAt);
  const current: TermsImport | undefined =
    kept.filter((t) => !t.supersededAt).at(-1) ??
    kept.at(-1) ??
    terms[terms.length - 1];
  for (const t of terms) if (t !== current) t.supersededAt ??= now;
  if (current) {
    current.supersededAt = null;
    current.undoneAt = null;
  }
  const installments = (Array.isArray(r.installments) ? r.installments : [])
    .filter(isObj)
    .map((i) => installmentFrom(i, accountMap))
    .filter((i): i is InstallmentImport => i !== null)
    .slice(0, 5_000);
  if (
    !open &&
    !installments.some((i) => i.status !== InstallmentStatus.SKIPPED)
  )
    return null;
  const charges = (Array.isArray(r.charges) ? r.charges : [])
    .filter(isObj)
    .map(chargeFrom)
    .filter((c): c is NonNullable<typeof c> => c !== null)
    .slice(0, 50);
  const installmentIds = new Set(
    installments.flatMap((i) => (i.backupId ? [i.backupId] : [])),
  );
  const seenPayments = new Set<string>();
  const payments = (Array.isArray(r.payments) ? r.payments : [])
    .filter(isObj)
    .slice(0, 5_000)
    .map((p) => paymentFrom(p, accountMap, installmentIds))
    .filter((p): p is PaymentImport => {
      if (!p || seenPayments.has(p.backupId)) return false;
      seenPayments.add(p.backupId);
      return true;
    });
  return {
    terms,
    charges,
    installments,
    payments,
    reconciliations: reconciliationsFrom(r.reconciliations),
    open,
  };
}
