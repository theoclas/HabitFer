import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { parseDateKey, toDateKey } from '../common/date.utils';
import type { PrismaService } from '../prisma/prisma.service';
import {
  checkFxRate,
  creditExchange,
  dec,
  fmtMoney,
  pickRate,
  realizedFx,
  type CreditExchange,
  type DateKey,
  type FxRateRow,
  type PickedRate,
} from './engine';
import { runEngine } from './fernance-credit-finance.utils';
import { decimalToNumber, roundMoney } from './fernance.utils';

/**
 * La moneda de cada crédito y el cambio de sus pagos. Un crédito tiene su propia moneda, que puede no ser la de la
 * cuenta de donde se paga; los de antes de los créditos en dólares (`currencySet` en false) están en la de su cuenta.
 */

type Db = Prisma.TransactionClient | PrismaService;
type Num = { toString(): string } | number | null | undefined;

/** Lo que hay que leer de un crédito para saber su moneda y medir la diferencia en cambio de sus pagos. */
export const CREDIT_FX_SELECT = {
  currency: true,
  currencySet: true,
  fxBaseRate: true,
} satisfies Prisma.CreditSelect;

export type CreditFxRow = {
  currency?: string | null;
  currencySet?: boolean | null;
  fxBaseRate?: Num;
};

/** La moneda de un crédito: la suya o, en los de antes, la de su cuenta. Es la única regla. */
export function creditCurrencyOf(
  credit: CreditFxRow & { account?: { currency?: string | null } | null },
): string {
  const own = credit.currency ?? 'COP';
  return credit.currencySet ? own : (credit.account?.currency ?? own);
}

/** Las tasas de cambio de una persona, de la más vieja a la más nueva. */
export async function fxRateRows(db: Db, userId: string): Promise<FxRateRow[]> {
  const rows = await db.financeFxRate.findMany({
    where: { userId },
    orderBy: [{ date: 'asc' }],
    select: {
      currency: true,
      date: true,
      rate: true,
      source: true,
      updatedAt: true,
    },
  });
  return rows.map((r) => ({
    currency: r.currency,
    date: toDateKey(r.date),
    rate: r.rate.toString(),
    source: r.source,
    updatedAt: r.updatedAt?.getTime(),
  }));
}

/** La tasa de referencia que regía un día (null = no hay ninguna de esa moneda: no se inventa). */
export async function referenceRateOn(
  db: Db,
  userId: string,
  currency: string,
  on: DateKey,
): Promise<PickedRate | null> {
  if (currency === 'COP') return null;
  return pickRate(await fxRateRows(db, userId), currency, 'REFERENCE', on);
}

/** Los datos de moneda de un crédito nuevo: la suya (por defecto la de su cuenta) y la tasa con que se anota. */
export async function newCreditCurrency(
  db: Db,
  userId: string,
  accountCurrency: string,
  dto: { currency?: string; fxBaseRate?: number | null; fxBaseDate?: string },
  /** El día del que viene la deuda: el desembolso o la fecha del saldo. */
  debtDate: DateKey,
) {
  const currency = dto.currency ?? accountCurrency;
  return {
    currency,
    currencySet: true,
    ...(await fxBaseData(db, userId, currency, dto, debtDate)),
  };
}

/** La tasa con que se anotó la deuda: la que se escribe o, si no se dice, la de referencia que regía ese día. */
export async function fxBaseData(
  db: Db,
  userId: string,
  currency: string,
  dto: { fxBaseRate?: number | null; fxBaseDate?: string },
  debtDate: DateKey,
) {
  if (currency === 'COP') {
    if (dto.fxBaseRate || dto.fxBaseDate)
      throw new BadRequestException(
        'Este crédito está en pesos: no lleva tasa de cambio.',
      );
    return { fxBaseRate: null, fxBaseDate: null };
  }
  const date = dto.fxBaseDate ?? debtDate;
  if (dto.fxBaseRate) {
    const rate = dec(dto.fxBaseRate);
    runEngine(() => checkFxRate(rate, 'fxBaseRate'));
    return { fxBaseRate: rate.toFixed(4), fxBaseDate: parseDateKey(date) };
  }
  const pick = await referenceRateOn(db, userId, currency, date);
  return {
    fxBaseRate: pick ? dec(pick.rate).toFixed(4) : null,
    fxBaseDate: pick ? parseDateKey(pick.date) : null,
  };
}

/** Si la tasa de un pago se aleja más de esto de la de referencia, se avisa (puede haber un cero de más). */
const FAR_RATE = 0.2;

export type PaymentExchange = CreditExchange & {
  creditCurrency: string;
  accountCurrency: string;
  /** La tasa de referencia de ese día (null = no hay). */
  reference: PickedRate | null;
  /** Aviso si la tasa real se aleja mucho de la de referencia. */
  warning: string | null;
};

