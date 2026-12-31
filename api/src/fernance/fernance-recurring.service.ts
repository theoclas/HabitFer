import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  FinanceAccountKind,
  FinanceOccurrenceStatus,
  FinanceRecurrence,
  FinanceTxSource,
  FinanceTxType,
  FinanceWeekendShift,
  Prisma,
  type FinanceAccount,
  type FinanceAccountType,
  type FinanceRecurring,
} from '@prisma/client';
import {
  localDateKey,
  localTodayKey,
  parseDateKey,
  toDateKey,
} from '../common/date.utils';
import { PrismaService } from '../prisma/prisma.service';
import {
  ConfirmRecurringDto,
  CreateRecurringDto,
  LinkRecurringDto,
  OccurrenceDto,
  UpdateRecurringDto,
} from './dto/recurring.dto';
import {
  addDaysKey,
  isOccurrenceDue,
  longDateEs,
  occurrencesBetween,
  shiftWeekend,
  timesPerMonth,
  type DateKey,
  type RecurrenceRule,
} from './engine';
import { runEngine } from './fernance-credit-finance.utils';
import {
  MATCH_DAYS,
  PENDING_LOOKBACK_DAYS,
  pendingOccurrences,
  ruleOf,
} from './fernance-recurrence.utils';
import { isExtraRecurring } from './fernance-income.utils';
import { isUniqueViolation } from './fernance-request-keys.service';
import { decimalToNumber, roundIn, roundMoney } from './fernance.utils';
import { FernanceAccountsService } from './fernance-accounts.service';
import {
  clean,
  crossCurrency,
  FernanceTransactionsService,
} from './fernance-transactions.service';

export { PENDING_LOOKBACK_DAYS, pendingOccurrences, ruleOf };

type RecurringRow = FinanceRecurring & {
  account: FinanceAccount;
  toAccount: FinanceAccount | null;
  category: {
    id: string;
    name: string;
    icon: string | null;
    systemKey?: string | null;
  } | null;
  occurrences: {
    dueDate: Date;
    status: FinanceOccurrenceStatus;
    transactionId: string | null;
    linked: boolean;
  }[];
};

/**
 * Las veces que tocaban mientras un fijo estuvo pausado (desde el día en que se pausó hasta ayer) y no se hicieron: al
 * reanudarlo pueden quedar saltadas, porque no aplicaron.
 */
export function pausedOccurrences(
  rule: RecurrenceRule,
  done: Set<string>,
  pausedOn: DateKey,
  today: DateKey,
) {
  const until = addDaysKey(today, -1);
  if (until < pausedOn) return [];
  return occurrencesBetween(rule, pausedOn, until).filter(
    (o) => !done.has(o.dueDate),
  );
}

const INCLUDE = {
  account: true,
  toAccount: true,
  category: { select: { id: true, name: true, icon: true, systemKey: true } },
  occurrences: {
    select: {
      dueDate: true,
      status: true,
      transactionId: true,
      linked: true,
    },
    orderBy: { dueDate: 'desc' },
    take: 60,
  },
} satisfies Prisma.FinanceRecurringInclude;

/**
 * Lo que se repite: la quincena, el arriendo, la prima de junio, el ahorro programado. Es una proyección: no mueve
 * plata ni toca el saldo hasta que confirmas cada vez, y entonces crea un solo movimiento real (una vez por fecha,
 * aunque se confirme dos veces). Borrar ese movimiento deja la vez otra vez por confirmar.
 */
@Injectable()
export class FernanceRecurringService {
  constructor(
    private prisma: PrismaService,
    private accounts: FernanceAccountsService,
    private transactions: FernanceTransactionsService,
  ) {}

