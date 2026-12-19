import { Injectable } from '@nestjs/common';
import {
  CreditMode,
  CreditPaymentStatus,
  InstallmentStatus,
  type FinanceAccountType,
} from '@prisma/client';
import { localTodayKey, parseDateKey, toDateKey } from '../common/date.utils';
import { PrismaService } from '../prisma/prisma.service';
import { decimalToNumber, paidKeyOf, parseRange } from './fernance.utils';
import { paymentTotals } from './fernance-credit-payments.utils';
import { FernanceFxService } from './fernance-fx.service';
import { FernanceLedgerService } from './fernance-ledger.service';
import { buildSummary } from './fernance-summary.utils';
import { toMovementTx } from './fernance-transactions.service';

@Injectable()
export class FernanceSummaryService {
  constructor(
    private prisma: PrismaService,
    private ledger: FernanceLedgerService,
    private fx: FernanceFxService,
  ) {}

  async getSummary(
    userId: string,
    accountId?: string,
    from?: string,
    to?: string,
    book?: FinanceAccountType,
  ) {
    const todayKey = localTodayKey();
    const range = parseRange(from, to, todayKey);
    // Una cuenta (aunque esté en la papelera: se pidió esa), las activas de un libro o todas las activas.
    const scope = await this.ledger.scope(
      userId,
      accountId,
      accountId ? null : book,
    );
    const ids = [...scope.ids];
    // Si lo que se mira mezcla monedas, todo se suma en pesos.
    const view = this.ledger.scopeCurrency(scope);

    const [txRows, credits, lookups, balances, converter] = await Promise.all([
      ids.length
        ? this.prisma.financeTransaction.findMany({
            where: {
              userId,
              date: {
                gte: parseDateKey(range.from),
                lte: parseDateKey(range.to),
              },
              OR: [{ accountId: { in: ids } }, { toAccountId: { in: ids } }],
            },
          })
        : [],
      this.prisma.credit.findMany({
        where: { userId },
        include: {
          // Las reemplazadas (SKIPPED) no cuentan en el resumen: no se leen.
          installments: {
            where: { status: { not: InstallmentStatus.SKIPPED } },
          },
          payments: {
            where: { status: CreditPaymentStatus.ACTIVE },
            include: { allocations: true },
          },
        },
      }),
      this.ledger.lookups(userId, scope.accounts),
      this.ledger.balances(userId, todayKey, ids),
      view.mixed ? this.fx.converter(userId) : Promise.resolve(null),
    ]);
    if (converter) lookups.toBase = converter.toBase;

    const summary = buildSummary({
      range,
      todayKey,
      scope: scope.ids,
      accountId: scope.account?.id ?? null,
      book: scope.account ? null : (book ?? null),
      lookups,
      transactions: txRows.map(toMovementTx),
      credits: credits.map((c) => ({
        id: c.id,
        name: c.name,
        accountId: c.accountId,
        status: c.status,
        financial: c.mode === CreditMode.FINANCIAL,
        installments: c.installments.map((i) => ({
          id: i.id,
          dueKey: toDateKey(i.dueDate),
          amount: decimalToNumber(i.amount),
          status: i.status,
          paidKey: paidKeyOf(i),
          paidAmount:
            i.paidAmount === null ? null : decimalToNumber(i.paidAmount),
          paidAccountId: i.paidAccountId,
          paidByPayments: i.paidByPayments,
          covered: decimalToNumber(i.coveredAmount),
        })),
        payments: c.payments.map((p) => {
          const t = paymentTotals(p.allocations);
          return {
            id: p.id,
            dateKey: toDateKey(p.date),
            amount: decimalToNumber(p.amount),
            accountId: p.accountId,
            kind: p.kind,
            extraAmount: decimalToNumber(p.extraAmount),
            note: p.note,
            createdAt: p.createdAt.toISOString(),
            breakdown: {
              principal:
                Math.round((t.principal + t.extraPrincipal) * 100) / 100,
              interest: t.interest,
              charges: t.charges,
              other: t.other,
              waived: t.waived,
            },
          };
        }),
      })),
    });

    // Saldo de hoy de cada cuenta que se mira (una tarjeta de crédito en negativo = lo que debes).
    const accounts = scope.accounts
      .filter((a) => scope.ids.has(a.id))
      .map((a) => ({
        id: a.id,
        name: a.name,
        type: a.type,
        kind: a.kind,
        color: a.color,
        institution: a.institution,
        currency: a.currency,
        balance: balances.get(a.id) ?? 0,
        /** El saldo en la moneda del total (en pesos si se mezclan monedas; null = sin tasa). */
        baseBalance: converter
          ? converter.latestToBase(balances.get(a.id) ?? 0, a.currency)
          : (balances.get(a.id) ?? 0),
        reconciledAt: a.reconciledAt ? toDateKey(a.reconciledAt) : null,
      }));
    const total =
      Math.round(accounts.reduce((s, a) => s + (a.baseBalance ?? 0), 0) * 100) /
      100;
    return {
      ...summary,
      /** La moneda de los totales: la de las cuentas, o pesos si se mezclan. */
      currency: view.currency,
      missingRates: converter ? [...converter.missing] : [],
      balances: { total, currency: view.currency, accounts },
    };
  }
}
