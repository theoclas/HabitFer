import {
  BadRequestException,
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
} from '@prisma/client';
import { localTodayKey, parseDateKey, toDateKey } from '../common/date.utils';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateFinanceAccountDto,
  ReconcileAccountDto,
  UpdateFinanceAccountDto,
} from './dto/account.dto';
import { decimalToNumber, roundIn, roundMoney } from './fernance.utils';
import { FernanceLedgerService } from './fernance-ledger.service';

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

  async create(userId: string, dto: CreateFinanceAccountDto) {
    const row = await this.prisma.financeAccount.create({
      data: {
        userId,
        name: dto.name.trim(),
        type: dto.type,
        kind: dto.kind ?? FinanceAccountKind.OTHER,
        color: dto.color ?? '#D4AF37',
        institution: cleanInstitution(dto.institution) ?? null,
        last4: cleanLast4(dto.last4) ?? null,
        currency: dto.currency ?? 'COP',
        openingBalance:
          dto.openingBalance !== undefined
            ? roundIn(dto.currency, dto.openingBalance)
            : 0,
      },
    });
    return this.getOne(userId, row.id);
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

  async update(userId: string, id: string, dto: UpdateFinanceAccountDto) {
    const account = await this.assertAccount(userId, id);
    const currency = dto.currency ?? account.currency;
    if (dto.currency && dto.currency !== account.currency)
      await this.assertCurrencyChangeable(userId, id);
    await this.prisma.financeAccount.update({
      where: { id },
      data: {
        name: dto.name?.trim(),
        type: dto.type,
        kind: dto.kind,
        color: dto.color,
        institution: cleanInstitution(dto.institution),
        last4: cleanLast4(dto.last4),
        currency: dto.currency,
        openingBalance:
          dto.openingBalance !== undefined
            ? roundIn(currency, dto.openingBalance)
            : undefined,
      },
    });
    return this.getOne(userId, id);
  }

  /**
   * Cuadrar con el banco: con el saldo que dice el banco, crea el ajuste que falte y marca «revisado hasta aquí».
   * El ajuste queda en la fecha del saldo, así que los saldos de después también cuadran.
   * Si el saldo es de hoy, se guarda el momento: lo que se anote después ese mismo día ya no estaba en el saldo
   * del banco y no daña el cuadre. Si es de un día que ya pasó, ese día está cerrado: cualquier cambio lo daña.
   */
  async reconcile(userId: string, id: string, dto: ReconcileAccountDto) {
    const account = await this.assertActiveAccount(userId, id);
    const todayKey = localTodayKey();
    const dateKey = dto.date ?? todayKey;
    if (dateKey > todayKey)
      throw new BadRequestException(
        'El saldo del banco no puede ser de una fecha que no ha llegado.',
      );
    const bank = roundIn(account.currency, dto.balance);
    const current =
      (await this.ledger.balances(userId, dateKey, [id])).get(id) ?? 0;
    const diff = roundMoney(bank - current);
    // En pesos, un ajuste de menos de $ 1 no vale la pena; en dólares o euros, sí cuentan los centavos.
    const adjust = Math.abs(diff) >= (account.currency === 'COP' ? 1 : 0.01);
    const moment = new Date();
    await this.prisma.$transaction(async (tx) => {
      if (adjust)
        await tx.financeTransaction.create({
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
        });
      await tx.financeAccount.update({
        where: { id },
        data: {
          reconciledAt: parseDateKey(dateKey),
          reconciledBalance: bank,
          reconciledMoment: dateKey === todayKey ? moment : null,
        },
      });
    });
    return {
      account: await this.getOne(userId, id),
      /** Lo que se ajustó (+ subió, − bajó, 0 ya cuadraba). */
      adjustment: adjust ? diff : 0,
      /** El saldo que tenía FerFinance ese día, antes del ajuste. */
      previousBalance: current,
    };
  }

  /** Mandar a la papelera. */
  async archive(userId: string, id: string) {
    const account = await this.assertAccount(userId, id);
    if (account.archivedAt) return serializeAccount(account);
    const row = await this.prisma.financeAccount.update({
      where: { id },
      data: { archivedAt: new Date() },
    });
    return serializeAccount(row);
  }

  async restore(userId: string, id: string) {
    await this.assertAccount(userId, id);
    await this.prisma.financeAccount.update({
      where: { id },
      data: { archivedAt: null },
    });
    return this.getOne(userId, id);
  }

  /**
   * Borrar para siempre, con sus movimientos y créditos. Solo desde la papelera. Las transferencias con otras
   * cuentas no se pierden: quedan como ingreso o gasto en la otra cuenta, para que su saldo no cambie.
   */
  async purge(userId: string, id: string) {
    const account = await this.assertAccount(userId, id);
    if (!account.archivedAt)
      throw new BadRequestException(
        'Primero archiva la cuenta; desde la papelera se borra para siempre.',
      );
    await this.prisma.$transaction(async (tx) => {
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
              type: FinanceTxType.INCOME,
              accountId: t.toAccountId,
              toAccountId: null,
              note:
                t.note ??
                `Transferencia desde «${account.name}» (cuenta borrada)`,
            },
          });
        } else if (t.toAccountId === id && t.accountId !== id) {
          await tx.financeTransaction.update({
            where: { id: t.id },
            data: {
              type: FinanceTxType.EXPENSE,
              toAccountId: null,
              note:
                t.note ?? `Transferencia a «${account.name}» (cuenta borrada)`,
            },
          });
        }
      }
      await tx.financeAccount.delete({ where: { id } });
    });
    return { ok: true };
  }
}