  serialize(r: RecurringRow, today: DateKey) {
    const rule = ruleOf(r);
    const done = new Set(r.occurrences.map((o) => toDateKey(o.dueDate)));
    const archived = r.archivedAt !== null;
    // La próxima vez que falta: desde hoy, sin las ya confirmadas o saltadas (la de hoy, si ya se confirmó).
    const next = archived
      ? null
      : (runEngine(() =>
          occurrencesBetween(rule, today, addDaysKey(today, 800)),
        ).find((o) => !done.has(o.dueDate)) ?? null);
    const pending = archived ? [] : pendingOccurrences(rule, done, today);
    const amount = decimalToNumber(r.amount);
    const last = r.occurrences.find(
      (o) => o.status === FinanceOccurrenceStatus.CONFIRMED,
    );
    return {
      id: r.id,
      type: r.type,
      name: r.name,
      amount,
      estimated: r.estimated,
      family: r.family,
      /** No cuenta como ingreso de cada mes (prima, cesantías, lo de una sola vez). */
      extraordinary: isExtraRecurring(r),
      /** Lo que marcó la persona (null = automático). */
      extraordinaryChoice: r.extraordinary ?? null,
      accountId: r.accountId,
      accountName: r.account.name,
      accountKind: r.account.kind,
      currency: r.account.currency,
      toAccountId: r.toAccountId,
      toAccountName: r.toAccount?.name ?? null,
      toAccountKind: r.toAccount?.kind ?? null,
      toCurrency: r.toAccount?.currency ?? null,
      categoryId: r.categoryId,
      categoryName: r.category?.name ?? null,
      categoryIcon: r.category?.icon ?? null,
      frequency: r.frequency,
      intervalCount: r.intervalCount,
      dayOfMonth: r.dayOfMonth,
      secondDay: r.secondDay,
      month: r.month,
      startDate: toDateKey(r.startDate),
      endDate: r.endDate ? toDateKey(r.endDate) : null,
      weekendShift: r.weekendShift,
      note: r.note,
      archived,
      /** Lo que pesa en un mes típico (la quincena dos veces, la prima 1/12). */
      monthly: roundMoney(amount * timesPerMonth(rule)),
      next,
      /** Veces que ya pasaron sin confirmar ni saltar (de los últimos dos meses). */
      pending,
      lastConfirmed: last
        ? {
            dueDate: toDateKey(last.dueDate),
            transactionId: last.transactionId,
            linked: last.linked,
          }
        : null,
      occurrences: r.occurrences.slice(0, 12).map((o) => ({
        dueDate: toDateKey(o.dueDate),
        status: o.status,
        transactionId: o.transactionId,
        /** Se marcó con un movimiento que ya estaba anotado: al deshacer, ese movimiento se queda. */
        linked: o.linked,
      })),
    };
  }

  /** Los fijos de un libro (o todos), con la siguiente vez y lo que falta por confirmar. */
  async list(userId: string, book?: FinanceAccountType, archived = false) {
    const rows = await this.prisma.financeRecurring.findMany({
      where: {
        userId,
        archivedAt: archived ? { not: null } : null,
        ...(book ? { account: { type: book } } : {}),
      },
      include: INCLUDE,
      orderBy: [{ type: 'asc' }, { createdAt: 'asc' }],
    });
    const today = localTodayKey();
    return rows.map((r) => this.serialize(r, today));
  }

  private async assertRecurring(userId: string, id: string) {
    const row = await this.prisma.financeRecurring.findFirst({
      where: { id, userId },
      include: INCLUDE,
    });
    if (!row) throw new NotFoundException('No encontré ese fijo.');
    return row;
  }

  async getOne(userId: string, id: string) {
    return this.serialize(
      await this.assertRecurring(userId, id),
      localTodayKey(),
    );
  }

