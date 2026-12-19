import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CreditPaymentStatus,
  FinanceCategoryKind,
  FinanceTxSource,
  FinanceTxType,
  InstallmentStatus,
  type FinanceTransaction,
  type Prisma,
} from '@prisma/client';
import { parseDateKey, toDateKey } from '../common/date.utils';
import { PrismaService } from '../prisma/prisma.service';
import {
  BulkTransactionsDto,
  CreateTransactionDto,
  ListMovementsQuery,
  UpdateTransactionDto,
} from './dto/transaction.dto';
import { decimalToNumber, paidKeyOf, roundIn } from './fernance.utils';
import { EngineError, transferFxRate } from './engine';
import { FernanceFxService } from './fernance-fx.service';
import { FernanceAccountsService } from './fernance-accounts.service';
import { FernanceCategoriesService } from './fernance-categories.service';
import { FernanceLedgerService } from './fernance-ledger.service';
import { paymentTotals } from './fernance-credit-payments.utils';
import {
  installmentToItem,
  movementTotals,
  paymentToItem,
  sortMovements,
  txToItem,
  type MovementBreakdown,
  type MovementInstallment,
  type MovementPayment,
  type MovementTx,
} from './fernance-movements.utils';
import { normalizeKeyword, parseNumeric } from './text/money-text.parse';

const roundMoneyNum = (v: number) => Math.round(v * 100) / 100;
const num = (v: { toString(): string } | null) =>
  v === null ? 0 : decimalToNumber(v);

/**
 * Las partes de una cuota pagada con «Pagar» de antes, si las tiene (créditos con tasa) y se pagó por su valor: si se
 * pagó otro valor no se sabe cómo lo repartió el banco.
 */
function legacyBreakdown(i: {
  amount: { toString(): string };
  paidAmount: { toString(): string } | null;
  principalPart: { toString(): string } | null;
  interestPart: { toString(): string } | null;
  lateInterestPart: { toString(): string } | null;
  insurancePart: { toString(): string } | null;
  feesPart: { toString(): string } | null;
}): MovementBreakdown | null {
  if (i.principalPart === null || i.interestPart === null) return null;
  if (
    i.paidAmount !== null &&
    decimalToNumber(i.paidAmount) !== decimalToNumber(i.amount)
  )
    return null;
  return {
    principal: num(i.principalPart),
    interest: roundMoneyNum(num(i.interestPart) + num(i.lateInterestPart)),
    charges: roundMoneyNum(num(i.insurancePart) + num(i.feesPart)),
    other: 0,
    waived: 0,
  };
}

/**
 * La categoría «Intereses y cargos» (no es una categoría guardada): los pagos de créditos que llevan intereses, mora,
 * seguros o comisiones. Lo que se le paga al capital no es un gasto: es deuda que baja.
 */
export const CREDIT_COSTS_CATEGORY = 'credit-costs';

/** Lo más que se lee de una vez para sumar (un año largo de movimientos). */
const MAX_ROWS = 5000;
const DEFAULT_LIMIT = 500;

export function toMovementTx(row: FinanceTransaction): MovementTx {
  return {
    id: row.id,
    type: row.type,
    dateKey: toDateKey(row.date),
    amount: decimalToNumber(row.amount),
    accountId: row.accountId,
    toAccountId: row.toAccountId,
    categoryId: row.categoryId,
    merchant: row.merchant,
    note: row.note,
    source: row.source,
    needsReview: row.needsReview,
    createdAt: row.createdAt.toISOString(),
    toAmount: row.toAmount === null ? null : decimalToNumber(row.toAmount),
    fxRate: row.fxRate === null ? null : decimalToNumber(row.fxRate),
  };
}

/**
 * Una transferencia entre monedas distintas: lo que llegó (obligatorio) y la tasa real. Entre la misma moneda, nada.
 */
