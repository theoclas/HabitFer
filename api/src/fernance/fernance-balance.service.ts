import { BadRequestException, Injectable } from '@nestjs/common';
import {
  CreditPaymentStatus,
  CreditStatus,
  FinanceTxType,
  InstallmentStatus,
  type FinanceAccountType,
} from '@prisma/client';
import { localTodayKey, parseDateKey, toDateKey } from '../common/date.utils';
import { PrismaService } from '../prisma/prisma.service';
import { addDaysKey, daysBetween } from './engine';
import {
  balanceWindow,
  buildBalance,
  MAX_BALANCE_DAYS,
  type BalanceDebtPayment,
  type BalancePendingInstallment,
  type BalanceRecurring,
  type DebtParts,
} from './fernance-balance.utils';
import { paymentTotals } from './fernance-credit-payments.utils';
import { FernanceFxService } from './fernance-fx.service';
import { FernanceLedgerService } from './fernance-ledger.service';
import { ruleOf } from './fernance-recurring.service';
import {
  decimalToNumber,
  paidKeyOf,
  parseRange,
  roundMoney,
} from './fernance.utils';

type Money = { toString(): string } | null;
const num = (v: Money) => (v === null ? 0 : decimalToNumber(v));

/** Las partes de una cuota según la tabla del crédito (null si el crédito no tiene tasa). */
function installmentParts(i: {
  principalPart: Money;
  interestPart: Money;
  lateInterestPart: Money;
  insurancePart: Money;
  feesPart: Money;
}): DebtParts | null {
  if (i.principalPart === null || i.interestPart === null) return null;
  return {
    capital: num(i.principalPart),
    costs: roundMoney(
      num(i.interestPart) +
        num(i.lateInterestPart) +
        num(i.insurancePart) +
        num(i.feesPart),
    ),
  };
}

/**
 * El balance: lo que entra y lo que sale, cuándo y de qué, con lo que se espera hasta el final del periodo. Solo lee:
 * nada de aquí mueve plata ni cambia un dato. El cálculo está en `buildBalance` (con decimales exactos).
 */
@Injectable()
export class FernanceBalanceService {
  constructor(
    private prisma: PrismaService,
    private ledger: FernanceLedgerService,
    private fx: FernanceFxService,
  ) {}