  /** Revisa cuentas, categoría y regla; devuelve lo que se guarda. */
  private async checked(
    userId: string,
    input: {
      type: FinanceTxType;
      name: string;
      amount: number;
      estimated: boolean;
      family: boolean;
      extraordinary: boolean | null;
      accountId: string;
      toAccountId: string | null;
      categoryId: string | null;
      frequency: FinanceRecurrence;
      intervalCount: number;
      dayOfMonth: number | null;
      secondDay: number | null;
      month: number | null;
      startDate: string;
      endDate: string | null;
      weekendShift: FinanceWeekendShift;
      note: string | null;
    },
    current?: {
      accountId: string;
      toAccountId: string | null;
      categoryId: string | null;
    },
  ) {
    const account =
      current && current.accountId === input.accountId
        ? await this.accounts.assertAccount(userId, input.accountId)
        : await this.accounts.assertActiveAccount(userId, input.accountId);
    let toAccountId: string | null = null;
    if (input.type === FinanceTxType.TRANSFER) {
      if (!input.toAccountId)
        throw new BadRequestException('Elige a qué cuenta llega la plata.');
      if (input.toAccountId === input.accountId)
        throw new BadRequestException(
          'La cuenta de salida y la de llegada deben ser distintas.',
        );
      const to =
        current && current.toAccountId === input.toAccountId
          ? await this.accounts.assertAccount(userId, input.toAccountId)
          : await this.accounts.assertActiveAccount(userId, input.toAccountId);
      toAccountId = to.id;
    }
    const categoryId =
      input.type === FinanceTxType.TRANSFER || !input.categoryId
        ? null
        : await this.transactions.checkCategory(
            userId,
            input.categoryId,
            input.type,
            current?.categoryId ?? null,
          );
    if (input.endDate && input.endDate < input.startDate)
      throw new BadRequestException('La fecha final va después del inicio.');
    if (input.frequency === FinanceRecurrence.SEMIMONTHLY) {
      const first = input.dayOfMonth ?? 15;
      const second = input.secondDay ?? 30;
      if (second <= first)
        throw new BadRequestException(
          'En la quincena, el segundo día va después del primero.',
        );
    }
    const rule: RecurrenceRule = {
      frequency: input.frequency,
      startDate: input.startDate,
      endDate: input.endDate,
      intervalCount: input.intervalCount,
      dayOfMonth: input.dayOfMonth,
      secondDay: input.secondDay,
      month: input.month,
      weekendShift: input.weekendShift,
    };
    runEngine(() => occurrencesBetween(rule, input.startDate, input.startDate));
    return {
      type: input.type,
      name: input.name.trim().slice(0, 80),
      amount: roundIn(account.currency, input.amount),
      estimated: input.estimated,
      // Solo un gasto o una transferencia es responsabilidad familiar; un ingreso nunca.
      family: input.type === FinanceTxType.INCOME ? false : input.family,
      // Y solo un ingreso puede ser extraordinario.
      extraordinary:
        input.type === FinanceTxType.INCOME ? input.extraordinary : null,
      accountId: account.id,
      toAccountId,
      categoryId,
      frequency: input.frequency,
      intervalCount: input.intervalCount,
      dayOfMonth: input.dayOfMonth,
      secondDay:
        input.frequency === FinanceRecurrence.SEMIMONTHLY
          ? input.secondDay
          : null,
      month: input.frequency === FinanceRecurrence.YEARLY ? input.month : null,
      startDate: parseDateKey(input.startDate),
      endDate: input.endDate ? parseDateKey(input.endDate) : null,
      weekendShift: input.weekendShift,
      note: input.note,
    };
  }

  async create(userId: string, dto: CreateRecurringDto) {
    const data = await this.checked(userId, {
      type: dto.type as FinanceTxType,
      name: dto.name,
      amount: dto.amount,
      estimated: dto.estimated ?? false,
      family: dto.family ?? false,
      extraordinary: dto.extraordinary ?? null,
      accountId: dto.accountId,
      toAccountId: dto.toAccountId ?? null,
      categoryId: dto.categoryId ?? null,
      frequency: dto.frequency as FinanceRecurrence,
      intervalCount: dto.intervalCount ?? 1,
      dayOfMonth: dto.dayOfMonth ?? null,
      secondDay: dto.secondDay ?? null,
      month: dto.month ?? null,
      startDate: dto.startDate,
      endDate: dto.endDate ?? null,
      weekendShift: (dto.weekendShift ?? 'NONE') as FinanceWeekendShift,
      note: clean(dto.note, 300) ?? null,
    });
    const row = await this.prisma.financeRecurring.create({
      data: { ...data, userId },
    });
    return this.getOne(userId, row.id);
  }

