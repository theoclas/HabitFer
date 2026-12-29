import { ConflictException, Injectable } from '@nestjs/common';
import {
  FinanceAccountKind,
  FinanceTxType,
  type FinanceAccount,
  type FinanceTransaction,
} from '@prisma/client';
import { parseDateKey, toDateKey } from '../common/date.utils';
import { PrismaService } from '../prisma/prisma.service';
import { addDaysKey, fmtMoney, longDateEs } from './engine';
import {
  ACTIVE_PAYMENT,
  PAID_INSTALLMENT_SELECT,
  paidWithPagar,
  paidWithPagarWhere,
} from './fernance-credit-outflows';
import { occurrenceFor, ruleOf } from './fernance-recurrence.utils';
import { daysBetween, decimalToNumber } from './fernance.utils';

/** Un pago al banco puede salir unos días antes o después de cuando se anotó. */
export const LOOKALIKE_DAYS = 5;

export type Lookalike = {
  kind: 'payment' | 'installment' | 'card';
  id: string;
  /** El crédito (si es de un crédito). */
  creditId: string | null;
  title: string;
  date: string;
  amount: number;
  accountName: string;
};

export type ResponsibilityMatch = {
  recurringId: string;
  name: string;
  amount: number;
  /** La vez que le toca (la llave) y el día en que cae. */
  dueDate: string;
  date: string;
};

const sameMoney = (a: number, b: number) => Math.abs(a - b) < 0.005;

/**
 * Lo que parece repetido. Nada se cambia ni se borra solo: se avisa y la persona decide.
 * - Un gasto (o un pago a una tarjeta) del mismo valor y casi el mismo día que un pago ya registrado de un crédito o de
 *   una tarjeta: probablemente es la misma plata anotada dos veces.
 * - Un gasto con la categoría de una responsabilidad que falta por pagar: probablemente es ese pago.
 */
@Injectable()
export class FernanceLookalikesService {
  constructor(private prisma: PrismaService) {}

  /** Los pagos ya registrados que se parecen a lo que se va a anotar. */
  async payments(
    userId: string,
    tx: {
      type: FinanceTxType;
      account: FinanceAccount;
      toAccount: FinanceAccount | null;
      amount: number;
      dateKey: string;
    },
  ): Promise<Lookalike[]> {
    const toCard =
      tx.type === FinanceTxType.TRANSFER &&
      tx.toAccount?.kind === FinanceAccountKind.CREDIT_CARD;
    if (tx.type !== FinanceTxType.EXPENSE && !toCard) return [];
    const accounts = await this.prisma.financeAccount.findMany({
      where: { userId, currency: tx.account.currency },
      select: { id: true, name: true, kind: true },
    });
    const nameOf = new Map(accounts.map((a) => [a.id, a.name]));
    // Una compra con tarjeta no es el pago que salió de otra cuenta: ahí solo se compara con la misma tarjeta.
    const ids =
      tx.account.kind === FinanceAccountKind.CREDIT_CARD
        ? [tx.account.id]
        : accounts
            .filter((a) => a.kind !== FinanceAccountKind.CREDIT_CARD)
            .map((a) => a.id);
    const from = addDaysKey(tx.dateKey, -LOOKALIKE_DAYS);
    const to = addDaysKey(tx.dateKey, LOOKALIKE_DAYS);
    const date = { gte: parseDateKey(from), lte: parseDateKey(to) };
    const [payments, installments, cards] = await Promise.all([
      toCard
        ? []
        : this.prisma.creditPayment.findMany({
            where: {
              userId,
              ...ACTIVE_PAYMENT,
              accountId: { in: ids },
              // Lo que salió de la cuenta, que puede ir en otra moneda que el crédito.
              OR: [
                { accountAmount: null, amount: tx.amount },
                { accountAmount: tx.amount },
              ],
              date,
            },
            include: { credit: { select: { name: true } } },
          }),
      toCard
        ? []
        : this.prisma.creditInstallment.findMany({
            where: paidWithPagarWhere(userId, { accountIds: ids, from, to }),
            select: {
              ...PAID_INSTALLMENT_SELECT,
              creditId: true,
              credit: { select: { name: true, accountId: true } },
            },
          }),
      this.prisma.financeTransaction.findMany({
        where: {
          userId,
          type: FinanceTxType.TRANSFER,
          accountId: { in: ids },
          amount: tx.amount,
          date,
          toAccount: { kind: FinanceAccountKind.CREDIT_CARD },
          ...(toCard ? { toAccountId: tx.toAccount?.id } : {}),
        },
        include: { toAccount: { select: { name: true } } },
      }),
    ]);
    const found: Lookalike[] = [
      ...payments.map((p) => ({
        kind: 'payment' as const,
        id: p.id,
        creditId: p.creditId,
        title: `el pago de «${p.credit.name}»`,
        date: toDateKey(p.date),
        amount: decimalToNumber(p.accountAmount ?? p.amount),
        accountName: nameOf.get(p.accountId) ?? 'Cuenta',
      })),
      ...installments.flatMap((i) => {
        const p = paidWithPagar(i, i.credit.accountId);
        if (
          !p ||
          p.dateKey < from ||
          p.dateKey > to ||
          !sameMoney(p.amount, tx.amount)
        )
          return [];
        return [
          {
            kind: 'installment' as const,
            id: p.id,
            creditId: i.creditId,
            title: `la cuota de «${i.credit.name}»`,
            date: p.dateKey,
            amount: p.amount,
            accountName: nameOf.get(p.accountId) ?? 'Cuenta',
          },
        ];
      }),
      ...cards.map((t) => ({
        kind: 'card' as const,
        id: t.id,
        creditId: null,
        title: `el pago de la tarjeta «${t.toAccount?.name ?? 'Tarjeta'}»`,
        date: toDateKey(t.date),
        amount: decimalToNumber(t.amount),
        accountName: nameOf.get(t.accountId) ?? 'Cuenta',
      })),
    ];
    const far = (d: string) => Math.abs(daysBetween(d, tx.dateKey));
    return found.sort((a, b) => far(a.date) - far(b.date));
  }

