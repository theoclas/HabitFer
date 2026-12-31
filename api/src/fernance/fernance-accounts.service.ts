import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CreditPaymentStatus,
  FinanceAccountKind,
  FinanceTxSource,
  FinanceTxType,
  InstallmentStatus,
  type FinanceAccount,
  type Prisma,
} from '@prisma/client';
import { localTodayKey, parseDateKey, toDateKey } from '../common/date.utils';
import { PrismaService } from '../prisma/prisma.service';
import {
  AddCardCurrencyDto,
  CreateFinanceAccountDto,
  ReconcileAccountDto,
  UpdateFinanceAccountDto,
} from './dto/account.dto';
import { decimalToNumber, roundIn, roundMoney } from './fernance.utils';
import { fmtMoney, longDateEs } from './engine';
import { ACTIVE_PAYMENT, paidWithPagarWhere } from './fernance-credit-outflows';
import { FernanceLedgerService } from './fernance-ledger.service';
import { serializeOpeningChange } from './fernance-opening.utils';
import { FernanceRequestKeysService } from './fernance-request-keys.service';

export function serializeAccount(
  a: FinanceAccount,
  extra: { balance?: number | null; reconcileStale?: boolean } = {},
) {
  return {
    id: a.id,
    userId: a.userId,
    name: a.name,
    /** El libro: Personal, Negocio u Otro. */
    type: a.type,
    kind: a.kind,
    institution: a.institution,
    last4: a.last4,
    currency: a.currency,
    color: a.color,
    openingBalance: decimalToNumber(a.openingBalance),
    /** El día en que tenía ese saldo: lo anotado antes es historia. null = va antes de todo lo anotado. */
    openingDate: a.openingDate ? toDateKey(a.openingDate) : null,
    /** Último cuadre con el banco (AAAA-MM-DD): hasta ese día todo cuadra. */
    reconciledAt: a.reconciledAt ? toDateKey(a.reconciledAt) : null,
    reconciledBalance:
      a.reconciledBalance === null
        ? null
        : decimalToNumber(a.reconciledBalance),
    /** Momento del cuadre (si fue con el saldo de ese mismo día). */
    reconciledMoment: a.reconciledMoment?.toISOString() ?? null,
    /** Algo de lo ya cuadrado cambió: ya no cuadra. */
    reconcileStale: extra.reconcileStale ?? false,
    /** Es la cuenta con que abre FerFinance. */
    isDefault: Boolean(a.defaultSince) && !a.archivedAt,
    /** Es el saldo en otra moneda de esta tarjeta (null = es una cuenta por sí sola). */
    partOfId: a.partOfId ?? null,
    /** Saldo de hoy. */
    balance: extra.balance ?? null,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
    archivedAt: a.archivedAt?.toISOString() ?? null,
  };
}

const cleanInstitution = (v: string | undefined) =>
  v === undefined ? undefined : v.trim() || null;
const cleanLast4 = (v: string | undefined) =>
  v === undefined ? undefined : v.trim() || null;

const NAME_MAX = 120;
const CURRENCY_WORDS: Record<string, string> = {
  COP: 'pesos',
  USD: 'dólares',
  EUR: 'euros',
};
const currencyWord = (c: string) => CURRENCY_WORDS[c] ?? c;

/** El saldo en otra moneda se llama como su tarjeta, con la moneda: «Mi tarjeta (dólares)». */
export function cardPartName(cardName: string, currency: string) {
  const end = ` (${currencyWord(currency)})`;
  return `${cardName.slice(0, NAME_MAX - end.length).trimEnd()}${end}`;
}

/**
 * Cuentas de FerFinance: las de verdad (ahorros, efectivo, Nequi, tarjetas…) dentro de dos libros separados
 * (Personal y Negocio), con su saldo que se mueve solo y el cuadre con el banco. Borrar una cuenta la archiva
 * (papelera); solo una archivada se puede borrar para siempre.
 */