/** El cambio de un pago: cuánto sale de la cuenta, con qué tasa y de qué día. No guarda nada. */
export async function paymentExchange(
  db: Db,
  userId: string,
  p: {
    creditCurrency: string;
    accountCurrency: string;
    amount: number | string;
    accountAmount?: number | string | null;
    fxRate?: number | string | null;
    date: DateKey;
  },
): Promise<PaymentExchange> {
  const { creditCurrency, accountCurrency } = p;
  const foreign = creditCurrency !== 'COP' ? creditCurrency : accountCurrency;
  const reference = await referenceRateOn(db, userId, foreign, p.date);
  const exchange = runEngine(() =>
    creditExchange({
      creditCurrency,
      accountCurrency,
      amount: p.amount,
      accountAmount: p.accountAmount,
      rate: p.fxRate,
      reference,
      date: p.date,
    }),
  );
  const far =
    exchange.real &&
    reference !== null &&
    exchange.rate !== null &&
    dec(exchange.rate).div(reference.rate).minus(1).abs().gt(FAR_RATE);
  return {
    ...exchange,
    creditCurrency,
    accountCurrency,
    reference,
    warning: far
      ? `La tasa de este pago (${fmtMoney(exchange.rate!, 'COP')}) está lejos de la de referencia (${fmtMoney(reference.rate, 'COP')} del ${reference.date}). Revisa lo que salió de la cuenta.`
      : null,
  };
}

/** Al guardar no se supone nada: si las monedas son distintas, hay que decir lo que salió o la tasa. */
export function assertExchange(e: PaymentExchange) {
  if (!e.suggested) return;
  throw new BadRequestException({
    statusCode: 400,
    error: 'Bad Request',
    code: 'EXCHANGE_NEEDED',
    field: 'accountAmount',
    message: `El crédito está en ${e.creditCurrency} y la cuenta en ${e.accountCurrency}: escribe cuánto salió de la cuenta${e.creditCurrency === 'COP' || e.accountCurrency === 'COP' ? ' o la tasa de cambio' : ''}.`,
  });
}

/** Un valor en pesos de al menos $ 1 (los centavos sueltos solo existen en otras monedas). */
export function assertMinimum(amount: number, currency: string) {
  if (currency === 'COP' && amount < 1)
    throw new BadRequestException('El pago debe ser de al menos $ 1.');
}

export type OutflowFx = {
  /** Lo que se pagó, en la moneda del crédito. */
  creditAmount: number;
  creditCurrency: string;
  /** Pesos por unidad de la moneda que no es pesos, y de qué día (null = falta la tasa). */
  rate: number | null;
  rateDate: DateKey | null;
  /** Lo que se abonó a capital, en la moneda del crédito (null = no se sabe). */
  principal: number | null;
  /** La tasa es la del cambio que se hizo; false = la de referencia de ese día (estimada). */
  real: boolean;
  /** Los pesos del pago (null = falta la tasa). */
  base: number | null;
  /**
   * De lo que se fue a capital, los pesos que se deben solo a que la tasa cambió desde que se anotó la deuda (positivo =
   * costó más). Ya están dentro de lo que salió: es para verlos aparte. null = no se sabe.
   */
  diff: number | null;
};

/** El cambio de un pago ya hecho, con la tasa que quedó guardada. null = todo en pesos (o un crédito de antes). */
export function outflowFx(
  p: {
    amount: number;
    accountAmount: number | null;
    rate: number | null;
    rateDate: Date | null | undefined;
    /** Lo que se abonó a capital, en la moneda del crédito (null = no se sabe). */
    principal: number | null;
  },
  credit: CreditFxRow | null | undefined,
  accountCurrency: string | null | undefined,
): OutflowFx | null {
  if (!credit?.currencySet && p.accountAmount === null) return null;
  const creditCurrency = credit?.currency ?? 'COP';
  if (creditCurrency === 'COP' && p.accountAmount === null) return null;
  const inPesos =
    p.accountAmount !== null && (accountCurrency ?? 'COP') === 'COP';
  const base =
    creditCurrency === 'COP'
      ? p.amount
      : inPesos
        ? p.accountAmount
        : p.rate === null
          ? null
          : roundMoney(dec(p.amount).times(p.rate).toNumber());
  const start = rateNumber(credit?.fxBaseRate);
  const diff =
    creditCurrency === 'COP' || start === null || p.principal === null
      ? null
      : realizedFx(
          {
            amount: p.amount,
            principal: p.principal,
            base: inPesos ? p.accountAmount : null,
            rate: p.rate,
          },
          start,
        );
  return {
    creditAmount: p.amount,
    creditCurrency,
    principal: p.principal,
    rate: p.rate,
    rateDate: p.rateDate ? toDateKey(p.rateDate) : null,
    real: p.accountAmount !== null && (creditCurrency === 'COP' || inPesos),
    base,
    diff: diff === null ? null : diff.toNumber(),
  };
}

const rateNumber = (v: Num) =>
  v === null || v === undefined ? null : decimalToNumber(v);
