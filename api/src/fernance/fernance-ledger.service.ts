import { Injectable, NotFoundException } from '@nestjs/common';
import {
  type FinanceAccount,
  type FinanceAccountType,
  type Prisma,
} from '@prisma/client';
import { parseDateKey, toDateKey } from '../common/date.utils';
import { PrismaService } from '../prisma/prisma.service';
import { addDaysKey } from './engine';
import {
  ACTIVE_PAYMENT,
  PAID_INSTALLMENT_SELECT,
  paidWithPagar,
  paidWithPagarWhere,
} from './fernance-credit-outflows';
import { decimalToNumber, roundMoney } from './fernance.utils';
import {
  combineBalances,
  type MovementLookups,
} from './fernance-movements.utils';

export type Scope = {
  /** Todas las cuentas de la persona (también las archivadas, para los nombres). */
  accounts: FinanceAccount[];
  /** Las que se miran. */
  ids: Set<string>;
  /** La cuenta del filtro, si se pidió una. */
  account: FinanceAccount | null;
};

/** La base normal o la de una transacción (para leer el saldo con la cuenta apartada). */
type Db = PrismaService | Prisma.TransactionClient;

/**
 * El libro mayor de FerFinance: qué cuentas se miran (una, un libro o todas), cuánto tiene cada una y los nombres
 * para mostrar los movimientos.
 */
@Injectable()
export class FernanceLedgerService {
  constructor(private prisma: PrismaService) {}

