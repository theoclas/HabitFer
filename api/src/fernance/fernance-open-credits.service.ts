import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CreditMode,
  CreditStatus,
  FinanceAuditAction,
  InstallmentStatus,
  InstallmentSupersededReason,
  Prisma,
} from '@prisma/client';
import { localTodayKey } from '../common/date.utils';
import { PrismaService } from '../prisma/prisma.service';
import type {
  ConvertToOpenDto,
  CreateOpenCreditDto,
  UpdateOwedDto,
} from './dto/credit.dto';
import { cents, dec, moneyStr } from './engine';
import { FernanceAccountsService } from './fernance-accounts.service';
import {
  assertMinimum,
  creditCurrencyOf,
  newCreditCurrency,
} from './fernance-credit-currency.utils';
import { lockCredit } from './fernance-credit-finance.service';
import {
  CREDIT_INCLUDE,
  FernanceCreditsService,
  generalInfoData,
  reminderData,
  serializeCredit,
} from './fernance-credits.service';
import {
  canUndoOpen,
  isOpenCredit,
  leftOfInstallments,
  openOwed,
  openPaid,
  releasedInstallments,
  whyNotOpen,
} from './fernance-open-credit.utils';
import { roundMoney } from './fernance.utils';

type Tx = Prisma.TransactionClient;

const TX_OPTIONS = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  maxWait: 10_000,
  timeout: 30_000,
};

/**
 * Deudas «sin fecha fija»: crear, corregir lo que se debe y pasar un crédito sin intereses a este tipo (o devolverle sus
 * cuotas). Los abonos se anotan con el mismo «Registrar pago» de los demás (`FernanceCreditPaymentsService`). Nada de
 * esto crea movimientos ni toca pagos ya hechos.
 */
@Injectable()
export class FernanceOpenCreditsService {
  constructor(
    private prisma: PrismaService,
    private credits: FernanceCreditsService,
    private accounts: FernanceAccountsService,
  ) {}

  private async locked(tx: Tx, userId: string, id: string) {
    await lockCredit(tx, userId, id);
    const credit = await tx.credit.findFirst({
      where: { id, userId },
      include: CREDIT_INCLUDE,
    });
    if (!credit) throw new NotFoundException('No encontré ese crédito.');
    return credit;
  }

  async create(userId: string, dto: CreateOpenCreditDto) {
    const account = await this.accounts.assertActiveAccount(
      userId,
      dto.accountId,
    );
    if (dto.minimumPayment)
      throw new BadRequestException(
        'Una deuda sin fecha fija no tiene pago mínimo: escribe un pago sugerido.',
      );
    const {
      mode: _mode,
      owed,
      accountId,
      name,
      currency,
      fxBaseRate,
      fxBaseDate,
      reminderEvery,
      reminderFrom,
      ...info
    } = dto;
    void _mode;
    const today = localTodayKey();
    const money = await newCreditCurrency(
      this.prisma,
      userId,
      account.currency,
      { currency, fxBaseRate, fxBaseDate },
      dto.disbursementDate && dto.disbursementDate < today
        ? dto.disbursementDate
        : today,
    );
    assertMinimum(owed, money.currency);
    const now = new Date();
    const base = moneyStr(cents(owed));
    const row = await this.prisma.credit.create({
      data: {
        userId,
        accountId,
        name: name.trim(),
        mode: CreditMode.OPEN,
        status: CreditStatus.ACTIVE,
        totalAmount: base,
        installmentAmount: 0,
        openBase: base,
        openSince: now,
        datesCheckedAt: now,
        ...money,
        ...generalInfoData(info),
        ...reminderData({ reminderEvery, reminderFrom }, null, today),
      },
      include: CREDIT_INCLUDE,
    });
    return serializeCredit(row, today);
  }

  /** Lo que se debe hoy cambió (prestaron más, o estaba mal anotado). Los abonos no se tocan. */
  async updateOwed(userId: string, id: string, dto: UpdateOwedDto) {
    await this.prisma.$transaction(async (tx) => {
      const credit = await this.locked(tx, userId, id);
      if (!isOpenCredit(credit))
        throw new BadRequestException(
          'Solo se cambia así lo que debes de una deuda sin fecha fija.',
        );
      if (credit.status === CreditStatus.CANCELLED)
        throw new BadRequestException(
          'Esta deuda está cancelada: reactívala primero.',
        );
      const before = openOwed(credit);
      if (!before.eq(cents(dto.seenOwed)))
        throw new ConflictException(
          'Lo que debes cambió mientras tanto (un abono u otra pestaña): revísalo otra vez.',
        );
      assertMinimum(dto.owed, creditCurrencyOf(credit));
      const after = cents(dto.owed);
      if (before.eq(after)) return;
      await tx.credit.update({
        where: { id },
        data: { openBase: moneyStr(after.plus(openPaid(credit.payments))) },
      });
      await this.credits.refresh(tx, id);
      await tx.financeAudit.create({
        data: {
          userId,
          creditId: id,
          action: FinanceAuditAction.TERMS_CHANGED,
          detail: {
            change: 'OWED',
            before: moneyStr(before),
            after: moneyStr(after),
            note: dto.note?.trim() || null,
          },
        },
      });
    }, TX_OPTIONS);
    return this.credits.getOne(userId, id);
  }

