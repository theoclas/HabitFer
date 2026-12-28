import {
  CreditPaymentStatus,
  InstallmentStatus,
  type CreditPaymentKind,
  type Prisma,
} from '@prisma/client';
import { parseDateKey, toDateKey } from '../common/date.utils';
import { paymentTotals } from './fernance-credit-payments.utils';
import type {
  MovementBreakdown,
  MovementPayment,
} from './fernance-movements.utils';
import {
  addDaysToDate,
  decimalToNumber,
  paidKeyOf,
  roundMoney,
} from './fernance.utils';

/**
 * Lo que salió de tus cuentas hacia los créditos. Es la única regla, y la usan el saldo de las cuentas, el Resumen, el
 * Balance, Movimientos, Planear, el Excel y el CSV:
 * - un pago activo de «Registrar pago» sale una vez, por todo lo que se pagó;
 * - una cuota pagada con «Pagar» (la manera de antes) sale el día real del pago, por lo que se pagó y de la cuenta de
 *   donde salió;
 * - una cuota que cubrió un pago no sale otra vez (ya salió en su pago), y un pago reversado no movió plata.
 */

type Num = { toString(): string } | number | null | undefined;

const num = (v: Num) =>
  v === null || v === undefined ? 0 : decimalToNumber(v);

export type InstallmentParts = {
  principalPart: Num;
  interestPart: Num;
  lateInterestPart: Num;
  insurancePart: Num;
  feesPart: Num;
};

/** Las partes de una cuota según la tabla de su crédito (null si el crédito no tiene tasa). */
export function installmentBreakdown(
  i: InstallmentParts,
): MovementBreakdown | null {
  if (
    i.principalPart === null ||
    i.principalPart === undefined ||
    i.interestPart === null ||
    i.interestPart === undefined
  )
    return null;
  return {
    principal: num(i.principalPart),
    interest: roundMoney(num(i.interestPart) + num(i.lateInterestPart)),
    charges: roundMoney(num(i.insurancePart) + num(i.feesPart)),
    other: 0,
    waived: 0,
  };
}

/** Lo que costó (intereses, mora, seguros, cargos y lo demás que cobró el banco), sin el capital. */
export const breakdownCost = (b: MovementBreakdown) =>
  roundMoney(b.interest + b.charges + b.other);

/** Las cuotas que cuentan por sí mismas: pagadas con «Pagar», no con un pago de «Registrar pago». */
export const PAID_WITH_PAGAR = {
  status: InstallmentStatus.PAID,
  paidByPayments: false,
} satisfies Prisma.CreditInstallmentWhereInput;

/** Lo que hay que leer de una cuota para saber cuánto salió, cuándo y de dónde. */
export const PAID_INSTALLMENT_SELECT = {
  id: true,
  amount: true,
  status: true,
  dueDate: true,
  paidAt: true,
  paidDate: true,
  paidAmount: true,
  paidAccountId: true,
  paidByPayments: true,
  principalPart: true,
  interestPart: true,
  lateInterestPart: true,
  insurancePart: true,
  feesPart: true,
} satisfies Prisma.CreditInstallmentSelect;

export type PaidInstallmentRow = InstallmentParts & {
  id: string;
  amount: Num;
  status: string;
  dueDate: Date;
  paidAt: Date | null;
  paidDate: Date | null;
  paidAmount: Num;
  paidAccountId: string | null;
  paidByPayments?: boolean;
};

export type PaidInstallment = {
  id: string;
  /** El día real del pago (en pagos viejos, el día en que se marcó). */
  dateKey: string;
  /** Lo que se pagó de verdad (si no se anotó otro valor, el de la cuota). */
  amount: number;
  /** De donde salió (si no se dijo, la cuenta del crédito). */
  accountId: string;
  /** El momento en que se marcó pagada (para saber si estaba antes de un cuadre). */
  markedAt: Date | null;
  /** Las partes, solo si se pagó el valor de la cuota: si se pagó otro, no se sabe cómo lo repartió el banco. */
  breakdown: MovementBreakdown | null;
};

/** Lo que salió por una cuota pagada con «Pagar»; null si no está pagada o la cubrió un pago. */
export function paidWithPagar(
  i: PaidInstallmentRow,
  creditAccountId: string,
): PaidInstallment | null {
  if (i.paidByPayments) return null;
  const dateKey = paidKeyOf(i);
  if (!dateKey) return null;
  const due = num(i.amount);
  const amount =
    i.paidAmount === null || i.paidAmount === undefined
      ? due
      : num(i.paidAmount);
  return {
    id: i.id,
    dateKey,
    amount,
    accountId: i.paidAccountId ?? creditAccountId,
    markedAt: i.paidAt,
    breakdown: amount === due ? installmentBreakdown(i) : null,
  };
}

/**
 * El filtro de la base para traer solo las cuotas pagadas con «Pagar» de unas cuentas y unas fechas. Deja dos días de
 * margen en las que no tienen fecha de pago (cuenta el día en Colombia en que se marcaron): el día exacto lo revisa
 * `paidWithPagar`.
 */
export function paidWithPagarWhere(
  userId: string,
  q: { accountIds?: string[]; from?: string; to?: string },
): Prisma.CreditInstallmentWhereInput {
  const and: Prisma.CreditInstallmentWhereInput[] = [];
  if (q.accountIds)
    and.push({
      OR: [
        { paidAccountId: { in: q.accountIds } },
        { paidAccountId: null, credit: { accountId: { in: q.accountIds } } },
      ],
    });
  if (q.from || q.to) {
    const from = q.from ? parseDateKey(q.from) : null;
    const to = q.to ? parseDateKey(q.to) : null;
    const days = {
      ...(from ? { gte: from } : {}),
      ...(to ? { lte: to } : {}),
    };
    and.push({
      OR: [
        { paidDate: days },
        {
          paidDate: null,
          paidAt: {
            ...(from ? { gte: addDaysToDate(from, -2) } : {}),
            ...(to ? { lt: addDaysToDate(to, 2) } : {}),
          },
        },
        { paidDate: null, paidAt: null, dueDate: days },
      ],
    });
  }
  return {
    ...PAID_WITH_PAGAR,
    credit: { userId },
    ...(and.length ? { AND: and } : {}),
  };
}

/** Solo los pagos activos mueven plata. */
export const ACTIVE_PAYMENT = {
  status: CreditPaymentStatus.ACTIVE,
} satisfies Prisma.CreditPaymentWhereInput;

/** Un pago de «Registrar pago» como movimiento: una sola salida, con su reparto. */
export function paymentOutflow(p: {
  id: string;
  date: Date;
  amount: Num;
  accountId: string;
  kind: CreditPaymentKind;
  extraAmount: Num;
  note: string | null;
  createdAt: Date;
  allocations: Parameters<typeof paymentTotals>[0];
}): Omit<MovementPayment, 'creditId' | 'creditName'> {
  const t = paymentTotals(p.allocations);
  return {
    id: p.id,
    dateKey: toDateKey(p.date),
    amount: num(p.amount),
    accountId: p.accountId,
    kind: p.kind,
    extraAmount: num(p.extraAmount),
    note: p.note,
    createdAt: p.createdAt.toISOString(),
    breakdown: {
      principal: roundMoney(t.principal + t.extraPrincipal),
      interest: t.interest,
      charges: t.charges,
      other: t.other,
      waived: t.waived,
    },
  };
}