  /**
   * Una cuenta (aunque esté archivada: se pidió esa), las activas de un libro o todas las activas.
   * Lo de las cuentas en la papelera no sale si no se pide.
   */
  async scope(
    userId: string,
    accountId?: string | null,
    book?: FinanceAccountType | null,
  ): Promise<Scope> {
    const accounts = await this.prisma.financeAccount.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
    });
    if (accountId) {
      const account = accounts.find((a) => a.id === accountId);
      if (!account) throw new NotFoundException('No encontré esa cuenta.');
      return { accounts, ids: new Set([account.id]), account };
    }
    const ids = new Set(
      accounts
        .filter((a) => !a.archivedAt && (!book || a.type === book))
        .map((a) => a.id),
    );
    return { accounts, ids, account: null };
  }

  /**
   * La moneda de lo que se mira: la de sus cuentas si todas son de una moneda; si se mezclan, pesos (y entonces hay
   * que convertir con las tasas).
   */
  scopeCurrency(scope: Scope): { currency: string; mixed: boolean } {
    const set = new Set(
      scope.accounts.filter((a) => scope.ids.has(a.id)).map((a) => a.currency),
    );
    if (set.size <= 1) return { currency: [...set][0] ?? 'COP', mixed: false };
    return { currency: 'COP', mixed: true };
  }

  /** Nombres y colores de las cuentas, nombres e íconos de las categorías (también las archivadas). */
  async lookups(
    userId: string,
    accounts?: FinanceAccount[],
  ): Promise<MovementLookups> {
    const [accs, cats] = await Promise.all([
      accounts ?? this.prisma.financeAccount.findMany({ where: { userId } }),
      this.prisma.financeCategory.findMany({
        where: { userId },
        select: { id: true, name: true, icon: true, systemKey: true },
      }),
    ]);
    return {
      accounts: new Map(
        accs.map((a) => [
          a.id,
          {
            name: a.name,
            color: a.color,
            currency: a.currency,
            openingKey: a.openingDate ? toDateKey(a.openingDate) : null,
          },
        ]),
      ),
      categories: new Map(
        cats.map((c) => [
          c.id,
          { name: c.name, icon: c.icon, systemKey: c.systemKey },
        ]),
      ),
    };
  }

  /**
   * Saldo de cada cuenta al final del día `untilKey`: lo inicial, más lo que entró, menos lo que salió.
   * Con `moment`, de ese último día solo cuenta lo anotado hasta ese momento (el saldo en el momento de un cuadre).
   *
   * Si el saldo inicial tiene fecha, lo anotado antes de ese día ya está dentro de él: no se cuenta otra vez. Para un
   * día anterior a esa fecha, el saldo se arma hacia atrás desde el saldo inicial.
   */
  async balances(
    userId: string,
    untilKey: string,
    accountIds?: string[],
    moment?: Date | null,
    db: Db = this.prisma,
  ): Promise<Map<string, number>> {
    const accounts = await db.financeAccount.findMany({
      where: { userId, ...(accountIds ? { id: { in: accountIds } } : {}) },
      select: { id: true, openingBalance: true, openingDate: true },
    });
    if (!accounts.length) return new Map();
    const byOpening = new Map<string, string[]>();
    for (const a of accounts)
      if (a.openingDate) {
        const key = toDateKey(a.openingDate);
        byOpening.set(key, [...(byOpening.get(key) ?? []), a.id]);
      }
    const [moved, ...histories] = await Promise.all([
      this.moved(
        db,
        userId,
        accounts.map((a) => a.id),
        untilKey,
        moment,
      ),
      ...[...byOpening].map(([key, ids]) =>
        this.moved(db, userId, ids, addDaysKey(key, -1)),
      ),
    ]);
    const history = new Map(histories.flatMap((m) => [...m]));
    return new Map(
      accounts.map((a) => [
        a.id,
        roundMoney(
          decimalToNumber(a.openingBalance) +
            (moved.get(a.id) ?? 0) -
            (history.get(a.id) ?? 0),
        ),
      ]),
    );
  }

  /** Lo que se movió en cada cuenta desde lo primero que se anotó hasta un día (lo que entró menos lo que salió). */
  private async moved(
    db: Db,
    userId: string,
    ids: string[],
    untilKey: string,
    moment?: Date | null,
  ): Promise<Map<string, number>> {
    const until = parseDateKey(untilKey);
    const dateWhere: Prisma.FinanceTransactionWhereInput = moment
      ? {
          OR: [
            { date: { lt: until } },
            { date: until, createdAt: { lte: moment } },
          ],
        }
      : { date: { lte: until } };
    const payWhere = {
      userId,
      ...ACTIVE_PAYMENT,
      accountId: { in: ids },
      ...(moment
        ? {
            OR: [
              { date: { lt: until } },
              { date: until, createdAt: { lte: moment } },
            ],
          }
        : { date: { lte: until } }),
    } satisfies Prisma.CreditPaymentWhereInput;
    const [sums, transfersIn, transfersInFx, paid, payments, paymentsFx] =
      await Promise.all([
        db.financeTransaction.groupBy({
          by: ['accountId', 'type'],
          where: { userId, accountId: { in: ids }, ...dateWhere },
          _sum: { amount: true },
        }),
        // Lo que llegó por transferencias: lo mismo que salió, salvo entre monedas distintas (`toAmount`).
        db.financeTransaction.groupBy({
          by: ['toAccountId'],
          where: {
            userId,
            type: 'TRANSFER',
            toAccountId: { in: ids },
            toAmount: null,
            ...dateWhere,
          },
          _sum: { amount: true },
        }),
        db.financeTransaction.groupBy({
          by: ['toAccountId'],
          where: {
            userId,
            type: 'TRANSFER',
            toAccountId: { in: ids },
            toAmount: { not: null },
            ...dateWhere,
          },
          _sum: { toAmount: true },
        }),
        // Las cuotas pagadas con «Pagar». Las pagadas con «Registrar pago» cuentan por el pago (una vez).
        db.creditInstallment.findMany({
          where: paidWithPagarWhere(userId, { accountIds: ids, to: untilKey }),
          select: {
            ...PAID_INSTALLMENT_SELECT,
            credit: { select: { accountId: true } },
          },
        }),
        // Los pagos de créditos: cada uno sale una sola vez de su cuenta, por todo lo que se pagó (sumados en la base).
        db.creditPayment.groupBy({
          by: ['accountId'],
          where: { ...payWhere, accountAmount: null },
          _sum: { amount: true },
        }),
        // Desde una cuenta en otra moneda que la del crédito: lo que de verdad salió de ella.
        db.creditPayment.groupBy({
          by: ['accountId'],
          where: { ...payWhere, accountAmount: { not: null } },
          _sum: { accountAmount: true },
        }),
      ]);
    const wanted = new Set(ids);
    const outflows = paid.flatMap((i) => {
      const p = paidWithPagar(i, i.credit.accountId);
      if (!p || p.dateKey > untilKey || !wanted.has(p.accountId)) return [];
      // Una cuota de ese mismo día marcada después del cuadre todavía no contaba.
      if (moment && p.dateKey === untilKey && p.markedAt && p.markedAt > moment)
        return [];
      return [{ accountId: p.accountId, amount: p.amount }];
    });
    for (const p of payments)
      outflows.push({
        accountId: p.accountId,
        amount: decimalToNumber(p._sum.amount),
      });
    for (const p of paymentsFx)
      outflows.push({
        accountId: p.accountId,
        amount: decimalToNumber(p._sum.accountAmount),
      });
    return combineBalances(
      ids.map((id) => ({ id, openingBalance: 0 })),
      sums.map((s) => ({
        accountId: s.accountId,
        type: s.type,
        sum: decimalToNumber(s._sum.amount),
      })),
      [
        ...transfersIn.flatMap((t) =>
          t.toAccountId
            ? [
                {
                  accountId: t.toAccountId,
                  sum: decimalToNumber(t._sum.amount),
                },
              ]
            : [],
        ),
        ...transfersInFx.flatMap((t) =>
          t.toAccountId
            ? [
                {
                  accountId: t.toAccountId,
                  sum: decimalToNumber(t._sum.toAmount),
                },
              ]
            : [],
        ),
      ],
      outflows,
    );
  }

  /**
   * ¿Sigue cuadrando el último cuadre? Si alguien cambió algo de lo que ya estaba cuadrado (de antes, o de ese día
   * pero anotado antes del cuadre), el saldo de ese momento ya no es el que dijo el banco. Lo que se anote después
   * del cuadre no lo daña. Devuelve las cuentas cuyo cuadre quedó desactualizado.
   */
  async staleReconciles(
    userId: string,
    accounts: FinanceAccount[],
    db: Db = this.prisma,
  ): Promise<Set<string>> {
    const stale = new Set<string>();
    for (const a of accounts) {
      if (!a.reconciledAt || a.reconciledBalance === null) continue;
      const balances = await this.balances(
        userId,
        toDateKey(a.reconciledAt),
        [a.id],
        a.reconciledMoment,
        db,
      );
      const diff =
        (balances.get(a.id) ?? 0) - decimalToNumber(a.reconciledBalance);
      // En pesos se ignora menos de $ 1; en dólares o euros cuentan los centavos.
      if (Math.abs(diff) >= (a.currency === 'COP' ? 1 : 0.01)) stale.add(a.id);
    }
    return stale;
  }
}