@Injectable()
export class FernanceAccountsService {
  constructor(
    private prisma: PrismaService,
    private ledger: FernanceLedgerService,
    private keys: FernanceRequestKeysService,
  ) {}

  /** La cuenta, si es tuya (archivada o no). */
  async assertAccount(
    userId: string,
    accountId: string,
  ): Promise<FinanceAccount> {
    const account = await this.prisma.financeAccount.findFirst({
      where: { id: accountId, userId },
    });
    if (!account) throw new NotFoundException('No encontré esa cuenta.');
    return account;
  }

  /** La cuenta, si es tuya y no está archivada: para anotar algo nuevo en ella. */
  async assertActiveAccount(
    userId: string,
    accountId: string,
  ): Promise<FinanceAccount> {
    const account = await this.assertAccount(userId, accountId);
    if (account.archivedAt)
      throw new BadRequestException(
        `La cuenta «${account.name}» está archivada: restáurala para usarla.`,
      );
    return account;
  }

  private async withBalances(userId: string, rows: FinanceAccount[]) {
    if (!rows.length) return [];
    const [balances, stale] = await Promise.all([
      this.ledger.balances(
        userId,
        localTodayKey(),
        rows.map((r) => r.id),
      ),
      this.ledger.staleReconciles(userId, rows),
    ]);
    return rows.map((r) =>
      serializeAccount(r, {
        balance: balances.get(r.id) ?? 0,
        reconcileStale: stale.has(r.id),
      }),
    );
  }

  async list(userId: string, includeArchived = false) {
    const rows = await this.prisma.financeAccount.findMany({
      where: { userId, ...(includeArchived ? {} : { archivedAt: null }) },
      orderBy: { createdAt: 'asc' },
    });
    return this.withBalances(userId, rows);
  }

  async getOne(userId: string, id: string) {
    const [row] = await this.withBalances(userId, [
      await this.assertAccount(userId, id),
    ]);
    return row;
  }

  private assertOpeningDate(dateKey: string | null | undefined) {
    if (dateKey && dateKey > localTodayKey())
      throw new BadRequestException(
        'El saldo inicial no puede ser de una fecha que no ha llegado.',
      );
  }

  /** Aparta la cuenta: el que llega después espera y lee el saldo que dejó el primero. */
  private async lock(
    tx: Prisma.TransactionClient,
    userId: string,
    id: string,
  ): Promise<void> {
    await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM \`FinanceAccount\` WHERE id = ${id} AND userId = ${userId} FOR UPDATE`;
  }

  async create(userId: string, dto: CreateFinanceAccountDto) {
    this.assertOpeningDate(dto.openingDate);
    const kind = dto.kind ?? FinanceAccountKind.OTHER;
    if (dto.foreign && kind !== FinanceAccountKind.CREDIT_CARD)
      throw new BadRequestException(
        'Solo una tarjeta de crédito lleva dos monedas. Para plata en otra moneda, crea otra cuenta.',
      );
    // La tarjeta y su saldo en la otra moneda se crean juntos, o no se crea ninguno.
    const id = await this.prisma.$transaction(async (tx) => {
      const row = await tx.financeAccount.create({
        data: {
          userId,
          name: dto.name.trim(),
          type: dto.type,
          kind,
          color: dto.color ?? '#D4AF37',
          institution: cleanInstitution(dto.institution) ?? null,
          last4: cleanLast4(dto.last4) ?? null,
          currency: dto.currency ?? 'COP',
          openingBalance:
            dto.openingBalance !== undefined
              ? roundIn(dto.currency, dto.openingBalance)
              : 0,
          openingDate: dto.openingDate ? parseDateKey(dto.openingDate) : null,
        },
      });
      if (dto.foreign)
        await this.createPart(tx, row, {
          ...dto.foreign,
          openingDate: dto.foreign.openingDate ?? dto.openingDate ?? null,
        });
      return row.id;
    });
    return this.getOne(userId, id);
  }