export function crossCurrency(
  from: { currency: string },
  to: { currency: string } | null,
  amount: number,
  toAmount: number | null | undefined,
): { toAmount: number | null; fxRate: number | null } {
  if (!to || to.currency === from.currency)
    return { toAmount: null, fxRate: null };
  if (toAmount === null || toAmount === undefined)
    throw new BadRequestException(
      `Las cuentas son de monedas distintas: escribe cuánto llegó en ${to.currency}.`,
    );
  const arrived = roundIn(to.currency, toAmount);
  try {
    const rate = transferFxRate(from.currency, amount, to.currency, arrived);
    return {
      toAmount: arrived,
      fxRate: rate === null ? null : Number(rate.toFixed(4)),
    };
  } catch (e) {
    if (e instanceof EngineError) throw new BadRequestException(e.message);
    throw e;
  }
}

/** undefined = no cambiar; vacío = quitar. */
export function clean(
  value: string | undefined,
  max: number,
): string | null | undefined {
  if (value === undefined) return undefined;
  const v = value.trim();
  return v ? v.slice(0, max) : null;
}

const kindFor = (type: FinanceTxType) =>
  type === FinanceTxType.INCOME
    ? FinanceCategoryKind.INCOME
    : FinanceCategoryKind.EXPENSE;

/**
 * Movimientos de FerFinance: ingresos, gastos y transferencias entre tus cuentas (los ajustes salen del cuadre con
 * el banco). La lista junta también las cuotas pagadas de los créditos, porque también sacan plata de una cuenta.
 */
@Injectable()
export class FernanceTransactionsService {
  constructor(
    private prisma: PrismaService,
    private accounts: FernanceAccountsService,
    private categories: FernanceCategoriesService,
    private ledger: FernanceLedgerService,
    private fx: FernanceFxService,
  ) {}

  private async assertTx(userId: string, id: string) {
    const row = await this.prisma.financeTransaction.findFirst({
      where: { id, userId },
      include: { cardPurchase: { select: { id: true } } },
    });
    if (!row) throw new NotFoundException('No encontré ese movimiento.');
    return row;
  }

  /** La categoría para un tipo de movimiento: tuya, activa y del tipo que corresponde. */
  async checkCategory(
    userId: string,
    categoryId: string | null,
    type: FinanceTxType,
    current: string | null = null,
  ): Promise<string | null> {
    if (categoryId === null) return null;
    if (type === FinanceTxType.TRANSFER || type === FinanceTxType.ADJUSTMENT)
      throw new BadRequestException(
        'Las transferencias y los ajustes no llevan categoría.',
      );
    const cat = await this.categories.assertCategory(userId, categoryId);
    if (cat.archivedAt && cat.id !== current)
      throw new BadRequestException(
        `La categoría «${cat.name}» está archivada.`,
      );
    if (cat.kind !== kindFor(type))
      throw new BadRequestException(
        type === FinanceTxType.INCOME
          ? 'Esa categoría es de gastos; elige una de ingresos.'
          : 'Esa categoría es de ingresos; elige una de gastos.',
      );
    return cat.id;
  }

  /** El movimiento como se muestra, mirado desde todas tus cuentas. */
  async item(userId: string, row: FinanceTransaction) {
    const scope = await this.ledger.scope(userId);
    const lookups = await this.ledger.lookups(userId, scope.accounts);
    return txToItem(
      toMovementTx(row),
      lookups,
      new Set(scope.accounts.map((a) => a.id)),
    );
  }