  /**
   * Cambia un fijo. Lo ya confirmado no cambia (son movimientos reales); lo que viene se proyecta con lo nuevo. El
   * tipo no cambia: un ingreso que pasa a gasto es otro fijo.
   */
  async update(userId: string, id: string, dto: UpdateRecurringDto) {
    const row = await this.assertRecurring(userId, id);
    const pick = <T>(v: T | undefined, cur: T) => (v === undefined ? cur : v);
    const data = await this.checked(
      userId,
      {
        type: row.type,
        name: dto.name ?? row.name,
        amount: dto.amount ?? decimalToNumber(row.amount),
        estimated: dto.estimated ?? row.estimated,
        family: dto.family ?? row.family,
        extraordinary: pick(dto.extraordinary, row.extraordinary),
        accountId: dto.accountId ?? row.accountId,
        toAccountId: pick(dto.toAccountId, row.toAccountId),
        categoryId: pick(dto.categoryId, row.categoryId),
        frequency: (dto.frequency ?? row.frequency) as FinanceRecurrence,
        // Al cambiar de «cada 50 días» a «cada mes» el 50 no se hereda.
        intervalCount:
          dto.intervalCount ??
          (dto.frequency && (dto.frequency as string) !== row.frequency
            ? 1
            : row.intervalCount),
        dayOfMonth: pick(dto.dayOfMonth, row.dayOfMonth),
        secondDay: pick(dto.secondDay, row.secondDay),
        month: pick(dto.month, row.month),
        startDate: dto.startDate ?? toDateKey(row.startDate),
        endDate: pick(dto.endDate, row.endDate ? toDateKey(row.endDate) : null),
        weekendShift: (dto.weekendShift ??
          row.weekendShift) as FinanceWeekendShift,
        note:
          dto.note !== undefined ? (clean(dto.note, 300) ?? null) : row.note,
      },
      {
        accountId: row.accountId,
        toAccountId: row.toAccountId,
        categoryId: row.categoryId,
      },
    );
    await this.prisma.financeRecurring.update({ where: { id }, data });
    return this.getOne(userId, id);
  }

  /** Pausar: ya no proyecta. Lo confirmado se queda en los movimientos. */
  async archive(userId: string, id: string) {
    await this.assertRecurring(userId, id);
    await this.prisma.financeRecurring.update({
      where: { id },
      data: { archivedAt: new Date() },
    });
    return this.getOne(userId, id);
  }

  async restore(
    userId: string,
    id: string,
    opts: { skipPaused?: boolean } = {},
  ) {
    const row = await this.assertRecurring(userId, id);
    if (row.account.archivedAt)
      throw new BadRequestException(
        `La cuenta «${row.account.name}» está archivada: restáurala primero.`,
      );
    // Lo que tocaba mientras estuvo pausado no se cobra al volver: esas veces quedan saltadas (no aplicaron).
    const skipped =
      opts.skipPaused && row.archivedAt
        ? runEngine(() =>
            pausedOccurrences(
              ruleOf(row),
              new Set(row.occurrences.map((o) => toDateKey(o.dueDate))),
              localDateKey(row.archivedAt as Date),
              localTodayKey(),
            ),
          )
        : [];
    await this.prisma.$transaction([
      ...(skipped.length
        ? [
            this.prisma.financeRecurringOccurrence.createMany({
              data: skipped.map((o) => ({
                userId,
                recurringId: id,
                dueDate: parseDateKey(o.dueDate),
                status: FinanceOccurrenceStatus.SKIPPED,
              })),
              skipDuplicates: true,
            }),
          ]
        : []),
      this.prisma.financeRecurring.update({
        where: { id },
        data: { archivedAt: null },
      }),
    ]);
    return this.getOne(userId, id);
  }

  private assertDue(row: RecurringRow, dueDate: string) {
    if (!runEngine(() => isOccurrenceDue(ruleOf(row), dueDate)))
      throw new BadRequestException(
        `El ${longDateEs(dueDate)} no le toca a «${row.name}».`,
      );
  }

