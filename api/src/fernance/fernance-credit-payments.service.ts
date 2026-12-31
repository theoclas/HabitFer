import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CreditMode,
  CreditPaymentKind,
  CreditPaymentStatus,
  CreditStatus,
  FinanceAuditAction,
  InstallmentStatus,
  InstallmentSupersededCause,
  InstallmentSupersededReason,
  Prisma,
} from '@prisma/client';
import { localTodayKey, parseDateKey, toDateKey } from '../common/date.utils';
import { PrismaService } from '../prisma/prisma.service';
import type {
  CreateCreditPaymentDto,
  CreditPaymentPreviewDto,
  ReverseCreditPaymentDto,
  UpdateCreditPaymentDto,
} from './dto/credit-payment.dto';
import {
  addDaysKey,
  buildSchedule,
  cents,
  compareExtraPayment,
  dec,
  longDateEs,
  planPayment,
  supportsReduceInstallment,
  type ExtraComparison,
  type PaymentPlan,
  type ScheduleResult,
} from './engine';
import {
  creditSpec,
  installmentCreateData,
  lockCredit,
  paymentContext,
} from './fernance-credit-finance.service';
import {
  installmentDrafts,
  runEngine,
  typicalAmount,
} from './fernance-credit-finance.utils';
import {
  coverageByInstallment,
  creditPaymentStats,
  installmentSync,
  isActivePayment,
  paymentTotals,
  paymentsFromOf,
  serializePayment,
  stateTokenOf,
} from './fernance-credit-payments.utils';
import {
  CREDIT_INCLUDE,
  FernanceCreditsService,
} from './fernance-credits.service';
import {
  assertExchange,
  assertMinimum,
  CREDIT_FX_SELECT,
  creditCurrencyOf,
  outflowFx,
  paymentExchange,
  type CreditFxRow,
  type PaymentExchange,
} from './fernance-credit-currency.utils';
import { paidWithPagar } from './fernance-credit-outflows';
import {
  isOpenCredit,
  isOpenPayment,
  openOwed,
  openSinceKey,
  planOpenPayment,
} from './fernance-open-credit.utils';
import { FernanceAccountsService } from './fernance-accounts.service';
import {
  currentMonthRange,
  daysBetween,
  decimalToNumber,
  roundMoney,
} from './fernance.utils';

type Tx = Prisma.TransactionClient;
type Db = Tx | PrismaService;
type CreditRow = Prisma.CreditGetPayload<{ include: typeof CREDIT_INCLUDE }>;

const STATE_CHANGED =
  'El crédito cambió mientras tanto (otro pago u otra pestaña): revisa otra vez cómo se reparte antes de confirmar.';
const KEY_REUSED =
  'Ese pago ya se había enviado con otros datos. Cierra el formulario y vuelve a abrirlo.';

/** Lectura de lo último confirmado y espera corta: dos pagos del mismo crédito se ponen en fila (FOR UPDATE). */
const TX_OPTIONS = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  maxWait: 10_000,
  timeout: 30_000,
};

const numOrNull = (v: { toString(): string } | null | undefined) =>
  v === null || v === undefined ? null : decimalToNumber(v);

/** Lo que se guarda del cambio de un pago: no vuelve a cambiar aunque después cambie la TRM. */
const exchangeData = (e: PaymentExchange) => ({
  accountAmount: e.accountAmount,
  fxRate: e.rate,
  fxRateDate: e.rateDate ? parseDateKey(e.rateDate) : null,
});
/** Para el historial (solo si hubo otra moneda). */
const exchangeAudit = (e: PaymentExchange) =>
  e.creditCurrency === 'COP' && e.accountCurrency === 'COP'
    ? {}
    : {
        currency: e.creditCurrency,
        accountCurrency: e.accountCurrency,
        accountAmount: e.accountAmount,
        fxRate: e.rate,
        fxRateDate: e.rateDate,
        fxReal: e.real,
      };

const isUniqueViolation = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

/**
 * Pagos de verdad de los créditos con tasa: la cuota (con lo vencido primero), abonos a capital (bajar plazo o cuota)
 * y cancelar todo. Cada pago se reparte entre mora, intereses, seguros, cargos y capital; se guarda una sola vez
 * (clave contra doble clic y reintentos, y el crédito bloqueado mientras se guarda) y sale una sola vez de la cuenta.
 * Un abono rehace las cuotas que faltan desde su fecha; las de antes quedan guardadas (reemplazadas, con su motivo).
 * Reversar devuelve todo como estaba (solo el último pago), y cada cambio deja rastro en el historial.
 */
@Injectable()
export class FernanceCreditPaymentsService {
  constructor(
    private prisma: PrismaService,
    private credits: FernanceCreditsService,
    private accounts: FernanceAccountsService,
  ) {}

