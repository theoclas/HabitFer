import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import {
  CreditAdjustmentStatus,
  CreditMode,
  CreditStatus,
  CreditTermsReason,
  FinanceAuditAction,
  InstallmentStatus,
  InstallmentSupersededReason,
  Prisma,
} from '@prisma/client';
import { localTodayKey, parseDateKey, toDateKey } from '../common/date.utils';
import { PrismaService } from '../prisma/prisma.service';
import type {
  BankStatementDto,
  CorrectionOptionsDto,
  ReconcilePreviewDto,
  SaveReconciliationDto,
  UndoAdjustmentDto,
} from './dto/credit-reconcile.dto';
import {
  cents,
  dec,
  EngineError,
  moneyStr,
  planCorrection,
  reconcile,
  whyNotCorrect,
  type CorrectionInput,
  type CorrectionPlan,
  type ReconcileResult,
} from './engine';
import {
  chargeCreateData,
  installmentCreateData,
  lockCredit,
  paymentContext,
  termsCreateData,
} from './fernance-credit-finance.service';
import { installmentDrafts, runEngine } from './fernance-credit-finance.utils';
import { stateTokenOf } from './fernance-credit-payments.utils';
import { isOpenCredit } from './fernance-open-credit.utils';
import {
  CREDIT_INCLUDE,
  FernanceCreditsService,
} from './fernance-credits.service';
import {
  correctedTerms,
  correctionTokenOf,
  loanHistoryOf,
  scheduleFromSaved,
  statementOf,
  storedStateOf,
  type LoanContext,
} from './fernance-reconcile.utils';
import { creditCurrencyOf } from './fernance-credit-currency.utils';
import { daysBetween, decimalToNumber } from './fernance.utils';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;
type CreditRow = Prisma.CreditGetPayload<{ include: typeof CREDIT_INCLUDE }>;

const RECONCILIATION_INCLUDE = {
  adjustment: {
    include: {
      fromTerms: { select: { version: true } },
      toTerms: { select: { version: true } },
    },
  },
  terms: { select: { version: true } },
} satisfies Prisma.CreditReconciliationInclude;
type ReconciliationRow = Prisma.CreditReconciliationGetPayload<{
  include: typeof RECONCILIATION_INCLUDE;
}>;
type AdjustmentLike = {
  status: CreditAdjustmentStatus;
  snapshot: Prisma.JsonValue;
  fromTermsId: string | null;
  toTermsId: string | null;
};

/** Lo que hace falta para dejar todo como estaba antes de una corrección. */
type Snapshot = {
  installments: string[];
  charges: string[];
  credit: { installmentAmount: string; datesCheckedAt: string | null };
};

const STATE_CHANGED =
  'El crédito cambió mientras tanto (un pago u otra pestaña): revisa otra vez la comparación antes de guardar.';
const CORRECTION_CHANGED =
  'La corrección ya no es la que viste, porque algo cambió mientras tanto. Vuelve a revisarla: no se cambió nada.';
const KEY_REUSED =
  'Esa conciliación ya se había enviado con otros datos. Cierra el formulario y vuelve a abrirlo.';
const HISTORY_LIMIT = 200;

const TX_OPTIONS = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  maxWait: 10_000,
  timeout: 30_000,
};

const isUniqueViolation = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

const json = (v: unknown) => v as Prisma.InputJsonValue;
const dateOrNull = (key: string | null | undefined) =>
  key ? parseDateKey(key) : null;

/** Lo de la comparación que se muestra y se guarda en el historial. */
function resultView(r: ReconcileResult) {
  const { rows, causes, action, dayCount, next, overdue, messages } = r;
  return { rows, causes, action, dayCount, next, overdue, messages };
}

/** Lo de la corrección que se muestra y se guarda: sin las condiciones internas ni la tabla. */
function correctionView(p: CorrectionPlan) {
  const { startsOn, before, after, check, choices, dropped, messages } = p;
  return { startsOn, before, after, check, choices, dropped, messages };
}