  /**
   * Confirma una vez: crea el movimiento real. Si esa vez ya está confirmada (doble clic, reintento o dos pedidos a
   * la vez), no crea otro: devuelve el que ya existe.
   */
  async confirm(userId: string, id: string, dto: ConfirmRecurringDto) {
    const row = await this.assertRecurring(userId, id);
    this.assertDue(row, dto.dueDate);
    const dueDate = parseDateKey(dto.dueDate);
    const existing = await this.prisma.financeRecurringOccurrence.findUnique({
      where: { recurringId_dueDate: { recurringId: id, dueDate } },
    });
    if (existing?.status === FinanceOccurrenceStatus.CONFIRMED)
      return {
        alreadyConfirmed: true,
        recurring: await this.getOne(userId, id),
      };

    const account = await this.accounts.assertActiveAccount(
      userId,
      row.accountId,
    );
    const toAccount = row.toAccountId
      ? await this.accounts.assertActiveAccount(userId, row.toAccountId)
      : null;
    const amount = roundIn(
      account.currency,
      dto.amount ?? decimalToNumber(row.amount),
    );
    const fx = crossCurrency(account, toAccount, amount, dto.toAmount);
    const date = dto.date ?? shiftWeekend(dto.dueDate, row.weekendShift);
    // La categoría solo si sigue activa (una archivada no se usa en movimientos nuevos).
    const categoryId =
      row.category && row.type !== FinanceTxType.TRANSFER
        ? ((
            await this.prisma.financeCategory.findFirst({
              where: { id: row.category.id, userId, archivedAt: null },
              select: { id: true },
            })
          )?.id ?? null)
        : null;
    try {
      await this.prisma.$transaction(async (tx) => {
        if (existing)
          await tx.financeRecurringOccurrence.deleteMany({
            where: { id: existing.id },
          });
        // Primero la vez: si otro pedido la confirmó al mismo tiempo, la llave única frena este y no queda doble.
        const occurrence = await tx.financeRecurringOccurrence.create({
          data: {
            userId,
            recurringId: id,
            dueDate,
            status: FinanceOccurrenceStatus.CONFIRMED,
          },
        });
        const movement = await tx.financeTransaction.create({
          data: {
            userId,
            type: row.type,
            accountId: account.id,
            toAccountId: toAccount?.id ?? null,
            amount,
            toAmount: fx.toAmount,
            fxRate: fx.fxRate,
            date: parseDateKey(date),
            categoryId,
            merchant: row.type === FinanceTxType.TRANSFER ? null : row.name,
            note:
              row.type === FinanceTxType.TRANSFER
                ? (row.note ?? row.name)
                : row.note,
            source: FinanceTxSource.MANUAL,
            // Lo que es el fijo hoy queda en el movimiento, aunque después cambie.
            extraordinary:
              row.type === FinanceTxType.INCOME ? isExtraRecurring(row) : null,
          },
        });
        await tx.financeRecurringOccurrence.update({
          where: { id: occurrence.id },
          data: { transactionId: movement.id },
        });
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      )
        return {
          alreadyConfirmed: true,
          recurring: await this.getOne(userId, id),
        };
      throw e;
    }
    return {
      alreadyConfirmed: false,
      recurring: await this.getOne(userId, id),
    };
  }

  /**
   * Los movimientos ya anotados que pueden ser el pago de esta vez: del mismo tipo, con la misma categoría (o el mismo
   * nombre), cerca de su fecha y sin marcar en otra vez. Se ofrecen antes de anotar uno nuevo.
   */
  async matches(userId: string, id: string, dueDate: string) {
    const row = await this.assertRecurring(userId, id);
    this.assertDue(row, dueDate);
    if (row.type === FinanceTxType.TRANSFER) return [];
    const rows = await this.prisma.financeTransaction.findMany({
      where: {
        userId,
        type: row.type,
        recurringOccurrence: { is: null },
        account: { currency: row.account.currency },
        date: {
          gte: parseDateKey(addDaysKey(dueDate, -MATCH_DAYS)),
          lte: parseDateKey(addDaysKey(dueDate, MATCH_DAYS)),
        },
        OR: [
          ...(row.categoryId ? [{ categoryId: row.categoryId }] : []),
          { merchant: row.name },
          { note: row.name },
        ],
      },
      include: { account: { select: { name: true } } },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 30,
    });
    const expected = decimalToNumber(row.amount);
    return rows
      .map((t) => ({
        id: t.id,
        title: t.note || t.merchant || row.category?.name || row.name,
        date: toDateKey(t.date),
        amount: decimalToNumber(t.amount),
        currency: row.account.currency,
        accountName: t.account.name,
      }))
      .sort(
        (a, b) => Math.abs(a.amount - expected) - Math.abs(b.amount - expected),
      )
      .slice(0, 5);
  }

  /**
   * Marca una vez con un movimiento que ya estaba anotado: no crea otro ni cambia el que hay. Al deshacer, el
   * movimiento se queda (solo se quita la marca).
   */
  async link(userId: string, id: string, dto: LinkRecurringDto) {
    const row = await this.assertRecurring(userId, id);
    this.assertDue(row, dto.dueDate);
    const dueDate = parseDateKey(dto.dueDate);
    const where = { recurringId_dueDate: { recurringId: id, dueDate } };
    const existing = await this.prisma.financeRecurringOccurrence.findUnique({
      where,
    });
    if (existing?.status === FinanceOccurrenceStatus.CONFIRMED)
      return {
        alreadyConfirmed: true,
        recurring: await this.getOne(userId, id),
      };
    const tx = await this.prisma.financeTransaction.findFirst({
      where: { id: dto.transactionId, userId },
      include: {
        account: { select: { currency: true } },
        recurringOccurrence: { select: { id: true } },
      },
    });
    if (!tx) throw new NotFoundException('No encontré ese movimiento.');
    if (tx.type !== row.type || tx.type === FinanceTxType.TRANSFER)
      throw new BadRequestException(
        `Ese movimiento no es del mismo tipo que «${row.name}».`,
      );
    if (tx.account.currency !== row.account.currency)
      throw new BadRequestException(
        `Ese movimiento está en ${tx.account.currency} y «${row.name}» en ${row.account.currency}.`,
      );
    if (tx.recurringOccurrence)
      throw new ConflictException(
        'Ese movimiento ya está marcado como el pago de otra vez.',
      );
    try {
      await this.prisma.$transaction(async (db) => {
        // Si estaba saltada, ahora sí se pagó.
        if (existing)
          await db.financeRecurringOccurrence.deleteMany({
            where: { id: existing.id },
          });
        await db.financeRecurringOccurrence.create({
          data: {
            userId,
            recurringId: id,
            dueDate,
            status: FinanceOccurrenceStatus.CONFIRMED,
            transactionId: tx.id,
            linked: true,
          },
        });
      });
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
      // Dos pedidos a la vez: o ya quedó esta vez, o el movimiento se marcó en otra.
      const now = await this.prisma.financeRecurringOccurrence.findUnique({
        where,
      });
      if (now?.status !== FinanceOccurrenceStatus.CONFIRMED)
        throw new ConflictException(
          'Ese movimiento ya está marcado como el pago de otra vez.',
        );
      return {
        alreadyConfirmed: true,
        recurring: await this.getOne(userId, id),
      };
    }
    return {
      alreadyConfirmed: false,
      recurring: await this.getOne(userId, id),
    };
  }

  /** Saltar una vez (este mes no hubo): deja de salir como pendiente y no se proyecta. */
  async skip(userId: string, id: string, dto: OccurrenceDto) {
    const row = await this.assertRecurring(userId, id);
    this.assertDue(row, dto.dueDate);
    const dueDate = parseDateKey(dto.dueDate);
    const existing = await this.prisma.financeRecurringOccurrence.findUnique({
      where: { recurringId_dueDate: { recurringId: id, dueDate } },
    });
    if (existing?.status === FinanceOccurrenceStatus.CONFIRMED)
      throw new BadRequestException(
        'Esa vez ya está confirmada: deshaz la confirmación primero.',
      );
    if (!existing)
      try {
        await this.prisma.financeRecurringOccurrence.create({
          data: {
            userId,
            recurringId: id,
            dueDate,
            status: FinanceOccurrenceStatus.SKIPPED,
          },
        });
      } catch (e) {
        if (!(
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === 'P2002'
        ))
          throw e;
      }
    return this.getOne(userId, id);
  }

  /**
   * Deshacer: borra la confirmación y el movimiento que ella creó (o el «saltar»); esa vez vuelve a quedar pendiente.
   * Si se marcó con un gasto que ya estaba anotado, ese gasto se queda.
   */
  async unconfirm(userId: string, id: string, dto: OccurrenceDto) {
    await this.assertRecurring(userId, id);
    const occurrence = await this.prisma.financeRecurringOccurrence.findUnique({
      where: {
        recurringId_dueDate: {
          recurringId: id,
          dueDate: parseDateKey(dto.dueDate),
        },
      },
    });
    if (occurrence) {
      if (occurrence.transactionId && !occurrence.linked)
        // La vez se va con el movimiento (en cascada).
        await this.prisma.financeTransaction.deleteMany({
          where: { id: occurrence.transactionId, userId },
        });
      await this.prisma.financeRecurringOccurrence.deleteMany({
        where: { id: occurrence.id },
      });
    }
    return this.getOne(userId, id);
  }

  /** Los fijos activos con sus veces hechas (para el calendario y el presupuesto). */
  async activeRows(userId: string) {
    return this.prisma.financeRecurring.findMany({
      where: { userId, archivedAt: null },
      include: INCLUDE,
    });
  }
}

export type SerializedRecurring = ReturnType<
  FernanceRecurringService['serialize']
>;
export type ActiveRecurring = Awaited<
  ReturnType<FernanceRecurringService['activeRows']>
>[number];
export const isCard = (a: { kind: FinanceAccountKind }) =>
  a.kind === FinanceAccountKind.CREDIT_CARD;