  /**
   * Un crédito sin intereses queda sin fecha fija: lo que falta de sus cuotas pasa a ser lo que se debe. Sus cuotas
   * pagadas y sus pagos no se tocan; las que faltaban se guardan (reemplazadas) para poder devolvérselas.
   */
  async convert(userId: string, id: string, dto: ConvertToOpenDto) {
    const today = localTodayKey();
    await this.prisma.$transaction(async (tx) => {
      const credit = await this.locked(tx, userId, id);
      const blocked = whyNotOpen(serializeCredit(credit, today));
      if (blocked) throw new BadRequestException(blocked);
      const pending = credit.installments.filter(
        (i) => i.status === InstallmentStatus.PENDING,
      );
      const base = moneyStr(leftOfInstallments(pending));
      if (dec(base).lte(0))
        throw new BadRequestException(
          'Este crédito ya no tiene cuotas por pagar.',
        );
      const now = new Date();
      await tx.creditInstallment.updateMany({
        where: { creditId: id, status: InstallmentStatus.PENDING },
        data: {
          status: InstallmentStatus.SKIPPED,
          supersededAt: now,
          supersededReason: InstallmentSupersededReason.REPLACED_BY_TERMS,
        },
      });
      await tx.credit.update({
        where: { id },
        data: {
          mode: CreditMode.OPEN,
          openBase: base,
          openSince: now,
          ...(dto.plannedPayment === undefined
            ? {}
            : {
                plannedPayment:
                  dto.plannedPayment === null
                    ? null
                    : roundMoney(dto.plannedPayment),
              }),
          ...reminderData(dto, null, today),
        },
      });
      await this.credits.refresh(tx, id);
      await tx.financeAudit.create({
        data: {
          userId,
          creditId: id,
          action: FinanceAuditAction.TERMS_CHANGED,
          detail: {
            change: 'OPEN',
            from: credit.mode,
            owed: base,
            installments: pending.length,
          },
        },
      });
    }, TX_OPTIONS);
    return this.credits.getOne(userId, id);
  }

  /** Devolverle sus cuotas, tal como estaban. Solo mientras no tenga abonos nuevos ni haya cambiado lo que se debe. */
  async undo(userId: string, id: string) {
    await this.prisma.$transaction(async (tx) => {
      const credit = await this.locked(tx, userId, id);
      const released = releasedInstallments(
        credit.openSince,
        credit.installments,
      );
      if (!isOpenCredit(credit) || !released.length)
        throw new BadRequestException(
          'Esta deuda no tenía cuotas: no hay nada que devolverle.',
        );
      if (credit.status === CreditStatus.CANCELLED)
        throw new BadRequestException(
          'Esta deuda está cancelada: reactívala primero.',
        );
      if (!canUndoOpen(credit))
        throw new BadRequestException(
          'Esta deuda ya tiene abonos nuevos o cambió lo que debes: sus cuotas de antes ya no cuadran. Reversa los abonos para poder volver.',
        );
      await tx.creditInstallment.updateMany({
        where: { creditId: id, id: { in: released.map((i) => i.id) } },
        data: {
          status: InstallmentStatus.PENDING,
          supersededAt: null,
          supersededReason: null,
        },
      });
      const mode = credit.terms[0] ? CreditMode.FINANCIAL : CreditMode.SIMPLE;
      await tx.credit.update({
        where: { id },
        data: {
          mode,
          openBase: null,
          openSince: null,
          reminderEvery: null,
          reminderFrom: null,
        },
      });
      await this.credits.refresh(tx, id);
      await tx.financeAudit.create({
        data: {
          userId,
          creditId: id,
          action: FinanceAuditAction.TERMS_CHANGED,
          detail: {
            change: 'OPEN_UNDONE',
            to: mode,
            installments: released.length,
          },
        },
      });
    }, TX_OPTIONS);
    return this.credits.getOne(userId, id);
  }
}