/** Por qué ya no se puede deshacer una corrección, o null si se puede. */
export function whyNotUndo(
  adjustment: AdjustmentLike,
  credit: Pick<CreditRow, 'status' | 'terms' | 'payments' | 'installments'>,
): string | null {
  const { toTermsId } = adjustment;
  if (adjustment.status === CreditAdjustmentStatus.UNDONE)
    return 'Esta corrección ya está deshecha.';
  if (!adjustment.snapshot || !adjustment.fromTermsId || !toTermsId)
    return 'Esta corrección vino de un respaldo y ya no se puede deshacer. Si algo quedó mal, usa «Cambiar condiciones».';
  if (credit.status === CreditStatus.CANCELLED)
    return 'Este crédito está cancelado: reactívalo para deshacer la corrección.';
  const [current] = credit.terms;
  if (current?.id !== toTermsId)
    return current?.balanceDate
      ? 'Hay una corrección más reciente: deshaz primero esa.'
      : 'Después cambiaste las condiciones del crédito, así que esta corrección ya no es la vigente.';
  if (credit.payments.some((p) => p.termsId === toTermsId))
    return 'Ya hay pagos con el saldo corregido. Reversa primero esos pagos, del último al primero, y después deshaz la corrección.';
  if (
    credit.installments.some(
      (i) => i.termsId === toTermsId && i.status === InstallmentStatus.PAID,
    )
  )
    return 'Ya hay cuotas pagadas con el saldo corregido: no se puede deshacer sin perderlas.';
  return null;
}

/**
 * «Conciliar con el banco»: compara un crédito con el extracto, guarda la comparación y, solo si la persona lo confirma,
 * lo corrige. Una corrección es una versión nueva de las condiciones que parte del saldo del banco: las cuotas de antes
 * quedan guardadas como reemplazadas y se puede deshacer. Nunca toca pagos, movimientos ni cuentas.
 */
@Injectable()
export class FernanceReconcileService {
  constructor(
    private prisma: PrismaService,
    private credits: FernanceCreditsService,
  ) {}

  private async load(
    db: Db,
    userId: string,
    creditId: string,
  ): Promise<CreditRow> {
    const credit = await db.credit.findFirst({
      where: { id: creditId, userId },
      include: CREDIT_INCLUDE,
    });
    if (!credit) throw new NotFoundException('No encontré ese crédito.');
    return credit;
  }

  // ——— Comparar ———

  private compare(credit: CreditRow, dto: BankStatementDto) {
    if (isOpenCredit(credit))
      throw new BadRequestException(
        'Esta deuda no tiene fecha fija ni extracto: si el valor no cuadra, usa «Cambiar lo que debo».',
      );
    if (credit.mode !== CreditMode.FINANCIAL || !credit.terms[0])
      throw new BadRequestException(
        'Este crédito no tiene tasa ni tabla: completa su información financiera para compararlo con el banco.',
      );
    if (credit.status === CreditStatus.CANCELLED)
      throw new BadRequestException(
        'Este crédito está cancelado: reactívalo para conciliarlo con el banco.',
      );
    const ctx = paymentContext(credit);
    const statement = statementOf(dto);
    return runEngine(() => {
      if (daysBetween(localTodayKey(), dto.date) > 1)
        throw new EngineError(
          'DATE_ORDER',
          'La fecha del extracto no puede ser futura.',
          'date',
        );
      const history = loanHistoryOf(credit, ctx);
      const state = storedStateOf(ctx, history, dto.date);
      const input: CorrectionInput = { statement, history, state };
      return { ctx, input, result: reconcile(input) };
    });
  }

  private plan(
    compared: { input: CorrectionInput; result: ReconcileResult },
    options: CorrectionOptionsDto,
  ): CorrectionPlan {
    return planCorrection(
      {
        ...compared.input,
        options: {
          installment: options.installment ?? null,
          bankDayCount: options.bankDayCount ?? null,
        },
      },
      compared.result,
    );
  }