  async create(userId: string, dto: CreateTransactionDto) {
    const type = dto.type as FinanceTxType;
    const account = await this.accounts.assertActiveAccount(
      userId,
      dto.accountId,
    );
    let toAccountId: string | null = null;
    let toAccount: { currency: string } | null = null;
    if (type === FinanceTxType.TRANSFER) {
      if (!dto.toAccountId)
        throw new BadRequestException('Elige a qué cuenta llega la plata.');
      if (dto.toAccountId === dto.accountId)
        throw new BadRequestException(
          'La cuenta de salida y la de llegada deben ser distintas.',
        );
      const target = await this.accounts.assertActiveAccount(
        userId,
        dto.toAccountId,
      );
      toAccount = target;
      toAccountId = target.id;
    }
    const amount = roundIn(account.currency, dto.amount);
    const fx = crossCurrency(account, toAccount, amount, dto.toAmount);
    const categoryId =
      type === FinanceTxType.TRANSFER
        ? null
        : await this.checkCategory(userId, dto.categoryId ?? null, type);
    const row = await this.prisma.financeTransaction.create({
      data: {
        userId,
        type,
        accountId: account.id,
        toAccountId,
        amount,
        toAmount: fx.toAmount,
        fxRate: fx.fxRate,
        date: parseDateKey(dto.date),
        categoryId,
        merchant:
          type === FinanceTxType.TRANSFER
            ? null
            : (clean(dto.merchant, 120) ?? null),
        note: clean(dto.note, 300) ?? null,
        source:
          (dto.source as FinanceTxSource | undefined) ?? FinanceTxSource.MANUAL,
        rawText: clean(dto.rawText, 500) ?? null,
      },
    });
    return this.item(userId, row);
  }

  async update(userId: string, id: string, dto: UpdateTransactionDto) {
    const tx = await this.assertTx(userId, id);
    if (
      tx.cardPurchase &&
      ((dto.type && dto.type !== tx.type) ||
        (dto.accountId && dto.accountId !== tx.accountId) ||
        dto.amount !== undefined ||
        dto.date !== undefined)
    )
      throw new BadRequestException(
        'Este gasto es una compra detallada de la tarjeta: cambia su valor, fecha o cuenta desde la tarjeta (Compras).',
      );

    if (tx.type === FinanceTxType.ADJUSTMENT) {
      if (
        dto.type ||
        dto.accountId ||
        dto.toAccountId !== undefined ||
        dto.categoryId !== undefined ||
        dto.merchant !== undefined
      )
        throw new BadRequestException(
          'Un ajuste solo cambia el monto, la fecha o la nota.',
        );
      if (dto.amount !== undefined && Math.abs(dto.amount) < 1)
        throw new BadRequestException(
          'Un ajuste debe ser de al menos $ 1. Si ya no aplica, bórralo.',
        );
      const adjusted = await this.accounts.assertAccount(userId, tx.accountId);
      const row = await this.prisma.financeTransaction.update({
        where: { id },
        data: {
          amount:
            dto.amount !== undefined
              ? roundIn(adjusted.currency, dto.amount)
              : undefined,
          date: dto.date ? parseDateKey(dto.date) : undefined,
          note: clean(dto.note, 300),
        },
      });
      return this.item(userId, row);
    }

    const type = (dto.type as FinanceTxType | undefined) ?? tx.type;
    if (dto.amount !== undefined && dto.amount < 1)
      throw new BadRequestException('El monto debe ser de al menos $ 1.');
    let accountId = tx.accountId;
    if (dto.accountId && dto.accountId !== tx.accountId)
      accountId = (
        await this.accounts.assertActiveAccount(userId, dto.accountId)
      ).id;

    let toAccountId: string | null = null;
    let toAccount: { currency: string } | null = null;
    if (type === FinanceTxType.TRANSFER) {
      toAccountId =
        dto.toAccountId !== undefined ? dto.toAccountId : tx.toAccountId;
      if (!toAccountId)
        throw new BadRequestException('Elige a qué cuenta llega la plata.');
      toAccount =
        toAccountId !== tx.toAccountId
          ? await this.accounts.assertActiveAccount(userId, toAccountId)
          : await this.accounts.assertAccount(userId, toAccountId);
      if (toAccountId === accountId)
        throw new BadRequestException(
          'La cuenta de salida y la de llegada deben ser distintas.',
        );
    }
    const fromAccount = await this.accounts.assertAccount(userId, accountId);
    const amount = roundIn(
      fromAccount.currency,
      dto.amount !== undefined ? dto.amount : decimalToNumber(tx.amount),
    );
    // Lo que llegó: lo nuevo, o lo de antes si sigue siendo el mismo par de monedas.
    const keepArrived =
      tx.toAmount !== null &&
      tx.toAccountId === toAccountId &&
      tx.accountId === accountId
        ? decimalToNumber(tx.toAmount)
        : null;
    const fx = crossCurrency(
      fromAccount,
      toAccount,
      amount,
      dto.toAmount !== undefined ? dto.toAmount : keepArrived,
    );

    let categoryId: string | null = tx.categoryId;
    if (type === FinanceTxType.TRANSFER) categoryId = null;
    else if (dto.categoryId !== undefined)
      categoryId = await this.checkCategory(
        userId,
        dto.categoryId,
        type,
        tx.categoryId,
      );
    else if (tx.categoryId && type !== tx.type) {
      // Pasó de gasto a ingreso (o al revés): la categoría de antes ya no sirve.
      const cat = await this.prisma.financeCategory.findUnique({
        where: { id: tx.categoryId },
      });
      categoryId = cat && cat.kind === kindFor(type) ? cat.id : null;
    }

    const row = await this.prisma.financeTransaction.update({
      where: { id },
      data: {
        type,
        accountId,
        toAccountId,
        categoryId,
        amount,
        toAmount: fx.toAmount,
        fxRate: fx.fxRate,
        date: dto.date ? parseDateKey(dto.date) : undefined,
        merchant:
          type === FinanceTxType.TRANSFER ? null : clean(dto.merchant, 120),
        note: clean(dto.note, 300),
      },
    });
    return this.item(userId, row);
  }