  // ——— Lo que hace falta para repartir ———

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

  /** Condiciones, tabla con los abonos hechos, cuotas abiertas y desde qué día puede contar un abono. */
  private context(credit: CreditRow) {
    if (credit.mode !== CreditMode.FINANCIAL || !credit.terms[0])
      throw new BadRequestException(
        'Este crédito no tiene tasa ni tabla: marca sus cuotas con «Pagar», o completa su información financiera para registrar pagos y abonos.',
      );
    if (credit.status === CreditStatus.CANCELLED)
      throw new BadRequestException(
        'Este crédito está cancelado: reactívalo para registrar pagos.',
      );
    return paymentContext(credit);
  }

  private assertDate(
    date: string,
    ctx: { paymentsFrom: string },
    today: string,
  ) {
    if (daysBetween(today, date) > 1)
      throw new BadRequestException('La fecha del pago no puede ser futura.');
    if (date < ctx.paymentsFrom)
      throw new BadRequestException(
        `Ese día es de antes de las condiciones vigentes (cuentan desde el ${longDateEs(ctx.paymentsFrom)}). Si el pago es de antes, las condiciones ya cuentan con él.`,
      );
  }

  /**
   * Un abono a una deuda «sin fecha fija»: todo va a lo que se debe. No hay cuotas que cubrir ni tabla que rehacer, y no
   * puede pasar de lo que falta.
   */
  private openPlan(
    credit: CreditRow,
    dto: CreditPaymentPreviewDto,
    today: string,
  ) {
    if (credit.status === CreditStatus.CANCELLED)
      throw new BadRequestException(
        'Esta deuda está cancelada: reactívala para anotar abonos.',
      );
    if (daysBetween(today, dto.date) > 1)
      throw new BadRequestException('La fecha del pago no puede ser futura.');
    const since = openSinceKey(credit);
    if (since && dto.date < since)
      throw new BadRequestException(
        `Ese día es de antes de anotar cuánto debes (cuenta desde el ${longDateEs(since)}). Si el pago es de antes, lo que debes ya cuenta con él.`,
      );
    const currency = creditCurrencyOf(credit);
    assertMinimum(dto.amount, currency);
    return runEngine(
      () =>
        planOpenPayment({
          kind: dto.kind,
          date: dto.date,
          amount: dto.amount,
          owed: openOwed(credit),
          currency,
        }),
      currency,
    );
  }

  private plan(
    ctx: ReturnType<FernanceCreditPaymentsService['context']>,
    dto: CreditPaymentPreviewDto,
  ): PaymentPlan {
    return runEngine(() =>
      planPayment({
        kind: dto.kind,
        date: dto.date,
        amount: dto.amount,
        strategy: dto.strategy,
        bankCharged: dto.bankCharged,
        open: ctx.open,
        loan: ctx.spec,
        notBefore: ctx.notBefore,
        startsOn: ctx.effectiveFrom,
      }),
    );
  }

  /** Para mostrar cada parte con su cuota: número y fecha. */
  private labels(credit: CreditRow) {
    return new Map(
      credit.installments.map((i) => [
        i.id,
        { seq: i.seq, dueDate: toDateKey(i.dueDate) },
      ]),
    );
  }

