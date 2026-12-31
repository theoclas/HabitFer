import {
  CreditAllocationPart,
  CreditMode,
  CreditPaymentKind,
  CreditPaymentStatus,
  CreditStatus,
  InstallmentStatus,
  InstallmentSupersededReason,
  type CreditReminderEvery,
} from '@prisma/client';
import { localDateKey, toDateKey } from '../common/date.utils';
import {
  addMonthsKey,
  cents,
  dayInMonth,
  dayOfKey,
  dec,
  debtReminder,
  EngineError,
  fmtMoney,
  maxDec,
  moneyStr,
  ZERO,
  type DateKey,
  type DebtDue,
  type Dec,
  type PaymentPlan,
} from './engine';

/**
 * Deudas «sin fecha fija» (una deuda personal sin cuota), sin base de datos. Solo se sabe cuánto se debe;
 * se abona lo que se quiera, cuando se quiera. Sin cuotas no hay nada que venza ni un pago obligatorio.
 *
 * Lo que falta = lo que se debía al anotarla (`openBase`) − sus abonos. Un abono de estos es un pago sin condiciones,
 * sin cuota y sin nada que rehacer: un solo valor a capital.
 */

type Num = { toString(): string };

export type OpenPaymentRow = {
  status: CreditPaymentStatus;
  termsId: string | null;
  date: Date;
  extraAmount: Num;
  allocations: {
    installmentId: string | null;
    part: CreditAllocationPart;
    amount: Num;
  }[];
};

export type OpenCreditRow = {
  mode: CreditMode;
  status: CreditStatus;
  openBase: Num | null;
  openSince: Date | null;
  reminderEvery: CreditReminderEvery | null;
  reminderFrom: Date | null;
  payments: OpenPaymentRow[];
};

export const isOpenCredit = (c: { mode: string }) => c.mode === CreditMode.OPEN;

/** ¿Es un abono a una deuda sin fecha fija? (Los de antes, cuando tenía cuotas, ya están descontados de `openBase`.) */
export const isOpenPayment = (
  p: Pick<OpenPaymentRow, 'termsId' | 'extraAmount' | 'allocations'>,
) =>
  p.termsId === null &&
  dec(p.extraAmount.toString()).isZero() &&
  p.allocations.length > 0 &&
  p.allocations.every((a) => a.installmentId === null);

const activeOpen = <T extends OpenPaymentRow>(payments: T[]) =>
  payments.filter(
    (p) => p.status === CreditPaymentStatus.ACTIVE && isOpenPayment(p),
  );

const principalOf = (p: Pick<OpenPaymentRow, 'allocations'>) =>
  p.allocations.reduce(
    (s, a) =>
      a.part === CreditAllocationPart.PRINCIPAL
        ? s.plus(dec(a.amount.toString()))
        : s,
    ZERO,
  );

/** Lo abonado desde que no tiene fecha fija. */
export const openPaid = (payments: OpenPaymentRow[]): Dec =>
  activeOpen(payments).reduce((s, p) => s.plus(principalOf(p)), ZERO);

/** Los abonos que cuentan, con su fecha: lo que baja lo que se debe y lo que ya salió este mes. */
export const openReductions = (payments: OpenPaymentRow[]) =>
  activeOpen(payments).map((p) => ({
    date: toDateKey(p.date),
    amount: moneyStr(principalOf(p)),
  }));

/** Lo que falta por pagar hoy. */
export const openOwed = (
  c: Pick<OpenCreditRow, 'openBase' | 'payments'>,
): Dec =>
  maxDec(
    cents(dec(c.openBase?.toString() ?? 0).minus(openPaid(c.payments))),
    ZERO,
  );

/** Las cuotas que se le quitaron al dejarla sin fecha fija (llevan la misma hora): con ellas se puede deshacer. */
export const releasedInstallments = <
  T extends {
    status: string;
    supersededAt?: Date | null;
    supersededReason?: string | null;
    supersededCause?: string | null;
  },
>(
  openSince: Date | null,
  installments: T[],
) =>
  openSince === null
    ? []
    : installments.filter(
        (i) =>
          i.status === InstallmentStatus.SKIPPED &&
          i.supersededAt?.getTime() === openSince.getTime() &&
          i.supersededReason ===
            InstallmentSupersededReason.REPLACED_BY_TERMS &&
          !i.supersededCause,
      );