  async remove(userId: string, id: string) {
    await this.assertTx(userId, id);
    await this.prisma.financeTransaction.delete({ where: { id } });
    return { ok: true };
  }

  /** Cambiar la categoría, la cuenta o la fecha de varios movimientos (o borrarlos). */
  async bulk(userId: string, dto: BulkTransactionsDto) {
    const rows = await this.prisma.financeTransaction.findMany({
      where: { userId, id: { in: dto.ids } },
      include: {
        account: { select: { currency: true } },
        cardPurchase: { select: { id: true } },
      },
    });
    if (!rows.length)
      throw new NotFoundException('No encontré esos movimientos.');
    const missing = dto.ids.length - rows.length;
    if (dto.delete) {
      const r = await this.prisma.financeTransaction.deleteMany({
        where: { userId, id: { in: rows.map((x) => x.id) } },
      });
      return { count: r.count, skipped: missing };
    }
    if (dto.categoryId === undefined && !dto.accountId && !dto.date)
      throw new BadRequestException(
        'Dime qué cambiar: la categoría, la cuenta o la fecha.',
      );
    const account = dto.accountId
      ? await this.accounts.assertActiveAccount(userId, dto.accountId)
      : null;
    const category = dto.categoryId
      ? await this.categories.assertCategory(userId, dto.categoryId)
      : null;
    if (category?.archivedAt)
      throw new BadRequestException(
        `La categoría «${category.name}» está archivada.`,
      );

    const updates: Prisma.PrismaPromise<unknown>[] = [];
    let skipped = missing;
    for (const r of rows) {
      const data: Prisma.FinanceTransactionUncheckedUpdateInput = {};
      if (dto.date) data.date = parseDateKey(dto.date);
      // A otra cuenta solo si es de la misma moneda, y nunca una compra detallada de una tarjeta.
      if (
        account &&
        r.accountId !== account.id &&
        !(r.type === FinanceTxType.TRANSFER && r.toAccountId === account.id) &&
        r.account.currency === account.currency &&
        !r.cardPurchase
      )
        data.accountId = account.id;
      if (dto.date && r.cardPurchase) delete data.date;
      if (
        dto.categoryId !== undefined &&
        (r.type === FinanceTxType.INCOME || r.type === FinanceTxType.EXPENSE)
      ) {
        if (dto.categoryId === null) data.categoryId = null;
        else if (category && category.kind === kindFor(r.type))
          data.categoryId = category.id;
      }
      if (Object.keys(data).length)
        updates.push(
          this.prisma.financeTransaction.update({ where: { id: r.id }, data }),
        );
      else skipped++;
    }
    if (updates.length) await this.prisma.$transaction(updates);
    return { count: updates.length, skipped };
  }

