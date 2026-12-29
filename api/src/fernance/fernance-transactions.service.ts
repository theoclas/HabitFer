import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  FinanceCategoryKind,
  FinanceTxSource,
  FinanceTxType,
  type FinanceAccount,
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
import { decimalToNumber, roundIn } from './fernance.utils';
import { EngineError, transferFxRate } from './engine';
import { FernanceFxService } from './fernance-fx.service';
import { FernanceAccountsService } from './fernance-accounts.service';
import { FernanceCategoriesService } from './fernance-categories.service';
import { FernanceLedgerService } from './fernance-ledger.service';
import { FernanceLookalikesService } from './fernance-lookalikes.service';
import { FernanceRequestKeysService } from './fernance-request-keys.service';
import { CREDIT_FX_SELECT } from './fernance-credit-currency.utils';
import {
  ACTIVE_PAYMENT,
  breakdownCost,
  PAID_INSTALLMENT_SELECT,
  paidWithPagar,
  paidWithPagarWhere,
  paymentOutflow,
} from './fernance-credit-outflows';
import {
  installmentToItem,
  movementTotals,
  paymentToItem,
  sortMovements,
  txToItem,
  type MovementInstallment,
  type MovementPayment,
  type MovementTx,
} from './fernance-movements.utils';
import { normalizeKeyword, parseNumeric } from './text/money-text.parse';

/**
 * La categoría «Intereses y cargos» (no es una categoría guardada): los pagos de créditos que llevan intereses, mora,
 * seguros o comisiones. Lo que se le paga al capital no es un gasto: es deuda que baja.
 */
export const CREDIT_COSTS_CATEGORY = 'credit-costs';