  async view(
    userId: string,
    q: {
      accountId?: string;
      book?: FinanceAccountType;
      from?: string;
      to?: string;
    },
  ) {
    const today = localTodayKey();
    const range = parseRange(q.from, q.to, today);
    if (daysBetween(range.from, range.to) + 1 > MAX_BALANCE_DAYS)
      throw new BadRequestException(
        'El balance llega hasta un año: escoge un periodo más corto.',
      );
    if (range.from > today)
      throw new BadRequestException(
        'Ese periodo todavía no empieza: lo que viene está en Planear.',
      );
    // Una cuenta (aunque esté archivada: se pidió esa), las activas de un libro o todas las activas.
    const scope = await this.ledger.scope(
      userId,
      q.accountId ?? null,
      q.accountId ? null : (q.book ?? null),
    );
    const ids = [...scope.ids];
    const view = this.ledger.scopeCurrency(scope);
    const window = balanceWindow(range, today);
    const from = parseDateKey(window.from);
    const to = parseDateKey(window.to);

    const [
      txRows,
      paymentRows,
      credits,
      categories,
      recurrings,
      opening,
      converter,
    ] = await Promise.all([
      ids.length
        ? this.prisma.financeTransaction.findMany({
            where: {
              userId,
              date: { gte: from, lte: to },
              OR: [{ accountId: { in: ids } }, { toAccountId: { in: ids } }],
            },
            include: { recurringOccurrence: { select: { recurringId: true } } },
          })
        : [],
      ids.length
        ? this.prisma.creditPayment.findMany({
            where: {
              userId,
              status: CreditPaymentStatus.ACTIVE,
              accountId: { in: ids },
              date: { gte: from, lte: to },
            },
            include: { allocations: true, credit: { select: { name: true } } },
          })
        : [],
      this.prisma.credit.findMany({
        where: { userId },
        select: {
          id: true,
          name: true,
          accountId: true,
          status: true,
          // Las reemplazadas (SKIPPED) no cuentan.
          installments: {
            where: {
              status: {
                in: [InstallmentStatus.PAID, InstallmentStatus.PENDING],
              },
            },
            select: {
              id: true,
              dueDate: true,
              amount: true,
              status: true,
              paidDate: true,
              paidAt: true,
              paidAmount: true,
              paidAccountId: true,
              paidByPayments: true,
              coveredAmount: true,
              principalPart: true,
              interestPart: true,
              lateInterestPart: true,
              insurancePart: true,
              feesPart: true,
            },
          },
        },
      }),
      this.prisma.financeCategory.findMany({
        where: { userId },
        select: {
          id: true,
          name: true,
          icon: true,
          parentId: true,
          systemKey: true,
        },
      }),
      this.prisma.financeRecurring.findMany({
        where: {
          userId,
          type: {
            in: [
              FinanceTxType.INCOME,
              FinanceTxType.EXPENSE,
              FinanceTxType.TRANSFER,
            ],
          },
        },
        include: {
          account: { select: { archivedAt: true } },
          occurrences: {
            select: { dueDate: true },
            orderBy: { dueDate: 'desc' },
            take: 120,
          },
        },
      }),
      ids.length
        ? this.ledger.balances(userId, addDaysKey(range.from, -1), ids)
        : Promise.resolve(new Map<string, number>()),
      view.mixed ? this.fx.converter(userId) : Promise.resolve(null),
    ]);

    const debtPayments: BalanceDebtPayment[] = paymentRows.map((p) => {
      const t = paymentTotals(p.allocations);
      return {
        id: p.id,
        kind: 'payment',
        creditId: p.creditId,
        creditName: p.credit.name,
        dateKey: toDateKey(p.date),
        amount: decimalToNumber(p.amount),
        accountId: p.accountId,
        parts: {
          capital: roundMoney(t.principal + t.extraPrincipal),
          costs: roundMoney(t.interest + t.charges + t.other),
        },
        createdAt: p.createdAt.toISOString(),
      };
    });
    const pendingInstallments: BalancePendingInstallment[] = [];
    for (const c of credits)
      for (const i of c.installments) {
        if (i.status === InstallmentStatus.PENDING) {
          if (c.status === CreditStatus.CANCELLED) continue;
          pendingInstallments.push({
            id: i.id,
            creditId: c.id,
            creditName: c.name,
            dueKey: toDateKey(i.dueDate),
            amount: decimalToNumber(i.amount),
            covered: decimalToNumber(i.coveredAmount),
            accountId: c.accountId,
            parts: installmentParts(i),
          });
          continue;
        }
        // Pagada con «Pagar» (las de «Registrar pago» cuentan por el pago, una vez).
        if (i.paidByPayments) continue;
        const key = paidKeyOf(i);
        if (!key || key < window.from || key > window.to) continue;
        const amount =
          i.paidAmount === null ? decimalToNumber(i.amount) : num(i.paidAmount);
        // Las partes de la tabla solo sirven si se pagó el valor de la cuota.
        const parts =
          i.paidAmount === null || amount === decimalToNumber(i.amount)
            ? installmentParts(i)
            : null;
        debtPayments.push({
          id: i.id,
          kind: 'installment',
          creditId: c.id,
          creditName: c.name,
          dateKey: key,
          amount,
          accountId: i.paidAccountId ?? c.accountId,
          parts,
          createdAt: null,
        });
      }

    const fixed: BalanceRecurring[] = recurrings.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type as BalanceRecurring['type'],
      accountId: r.accountId,
      toAccountId: r.toAccountId,
      amount: decimalToNumber(r.amount),
      categoryId: r.categoryId,
      estimated: r.estimated,
      paused: r.archivedAt !== null || r.account.archivedAt !== null,
      rule: ruleOf(r),
      done: new Set(r.occurrences.map((o) => toDateKey(o.dueDate))),
    }));

    const balance = buildBalance({
      range,
      today,
      scope: scope.ids,
      currency: view.currency,
      mixed: view.mixed,
      accounts: new Map(
        scope.accounts.map((a) => [
          a.id,
          { id: a.id, name: a.name, currency: a.currency },
        ]),
      ),
      categories: new Map(categories.map((c) => [c.id, c])),
      opening,
      toView: converter ? converter.toBase : (amount: number) => amount,
      balanceToView: converter
        ? converter.latestToBase
        : (amount: number) => amount,
      transactions: txRows.map((t) => ({
        id: t.id,
        type: t.type,
        dateKey: toDateKey(t.date),
        amount: decimalToNumber(t.amount),
        accountId: t.accountId,
        toAccountId: t.toAccountId,
        toAmount: t.toAmount === null ? null : decimalToNumber(t.toAmount),
        categoryId: t.categoryId,
        merchant: t.merchant,
        note: t.note,
        recurringId: t.recurringOccurrence?.recurringId ?? null,
        createdAt: t.createdAt.toISOString(),
      })),
      debtPayments,
      pendingInstallments,
      recurrings: fixed,
    });

    return {
      ...balance,
      accountId: scope.account?.id ?? null,
      book: scope.account ? null : (q.book ?? null),
      /** Monedas sin tasa de cambio: lo suyo no se sumó. */
      missingRates: converter ? [...converter.missing] : [],
    };
  }
}