  /** La comparación y, si se pide, cómo quedaría el crédito corregido. No guarda nada. */
  async preview(userId: string, creditId: string, dto: ReconcilePreviewDto) {
    const credit = await this.load(this.prisma, userId, creditId);
    const compared = this.compare(credit, dto.statement);
    const { ctx, input, result } = compared;
    let blocked: EngineError | null = whyNotCorrect(input, result);
    let plan: CorrectionPlan | null = null;
    if (dto.correct && !blocked)
      try {
        plan = this.plan(compared, dto.correct);
      } catch (e) {
        if (!(e instanceof EngineError)) throw e;
        blocked = e;
      }
    return {
      creditId,
      currency: creditCurrencyOf(credit),
      from: ctx.paymentsFrom,
      date: result.date,
      status: result.status,
      result: resultView(result),
      /** Por qué no se puede corregir con este extracto (null = se puede). */
      blocked: blocked
        ? { text: blocked.message, field: blocked.field ?? null }
        : null,
      correction: plan
        ? { ...correctionView(plan), token: correctionTokenOf(credit, plan) }
        : null,
      stateToken: stateTokenOf(credit),
    };
  }

  // ——— Guardar y corregir ———

  /**
   * Guarda la comparación en el historial y, si se confirmó una corrección, la aplica en la misma transacción. Lo mismo
   * enviado dos veces se guarda una sola vez. Si el crédito cambió desde lo que se vio, responde 409 y no cambia nada.
   */
  async save(userId: string, creditId: string, dto: SaveReconciliationDto) {
    const prior = await this.byKey(this.prisma, userId, dto.idempotencyKey);
    if (prior) return this.replay(userId, creditId, prior, dto);
    let outcome: { id: string; duplicate: boolean };
    try {
      outcome = await this.prisma.$transaction(async (tx) => {
        await lockCredit(tx, userId, creditId);
        // Si lo mismo entró mientras esperaba el bloqueo, es lo mismo.
        const raced = await this.byKey(tx, userId, dto.idempotencyKey);
        if (raced) return { id: raced.id, duplicate: true };
        const credit = await this.load(tx, userId, creditId);
        const compared = this.compare(credit, dto.statement);
        const { ctx, result } = compared;
        if (dto.stateToken && dto.stateToken !== stateTokenOf(credit))
          throw new ConflictException(STATE_CHANGED);
        const { apply } = dto;
        const plan = apply ? runEngine(() => this.plan(compared, apply)) : null;
        if (plan && correctionTokenOf(credit, plan) !== apply?.token)
          throw new ConflictException(CORRECTION_CHANGED);
        const s = dto.statement;
        const row = await tx.creditReconciliation.create({
          data: {
            userId,
            creditId,
            termsId: ctx.termsId,
            statementDate: parseDateKey(s.date),
            bankPrincipal: s.principal ?? null,
            bankInterest: s.interest ?? null,
            bankLateInterest: s.lateInterest ?? null,
            bankInsurance: s.insurance ?? null,
            bankFees: s.fees ?? null,
            bankTotal: s.total ?? null,
            bankNextPayment: s.nextPayment ?? null,
            bankNextDueDate: dateOrNull(s.nextDueDate),
            status: result.status,
            result: json(resultView(result)),
            note: dto.note?.trim() || null,
            idempotencyKey: dto.idempotencyKey,
          },
        });
        if (plan)
          await this.apply(tx, userId, credit, ctx, plan, {
            reconciliationId: row.id,
            bankTotal: s.total ?? null,
          });
        return { id: row.id, duplicate: false };
      }, TX_OPTIONS);
    } catch (e) {
      if (isUniqueViolation(e)) {
        const again = await this.byKey(this.prisma, userId, dto.idempotencyKey);
        if (again) return this.replay(userId, creditId, again, dto);
      }
      throw e;
    }
    if (outcome.duplicate) {
      const again = await this.byKey(this.prisma, userId, dto.idempotencyKey);
      if (again) return this.replay(userId, creditId, again, dto);
    }
    return this.answer(userId, creditId, outcome.id, false);
  }