  private describe(
    credit: CreditRow,
    /** null = una deuda sin fecha fija: no hay tabla. */
    ctx: ReturnType<FernanceCreditPaymentsService['context']> | null,
    plan: PaymentPlan,
    accountId: string,
    today: string,
    exchange: PaymentExchange,
  ) {
    const currency = ctx?.currency ?? creditCurrencyOf(credit);
    const totals = paymentTotals(plan.allocations);
    const fx = outflowFx(
      {
        amount: decimalToNumber(plan.amount),
        accountAmount:
          exchange.accountAmount === null
            ? null
            : Number(exchange.accountAmount),
        rate: exchange.rate === null ? null : Number(exchange.rate),
        rateDate: null,
        principal: roundMoney(totals.principal + totals.extraPrincipal),
      },
      { ...credit, currency, currencySet: true },
      exchange.accountCurrency,
    );
    const labels = this.labels(credit);
    let comparison: ExtraComparison | null = null;
    if (ctx && plan.extra)
      try {
        comparison = compareExtraPayment(
          ctx.spec,
          plan.extra.date,
          plan.extra.amount,
        );
      } catch {
        comparison = null;
      }
    return {
      kind: plan.kind,
      date: plan.date,
      amount: decimalToNumber(plan.amount),
      accountId,
      currency,
      /** Cómo sale de la cuenta si el crédito o la cuenta no están en pesos (null = todo en pesos). */
      exchange:
        currency === 'COP' && exchange.accountCurrency === 'COP'
          ? null
          : {
              creditCurrency: exchange.creditCurrency,
              accountCurrency: exchange.accountCurrency,
              accountAmount: numOrNull(exchange.accountAmount),
              rate: numOrNull(exchange.rate),
              rateDate: exchange.rateDate,
              real: exchange.real,
              /** Falta decir lo que salió: el valor es una propuesta con la tasa de referencia. */
              suggested: exchange.suggested,
              reference: exchange.reference
                ? {
                    rate: Number(exchange.reference.rate),
                    date: exchange.reference.date,
                  }
                : null,
              warning: exchange.warning,
              /** Los pesos del pago y, aparte, lo que se debe a que la tasa cambió desde que se anotó la deuda. */
              base: fx?.base ?? null,
              baseRate: numOrNull(credit.fxBaseRate),
              diff: fx?.diff ?? null,
            },
      allocations: plan.allocations.map((a) => ({
        installmentId: a.installmentId,
        seq: a.installmentId
          ? (labels.get(a.installmentId)?.seq ?? null)
          : null,
        dueDate: a.installmentId
          ? (labels.get(a.installmentId)?.dueDate ?? null)
          : null,
        part: a.part,
        amount: decimalToNumber(a.amount),
      })),
      installments: plan.installments,
      totals,
      due: plan.due,
      needed: plan.needed,
      extra: plan.extra,
      payoffAmount: plan.payoffAmount,
      paysOff: plan.paysOff,
      excess: plan.excess,
      waived: plan.waived,
      charged: plan.charged,
      comparison,
      supportsReduceInstallment: !!ctx && supportsReduceInstallment(ctx.spec),
      overdueCount: ctx?.open.filter((i) => i.dueDate < today).length ?? 0,
      /** Sin fecha fija: lo que quedarías debiendo (null en los demás). */
      owedAfter: ctx
        ? null
        : roundMoney(
            openOwed(credit).minus(plan.amount).toDecimalPlaces(2).toNumber(),
          ),
      messages: plan.messages,
      assumptions: plan.assumptions,
      stateToken: stateTokenOf(credit),
    };
  }

  /** Revisa el pago y lo reparte: en las cuotas y la tabla, o en lo que se debe si no tiene fecha fija. */
  private planFor(
    credit: CreditRow,
    dto: CreditPaymentPreviewDto,
    today: string,
  ) {
    if (isOpenCredit(credit))
      return { ctx: null, plan: this.openPlan(credit, dto, today) };
    const ctx = this.context(credit);
    this.assertDate(dto.date, ctx, today);
    assertMinimum(dto.amount, ctx.currency);
    return { ctx, plan: this.plan(ctx, dto) };
  }

  // ——— Vista previa y registrar ———

  /** Cómo se repartiría el pago y qué le pasa a la tabla. No guarda nada. */
  async preview(
    userId: string,
    creditId: string,
    dto: CreditPaymentPreviewDto,
  ) {
    const credit = await this.load(this.prisma, userId, creditId);
    const today = localTodayKey();
    const { ctx, plan } = this.planFor(credit, dto, today);
    const accountId = dto.accountId ?? credit.accountId;
    const account = await this.accounts.assertActiveAccount(userId, accountId);
    const exchange = await paymentExchange(this.prisma, userId, {
      creditCurrency: creditCurrencyOf(credit),
      accountCurrency: account.currency,
      amount: plan.amount,
      accountAmount: dto.accountAmount,
      fxRate: dto.fxRate,
      date: dto.date,
    });
    return this.describe(credit, ctx, plan, accountId, today, exchange);
  }