  /**
   * La lista de movimientos con búsqueda y filtros, y los totales de todo lo filtrado (no solo de lo que se
   * muestra). La búsqueda mira la nota, el comercio, lo que se escribió y la categoría; si es un número, también
   * el monto.
   */
  async movements(userId: string, q: ListMovementsQuery) {
    const scope = await this.ledger.scope(userId, q.accountId, q.book);
    const ids = [...scope.ids];
    const from = q.from;
    const to = q.to;
    if (from && to && from > to)
      throw new BadRequestException('La fecha «desde» va después de «hasta».');

    const creditCosts = q.categoryId === CREDIT_COSTS_CATEGORY;
    let categoryIds: string[] | null = null;
    if (q.categoryId && !creditCosts) {
      const cats = await this.prisma.financeCategory.findMany({
        where: {
          userId,
          OR: [{ id: q.categoryId }, { parentId: q.categoryId }],
        },
        select: { id: true },
      });
      if (!cats.length)
        throw new NotFoundException('No encontré esa categoría.');
      categoryIds = cats.map((c) => c.id);
    }
    const text = q.q?.trim() || null;
    const numeric = text ? parseNumeric(text.replace(/[$\s]/g, '')) : null;
    const amountMatch = numeric !== null && numeric >= 1 ? numeric : null;

    const txRows =
      q.type === 'INSTALLMENT' || !ids.length || creditCosts
        ? []
        : await this.prisma.financeTransaction.findMany({
            where: {
              userId,
              AND: [
                {
                  OR: [
                    { accountId: { in: ids } },
                    { toAccountId: { in: ids } },
                  ],
                },
                ...(text
                  ? [
                      {
                        OR: [
                          { note: { contains: text } },
                          { merchant: { contains: text } },
                          { rawText: { contains: text } },
                          { category: { name: { contains: text } } },
                          ...(amountMatch !== null
                            ? [{ amount: { equals: amountMatch } }]
                            : []),
                        ],
                      },
                    ]
                  : []),
              ],
              ...(from || to
                ? {
                    date: {
                      ...(from ? { gte: parseDateKey(from) } : {}),
                      ...(to ? { lte: parseDateKey(to) } : {}),
                    },
                  }
                : {}),
              ...(q.type ? { type: q.type } : {}),
              ...(categoryIds ? { categoryId: { in: categoryIds } } : {}),
              ...(q.min !== undefined || q.max !== undefined
                ? {
                    amount: {
                      ...(q.min !== undefined ? { gte: q.min } : {}),
                      ...(q.max !== undefined ? { lte: q.max } : {}),
                    },
                  }
                : {}),
            },
            orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
            take: MAX_ROWS + 1,
          });

    const installments: MovementInstallment[] = [];
    const payments: MovementPayment[] = [];
    if ((!q.type || q.type === 'INSTALLMENT') && !categoryIds && ids.length) {
      const [credits, paymentRows] = await Promise.all([
        this.prisma.credit.findMany({
          where: { userId },
          select: {
            id: true,
            name: true,
            accountId: true,
            installments: {
              // Las pagadas con «Registrar pago» salen como su pago (una sola vez).
              where: { status: InstallmentStatus.PAID, paidByPayments: false },
              select: {
                id: true,
                amount: true,
                status: true,
                dueDate: true,
                paidAt: true,
                paidDate: true,
                paidAmount: true,
                paidAccountId: true,
                principalPart: true,
                interestPart: true,
                lateInterestPart: true,
                insurancePart: true,
                feesPart: true,
              },
            },
          },
        }),
        this.prisma.creditPayment.findMany({
          where: {
            userId,
            status: CreditPaymentStatus.ACTIVE,
            accountId: { in: [...scope.ids] },
            ...(from || to
              ? {
                  date: {
                    ...(from ? { gte: parseDateKey(from) } : {}),
                    ...(to ? { lte: parseDateKey(to) } : {}),
                  },
                }
              : {}),
          },
          include: {
            allocations: true,
            credit: { select: { name: true } },
          },
        }),
      ]);
      const textKey = text ? normalizeKeyword(text) : null;
      const textMatches = (words: string, amount: number) =>
        !textKey ||
        normalizeKeyword(words).includes(textKey) ||
        (amountMatch !== null &&
          Math.round(amount) === Math.round(amountMatch));
      for (const p of paymentRows) {
        const amount = decimalToNumber(p.amount);
        if (q.min !== undefined && amount < q.min) continue;
        if (q.max !== undefined && amount > q.max) continue;
        if (
          !textMatches(
            `cuota abono cancelacion ${p.credit.name} ${p.note ?? ''}`,
            amount,
          )
        )
          continue;
        const t = paymentTotals(p.allocations);
        if (creditCosts && t.interest + t.charges + t.other <= 0) continue;
        payments.push({
          id: p.id,
          creditId: p.creditId,
          creditName: p.credit.name,
          dateKey: toDateKey(p.date),
          amount,
          accountId: p.accountId,
          kind: p.kind,
          extraAmount: decimalToNumber(p.extraAmount),
          note: p.note,
          createdAt: p.createdAt.toISOString(),
          breakdown: {
            principal: roundMoneyNum(t.principal + t.extraPrincipal),
            interest: t.interest,
            charges: t.charges,
            other: t.other,
            waived: t.waived,
          },
        });
      }
      for (const c of credits) {
        for (const i of c.installments) {
          const key = paidKeyOf(i);
          if (!key || (from && key < from) || (to && key > to)) continue;
          const breakdown = legacyBreakdown(i);
          if (
            creditCosts &&
            (!breakdown || breakdown.interest + breakdown.charges <= 0)
          )
            continue;
          const accountId = i.paidAccountId ?? c.accountId;
          if (!scope.ids.has(accountId)) continue;
          const amount = decimalToNumber(i.paidAmount ?? i.amount);
          if (q.min !== undefined && amount < q.min) continue;
          if (q.max !== undefined && amount > q.max) continue;
          if (
            textKey &&
            !normalizeKeyword(`cuota ${c.name}`).includes(textKey) &&
            !(
              amountMatch !== null &&
              Math.round(amount) === Math.round(amountMatch)
            )
          )
            continue;
          installments.push({
            id: i.id,
            creditId: c.id,
            creditName: c.name,
            dateKey: key,
            amount,
            accountId,
            breakdown,
          });
        }
      }
    }

    const lookups = await this.ledger.lookups(userId, scope.accounts);
    // Si lo que se mira mezcla monedas, los totales van en pesos con la tasa de la fecha de cada movimiento.
    const view = this.ledger.scopeCurrency(scope);
    const converter = view.mixed ? await this.fx.converter(userId) : null;
    if (converter) lookups.toBase = converter.toBase;
    const items = sortMovements([
      ...txRows
        .slice(0, MAX_ROWS)
        .map((r) => txToItem(toMovementTx(r), lookups, scope.ids)),
      ...installments.map((i) => installmentToItem(i, lookups, scope.ids)),
      ...payments.map((p) => paymentToItem(p, lookups, scope.ids)),
    ]);
    const limit = q.limit ?? DEFAULT_LIMIT;

    let reconciled: {
      date: string;
      balance: number;
      stale: boolean;
      /** Lo de ese día anotado después de este momento quedó por encima de la marca. */
      moment: string | null;
    } | null = null;
    const acc = scope.account;
    if (acc?.reconciledAt && acc.reconciledBalance !== null) {
      const stale = await this.ledger.staleReconciles(userId, [acc]);
      reconciled = {
        date: toDateKey(acc.reconciledAt),
        balance: decimalToNumber(acc.reconciledBalance),
        stale: stale.has(acc.id),
        moment: acc.reconciledMoment?.toISOString() ?? null,
      };
    }

    return {
      items: items.slice(0, limit),
      totals: movementTotals(items),
      /** Hay más de lo que se muestra (los totales sí son de todo). */
      truncated: items.length > limit || txRows.length > MAX_ROWS,
      reconciled,
      /** La moneda de los totales. */
      currency: view.currency,
      /** Monedas sin tasa de cambio: lo suyo no se sumó a los totales en pesos. */
      missingRates: converter ? [...converter.missing] : [],
    };
  }
}