  /** Una versión nueva de las condiciones con el saldo del banco. Las cuotas de antes quedan guardadas. */
  private async apply(
    tx: Tx,
    userId: string,
    credit: CreditRow,
    ctx: LoanContext,
    plan: CorrectionPlan,
    from: { reconciliationId: string; bankTotal: number | null },
  ) {
    const creditId = credit.id;
    const original =
      credit.originalPrincipal === null
        ? null
        : moneyStr(credit.originalPrincipal.toString());
    const { terms, charges } = correctedTerms(plan, ctx.terms, from.bankTotal);
    const schedule = runEngine(() =>
      scheduleFromSaved(terms, charges, original),
    );
    // Lo guardado tiene que dar la misma tabla que se mostró, al centavo.
    if (JSON.stringify(schedule.rows) !== JSON.stringify(plan.schedule.rows))
      throw new InternalServerErrorException(
        'No pude guardar la corrección tal como la viste, así que no cambié nada.',
      );
    const drafts = installmentDrafts(schedule, schedule.rows[0].date);
    const now = new Date();
    const pending = credit.installments.filter(
      (i) => i.status === InstallmentStatus.PENDING,
    );
    const gone = new Set(plan.dropped.map((o) => o.dueDate));
    const isGone = (i: (typeof pending)[number]) =>
      gone.has(toDateKey(i.dueDate));
    const replace = (
      list: typeof pending,
      reason: InstallmentSupersededReason,
    ) =>
      list.length
        ? tx.creditInstallment.updateMany({
            where: {
              id: { in: list.map((i) => i.id) },
              status: InstallmentStatus.PENDING,
            },
            data: {
              status: InstallmentStatus.SKIPPED,
              supersededAt: now,
              supersededReason: reason,
            },
          })
        : null;
    await replace(
      pending.filter(isGone),
      InstallmentSupersededReason.INCLUDED_IN_BALANCE,
    );
    await replace(
      pending.filter((i) => !isGone(i)),
      InstallmentSupersededReason.REPLACED_BY_TERMS,
    );
    await tx.creditTerms.update({
      where: { id: ctx.termsId },
      data: { supersededAt: now },
    });
    await tx.creditCharge.updateMany({
      where: { creditId, archivedAt: null },
      data: { archivedAt: now },
    });
    const max = await tx.creditTerms.aggregate({
      where: { creditId },
      _max: { version: true },
    });
    const version = (max._max.version ?? 0) + 1;
    const created = await tx.creditTerms.create({
      data: {
        ...termsCreateData(creditId, version, terms),
        reason: CreditTermsReason.CORRECTION,
      },
    });
    if (charges.length)
      await tx.creditCharge.createMany({
        data: charges.map((c) => chargeCreateData(creditId, c)),
      });
    await tx.creditInstallment.createMany({
      data: drafts.map((d) => installmentCreateData(creditId, created.id, d)),
    });
    await tx.credit.update({
      where: { id: creditId },
      data: {
        installmentAmount: schedule.summary.typicalPayment,
        datesCheckedAt: now,
      },
    });
    await this.credits.refresh(tx, creditId);
    const snapshot: Snapshot = {
      installments: pending.map((i) => i.id),
      charges: credit.charges.map((c) => c.id),
      credit: {
        installmentAmount: credit.installmentAmount.toString(),
        datesCheckedAt: credit.datesCheckedAt?.toISOString() ?? null,
      },
    };
    const { choices } = plan;
    const adjustment = await tx.creditAdjustment.create({
      data: {
        userId,
        creditId,
        reconciliationId: from.reconciliationId,
        fromTermsId: ctx.termsId,
        toTermsId: created.id,
        options: json({
          installment: choices.installment?.selected ?? null,
          bankDayCount: choices.dayCount?.selected ?? null,
        }),
        summary: json(correctionView(plan)),
        snapshot: json(snapshot),
      },
    });
    await tx.financeAudit.create({
      data: {
        userId,
        creditId,
        action: FinanceAuditAction.TERMS_CHANGED,
        detail: {
          fromVersion: ctx.termsRow.version,
          toVersion: version,
          reason: CreditTermsReason.CORRECTION,
          adjustmentId: adjustment.id,
          statementDate: plan.date,
          debtBefore: plan.before.currentDebt,
          debtAfter: plan.after.currentDebt,
          replacedInstallments: pending.length,
          newInstallments: drafts.length,
        },
      },
    });
  }