/** Desde qué día se le anotan abonos: lo que se escribió que se debe ya cuenta con los pagos de antes. */
export const openSinceKey = (c: { openSince: Date | null }) =>
  c.openSince ? localDateKey(c.openSince) : null;

const lastPaymentKey = (payments: OpenPaymentRow[]) =>
  activeOpen(payments)
    .map((p) => toDateKey(p.date))
    .sort()
    .at(-1) ?? null;

/** Un abono: todo baja lo que se debe. Tiene la misma forma del reparto de un pago con cuotas. */
export function planOpenPayment(o: {
  kind: CreditPaymentKind;
  date: DateKey;
  amount: number;
  owed: Dec;
  currency: string;
}): PaymentPlan {
  const amount = cents(o.amount);
  const owed = fmtMoney(o.owed, o.currency);
  if (o.kind === CreditPaymentKind.INSTALLMENT)
    throw new EngineError(
      'INVALID_INPUT',
      'Esta deuda no tiene cuotas: anota un abono.',
      'kind',
    );
  if (o.owed.lte(0))
    throw new EngineError(
      'INVALID_INPUT',
      'Esta deuda ya está pagada: no hay nada que abonar.',
      'amount',
    );
  if (amount.gt(o.owed))
    throw new EngineError(
      'INVALID_INPUT',
      `Ese abono es más de lo que debes: te faltan ${owed}.`,
      'amount',
    );
  const paysOff = amount.eq(o.owed);
  if (o.kind === CreditPaymentKind.PAYOFF && !paysOff)
    throw new EngineError(
      'INVALID_INPUT',
      `Para pagarla toda son ${owed}.`,
      'amount',
    );
  return {
    kind: o.kind,
    date: o.date,
    amount: moneyStr(amount),
    allocations: [
      { installmentId: null, part: 'PRINCIPAL', amount: moneyStr(amount) },
    ],
    installments: [],
    due: '0.00',
    needed: '0.00',
    extra: null,
    payoffAmount: moneyStr(o.owed),
    paysOff,
    excess: '0.00',
    waived: '0.00',
    charged: '0.00',
    schedule: null,
    messages: [],
    assumptions: [],
  };
}

/** El recordatorio de abonar de hoy, o null si no tiene, si ya se pagó o si está cancelada. */
export function reminderOf(c: OpenCreditRow, today: DateKey) {
  if (!isOpenCredit(c) || !c.reminderEvery || !c.reminderFrom) return null;
  const from = toDateKey(c.reminderFrom);
  const active = c.status === CreditStatus.ACTIVE && openOwed(c).gt(0);
  const state = active
    ? debtReminder({
        every: c.reminderEvery,
        from,
        today,
        payments: activeOpen(c.payments).map((p) => toDateKey(p.date)),
      })
    : { due: null, next: null };
  return { every: c.reminderEvery, from, ...state };
}

/** Lo que la pantalla necesita de una deuda sin fecha fija (null en las demás). */
export function serializeOpen(
  c: OpenCreditRow & {
    installments: Parameters<typeof canUndoOpen>[0]['installments'];
  },
  today: DateKey,
) {
  if (!isOpenCredit(c)) return null;
  const released = releasedInstallments(c.openSince, c.installments);
  return {
    owed: Number(moneyStr(openOwed(c))),
    /** Lo que se debía al anotarla (o al quitarle las cuotas), con lo que se le haya sumado después. */
    base: Number(moneyStr(dec(c.openBase?.toString() ?? 0))),
    paid: Number(moneyStr(openPaid(c.payments))),
    since: openSinceKey(c),
    lastPaymentDate: lastPaymentKey(c.payments),
    reminder: reminderOf(c, today),
    /** Tenía cuotas y se le quitaron. */
    converted: released.length > 0,
    /** Se le pueden devolver sus cuotas: no tiene abonos nuevos ni cambió lo que se debe. */
    canUndo: canUndoOpen(c),
  };
}