  /** El saldo de una tarjeta en otra moneda. Los días, la franquicia y la cuenta de pago son los de la tarjeta. */
  private async createPart(
    tx: Prisma.TransactionClient,
    card: FinanceAccount,
    dto: AddCardCurrencyDto,
  ) {
    this.assertOpeningDate(dto.openingDate);
    const taken = await tx.financeAccount.findMany({
      where: { partOfId: card.id, userId: card.userId, archivedAt: null },
    });
    if ([card, ...taken].some((a) => a.currency === dto.currency))
      throw new BadRequestException(
        `«${card.name}» ya lleva su saldo en ${currencyWord(dto.currency)}.`,
      );
    const profile = await tx.creditCardProfile.findUnique({
      where: { accountId: card.id },
    });
    const part = await tx.financeAccount.create({
      data: {
        userId: card.userId,
        partOfId: card.id,
        name: cardPartName(card.name, dto.currency),
        type: card.type,
        kind: card.kind,
        color: card.color,
        institution: card.institution,
        last4: card.last4,
        currency: dto.currency,
        openingBalance: roundIn(dto.currency, dto.openingBalance ?? 0),
        openingDate: dto.openingDate ? parseDateKey(dto.openingDate) : null,
        // Siempre después de su tarjeta en las listas.
        createdAt: new Date(
          Math.max(Date.now(), card.createdAt.getTime() + 1000),
        ),
      },
    });
    if (profile)
      await tx.creditCardProfile.create({
        data: {
          userId: card.userId,
          accountId: part.id,
          statementDay: profile.statementDay,
          dueDay: profile.dueDay,
          franchise: profile.franchise,
          payFromAccountId: profile.payFromAccountId,
          extraEffect: profile.extraEffect,
        },
      });
  }