  /**
   * Deshace una corrección: vuelven las condiciones, los seguros y las cuotas de antes. Solo la vigente y sin pagos
   * encima. No borra nada: lo corregido queda guardado como deshecho. Deshacer dos veces es lo mismo que una.
   */
  async undo(userId: string, adjustmentId: string, dto: UndoAdjustmentDto) {
    const head = await this.prisma.creditAdjustment.findFirst({
      where: { id: adjustmentId, userId },
    });
    if (!head) throw new NotFoundException('No encontré esa corrección.');
    const { creditId } = head;
    await this.prisma.$transaction(async (tx) => {
      await lockCredit(tx, userId, creditId);
      const adjustment = await tx.creditAdjustment.findFirstOrThrow({
        where: { id: adjustmentId, userId },
      });
      if (adjustment.status === CreditAdjustmentStatus.UNDONE) return;
      const credit = await this.load(tx, userId, creditId);
      const blocked = whyNotUndo(adjustment, credit);
      if (blocked) throw new BadRequestException(blocked);
      const snapshot = adjustment.snapshot as unknown as Snapshot;
      const fromTermsId = adjustment.fromTermsId as string;
      const toTermsId = adjustment.toTermsId as string;
      const now = new Date();
      await tx.creditInstallment.updateMany({
        where: { creditId, termsId: toTermsId, status: 'PENDING' },
        data: {
          status: InstallmentStatus.SKIPPED,
          supersededAt: now,
          supersededReason: InstallmentSupersededReason.REPLACED_BY_TERMS,
        },
      });
      await tx.creditTerms.update({
        where: { id: toTermsId },
        data: { supersededAt: now, undoneAt: now },
      });
      const before = await tx.creditTerms.update({
        where: { id: fromTermsId },
        data: { supersededAt: null },
      });
      await tx.creditCharge.updateMany({
        where: { creditId, archivedAt: null },
        data: { archivedAt: now },
      });
      const charges = await tx.creditCharge.updateMany({
        where: { creditId, id: { in: snapshot.charges } },
        data: { archivedAt: null },
      });
      const installments = await tx.creditInstallment.updateMany({
        where: {
          creditId,
          termsId: fromTermsId,
          id: { in: snapshot.installments },
          status: InstallmentStatus.SKIPPED,
        },
        data: {
          status: InstallmentStatus.PENDING,
          supersededAt: null,
          supersededReason: null,
        },
      });
      if (
        installments.count !== snapshot.installments.length ||
        charges.count !== snapshot.charges.length
      )
        throw new ConflictException(
          'No pude deshacer la corrección: faltan cuotas o seguros de antes. No se cambió nada.',
        );
      const { installmentAmount, datesCheckedAt } = snapshot.credit;
      await tx.credit.update({
        where: { id: creditId },
        data: {
          installmentAmount,
          datesCheckedAt: datesCheckedAt ? new Date(datesCheckedAt) : null,
        },
      });
      await this.credits.refresh(tx, creditId);
      const reason = dto.reason?.trim() || null;
      await tx.creditAdjustment.update({
        where: { id: adjustmentId },
        data: {
          status: CreditAdjustmentStatus.UNDONE,
          undoneAt: now,
          undoReason: reason,
        },
      });
      await tx.financeAudit.create({
        data: {
          userId,
          creditId,
          action: FinanceAuditAction.TERMS_CHANGED,
          detail: {
            fromVersion: credit.terms[0].version,
            toVersion: before.version,
            reason: CreditTermsReason.CORRECTION,
            adjustmentId,
            undo: true,
            undoReason: reason,
          },
        },
      });
    }, TX_OPTIONS);
    return { credit: await this.credits.getOne(userId, creditId) };
  }

  // ——— Historial ———