/** Lo que faltaba de unas cuotas: su valor menos lo que ya cubrieron los pagos. */
export const leftOfInstallments = (
  installments: { amount: Num; coveredAmount?: Num | null }[],
): Dec =>
  installments.reduce(
    (s, i) =>
      s.plus(
        maxDec(
          dec(i.amount.toString()).minus(i.coveredAmount?.toString() ?? 0),
          ZERO,
        ),
      ),
    ZERO,
  );

/** ¿Se le pueden devolver sus cuotas? Solo si nada cambió desde que se le quitaron. */
export function canUndoOpen(
  c: Pick<OpenCreditRow, 'openBase' | 'openSince' | 'payments'> & {
    installments: (Parameters<typeof releasedInstallments>[1][number] & {
      amount: Num;
      coveredAmount?: Num | null;
    })[];
  },
): boolean {
  const released = releasedInstallments(c.openSince, c.installments);
  return (
    released.length > 0 &&
    activeOpen(c.payments).length === 0 &&
    leftOfInstallments(released).eq(c.openBase?.toString() ?? 0)
  );
}

/** Por qué un crédito con cuotas no puede quedar sin fecha fija (null = sí puede). */
export function whyNotOpen(c: {
  mode: string;
  status: string;
  terms: { hasInterest: boolean } | null;
  pendingCount: number;
  installments: {
    status: string;
    interestPart: number | null;
    insurancePart: number | null;
    feesPart: number | null;
    lateInterestPart: number | null;
  }[];
}): string | null {
  if (c.mode === CreditMode.OPEN) return 'Esta deuda ya no tiene fecha fija.';
  if (c.status === CreditStatus.CANCELLED)
    return 'Este crédito está cancelado: reactívalo primero.';
  if (c.status !== CreditStatus.ACTIVE || !c.pendingCount)
    return 'Este crédito ya no tiene cuotas por pagar.';
  const costs =
    c.mode === CreditMode.FINANCIAL &&
    (c.terms?.hasInterest ||
      c.installments.some(
        (i) =>
          i.status === InstallmentStatus.PENDING &&
          (i.interestPart ?? 0) +
            (i.insurancePart ?? 0) +
            (i.feesPart ?? 0) +
            (i.lateInterestPart ?? 0) >
            0,
      ));
  return costs
    ? 'Este crédito cobra intereses, seguros o cargos: sin cuotas no se podrían contar.'
    : null;
}

/**
 * Cuándo se proyecta el próximo abono sugerido. Es opcional: si pasó el día y no se abonó, no queda vencido, pasa al
 * mes siguiente. Lo abonado este mes ya cuenta para el de este mes.
 */
export function openPlanDates(o: {
  today: DateKey;
  paymentDay: number | null;
  reminderFrom: DateKey | null;
  since: DateKey | null;
  suggested: number | null;
  /** Con un plan armado, el motor descuenta lo abonado de lo que diga el plan. */
  hasPlan: boolean;
  payments: OpenPaymentRow[];
}): { paymentDay: number; firstPaymentDate: DateKey; dues: DebtDue[] } {
  const day = o.paymentDay ?? dayOfKey(o.reminderFrom ?? o.since ?? o.today);
  const inMonth = (month: DateKey) =>
    dayInMonth(Number(month.slice(0, 4)), Number(month.slice(5, 7)), day);
  const now = inMonth(o.today);
  const next = inMonth(addMonthsKey(`${o.today.slice(0, 7)}-01`, 1));
  if (now < o.today)
    return { paymentDay: day, firstPaymentDate: next, dues: [] };
  const paid = activeOpen(o.payments)
    .filter((p) => toDateKey(p.date).slice(0, 7) === o.today.slice(0, 7))
    .reduce((s, p) => s.plus(principalOf(p)), ZERO);
  if (paid.isZero())
    return { paymentDay: day, firstPaymentDate: now, dues: [] };
  if (!o.hasPlan && (o.suggested === null || paid.gte(o.suggested)))
    return { paymentDay: day, firstPaymentDate: next, dues: [] };
  return {
    paymentDay: day,
    firstPaymentDate: now,
    dues: [{ date: now, amount: 0, paid: moneyStr(paid) }],
  };
}