  /**
   * Registra el pago. El mismo pago enviado dos veces (doble clic, reintento de la red, dos pestañas) se guarda una
   * sola vez: la segunda respuesta es la del primero. Si el crédito cambió desde la vista previa, responde 409.
   */
  async create(userId: string, creditId: string, dto: CreateCreditPaymentDto) {
    const prior = await this.byKey(this.prisma, userId, dto.idempotencyKey);
    if (prior) return this.replay(userId, creditId, prior, dto);
    const today = localTodayKey();
    let outcome: { id: string; duplicate: boolean };
    try {
      outcome = await this.prisma.$transaction(async (tx) => {
        await lockCredit(tx, userId, creditId);
        // Si el mismo pago entró mientras esperaba el bloqueo, es el mismo.
        const raced = await this.byKey(tx, userId, dto.idempotencyKey);
        if (raced) return { id: raced.id, duplicate: true };
        const credit = await this.load(tx, userId, creditId);
        if (dto.stateToken && dto.stateToken !== stateTokenOf(credit))
          throw new ConflictException(STATE_CHANGED);
        const { ctx, plan } = this.planFor(credit, dto, today);
        const accountId = dto.accountId ?? credit.accountId;
        const account = await this.accounts.assertActiveAccount(
          userId,
          accountId,
        );
        const exchange = await paymentExchange(tx, userId, {
          creditCurrency: creditCurrencyOf(credit),
          accountCurrency: account.currency,
          amount: plan.amount,
          accountAmount: dto.accountAmount,
          fxRate: dto.fxRate,
          date: dto.date,
        });
        assertExchange(exchange);
        const now = new Date();
        const payment = await tx.creditPayment.create({
          data: {
            userId,
            creditId,
            accountId,
            termsId: ctx?.termsId ?? null,
            kind: dto.kind,
            date: parseDateKey(dto.date),
            amount: plan.amount,
            ...exchangeData(exchange),
            extraAmount: plan.extra?.amount ?? '0',
            extraDate: plan.extra ? parseDateKey(plan.extra.date) : null,
            extraStrategy: plan.extra?.mode ?? null,
            idempotencyKey: dto.idempotencyKey,
            note: dto.note?.trim() || null,
            allocations: {
              create: plan.allocations.map((a) => ({
                installmentId: a.installmentId,
                part: a.part,
                amount: a.amount,
              })),
            },
          },
        });
        await this.syncInstallments(
          tx,
          creditId,
          credit.accountId,
          plan.installments.map((e) => e.id),
          now,
        );
        let rebuilt = { superseded: 0, created: 0 };
        if (ctx && plan.extra)
          rebuilt = await this.rebuild(
            tx,
            creditId,
            ctx.termsId,
            plan.paysOff ? null : plan.schedule,
            plan.extra.date,
            payment.id,
            plan.paysOff
              ? InstallmentSupersededCause.PAID_OFF
              : InstallmentSupersededCause.EXTRA_PAYMENT,
            now,
          );
        await this.credits.refresh(tx, creditId);
        await tx.financeAudit.create({
          data: {
            userId,
            creditId,
            paymentId: payment.id,
            action: FinanceAuditAction.PAYMENT_CREATED,
            detail: {
              kind: dto.kind,
              date: dto.date,
              amount: plan.amount,
              accountId,
              ...exchangeAudit(exchange),
              extraAmount: plan.extra?.amount ?? null,
              extraDate: plan.extra?.date ?? null,
              strategy: plan.extra?.mode ?? null,
              paysOff: plan.paysOff,
              bankCharged: !!dto.bankCharged,
              waived: plan.waived,
              charged: plan.charged,
              excess: plan.excess,
              installments: plan.installments.map((e) => ({
                seq: e.seq,
                dueDate: e.dueDate,
                paidNow: e.paidNow,
                completes: e.completes,
              })),
              ...rebuilt,
            },
          },
        });
        return { id: payment.id, duplicate: false };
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
    return this.result(userId, creditId, outcome.id, false);
  }

  private byKey(db: Db, userId: string, idempotencyKey: string) {
    return db.creditPayment.findUnique({
      where: { userId_idempotencyKey: { userId, idempotencyKey } },
    });
  }

  /** La segunda vez que llega el mismo pago: si es el mismo, responde lo mismo; si no, 409. */
  private replay(
    userId: string,
    creditId: string,
    prior: {
      id: string;
      creditId: string;
      kind: CreditPaymentKind;
      amount: { toString(): string };
      date: Date;
      accountAmount?: { toString(): string } | null;
      fxRate?: { toString(): string } | null;
    },
    dto: CreateCreditPaymentDto,
  ) {
    // Con otra cantidad salida de la cuenta (u otra tasa) no es el mismo pago.
    const sameExchange =
      dto.accountAmount !== undefined
        ? prior.accountAmount
          ? dec(prior.accountAmount.toString()).eq(cents(dto.accountAmount))
          : dec(prior.amount.toString()).eq(cents(dto.accountAmount))
        : dto.fxRate === undefined ||
          !prior.accountAmount ||
          dec(prior.fxRate?.toString() ?? 0).eq(dto.fxRate);
    const same =
      sameExchange &&
      prior.creditId === creditId &&
      prior.kind === dto.kind &&
      dec(prior.amount.toString()).eq(cents(dto.amount)) &&
      toDateKey(prior.date) === dto.date;
    if (!same) throw new ConflictException(KEY_REUSED);
    return this.result(userId, creditId, prior.id, true);
  }

  private async result(
    userId: string,
    creditId: string,
    paymentId: string,
    duplicate: boolean,
  ) {
    const [payment, credit, labels] = await Promise.all([
      this.prisma.creditPayment.findUniqueOrThrow({
        where: { id: paymentId },
        include: { allocations: true },
      }),
      this.credits.getOne(userId, creditId),
      this.prisma.creditInstallment.findMany({
        where: { creditId },
        select: { id: true, seq: true, dueDate: true },
      }),
    ]);
    return {
      duplicate,
      payment: serializePayment(
        payment,
        new Map(
          labels.map((i) => [
            i.id,
            { seq: i.seq, dueDate: toDateKey(i.dueDate) },
          ]),
        ),
      ),
      credit,
    };
  }

  // ——— Cuotas y tabla ———

  /**
   * Vuelve a calcular qué cubrieron los pagos activos de cada cuota: pagada del todo (con el día y la cuenta del pago
   * que la terminó), en parte o pendiente. Las pagadas con «Pagar» de antes no se tocan.
   */
  private async syncInstallments(
    tx: Tx,
    creditId: string,
    creditAccountId: string,
    ids: (string | null)[],
    now: Date,
  ) {
    const unique = [...new Set(ids.filter((id): id is string => !!id))];
    if (!unique.length) return;
    const [rows, payments] = await Promise.all([
      tx.creditInstallment.findMany({
        where: { id: { in: unique }, creditId },
      }),
      tx.creditPayment.findMany({
        where: {
          creditId,
          status: CreditPaymentStatus.ACTIVE,
          allocations: { some: { installmentId: { in: unique } } },
        },
        include: { allocations: true },
      }),
    ]);
    const cov = coverageByInstallment(payments);
    for (const inst of rows) {
      if (inst.status === InstallmentStatus.SKIPPED) continue;
      if (inst.status === InstallmentStatus.PAID && !inst.paidByPayments)
        continue;
      const last =
        payments
          .filter((p) => p.allocations.some((a) => a.installmentId === inst.id))
          .sort(
            (a, b) =>
              a.date.getTime() - b.date.getTime() ||
              a.createdAt.getTime() - b.createdAt.getTime(),
          )
          .pop() ?? null;
      await tx.creditInstallment.update({
        where: { id: inst.id },
        data: installmentSync(
          inst,
          cov.get(inst.id),
          last ? { date: last.date, accountId: last.accountId } : null,
          creditAccountId,
          now,
        ),
      });
    }
  }

  /**
   * Las cuotas que faltan después de \`fromKey\` cambian por las de la tabla nueva (o se acaban, si el pago canceló
   * todo). Las de antes se guardan como reemplazadas, con el pago que las cambió; nunca se borran.
   */
  private async rebuild(
    tx: Tx,
    creditId: string,
    termsId: string,
    schedule: ScheduleResult | null,
    fromKey: string,
    paymentId: string,
    cause: InstallmentSupersededCause,
    now: Date,
  ) {
    const after = {
      creditId,
      termsId,
      dueDate: { gt: parseDateKey(fromKey) },
    };
    // Nunca se reemplaza una cuota pagada (ni en parte): eso cambiaría plata que ya salió.
    const touched = await tx.creditInstallment.count({
      where: {
        ...after,
        OR: [
          { status: InstallmentStatus.PAID },
          {
            status: InstallmentStatus.PENDING,
            coveredAmount: { gt: 0 },
          },
        ],
      },
    });
    if (touched)
      throw new ConflictException(
        'No pude rehacer las cuotas: hay cuotas pagadas después de la fecha del abono. Revisa los pagos de este crédito.',
      );
    const drafts = schedule
      ? installmentDrafts(schedule, addDaysKey(fromKey, 1))
      : [];
    const superseded = await tx.creditInstallment.updateMany({
      where: { ...after, status: InstallmentStatus.PENDING },
      data: {
        status: InstallmentStatus.SKIPPED,
        supersededAt: now,
        supersededReason: InstallmentSupersededReason.REPLACED_BY_TERMS,
        supersededCause: cause,
        supersededPaymentId: paymentId,
      },
    });
    if (drafts.length) {
      await tx.creditInstallment.createMany({
        data: drafts.map((d) => installmentCreateData(creditId, termsId, d)),
      });
      await tx.credit.update({
        where: { id: creditId },
        data: {
          installmentAmount: typicalAmount(drafts, schedule!),
          datesCheckedAt: now,
        },
      });
    }
    return { superseded: superseded.count, created: drafts.length };
  }

  // ——— Historial, corregir y reversar ———

  /**
   * Los pagos del crédito (también los reversados) y las cuotas pagadas a la manera de antes, con el resumen:
   * la cuota mínima, lo planeado, lo pagado este mes y lo adelantado a capital.
   */
  async list(userId: string, creditId: string) {
    const credit = await this.load(this.prisma, userId, creditId);
    const today = localTodayKey();
    const [payments, labels] = await Promise.all([
      this.prisma.creditPayment.findMany({
        where: { creditId, userId },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        include: {
          allocations: true,
          terms: {
            select: { effectiveFrom: true, createdAt: true, balanceDate: true },
          },
        },
      }),
      this.prisma.creditInstallment.findMany({
        where: { creditId },
        select: { id: true, seq: true, dueDate: true },
      }),
    ]);
    const labelMap = new Map(
      labels.map((i) => [i.id, { seq: i.seq, dueDate: toDateKey(i.dueDate) }]),
    );
    const currentTermsId = credit.terms[0]?.id ?? null;
    const lastActive = [...payments]
      .filter(isActivePayment)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    const legacy = credit.installments.flatMap((i) => {
      const paid = paidWithPagar(i, credit.accountId, { credit });
      return paid ? [{ i, paid }] : [];
    });
    const month = currentMonthRange(today);
    const inMonth = (k: string | null) =>
      !!k && k >= month.from && k <= month.to;
    // Lo pagado se suma en la moneda del crédito (lo que salió de la cuenta puede ir en otra).
    let paidThisMonth = 0;
    for (const p of payments)
      if (isActivePayment(p) && inMonth(toDateKey(p.date)))
        paidThisMonth = roundMoney(paidThisMonth + decimalToNumber(p.amount));
    for (const { paid } of legacy)
      if (inMonth(paid.dateKey))
        paidThisMonth = roundMoney(
          paidThisMonth + (paid.fx?.creditAmount ?? paid.amount),
        );
    const open = credit.installments.filter(
      (i) => i.status === InstallmentStatus.PENDING,
    );
    // Lo mínimo para quedar al día: lo vencido y la cuota de este periodo (lo que falte de ellas).
    const current = open.find((i) => toDateKey(i.dueDate) >= today);
    const minimumDue = roundMoney(
      open
        .filter((i) => toDateKey(i.dueDate) < today || i.id === current?.id)
        .reduce(
          (s, i) =>
            s +
            Math.max(
              0,
              decimalToNumber(i.amount) - decimalToNumber(i.coveredAmount),
            ),
          0,
        ),
    );
    const stats = creditPaymentStats(payments);
    return {
      currency: creditCurrencyOf(credit),
      payments: payments.map((p) => ({
        ...serializePayment(p, labelMap),
        canReverse:
          isActivePayment(p) &&
          p.id === lastActive?.id &&
          (isOpenCredit(credit)
            ? isOpenPayment(p)
            : p.termsId === currentTermsId),
        canEditDate:
          isActivePayment(p) &&
          !(p.extraDate && dec(p.extraAmount.toString()).gt(0)),
        /** Desde qué día puede ir su fecha: el de las condiciones con que se repartió. */
        dateFrom: p.terms
          ? paymentsFromOf(p.terms)
          : isOpenCredit(credit)
            ? openSinceKey(credit)
            : null,
      })),
      legacy: legacy.map(({ i, paid }) => ({
        installmentId: i.id,
        seq: i.seq,
        dueDate: toDateKey(i.dueDate),
        date: paid.dateKey,
        amount: paid.fx?.creditAmount ?? paid.amount,
        accountId: paid.accountId,
        accountAmount: numOrNull(i.paidAccountAmount),
        fxRate: numOrNull(i.paidFxRate),
        fxRateDate: i.paidFxRateDate ? toDateKey(i.paidFxRateDate) : null,
        principalPart:
          i.principalPart === null ? null : decimalToNumber(i.principalPart),
        interestPart:
          i.interestPart === null ? null : decimalToNumber(i.interestPart),
      })),
      summary: {
        minimumDue,
        nextDueDate: current ? toDateKey(current.dueDate) : null,
        minimumPayment:
          credit.minimumPayment === null
            ? null
            : decimalToNumber(credit.minimumPayment),
        plannedPayment:
          credit.plannedPayment === null
            ? null
            : decimalToNumber(credit.plannedPayment),
        paidThisMonth,
        extraPrincipalTotal: isOpenCredit(credit)
          ? 0
          : stats.extraPrincipalTotal,
        paymentsTotal: stats.paymentsTotal,
        paymentsCount: stats.paymentsCount,
        lastPaymentDate: stats.lastPaymentDate,
        overdueCount: open.filter((i) => toDateKey(i.dueDate) < today).length,
      },
    };
  }

  private async paymentOf(userId: string, paymentId: string) {
    const payment = await this.prisma.creditPayment.findFirst({
      where: { id: paymentId, userId },
      include: { allocations: true },
    });
    if (!payment) throw new NotFoundException('No encontré ese pago.');
    return payment;
  }

  /**
   * Corregir un pago sin cambiar su reparto: de qué cuenta salió, la nota y, si no tuvo abono, el día. Lo demás
   * (valor, tipo, abono) se corrige reversándolo y registrándolo otra vez.
   */
  async update(userId: string, paymentId: string, dto: UpdateCreditPaymentDto) {
    const head = await this.paymentOf(userId, paymentId);
    const today = localTodayKey();
    if (dto.accountId)
      await this.accounts.assertActiveAccount(userId, dto.accountId);
    await this.prisma.$transaction(async (tx) => {
      await lockCredit(tx, userId, head.creditId);
      const payment = await tx.creditPayment.findFirstOrThrow({
        where: { id: paymentId, userId },
        include: {
          allocations: true,
          terms: true,
          credit: { select: { mode: true, openSince: true } },
        },
      });
      if (payment.status !== CreditPaymentStatus.ACTIVE)
        throw new BadRequestException(
          'Ese pago está reversado: ya no se cambia.',
        );
      const dateKey = toDateKey(payment.date);
      const newDate =
        dto.date !== undefined && dto.date !== dateKey ? dto.date : null;
      if (newDate) {
        if (payment.extraDate && dec(payment.extraAmount.toString()).gt(0))
          throw new BadRequestException(
            'La fecha de un pago con abono decide cómo quedó la tabla: para cambiarla, reversa el pago y regístralo otra vez.',
          );
        if (daysBetween(today, newDate) > 1)
          throw new BadRequestException(
            'La fecha del pago no puede ser futura.',
          );
        const since =
          isOpenCredit(payment.credit) && isOpenPayment(payment)
            ? openSinceKey(payment.credit)
            : null;
        if (since && newDate < since)
          throw new BadRequestException(
            `Ese día es de antes de anotar cuánto debes (cuenta desde el ${longDateEs(since)}).`,
          );
        if (payment.terms && newDate < paymentsFromOf(payment.terms))
          throw new BadRequestException(
            `Ese día es de antes de las condiciones con que se repartió el pago (cuentan desde el ${longDateEs(paymentsFromOf(payment.terms))}).`,
          );
      }
      const note = dto.note === undefined ? undefined : dto.note.trim() || null;
      const accountId =
        dto.accountId && dto.accountId !== payment.accountId
          ? dto.accountId
          : undefined;
      const typed = dto.accountAmount !== undefined || dto.fxRate !== undefined;
      if (!newDate && accountId === undefined && note === undefined && !typed)
        return;
      const credit = await tx.credit.findUniqueOrThrow({
        where: { id: payment.creditId },
        select: {
          accountId: true,
          ...CREDIT_FX_SELECT,
          account: { select: { currency: true } },
        },
      });
      const exchange = await this.editedExchange(tx, userId, payment, credit, {
        accountId: accountId ?? payment.accountId,
        date: newDate ?? dateKey,
        accountAmount: dto.accountAmount,
        fxRate: dto.fxRate,
      });
      await tx.creditPayment.update({
        where: { id: paymentId },
        data: {
          date: newDate ? parseDateKey(newDate) : undefined,
          accountId,
          note,
          ...(exchange ? exchangeData(exchange) : {}),
        },
      });
      // El día y la cuenta de las cuotas que terminó (para versiones anteriores de la app y el historial).
      await this.syncInstallments(
        tx,
        payment.creditId,
        credit.accountId,
        payment.allocations.map((a) => a.installmentId),
        new Date(),
      );
      await tx.financeAudit.create({
        data: {
          userId,
          creditId: payment.creditId,
          paymentId,
          action: FinanceAuditAction.PAYMENT_EDITED,
          detail: {
            before: {
              date: dateKey,
              accountId: payment.accountId,
              note: payment.note,
              ...(exchange
                ? {
                    accountAmount: payment.accountAmount?.toString() ?? null,
                    fxRate: payment.fxRate?.toString() ?? null,
                  }
                : {}),
            },
            after: {
              date: newDate ?? dateKey,
              accountId: accountId ?? payment.accountId,
              note: note === undefined ? payment.note : note,
              ...(exchange ? exchangeAudit(exchange) : {}),
            },
          },
        },
      });
    }, TX_OPTIONS);
    return this.result(userId, head.creditId, paymentId, false);
  }

  /**
   * El cambio de un pago que se corrige (cuenta, día o lo que salió). null = no toca nada: la tasa de un pago hecho no
   * se vuelve a calcular porque sí.
   */
  private async editedExchange(
    tx: Tx,
    userId: string,
    payment: {
      accountId: string;
      date: Date;
      amount: { toString(): string };
      accountAmount: { toString(): string } | null;
      fxRate: { toString(): string } | null;
    },
    credit: CreditFxRow & { account: { currency: string } },
    next: {
      accountId: string;
      date: string;
      accountAmount?: number;
      fxRate?: number;
    },
  ): Promise<PaymentExchange | null> {
    const typed = next.accountAmount !== undefined || next.fxRate !== undefined;
    const moved = next.accountId !== payment.accountId;
    const redated = next.date !== toDateKey(payment.date);
    if (!typed && !moved && !(redated && payment.fxRate)) return null;
    const accounts = await tx.financeAccount.findMany({
      where: { userId, id: { in: [next.accountId, payment.accountId] } },
      select: { id: true, currency: true },
    });
    const currencyOf = (id: string) =>
      accounts.find((a) => a.id === id)?.currency ?? 'COP';
    const accountCurrency = currencyOf(next.accountId);
    // De una cuenta a otra de la misma moneda, lo que salió es lo mismo.
    const kept =
      !typed && accountCurrency === currencyOf(payment.accountId)
        ? (payment.accountAmount?.toString() ?? null)
        : null;
    const exchange = await paymentExchange(tx, userId, {
      creditCurrency: creditCurrencyOf(credit),
      accountCurrency,
      amount: payment.amount.toString(),
      accountAmount: next.accountAmount ?? kept,
      fxRate: next.fxRate,
      date: next.date,
    });
    assertExchange(exchange);
    return exchange;
  }

  /**
   * Reversar el último pago: deja de contar en la cuenta, sus cuotas vuelven a quedar como estaban y, si tuvo abono,
   * las que faltan se rehacen sin él. Solo el último (los anteriores sostienen a los que vinieron después) y solo si es
   * de las condiciones vigentes. El pago queda guardado como reversado, con su motivo.
   */
  async reverse(
    userId: string,
    paymentId: string,
    dto: ReverseCreditPaymentDto,
  ) {
    const head = await this.paymentOf(userId, paymentId);
    const creditId = head.creditId;
    await this.prisma.$transaction(async (tx) => {
      await lockCredit(tx, userId, creditId);
      const payment = await tx.creditPayment.findFirstOrThrow({
        where: { id: paymentId, userId },
        include: { allocations: true },
      });
      if (payment.status !== CreditPaymentStatus.ACTIVE)
        throw new BadRequestException('Ese pago ya está reversado.');
      const credit = await this.load(tx, userId, creditId);
      const current = credit.terms[0];
      const open = isOpenCredit(credit);
      if (open && !isOpenPayment(payment))
        throw new BadRequestException(
          'Este pago es de cuando la deuda tenía cuotas, y lo que debes ya cuenta con él. Para reversarlo, primero vuelve a ponerle sus cuotas.',
        );
      if (!open && (!current || payment.termsId !== current.id))
        throw new BadRequestException(
          current?.balanceDate
            ? `Este pago es de antes de corregir el crédito con el extracto del ${longDateEs(toDateKey(current.balanceDate))}, y ese saldo ya cuenta con él. Para reversarlo, primero deshaz la corrección en «Condiciones».`
            : 'Este pago es de antes de cambiar las condiciones del crédito, y las condiciones nuevas ya cuentan con él. Si algo quedó mal, corrige las condiciones.',
        );
      const latest = [...credit.payments].sort(
        (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
      )[0];
      if (latest?.id !== payment.id)
        throw new BadRequestException(
          'Solo se puede reversar el último pago de este crédito: reversa primero los que vinieron después.',
        );
      const now = new Date();
      await tx.creditPayment.update({
        where: { id: paymentId },
        data: {
          status: CreditPaymentStatus.REVERSED,
          reversedAt: now,
          reversalReason: dto.reason?.trim() || null,
        },
      });
      await this.syncInstallments(
        tx,
        creditId,
        credit.accountId,
        payment.allocations.map((a) => a.installmentId),
        now,
      );
      let rebuilt = { superseded: 0, created: 0 };
      if (
        !open &&
        payment.extraDate &&
        dec(payment.extraAmount.toString()).gt(0)
      ) {
        // La tabla sin este abono: las cuotas después de su fecha vuelven a ser las de antes.
        const { spec } = creditSpec(credit, payment.id);
        const schedule = runEngine(() => buildSchedule(spec));
        rebuilt = await this.rebuild(
          tx,
          creditId,
          current.id,
          schedule,
          toDateKey(payment.extraDate),
          payment.id,
          InstallmentSupersededCause.PAYMENT_REVERSED,
          now,
        );
      }
      await this.credits.refresh(tx, creditId);
      await tx.financeAudit.create({
        data: {
          userId,
          creditId,
          paymentId,
          action: FinanceAuditAction.PAYMENT_REVERSED,
          detail: {
            kind: payment.kind,
            date: toDateKey(payment.date),
            amount: payment.amount.toString(),
            reason: dto.reason?.trim() || null,
            ...rebuilt,
          },
        },
      });
    }, TX_OPTIONS);
    return this.result(userId, creditId, paymentId, false);
  }
}