/** Los que se muestran si no se pide otra cosa. Los totales siempre suman todos los que cumplen los filtros. */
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
    extraordinary: row.extraordinary ?? null,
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
    private keys: FernanceRequestKeysService,
    private lookalikes: FernanceLookalikesService,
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

  /**
   * Anota un movimiento. Lo mismo enviado dos veces (la misma clave) se guarda una sola vez. Si parece un pago ya
   * registrado, responde 409 y espera a que la persona confirme que es otra cosa. Si puede ser el pago de una
   * responsabilidad, lo dice (`responsibility`) para ofrecer marcarla.
   */
  async create(userId: string, dto: CreateTransactionDto) {
    const { idempotencyKey, confirmDuplicate, ...body } = dto;
    const request = {
      userId,
      kind: 'TRANSACTION' as const,
      key: idempotencyKey,
      body,
    };
    const prior = await this.keys.prior(request);
    if (prior) return this.created(userId, prior.id, true);
    const type = dto.type as FinanceTxType;
    const account = await this.accounts.assertActiveAccount(
      userId,
      dto.accountId,
    );
    let toAccountId: string | null = null;
    let toAccount: FinanceAccount | null = null;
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
    if (!confirmDuplicate)
      await this.lookalikes.assertNotRepeated(userId, {
        type,
        account,
        toAccount,
        amount,
        dateKey: dto.date,
      });
    const saved = await this.keys.once(request, async (tx) => {
      const row = await tx.financeTransaction.create({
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
            (dto.source as FinanceTxSource | undefined) ??
            FinanceTxSource.MANUAL,
          rawText: clean(dto.rawText, 500) ?? null,
          extraordinary:
            type === FinanceTxType.INCOME ? (dto.extraordinary ?? null) : null,
        },
      });
      return row.id;
    });
    return this.created(userId, saved.id, saved.duplicate);
  }

  /** Lo que se guardó, con la responsabilidad que puede estar pagando. */
  private async created(userId: string, id: string | null, duplicate: boolean) {
    const row = id
      ? await this.prisma.financeTransaction.findFirst({
          where: { id, userId },
          include: { recurringOccurrence: { select: { id: true } } },
        })
      : null;
    if (!row)
      throw new ConflictException(
        'Ese movimiento ya se había guardado y después se borró. Si hace falta, anótalo otra vez.',
      );
    return {
      ...(await this.item(userId, row)),
      /** Ya se había guardado con esta clave: no se anotó otra vez. */
      duplicate,
      responsibility: row.recurringOccurrence
        ? null
        : await this.lookalikes.responsibility(userId, row),
    };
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
        // undefined = no cambia; si deja de ser un ingreso, la marca se quita.
        extraordinary: type === FinanceTxType.INCOME ? dto.extraordinary : null,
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
          });

    const installments: MovementInstallment[] = [];
    const payments: MovementPayment[] = [];
    if ((!q.type || q.type === 'INSTALLMENT') && !categoryIds && ids.length) {
      const [paidRows, paymentRows] = await Promise.all([
        // Las pagadas con «Registrar pago» salen como su pago (una sola vez).
        this.prisma.creditInstallment.findMany({
          where: paidWithPagarWhere(userId, { accountIds: ids, from, to }),
          select: {
            ...PAID_INSTALLMENT_SELECT,
            creditId: true,
            credit: {
              select: { name: true, accountId: true, ...CREDIT_FX_SELECT },
            },
          },
        }),
        this.prisma.creditPayment.findMany({
          where: {
            userId,
            ...ACTIVE_PAYMENT,
            accountId: { in: ids },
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
            credit: { select: { name: true, ...CREDIT_FX_SELECT } },
          },
        }),
      ]);
      const currencies = new Map(scope.accounts.map((a) => [a.id, a.currency]));
      const currencyOf = (id: string) => currencies.get(id);
      const textKey = text ? normalizeKeyword(text) : null;
      const matches = (words: string, amount: number) =>
        (q.min === undefined || amount >= q.min) &&
        (q.max === undefined || amount <= q.max) &&
        (!textKey ||
          normalizeKeyword(words).includes(textKey) ||
          (amountMatch !== null &&
            Math.round(amount) === Math.round(amountMatch)));
      for (const row of paymentRows) {
        const p = paymentOutflow(row, { credit: row.credit, currencyOf });
        const words = `cuota abono cancelacion ${row.credit.name} ${row.note ?? ''}`;
        if (!matches(words, p.amount)) continue;
        if (creditCosts && breakdownCost(p.breakdown) <= 0) continue;
        payments.push({
          ...p,
          creditId: row.creditId,
          creditName: row.credit.name,
        });
      }
      for (const row of paidRows) {
        const p = paidWithPagar(row, row.credit.accountId, {
          credit: row.credit,
          currencyOf,
        });
        if (!p || !scope.ids.has(p.accountId)) continue;
        if ((from && p.dateKey < from) || (to && p.dateKey > to)) continue;
        if (!matches(`cuota ${row.credit.name}`, p.amount)) continue;
        if (creditCosts && !(p.breakdown && breakdownCost(p.breakdown) > 0))
          continue;
        installments.push({
          id: p.id,
          creditId: row.creditId,
          creditName: row.credit.name,
          dateKey: p.dateKey,
          amount: p.amount,
          accountId: p.accountId,
          breakdown: p.breakdown,
          fx: p.fx,
        });
      }
    }

    const lookups = await this.ledger.lookups(userId, scope.accounts);
    // Si lo que se mira mezcla monedas, los totales van en pesos con la tasa de la fecha de cada movimiento.
    const view = this.ledger.scopeCurrency(scope);
    const converter = view.mixed ? await this.fx.converter(userId) : null;
    if (converter) lookups.toBase = converter.toBase;
    const items = sortMovements([
      ...txRows.map((r) => txToItem(toMovementTx(r), lookups, scope.ids)),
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
      totals: movementTotals(items, view.currency),
      /** Hay más de lo que se muestra (los totales sí son de todo). */
      truncated: items.length > limit,
      reconciled,
      /** La moneda de los totales. */
      currency: view.currency,
      /** Monedas sin tasa de cambio: lo suyo no se sumó a los totales en pesos. */
      missingRates: converter ? [...converter.missing] : [],
    };
  }
}
