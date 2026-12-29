import { BadRequestException, Injectable } from '@nestjs/common';
import {
  CreditStatus,
  FinanceAccountKind,
  FinanceTxType,
  type FinanceAccount,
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
import {
  CREDIT_FX_SELECT,
  creditCurrencyOf,
} from './fernance-credit-currency.utils';
import {
  ACTIVE_PAYMENT,
  breakdownCost,
  installmentBreakdown,
  PAID_INSTALLMENT_SELECT,
  paidWithPagar,
  paymentOutflow,
} from './fernance-credit-outflows';
import { isExtraMovement, isExtraRecurring } from './fernance-income.utils';
import type { MovementBreakdown } from './fernance-movements.utils';
import { FernanceFxService } from './fernance-fx.service';
import { FernanceLedgerService } from './fernance-ledger.service';
import { isCardAccount } from './fernance-planning.service';
import { ruleOf } from './fernance-recurring.service';
import { decimalToNumber, parseRange, roundMoney } from './fernance.utils';

/** El reparto como lo mira el Balance: lo que bajó la deuda y lo que costó. */
const debtParts = (b: MovementBreakdown | null): DebtParts | null =>
  b && { capital: b.principal, costs: breakdownCost(b) };

/** De qué es una cuenta para el flujo de caja: una tarjeta, ahorro o inversión aparte, o plata que usas. */
const accountKind = (a: FinanceAccount) =>
  isCardAccount(a)
    ? ('CARD' as const)
    : a.kind === FinanceAccountKind.INVESTMENT
      ? ('SAVINGS' as const)
      : ('CASH' as const);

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
    /** El flujo de caja en pesos: solo las cuentas de plata (sin tarjetas ni inversiones), como en Planear. */
    cashflow = false,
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
    if (cashflow)
      scope.ids = new Set(
        scope.accounts
          .filter((a) => scope.ids.has(a.id) && accountKind(a) === 'CASH')
          .map((a) => a.id),
      );
    const ids = [...scope.ids];
    const view = cashflow
      ? {
          currency: 'COP',
          mixed: scope.accounts.some(
            (a) => scope.ids.has(a.id) && a.currency !== 'COP',
          ),
        }
      : this.ledger.scopeCurrency(scope);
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
              ...ACTIVE_PAYMENT,
              accountId: { in: ids },
              date: { gte: from, lte: to },
            },
            include: {
              allocations: true,
              credit: {
                select: { name: true, ownership: true, ...CREDIT_FX_SELECT },
              },
            },
          })
        : [],
      this.prisma.credit.findMany({
        where: { userId },
        select: {
          id: true,
          name: true,
          accountId: true,
          ownership: true,
          ...CREDIT_FX_SELECT,
          status: true,
          // Las reemplazadas (SKIPPED) no cuentan.
          installments: {
            where: {
              status: {
                in: [InstallmentStatus.PAID, InstallmentStatus.PENDING],
              },
            },
            select: {
              ...PAID_INSTALLMENT_SELECT,
              coveredAmount: true,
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
      this.fx.converter(userId),
    ]);
    const currencies = new Map(scope.accounts.map((a) => [a.id, a.currency]));
    const currencyOf = (id: string) => currencies.get(id);

    const debtPayments: BalanceDebtPayment[] = paymentRows.map((row) => {
      const p = paymentOutflow(row, { credit: row.credit, currencyOf });
      return {
        id: p.id,
        kind: 'payment',
        creditId: row.creditId,
        creditName: row.credit.name,
        dateKey: p.dateKey,
        amount: p.amount,
        accountId: p.accountId,
        parts: debtParts(p.breakdown),
        base: p.fx?.base ?? null,
        fxDiff: p.fx?.diff ?? null,
        extra: p.extraAmount,
        helping: row.credit.ownership === 'THIRD_PARTY',
        createdAt: p.createdAt,
      };
    });
    const pendingInstallments: BalancePendingInstallment[] = [];
    for (const c of credits) {
      const accountCurrency = currencyOf(c.accountId) ?? 'COP';
      const currency = creditCurrencyOf({
        ...c,
        account: { currency: accountCurrency },
      });
      for (const i of c.installments) {
        if (i.status === InstallmentStatus.PENDING) {
          if (c.status === CreditStatus.CANCELLED) continue;
          const dueKey = toDateKey(i.dueDate);
          if (dueKey > range.to || !scope.ids.has(c.accountId)) continue;
          const pending = {
            id: i.id,
            creditId: c.id,
            creditName: c.name,
            dueKey,
            amount: decimalToNumber(i.amount),
            covered: decimalToNumber(i.coveredAmount),
            accountId: c.accountId,
            parts: debtParts(installmentBreakdown(i)),
          };
          if (currency === accountCurrency) {
            pendingInstallments.push(pending);
            continue;
          }
          // La cuota va en la moneda del crédito y sale de la cuenta en la suya: estimado con la tasa de referencia.
          const on = dueKey < today ? today : dueKey;
          const inAccount = (v: number) =>
            converter.cross(v, currency, accountCurrency, on);
          const amount = inAccount(pending.amount);
          const covered = inAccount(pending.covered);
          if (amount === null || covered === null) continue; // sin tasa no se suma: queda en `missingRates`
          const costs = pending.parts && inAccount(pending.parts.costs);
          pendingInstallments.push({
            ...pending,
            amount,
            covered,
            parts:
              costs === null
                ? null
                : { costs, capital: roundMoney(amount - costs) },
          });
          continue;
        }
        // Pagada con «Pagar» (las de «Registrar pago» cuentan por el pago, una vez).
        const paid = paidWithPagar(i, c.accountId, { credit: c, currencyOf });
        if (!paid || paid.dateKey < window.from || paid.dateKey > window.to)
          continue;
        debtPayments.push({
          id: i.id,
          kind: 'installment',
          creditId: c.id,
          creditName: c.name,
          dateKey: paid.dateKey,
          amount: paid.amount,
          accountId: paid.accountId,
          parts: debtParts(paid.breakdown),
          base: paid.fx?.base ?? null,
          fxDiff: paid.fx?.diff ?? null,
          helping: c.ownership === 'THIRD_PARTY',
          createdAt: null,
        });
      }
    }

    const categoryById = new Map(categories.map((c) => [c.id, c]));
    const fixed: BalanceRecurring[] = recurrings.map((r) => ({
      id: r.id,
      name: r.name,
      type: r.type as BalanceRecurring['type'],
      accountId: r.accountId,
      toAccountId: r.toAccountId,
      amount: decimalToNumber(r.amount),
      categoryId: r.categoryId,
      estimated: r.estimated,
      extraordinary: isExtraRecurring({
        ...r,
        category: r.categoryId ? categoryById.get(r.categoryId) : null,
      }),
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
          {
            id: a.id,
            name: a.name,
            currency: a.currency,
            kind: accountKind(a),
          },
        ]),
      ),
      categories: categoryById,
      opening,
      toView: view.mixed ? converter.toBase : (amount: number) => amount,
      balanceToView: view.mixed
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
        extraordinary: isExtraMovement(
          t,
          t.categoryId ? categoryById.get(t.categoryId) : null,
        ),
        createdAt: t.createdAt.toISOString(),
      })),
      debtPayments,
      pendingInstallments,
      recurrings: fixed,
      cashflow,
    });

    return {
      ...balance,
      accountId: scope.account?.id ?? null,
      book: scope.account ? null : (q.book ?? null),
      /** Monedas sin tasa de cambio: lo suyo no se sumó. */
      missingRates: [...converter.missing],
    };
  }
}