  /** Frena con un 409 lo que parece repetido, para que la persona confirme si es otra cosa. */
  async assertNotRepeated(
    userId: string,
    tx: Parameters<FernanceLookalikesService['payments']>[1],
  ) {
    const matches = await this.payments(userId, tx);
    if (!matches.length) return;
    const m = matches[0];
    throw new ConflictException({
      statusCode: 409,
      code: 'LOOKS_REPEATED',
      message: `Ya registraste ${m.title} por ${fmtMoney(m.amount, tx.account.currency)} el ${longDateEs(m.date)}, desde ${m.accountName}. Si es la misma plata, no la anotes otra vez: se restaría dos veces.`,
      matches,
    });
  }

  /** La responsabilidad que este gasto puede estar pagando (null si ninguna). */
  async responsibility(
    userId: string,
    row: Pick<
      FinanceTransaction,
      'type' | 'categoryId' | 'accountId' | 'date' | 'amount'
    >,
  ): Promise<ResponsibilityMatch | null> {
    if (row.type !== FinanceTxType.EXPENSE || !row.categoryId) return null;
    const [account, fixed] = await Promise.all([
      this.prisma.financeAccount.findFirst({
        where: { id: row.accountId, userId },
        select: { currency: true },
      }),
      this.prisma.financeRecurring.findMany({
        where: {
          userId,
          type: FinanceTxType.EXPENSE,
          categoryId: row.categoryId,
          archivedAt: null,
        },
        include: {
          account: { select: { currency: true, archivedAt: true } },
          occurrences: {
            select: { dueDate: true },
            orderBy: { dueDate: 'desc' },
            take: 120,
          },
        },
      }),
    ]);
    const paid = decimalToNumber(row.amount);
    const matches = fixed.flatMap((r) => {
      if (r.account.archivedAt || r.account.currency !== account?.currency)
        return [];
      const o = occurrenceFor(
        ruleOf(r),
        new Set(r.occurrences.map((x) => toDateKey(x.dueDate))),
        toDateKey(row.date),
      );
      return o
        ? [
            {
              recurringId: r.id,
              name: r.name,
              amount: decimalToNumber(r.amount),
              dueDate: o.dueDate,
              date: o.date,
            },
          ]
        : [];
    });
    // Si varias comparten la categoría, la del valor más parecido.
    matches.sort(
      (a, b) =>
        Math.abs(a.amount - paid) - Math.abs(b.amount - paid) ||
        a.name.localeCompare(b.name, 'es'),
    );
    return matches[0] ?? null;
  }
}