  /** Las conciliaciones guardadas, de la más nueva a la más vieja, con la corrección que se aplicó con cada una. */
  async list(userId: string, creditId: string) {
    const credit = await this.load(this.prisma, userId, creditId);
    const rows = await this.prisma.creditReconciliation.findMany({
      where: { creditId, userId },
      orderBy: { createdAt: 'desc' },
      take: HISTORY_LIMIT,
      include: RECONCILIATION_INCLUDE,
    });
    return { reconciliations: rows.map((r) => this.serialize(r, credit)) };
  }

  private serialize(r: ReconciliationRow, credit: CreditRow) {
    const num = (v: Prisma.Decimal | null) =>
      v === null ? null : decimalToNumber(v);
    const a = r.adjustment;
    const undoBlocked = a ? whyNotUndo(a, credit) : null;
    return {
      id: r.id,
      createdAt: r.createdAt.toISOString(),
      statement: {
        date: toDateKey(r.statementDate),
        principal: num(r.bankPrincipal),
        interest: num(r.bankInterest),
        lateInterest: num(r.bankLateInterest),
        insurance: num(r.bankInsurance),
        fees: num(r.bankFees),
        total: num(r.bankTotal),
        nextPayment: num(r.bankNextPayment),
        nextDueDate: r.bankNextDueDate ? toDateKey(r.bankNextDueDate) : null,
      },
      status: r.status,
      result: r.result,
      note: r.note,
      termsVersion: r.terms?.version ?? null,
      adjustment: a
        ? {
            id: a.id,
            status: a.status,
            fromVersion: a.fromTerms?.version ?? null,
            toVersion: a.toTerms?.version ?? null,
            summary: a.summary,
            createdAt: a.createdAt.toISOString(),
            undoneAt: a.undoneAt?.toISOString() ?? null,
            undoReason: a.undoReason,
            canUndo: undoBlocked === null,
            undoBlocked,
          }
        : null,
    };
  }

  // ——— Una sola vez ———

  private byKey(db: Db, userId: string, idempotencyKey: string) {
    return db.creditReconciliation.findUnique({
      where: { userId_idempotencyKey: { userId, idempotencyKey } },
      include: RECONCILIATION_INCLUDE,
    });
  }

  /** La segunda vez que llega lo mismo: si es igual, responde lo mismo; si no, 409. */
  private replay(
    userId: string,
    creditId: string,
    prior: ReconciliationRow,
    dto: SaveReconciliationDto,
  ) {
    const s = dto.statement;
    const same = (
      a: Prisma.Decimal | null,
      b: number | null | undefined,
    ): boolean =>
      a === null || b === null || b === undefined
        ? a === null && (b === null || b === undefined)
        : dec(a.toString()).eq(cents(b));
    const due = prior.bankNextDueDate ? toDateKey(prior.bankNextDueDate) : null;
    if (
      prior.creditId !== creditId ||
      toDateKey(prior.statementDate) !== s.date ||
      due !== (s.nextDueDate || null) ||
      !same(prior.bankPrincipal, s.principal) ||
      !same(prior.bankInterest, s.interest) ||
      !same(prior.bankLateInterest, s.lateInterest) ||
      !same(prior.bankInsurance, s.insurance) ||
      !same(prior.bankFees, s.fees) ||
      !same(prior.bankTotal, s.total) ||
      !same(prior.bankNextPayment, s.nextPayment) ||
      !!prior.adjustment !== !!dto.apply
    )
      throw new ConflictException(KEY_REUSED);
    return this.answer(userId, creditId, prior.id, true);
  }

  private async answer(
    userId: string,
    creditId: string,
    reconciliationId: string,
    duplicate: boolean,
  ) {
    const [credit, row] = await Promise.all([
      this.load(this.prisma, userId, creditId),
      this.prisma.creditReconciliation.findUniqueOrThrow({
        where: { id: reconciliationId },
        include: RECONCILIATION_INCLUDE,
      }),
    ]);
    return {
      duplicate,
      reconciliation: this.serialize(row, credit),
      credit: await this.credits.getOne(userId, creditId),
    };
  }
}