  /** Una tarjeta que ya existe empieza a llevar también otra moneda. */
  async addCurrency(userId: string, id: string, dto: AddCardCurrencyDto) {
    const account = await this.assertActiveAccount(userId, id);
    if (account.kind !== FinanceAccountKind.CREDIT_CARD || account.partOfId)
      throw new BadRequestException(
        'Solo a una tarjeta de crédito se le agrega otra moneda.',
      );
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, userId, id);
      await this.createPart(tx, account, dto);
    });
    return this.getOne(userId, id);
  }

  /** Lo que es de toda la tarjeta (nombre, libro, color, banco y dígitos) pasa a sus saldos en otras monedas. */
  private async syncParts(
    tx: Prisma.TransactionClient,
    card: FinanceAccount,
    dto: UpdateFinanceAccountDto,
  ) {
    const parts = await tx.financeAccount.findMany({
      where: { userId: card.userId, partOfId: card.id },
    });
    if (!parts.length) return;
    if (dto.kind && dto.kind !== FinanceAccountKind.CREDIT_CARD)
      throw new BadRequestException(
        `«${card.name}» también lleva saldo en ${currencyWord(parts[0].currency)}: tiene que seguir como tarjeta de crédito.`,
      );
    if (dto.currency && parts.some((p) => p.currency === dto.currency))
      throw new BadRequestException(
        `«${card.name}» ya lleva su saldo en ${currencyWord(dto.currency)}.`,
      );
    for (const p of parts)
      await tx.financeAccount.update({
        where: { id: p.id },
        data: {
          name: dto.name
            ? cardPartName(dto.name.trim(), p.currency)
            : undefined,
          type: dto.type,
          color: dto.color,
          institution: cleanInstitution(dto.institution),
          last4: cleanLast4(dto.last4),
        },
      });
  }

  /**
   * La moneda de una cuenta solo cambia mientras no tenga nada anotado: cambiarla después convertiría lo que ya
   * pasó sin ninguna tasa.
   */
  private async assertCurrencyChangeable(userId: string, id: string) {
    const [txs, credits, recurrings, purchases] = await Promise.all([
      this.prisma.financeTransaction.count({
        where: { userId, OR: [{ accountId: id }, { toAccountId: id }] },
      }),
      this.prisma.credit.count({ where: { userId, accountId: id } }),
      this.prisma.financeRecurring.count({
        where: { userId, OR: [{ accountId: id }, { toAccountId: id }] },
      }),
      this.prisma.creditCardPurchase.count({
        where: { userId, accountId: id },
      }),
    ]);
    if (txs + credits + recurrings + purchases > 0)
      throw new BadRequestException(
        'La moneda se cambia solo si la cuenta no tiene movimientos, créditos, fijos ni compras. Crea una cuenta nueva en la otra moneda.',
      );
  }

  /**
   * Cambia los datos de una cuenta. Cambiar el saldo inicial (o su fecha) mueve el saldo de todos los días: si la cuenta
   * ya tiene movimientos, primero responde 409 con lo que pasaría y solo lo guarda si viene confirmado. Cada cambio
   * queda en su historial.
   */
  async update(userId: string, id: string, dto: UpdateFinanceAccountDto) {
    const account = await this.assertAccount(userId, id);
    const currency = dto.currency ?? account.currency;
    // Del saldo en otra moneda solo se cambia ese saldo: lo demás es de toda la tarjeta.
    if (
      account.partOfId &&
      [
        dto.name,
        dto.type,
        dto.kind,
        dto.color,
        dto.institution,
        dto.last4,
        dto.currency,
      ].some((v) => v !== undefined)
    )
      throw new BadRequestException(
        `«${account.name}» es parte de una tarjeta: el nombre y los demás datos se cambian en la tarjeta.`,
      );
    if (dto.currency && dto.currency !== account.currency)
      await this.assertCurrencyChangeable(userId, id);
    this.assertOpeningDate(dto.openingDate);
    const data: Prisma.FinanceAccountUpdateInput = {
      name: dto.name?.trim(),
      type: dto.type,
      kind: dto.kind,
      color: dto.color,
      institution: cleanInstitution(dto.institution),
      last4: cleanLast4(dto.last4),
      currency: dto.currency,
    };
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, userId, id);
      const now = await tx.financeAccount.findFirstOrThrow({
        where: { id, userId },
      });
      await this.syncParts(tx, now, dto);
      const previous = {
        balance: decimalToNumber(now.openingBalance),
        date: now.openingDate ? toDateKey(now.openingDate) : null,
      };
      const next = {
        balance:
          dto.openingBalance !== undefined
            ? roundIn(currency, dto.openingBalance)
            : previous.balance,
        date: dto.openingDate !== undefined ? dto.openingDate : previous.date,
      };
      if (next.balance === previous.balance && next.date === previous.date) {
        await tx.financeAccount.update({ where: { id }, data });
        return;
      }
      const today = localTodayKey();
      const read = async (row: FinanceAccount) => ({
        today:
          (await this.ledger.balances(userId, today, [id], null, tx)).get(id) ??
          0,
        stale: (await this.ledger.staleReconciles(userId, [row], tx)).has(id),
      });
      const before = await read(now);
      const saved = await tx.financeAccount.update({
        where: { id },
        data: {
          ...data,
          openingBalance: next.balance,
          openingDate: next.date ? parseDateKey(next.date) : null,
        },
      });
      const after = await read(saved);
      const breaksReconcile = after.stale && !before.stale;
      // El error deshace todo lo de arriba: nada queda guardado hasta que se confirma.
      if (
        !dto.confirmOpening &&
        (after.today !== before.today || breaksReconcile) &&
        (await this.hasMovements(tx, userId, id))
      )
        throw new ConflictException({
          statusCode: 409,
          code: 'OPENING_CHANGE',
          message:
            `Con ese cambio, el saldo de hoy de «${now.name}» pasa de ${fmtMoney(before.today, currency)} a ${fmtMoney(after.today, currency)}, y también cambian los saldos de los días anteriores.` +
            (breaksReconcile && now.reconciledAt
              ? ` El cuadre con el banco del ${longDateEs(toDateKey(now.reconciledAt))} dejaría de coincidir.`
              : ''),
          before: before.today,
          after: after.today,
          breaksReconcile,
        });
      await tx.financeOpeningChange.create({
        data: {
          userId,
          accountId: id,
          previousBalance: previous.balance,
          previousDate: previous.date ? parseDateKey(previous.date) : null,
          newBalance: next.balance,
          newDate: next.date ? parseDateKey(next.date) : null,
          todayBefore: before.today,
          todayAfter: after.today,
        },
      });
    });
    return this.getOne(userId, id);
  }

  /** ¿Tiene algo anotado que mueva su saldo? */
  private async hasMovements(
    tx: Prisma.TransactionClient,
    userId: string,
    id: string,
  ) {
    const [txs, payments, paid] = await Promise.all([
      tx.financeTransaction.count({
        where: { userId, OR: [{ accountId: id }, { toAccountId: id }] },
      }),
      tx.creditPayment.count({
        where: { userId, accountId: id, ...ACTIVE_PAYMENT },
      }),
      tx.creditInstallment.count({
        where: paidWithPagarWhere(userId, { accountIds: [id] }),
      }),
    ]);
    return txs + payments + paid > 0;
  }

  /** Los cambios del saldo inicial, el último primero. */
  async openingChanges(userId: string, id: string) {
    await this.assertAccount(userId, id);
    const rows = await this.prisma.financeOpeningChange.findMany({
      where: { userId, accountId: id },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return rows.map(serializeOpeningChange);
  }

  /**
   * Cuadrar con el banco: con el saldo que dice el banco, crea el ajuste que falte y marca «revisado hasta aquí».
   * El ajuste queda en la fecha del saldo, así que los saldos de después también cuadran.
   * Si el saldo es de hoy, se guarda el momento: lo que se anote después ese mismo día ya no estaba en el saldo
   * del banco y no daña el cuadre. Si es de un día que ya pasó, ese día está cerrado: cualquier cambio lo daña.
   * El mismo cuadre enviado dos veces se hace una sola vez, y dos a la vez se hacen uno después del otro.
   */
  async reconcile(userId: string, id: string, dto: ReconcileAccountDto) {
    const account = await this.assertActiveAccount(userId, id);
    const todayKey = localTodayKey();
    const dateKey = dto.date ?? todayKey;
    if (dateKey > todayKey)
      throw new BadRequestException(
        'El saldo del banco no puede ser de una fecha que no ha llegado.',
      );
    const openingKey = account.openingDate
      ? toDateKey(account.openingDate)
      : null;
    if (openingKey && dateKey < openingKey)
      throw new BadRequestException(
        `El saldo inicial de «${account.name}» es del ${longDateEs(openingKey)}: cuádrala con un saldo de ese día o de después.`,
      );
    const bank = roundIn(account.currency, dto.balance);
    const request = {
      userId,
      kind: 'RECONCILE' as const,
      key: dto.idempotencyKey,
      body: { accountId: id, balance: bank, date: dateKey },
    };
    const prior = await this.keys.prior(request);
    if (prior) return this.reconcileResult(userId, id, prior.id, bank, true);
    const saved = await this.keys.once(
      request,
      async (tx) => {
        const current =
          (await this.ledger.balances(userId, dateKey, [id], null, tx)).get(
            id,
          ) ?? 0;
        const diff = roundMoney(bank - current);
        // En pesos, un ajuste de menos de $ 1 no vale la pena; en dólares o euros, sí cuentan los centavos.
        const adjust =
          Math.abs(diff) >= (account.currency === 'COP' ? 1 : 0.01);
        const moment = new Date();
        const adjustment = adjust
          ? await tx.financeTransaction.create({
              data: {
                userId,
                type: FinanceTxType.ADJUSTMENT,
                accountId: account.id,
                amount: diff,
                date: parseDateKey(dateKey),
                note: 'Cuadre con el banco',
                source: FinanceTxSource.RECONCILE,
                createdAt: moment,
              },
            })
          : null;
        await tx.financeAccount.update({
          where: { id },
          data: {
            reconciledAt: parseDateKey(dateKey),
            reconciledBalance: bank,
            reconciledMoment: dateKey === todayKey ? moment : null,
          },
        });
        return adjustment?.id ?? null;
      },
      (tx) => this.lock(tx, userId, id),
    );
    return this.reconcileResult(userId, id, saved.id, bank, saved.duplicate);
  }

  private async reconcileResult(
    userId: string,
    id: string,
    adjustmentId: string | null,
    bank: number,
    duplicate: boolean,
  ) {
    const row = adjustmentId
      ? await this.prisma.financeTransaction.findFirst({
          where: { id: adjustmentId, userId },
          select: { amount: true },
        })
      : null;
    const adjustment = row ? decimalToNumber(row.amount) : 0;
    return {
      account: await this.getOne(userId, id),
      /** Lo que se ajustó (+ subió, − bajó, 0 ya cuadraba). */
      adjustment,
      /** El saldo que tenía FerFinance ese día, antes del ajuste. */
      previousBalance: roundMoney(bank - adjustment),
      /** Ese cuadre ya se había guardado: no se hizo otra vez. */
      duplicate,
    };
  }

  /** Mandar a la papelera. */
  async archive(userId: string, id: string) {
    const account = await this.assertAccount(userId, id);
    if (account.archivedAt) return serializeAccount(account);
    const archivedAt = new Date();
    // Una tarjeta se va a la papelera con todos sus saldos (con la misma hora, para volver juntos).
    await this.prisma.financeAccount.updateMany({
      where: { userId, archivedAt: null, OR: [{ id }, { partOfId: id }] },
      data: { archivedAt, defaultSince: null },
    });
    return serializeAccount(await this.assertAccount(userId, id));
  }

  /** Con qué cuenta abre FerFinance: una sola, o ninguna (abre con todas). No toca saldos ni movimientos. */
  async setDefault(userId: string, accountId: string | null) {
    if (accountId) {
      const account = await this.assertActiveAccount(userId, accountId);
      accountId = account.partOfId ?? account.id;
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.financeAccount.updateMany({
        where: { userId, defaultSince: { not: null } },
        data: { defaultSince: null },
      });
      if (accountId)
        await tx.financeAccount.updateMany({
          where: { id: accountId, userId, archivedAt: null },
          data: { defaultSince: new Date() },
        });
    });
    return this.list(userId);
  }

  async restore(userId: string, id: string) {
    const account = await this.assertAccount(userId, id);
    if (!account.archivedAt) return this.getOne(userId, id);
    if (account.partOfId) {
      const card = await this.assertAccount(userId, account.partOfId);
      if (card.archivedAt)
        throw new BadRequestException(
          `Restaura la tarjeta «${card.name}»: este saldo vuelve con ella.`,
        );
      const same = await this.prisma.financeAccount.count({
        where: {
          userId,
          partOfId: card.id,
          currency: account.currency,
          archivedAt: null,
        },
      });
      if (same || card.currency === account.currency)
        throw new BadRequestException(
          `«${card.name}» ya lleva su saldo en ${currencyWord(account.currency)}.`,
        );
    }
    // Con la tarjeta vuelven los saldos que se fueron con ella (no uno que se había quitado antes).
    await this.prisma.financeAccount.updateMany({
      where: {
        userId,
        OR: [{ id }, { partOfId: id, archivedAt: account.archivedAt }],
      },
      data: { archivedAt: null },
    });
    return this.getOne(userId, id);
  }

  /**
   * Borrar para siempre, con sus movimientos. Solo desde la papelera. Las transferencias con otras cuentas no se
   * pierden: quedan como un ajuste en la otra cuenta, por lo que de verdad entró o salió de ella y en su moneda. Así su
   * saldo no cambia y no aparecen ingresos ni gastos que nunca hubo.
   */
  async purge(userId: string, id: string) {
    const account = await this.assertAccount(userId, id);
    if (!account.archivedAt)
      throw new BadRequestException(
        'Primero archiva la cuenta; desde la papelera se borra para siempre.',
      );
    await this.prisma.$transaction(async (tx) => {
      // Una tarjeta se borra con sus saldos en otras monedas.
      const parts = await tx.financeAccount.findMany({
        where: { userId, partOfId: id },
      });
      for (const a of [...parts, account]) await this.purgeOne(tx, userId, a);
    });
    return { ok: true };
  }

  private async purgeOne(
    tx: Prisma.TransactionClient,
    userId: string,
    account: FinanceAccount,
  ) {
    const id = account.id;
    // Lo de los créditos no se borra con la cuenta: se perdería su historia o cambiarían los saldos de otras cuentas.
    const [credits, payments, paidFrom] = await Promise.all([
      tx.credit.count({ where: { userId, accountId: id } }),
      tx.creditPayment.count({
        where: { userId, accountId: id, status: CreditPaymentStatus.ACTIVE },
      }),
      tx.creditInstallment.count({
        where: {
          paidAccountId: id,
          status: InstallmentStatus.PAID,
          credit: { userId },
        },
      }),
    ]);
    if (credits || payments || paidFrom) {
      const parts = [
        credits ? `${credits} ${credits === 1 ? 'crédito' : 'créditos'}` : '',
        payments
          ? `${payments} ${payments === 1 ? 'pago' : 'pagos'} de créditos`
          : '',
        paidFrom
          ? `${paidFrom} ${paidFrom === 1 ? 'cuota pagada' : 'cuotas pagadas'} desde ella`
          : '',
      ].filter(Boolean);
      const list =
        parts.length > 1
          ? `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}`
          : parts[0];
      throw new BadRequestException(
        `No la borro para siempre: tiene ${list}. Pásalos a otra cuenta primero (cambia la cuenta en el crédito, en el pago o en la cuota), así no se pierde su historia ni cambian los saldos de las otras cuentas.`,
      );
    }
    // Los pagos reversados no movieron plata: quedan en la cuenta de su crédito.
    const reversed = await tx.creditPayment.findMany({
      where: { userId, accountId: id },
      select: { id: true, credit: { select: { accountId: true } } },
    });
    for (const p of reversed)
      await tx.creditPayment.update({
        where: { id: p.id },
        data: { accountId: p.credit.accountId },
      });
    const transfers = await tx.financeTransaction.findMany({
      where: {
        userId,
        type: FinanceTxType.TRANSFER,
        OR: [{ accountId: id }, { toAccountId: id }],
      },
    });
    for (const t of transfers) {
      if (t.accountId === id && t.toAccountId && t.toAccountId !== id) {
        await tx.financeTransaction.update({
          where: { id: t.id },
          data: {
            type: FinanceTxType.ADJUSTMENT,
            accountId: t.toAccountId,
            toAccountId: null,
            // Entre monedas distintas, a la otra cuenta le entró `toAmount`, no lo que salió de esta.
            amount: t.toAmount ?? t.amount,
            toAmount: null,
            fxRate: null,
            note:
              t.note ??
              `Transferencia desde «${account.name}» (cuenta borrada)`,
          },
        });
      } else if (t.toAccountId === id && t.accountId !== id) {
        await tx.financeTransaction.update({
          where: { id: t.id },
          data: {
            type: FinanceTxType.ADJUSTMENT,
            toAccountId: null,
            amount: t.amount.negated(),
            toAmount: null,
            fxRate: null,
            note:
              t.note ?? `Transferencia a «${account.name}» (cuenta borrada)`,
          },
        });
      }
    }
    await tx.financeAccount.delete({ where: { id } });
  }
}
