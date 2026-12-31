import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  CreditMode,
  CreditPaymentStatus,
  CreditStatus,
  FinanceAccountKind,
  PaymentPlanStepKind,
  Prisma,
} from '@prisma/client';
import { localTodayKey, parseDateKey, toDateKey } from '../common/date.utils';
import { PrismaService } from '../prisma/prisma.service';
import { PlanStepDto, PreviewPlanDto, SavePlanDto } from './dto/plan.dto';
import {
  addMonthsKey,
  dec,
  EngineError,
  fmtEM,
  isMonthKey,
  monthRange,
  maxDec,
  moneyStr,
  monthlyCommitment,
  projectDebt,
  projectPlans,
  ZERO,
  type CommitmentDebtInput,
  type CommitmentInstallment,
  type MonthlyCommitment,
  type DateKey,
  type DebtProjection,
  type DebtSpec,
  type PlanStepSpec,
  type PlansProjection,
} from './engine';
import { FernanceCardsService } from './fernance-cards.service';
import { runEngine } from './fernance-credit-finance.utils';
import {
  coverageByInstallment,
  owedByPart,
} from './fernance-credit-payments.utils';
import { CREDIT_INCLUDE, serializeCredit } from './fernance-credits.service';
import { FernanceAccountsService } from './fernance-accounts.service';
import {
  ownShare,
  type OverviewCard,
  type OverviewCommitment,
  type OverviewCredit,
  type OverviewPlan,
} from './fernance-credit-overview.utils';
import { FernanceFxService } from './fernance-fx.service';
import { openPlanDates, openReductions } from './fernance-open-credit.utils';
import { roundMoney } from './fernance.utils';

export type DebtMeta = {
  key: string;
  kind: 'credit' | 'card';
  /** Una tarjeta anotada como crédito (tipo «Tarjeta de crédito»): cuenta para «sin tarjetas el…». */
  creditCard?: boolean;
  id: string;
  name: string;
  currency: string;
  /** La cuenta de la deuda (la del crédito o la tarjeta misma). */
  accountId: string;
  /** De dónde sale el pago: la del plan, o la del crédito / la de pago de la tarjeta. */
  fromAccountId: string | null;
  ownership: string;
  /** Compartida: el % que es tuyo (null = no se dijo). */
  sharePct: number | null;
  balance: number;
  rateLabel: string | null;
  /** Una deuda sin fecha fija: nada es obligatorio y puede tener un recordatorio de abonar (null en las demás). */
  open?: { reminderDue: DateKey | null } | null;
  /** El pago mensual que anotaste (el del crédito o el de la tarjeta): sin él, en una tarjeta el plan dice el pago del mes. */
  plannedPayment: number | null;
  plan: {
    id: string;
    fromAccountId: string | null;
    note: string | null;
    steps: ReturnType<typeof stepOut>[];
  } | null;
};

/** Un crédito activo con sus cuotas (pagadas y pendientes) y tu parte, para el compromiso del mes. */
type ContractInfo = {
  name: string;
  currency: string;
  share: number;
  installments: CommitmentInstallment[];
  /** Los abonos de una deuda sin fecha fija (null en las demás). */
  voluntary: { date: DateKey; amount: string }[] | null;
};

type PlanRow = Prisma.FinancePaymentPlanGetPayload<{
  include: { steps: true };
}>;
type StepRow = PlanRow['steps'][number];

const keyOrNull = (d: Date | null | undefined) => (d ? toDateKey(d) : null);

function stepOut(s: StepRow) {
  return {
    id: s.id,
    kind: s.kind,
    amount: s.amount === null ? null : Number(s.amount.toString()),
    startDate: keyOrNull(s.startDate),
    endDate: keyOrNull(s.endDate),
    repetitions: s.repetitions,
    afterCreditId: s.afterCreditId,
    afterCardAccountId: s.afterCardAccountId,
    label: s.label,
  };
}

/** El plan guardado de una deuda, como lo muestra la pantalla. */
const planMeta = (plan: PlanRow | null): DebtMeta['plan'] =>
  plan && {
    id: plan.id,
    fromAccountId: plan.fromAccountId,
    note: plan.note,
    steps: plan.steps.map(stepOut),
  };

function stepSpec(s: {
  kind: string;
  amount: number | null;
  startDate: string | null;
  endDate: string | null;
  repetitions: number | null;
  afterCreditId: string | null;
  afterCardAccountId: string | null;
  label: string | null;
}): PlanStepSpec {
  return {
    kind: s.kind as PlanStepSpec['kind'],
    amount: s.amount,
    startDate: s.startDate,
    endDate: s.endDate,
    repetitions: s.repetitions,
    afterDebt: s.afterCreditId
      ? `credit:${s.afterCreditId}`
      : s.afterCardAccountId
        ? `card:${s.afterCardAccountId}`
        : null,
    label: s.label,
  };
}

const dtoStep = (s: PlanStepDto) => ({
  kind: s.kind,
  amount: s.amount ?? null,
  startDate: s.startDate ?? null,
  endDate: s.endDate ?? null,
  repetitions: s.repetitions ?? null,
  afterCreditId: s.afterCreditId ?? null,
  afterCardAccountId: s.afterCardAccountId ?? null,
  label: s.label?.trim() || null,
});

const emFromEa = (ea: string) => dec(1).plus(ea).pow(dec(1).div(12)).minus(1);
const dayOf = (key: DateKey) => Number(key.slice(8, 10));

/** El compromiso de un mes con una proyección ya hecha (el resumen, la salud financiera). */
export function commitmentOf(
  all: Pick<
    Awaited<ReturnType<FernancePlansService['projectAll']>>,
    'today' | 'projection' | 'meta' | 'specs' | 'contract'
  >,
  month: string,
  fx: { reference: (currency: string) => { rate: string } | null },
): MonthlyCommitment {
  const specOf = new Map(all.specs.map((s) => [s.key, s]));
  const factorOf = (currency: string) =>
    currency === 'COP' ? '1' : (fx.reference(currency)?.rate ?? null);
  const inputs: CommitmentDebtInput[] = [];
  for (const p of all.projection.debts) {
    const m = all.meta.get(p.key);
    const s = specOf.get(p.key);
    if (!m || !s) continue;
    const c = all.contract.get(p.key);
    inputs.push({
      key: p.key,
      name: m.name,
      kind: m.kind,
      currency: m.currency,
      factor: factorOf(m.currency),
      share: c
        ? c.share
        : ownShare({
            ownership: m.ownership as OverviewCredit['ownership'],
            ownSharePct: m.sharePct,
          }),
      singlePayment: !!s.singlePayment,
      installments: c?.installments ?? [],
      rows: p.rows,
      payoffDate: p.payoffDate,
      budgeted:
        s.steps.length > 0 ||
        (s.defaultPayment !== null && s.defaultPayment !== undefined),
      optional: !!c?.voluntary,
      voluntary: c?.voluntary ?? [],
    });
  }
  // Los créditos sin cuotas pendientes (pagados este mes) también cuentan en lo «ya pagado» del mes.
  for (const [key, c] of all.contract) {
    if (inputs.some((i) => i.key === key)) continue;
    if (!c.installments.length && !c.voluntary?.length) continue;
    inputs.push({
      key,
      name: c.name,
      kind: 'credit',
      currency: c.currency,
      factor: factorOf(c.currency),
      share: c.share,
      singlePayment: !c.voluntary && c.installments.length === 1,
      installments: c.installments,
      rows: [],
      payoffDate:
        c.installments
          .map((i) => i.dueDate)
          .sort()
          .at(-1) ?? null,
      budgeted: false,
      optional: !!c.voluntary,
      voluntary: c.voluntary ?? [],
    });
  }
  return runEngine(() => monthlyCommitment(month, all.today, inputs));
}

/**
 * Planes de pago: cómo piensas pagar cada deuda (pagos mensuales por periodos, abonos, liquidar, o «al terminar X,
 * pasar lo que pagabas a Y»). Son solo proyecciones: nunca mueven plata. Sin plan, cada deuda se proyecta con lo que
 * pide su contrato (o con lo que piensas pagar cada mes, si lo escribiste).
 */
@Injectable()
export class FernancePlansService {
  private readonly logger = new Logger(FernancePlansService.name);

  constructor(
    private prisma: PrismaService,
    private cards: FernanceCardsService,
    private accounts: FernanceAccountsService,
    private fx: FernanceFxService,
  ) {}

  /** Las deudas que se pueden proyectar, listas para el motor. `override` cambia los pasos de una (vista previa). */
  async debts(
    userId: string,
    today: DateKey,
    override?: {
      key: string;
      steps: PlanStepSpec[];
      fromAccountId?: string | null;
    },
  ) {
    // Una deuda que terminaste este mes también fue una cuota de este mes: cuenta en lo ya pagado del compromiso.
    const month = runEngine(() => monthRange(today.slice(0, 7)));
    const [credits, cardAccounts, plans, rates] = await Promise.all([
      this.prisma.credit.findMany({
        where: {
          userId,
          account: { archivedAt: null },
          OR: [
            { status: CreditStatus.ACTIVE },
            {
              status: CreditStatus.PAID_OFF,
              installments: {
                some: {
                  status: 'PAID',
                  dueDate: {
                    gte: parseDateKey(month.from),
                    lte: parseDateKey(month.to),
                  },
                },
              },
            },
            // Una sin fecha fija que terminaste con un abono de este mes.
            {
              status: CreditStatus.PAID_OFF,
              mode: CreditMode.OPEN,
              payments: {
                some: {
                  status: CreditPaymentStatus.ACTIVE,
                  date: {
                    gte: parseDateKey(month.from),
                    lte: parseDateKey(month.to),
                  },
                },
              },
            },
          ],
        },
        orderBy: { createdAt: 'asc' },
        include: {
          ...CREDIT_INCLUDE,
          account: {
            select: {
              id: true,
              name: true,
              color: true,
              archivedAt: true,
              currency: true,
            },
          },
        },
      }),
      this.prisma.financeAccount.findMany({
        where: {
          userId,
          archivedAt: null,
          kind: FinanceAccountKind.CREDIT_CARD,
        },
        orderBy: { createdAt: 'asc' },
        include: { cardProfile: true },
      }),
      this.prisma.financePaymentPlan.findMany({
        where: { userId },
        include: {
          steps: { orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }] },
        },
      }),
      this.fx.converter(userId),
    ]);
    // Pesos por unidad, para pasar plata de una deuda a otra («al terminar X») entre monedas (null = falta la tasa).
    const toBase = (currency: string) =>
      currency === 'COP' ? '1' : (rates.reference(currency)?.rate ?? null);
    const specs: DebtSpec[] = [];
    const meta = new Map<string, DebtMeta>();
    const notes: string[] = [];
    /** Las cuotas de cada crédito activo (pagadas y pendientes), para el compromiso del mes. */
    const contract = new Map<string, ContractInfo>();
    const planFor = (key: string) =>
      plans.find((p) =>
        key.startsWith('credit:')
          ? p.creditId === key.slice(7)
          : p.cardAccountId === key.slice(5),
      ) ?? null;
    const stepsFor = (key: string, plan: PlanRow | null) =>
      override && override.key === key
        ? override.steps
        : (plan?.steps ?? []).map((s) => stepSpec(stepOut(s)));
    const fromFor = (
      key: string,
      plan: PlanRow | null,
      fallback: string | null,
    ) =>
      override && override.key === key && override.fromAccountId !== undefined
        ? (override.fromAccountId ?? fallback)
        : (plan?.fromAccountId ?? fallback);

    for (const row of credits) {
      const c = serializeCredit(row, today);
      const finished = row.status === CreditStatus.PAID_OFF;
      contract.set(`credit:${c.id}`, {
        name: c.name,
        currency: c.currency,
        share: ownShare(c),
        // Con lo que ya se había pagado de las cuotas que corrigió una conciliación con el banco.
        installments: [...c.installments, ...c.carriedInstallments]
          .filter((i) =>
            finished
              ? i.status === 'PAID' &&
                i.dueDate >= month.from &&
                i.dueDate <= month.to
              : i.status === 'PENDING' || i.status === 'PAID',
          )
          .map((i) => ({
            seq: i.seq,
            dueDate: i.dueDate,
            amount: moneyStr(dec(i.amount)),
            covered:
              i.status === 'PAID'
                ? moneyStr(dec(i.amount))
                : moneyStr(maxDec(dec(i.amount).minus(dec(i.remaining)), ZERO)),
          })),
        voluntary: c.open ? openReductions(row.payments) : null,
      });
      if (finished) continue;
      if (c.open) {
        if (c.open.owed <= 0) continue;
        const key = `credit:${c.id}`;
        const plan = planFor(key);
        const steps = stepsFor(key, plan);
        const when = openPlanDates({
          today,
          paymentDay: c.paymentDay,
          reminderFrom: c.open.reminder?.from ?? null,
          since: c.open.since,
          suggested: c.plannedPayment,
          hasPlan: steps.length > 0,
          payments: row.payments,
        });
        // Sin cuotas ni intereses: baja solo con lo que piensas abonarle (el pago sugerido o el plan).
        specs.push({
          key,
          name: c.name,
          currency: c.currency,
          toBase: toBase(c.currency),
          balance: c.open.owed,
          monthlyRate: '0',
          dues: when.dues,
          duesCloseDebt: false,
          firstPaymentDate: when.firstPaymentDate,
          paymentDay: when.paymentDay,
          defaultPayment: c.plannedPayment,
          steps,
          today,
        });
        meta.set(key, {
          key,
          kind: 'credit',
          id: c.id,
          name: c.name,
          currency: c.currency,
          accountId: c.accountId,
          fromAccountId: fromFor(key, plan, c.accountId),
          ownership: c.ownership,
          sharePct: c.ownSharePct ?? null,
          balance: c.open.owed,
          rateLabel: null,
          open: { reminderDue: c.open.reminder?.due ?? null },
          plannedPayment: c.plannedPayment ?? null,
          plan: planMeta(plan),
        });
        continue;
      }
      const pending = c.installments.filter(
        (i) => i.status === 'PENDING' && i.remaining > 0,
      );
      if (!pending.length) continue;
      const key = `credit:${c.id}`;
      const plan = planFor(key);
      const terms = c.terms;
      const financial =
        c.mode === 'FINANCIAL' &&
        terms !== null &&
        c.principalOutstanding !== null;
      const rate =
        financial && terms
          ? terms.hasInterest && terms.eaRate
            ? emFromEa(terms.eaRate)
            : terms.hasInterest
              ? null
              : dec(0)
          : null;
      // Lo que falta de cada cuota por concepto, con lo que de verdad cubrieron los pagos (mora → intereses → seguros →
      // cargos → capital): la mora y los seguros son costos, no capital.
      const cov = financial ? coverageByInstallment(row.payments) : null;
      const dues = pending.map((i) => {
        // Lo ya pagado de la cuota cuenta dentro de lo que presupuestas ese mes (no se planea dos veces).
        const paid = moneyStr(
          maxDec(dec(i.amount).minus(dec(i.remaining)), ZERO),
        );
        if (!cov)
          return {
            date: i.dueDate,
            amount: i.remaining,
            interest: null,
            charges: null,
            paid,
          };
        const owed = owedByPart(i, cov.get(i.id));
        return {
          date: i.dueDate,
          amount: i.remaining,
          interest: moneyStr(owed.INTEREST),
          charges: moneyStr(
            owed.LATE_INTEREST.plus(owed.INSURANCE).plus(owed.FEES),
          ),
          paid,
        };
      });
      const balance = financial
        ? (c.principalOutstanding as number)
        : roundMoney(pending.reduce((s, i) => s + i.remaining, 0));
      specs.push({
        key,
        name: c.name,
        currency: c.currency,
        toBase: toBase(c.currency),
        balance,
        monthlyRate: rate === null ? null : rate.toString(),
        noRateInfo: !financial,
        rateEstimated:
          terms?.rateSource === 'USER_ESTIMATE' ||
          terms?.rateSource === 'IMPLIED',
        dues,
        duesCloseDebt: true,
        firstPaymentDate: pending[0].dueDate,
        paymentDay: c.paymentDay ?? dayOf(pending[0].dueDate),
        defaultPayment: c.plannedPayment,
        // Un préstamo de un solo pago no libera nada al mes; con cuota fija, lo que se libera es la cuota de siempre.
        singlePayment:
          c.installments.length === 1 &&
          !(c.originalTermPeriods && c.originalTermPeriods > 1) &&
          !c.installmentsPaidDeclared,
        usualPayment:
          !terms ||
          terms.system === 'FRENCH' ||
          terms.system === 'ZERO_INTEREST'
            ? c.installmentAmount
            : null,
        steps: stepsFor(key, plan),
        today,
      });
      meta.set(key, {
        key,
        kind: 'credit',
        creditCard: c.kind === 'CREDIT_CARD',
        id: c.id,
        name: c.name,
        currency: c.currency,
        accountId: c.accountId,
        fromAccountId: fromFor(key, plan, c.accountId),
        ownership: c.ownership,
        sharePct: c.ownSharePct ?? null,
        balance,
        rateLabel: rate === null ? null : fmtEM(rate),
        plannedPayment: c.plannedPayment ?? null,
        plan: planMeta(plan),
      });
    }

    const built = await this.cards.build(
      userId,
      cardAccounts.map((a) => ({ account: a, profile: a.cardProfile })),
    );
    const cards = built.map((c) => ({
      id: c.id,
      name: c.name,
      currency: c.currency,
      /** El saldo en otra moneda de esta tarjeta: comparte su cupo. */
      partOfId: c.partOfId,
      debt: c.debt,
      limit: c.limit,
      // El próximo pago: el mínimo del extracto (o lo que pide), o lo estimado / planeado (se marca estimado).
      next: c.next
        ? {
            date: c.next.date,
            amount: c.next.minimum ?? c.next.total ?? c.next.planned ?? null,
            overdue: c.next.overdue,
            estimated: c.next.estimated || c.next.source !== 'STATEMENT',
          }
        : null,
    }));
    for (const card of built) {
      const key = `card:${card.id}`;
      const plan = planFor(key);
      if (card.debt <= 0 && !plan) continue;
      const steps = stepsFor(key, plan);
      const first =
        card.next?.date ??
        card.cycles?.next.due ??
        steps
          .map((s) => s.startDate)
          .filter((d): d is string => !!d)
          .sort()[0] ??
        null;
      if (!first) {
        notes.push(
          `Escribe los días de corte y de pago de «${card.name}» para proyectar cómo la pagas.`,
        );
        continue;
      }
      const profile = card.profile;
      specs.push({
        key,
        name: card.name,
        currency: card.currency,
        toBase: toBase(card.currency),
        balance: card.debt,
        monthlyRate: profile?.monthlyRate ?? null,
        rateEstimated: profile?.rateSource === 'USER_ESTIMATE',
        monthlyFee: profile?.handlingFee ?? null,
        dues: card.dues,
        duesCloseDebt: false,
        firstPaymentDate: first,
        paymentDay: profile?.dueDay ?? dayOf(first),
        defaultPayment: profile?.plannedPayment ?? null,
        revolving: true,
        steps,
        today,
      });
      meta.set(key, {
        key,
        kind: 'card',
        id: card.id,
        name: card.name,
        currency: card.currency,
        accountId: card.id,
        fromAccountId: fromFor(key, plan, profile?.payFromAccountId ?? null),
        ownership: 'OWN',
        sharePct: null,
        balance: card.debt,
        rateLabel: profile?.rate?.labels.em ?? null,
        plannedPayment:
          profile?.plannedPayment === null ||
          profile?.plannedPayment === undefined
            ? null
            : Number(profile.plannedPayment),
        plan: planMeta(plan),
      });
    }
    // Una deuda que el motor no acepta (datos raros) no tumba las demás: se aparta con su aviso.
    const valid: DebtSpec[] = [];
    for (const spec of specs) {
      try {
        projectDebt(spec);
        valid.push(spec);
      } catch (e) {
        if (!(e instanceof EngineError)) throw e;
        meta.delete(spec.key);
        notes.push(`No pude proyectar «${spec.name}»: ${e.message}`);
      }
    }
    // Un «al terminar X» hacia una deuda apartada queda sin resolver: el motor lo avisa, no se rompe.
    return { specs: valid, meta, notes, cards, contract };
  }

  /** Todas las deudas proyectadas juntas (los «al terminar X» se resuelven entre ellas). */
  async projectAll(
    userId: string,
    override?: {
      key: string;
      steps: PlanStepSpec[];
      fromAccountId?: string | null;
    },
  ) {
    const today = localTodayKey();
    const { specs, meta, notes, cards, contract } = await this.debts(
      userId,
      today,
      override,
    );
    const projection: PlansProjection = runEngine(() => projectPlans(specs));
    return { today, projection, meta, notes, cards, specs, contract };
  }

  /**
   * El compromiso de un mes con tus deudas (auditoría, secciones 4 y 5): por deuda, el mínimo, lo planeado, lo
   * adicional, el faltante, los abonos únicos, lo ya pagado y lo que falta, con las cuotas y los pagos de donde sale.
   * Todo se calcula aquí con la misma proyección de Planear y «Tu camino».
   */
  async commitment(userId: string, month: string) {
    if (!isMonthKey(month))
      throw new BadRequestException('El mes va como AAAA-MM.');
    const [all, fx] = await Promise.all([
      this.projectAll(userId),
      this.fx.converter(userId),
    ]);
    return {
      today: all.today,
      ...commitmentOf(all, month, fx),
      notes: all.notes,
    };
  }

  /**
   * Lo que «Tu camino» necesita: las tarjetas (con lo que se debe en pesos) y cuándo termina cada deuda según su plan.
   * Si algo falla, devuelve null y «Tu camino» sigue como antes (sin tarjetas).
   */
  async pathInputs(userId: string): Promise<{
    cards: OverviewCard[];
    plans: OverviewPlan[];
    rateOf: (currency: string) => number | null;
    commitment: OverviewCommitment | null;
  } | null> {
    try {
      const [all, fx] = await Promise.all([
        this.projectAll(userId),
        this.fx.converter(userId),
      ]);
      const { projection, cards } = all;
      const month = all.today.slice(0, 7);
      const next = addMonthsKey(`${month}-01`, 1).slice(0, 7);
      return {
        commitment: {
          current: commitmentOf(all, month, fx),
          next: commitmentOf(all, next, fx),
        },
        cards: cards.map((c) => ({
          id: c.id,
          name: c.name,
          balance: c.debt > 0 ? -c.debt : 0,
          currency: c.currency,
          baseDebt:
            c.currency === 'COP' ? c.debt : fx.latestToBase(c.debt, c.currency),
        })),
        plans: projection.debts.map((d) => ({
          key: d.key,
          payoffDate: d.payoffDate,
          freedMonthly: d.freed ? Number(d.freed.monthly) : null,
          freedKind: d.freed?.kind ?? null,
          redirectedTo: d.freed?.redirectedTo ?? null,
          hasPlan: d.hasPlan,
        })),
        rateOf: (currency) => {
          const r = fx.reference(currency);
          return r ? Number(r.rate) : null;
        },
      };
    } catch (e) {
      this.logger.warn(
        `No se pudo proyectar «Tu camino» con los planes: ${e instanceof Error ? e.name : 'error'}`,
      );
      return null;
    }
  }

  private shape(p: DebtProjection, meta: DebtMeta, names: Map<string, string>) {
    return {
      ...meta,
      fromAccountName: meta.fromAccountId
        ? (names.get(meta.fromAccountId) ?? null)
        : null,
      projection: p,
    };
  }

  /** La fecha sin deudas de las tuyas (no cuenta las de alguien a quien ayudas). */
  private ownDebtFree(
    projection: PlansProjection,
    meta: Map<string, DebtMeta>,
  ) {
    const own = projection.debts.filter(
      (d) => meta.get(d.key)?.ownership !== 'THIRD_PARTY',
    );
    if (!own.length) return null;
    if (own.some((d) => !d.payoffDate)) return null;
    return own.reduce<string | null>(
      (max, d) => (!max || (d.payoffDate as string) > max ? d.payoffDate : max),
      null,
    );
  }

  private async accountNames(userId: string) {
    const rows = await this.prisma.financeAccount.findMany({
      where: { userId },
      select: { id: true, name: true },
    });
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  /** Todas tus deudas con su plan (o sin él) y cuándo termina cada una. */
  async overview(userId: string) {
    const { today, projection, meta, notes } = await this.projectAll(userId);
    const names = await this.accountNames(userId);
    return {
      today,
      debts: projection.debts.map((d) =>
        this.shape(d, meta.get(d.key) as DebtMeta, names),
      ),
      debtFreeDate: this.ownDebtFree(projection, meta),
      timeline: projection.timeline.map((t) => ({
        ...t,
        currency: meta.get(t.key)?.currency ?? 'COP',
      })),
      notes,
    };
  }

  /** Revisa los pasos (cada tipo con lo suyo) y que «al terminar» apunte a otra deuda tuya. */
  private async checkSteps(userId: string, key: string, steps: PlanStepDto[]) {
    for (const [i, s] of steps.entries()) {
      const n = `Paso ${i + 1}`;
      if ((s.kind === 'RECURRING' || s.kind === 'ONE_TIME') && !s.amount)
        throw new BadRequestException(`${n}: escribe el valor.`);
      if (s.kind !== 'ROLLOVER' && !s.startDate)
        throw new BadRequestException(`${n}: escribe la fecha.`);
      if (s.endDate && s.startDate && s.endDate < s.startDate)
        throw new BadRequestException(
          `${n}: la fecha final va después del inicio.`,
        );
      if (s.kind === 'ROLLOVER') {
        if (!!s.afterCreditId === !!s.afterCardAccountId)
          throw new BadRequestException(
            `${n}: elige la deuda que termina primero.`,
          );
        const other = s.afterCreditId
          ? `credit:${s.afterCreditId}`
          : `card:${s.afterCardAccountId}`;
        if (other === key)
          throw new BadRequestException(
            `${n}: elige otra deuda, no esta misma.`,
          );
        const exists = s.afterCreditId
          ? await this.prisma.credit.count({
              where: { id: s.afterCreditId, userId },
            })
          : await this.prisma.financeAccount.count({
              where: {
                id: s.afterCardAccountId as string,
                userId,
                kind: FinanceAccountKind.CREDIT_CARD,
              },
            });
        if (!exists)
          throw new NotFoundException(`${n}: no encontré esa deuda.`);
      }
    }
  }

  private async target(
    userId: string,
    t: { creditId?: string; cardAccountId?: string },
  ) {
    if (!!t.creditId === !!t.cardAccountId)
      throw new BadRequestException('Elige el crédito o la tarjeta del plan.');
    if (t.creditId) {
      const credit = await this.prisma.credit.findFirst({
        where: { id: t.creditId, userId },
        select: { id: true, status: true, name: true },
      });
      if (!credit) throw new NotFoundException('No encontré ese crédito.');
      if (credit.status !== CreditStatus.ACTIVE)
        throw new BadRequestException(`«${credit.name}» ya no está activo.`);
      return {
        key: `credit:${credit.id}`,
        creditId: credit.id,
        cardAccountId: null,
      };
    }
    const card = await this.accounts.assertActiveAccount(
      userId,
      t.cardAccountId as string,
    );
    if (card.kind !== FinanceAccountKind.CREDIT_CARD)
      throw new BadRequestException(
        `«${card.name}» no es una tarjeta de crédito.`,
      );
    return { key: `card:${card.id}`, creditId: null, cardAccountId: card.id };
  }

  private async checkFrom(
    userId: string,
    fromAccountId: string | null | undefined,
  ) {
    if (!fromAccountId) return;
    const from = await this.accounts.assertActiveAccount(userId, fromAccountId);
    if (from.kind === FinanceAccountKind.CREDIT_CARD)
      throw new BadRequestException(
        'Elige una cuenta de donde sale la plata (no una tarjeta).',
      );
  }

  /** Antes (con el plan guardado) y después (con estos pasos). No guarda. */
  async preview(userId: string, dto: PreviewPlanDto) {
    const t = await this.target(userId, dto);
    await this.checkSteps(userId, t.key, dto.steps);
    await this.checkFrom(userId, dto.fromAccountId);
    const steps = dto.steps.map((s) => stepSpec(dtoStep(s)));
    const [before, after] = await Promise.all([
      this.projectAll(userId),
      this.projectAll(userId, {
        key: t.key,
        steps,
        fromAccountId: dto.fromAccountId,
      }),
    ]);
    const pick = (r: typeof before) =>
      r.projection.debts.find((d) => d.key === t.key) ?? null;
    const b = pick(before);
    const a = pick(after);
    if (!a)
      throw new BadRequestException(
        [...after.notes, 'Esta deuda no tiene saldo que proyectar.'][0],
      );
    const names = await this.accountNames(userId);
    return {
      today: after.today,
      key: t.key,
      before: b,
      after: this.shape(a, after.meta.get(t.key) as DebtMeta, names),
      debtFreeBefore: this.ownDebtFree(before.projection, before.meta),
      debtFreeAfter: this.ownDebtFree(after.projection, after.meta),
      difference:
        b && a
          ? {
              interest: roundMoney(
                Number(a.totalInterest) - Number(b.totalInterest),
              ),
              paid: roundMoney(Number(a.totalPaid) - Number(b.totalPaid)),
              payoffBefore: b.payoffDate,
              payoffAfter: a.payoffDate,
            }
          : null,
      /** Lo que cambia en las otras deudas (por un «al terminar»). */
      others: after.projection.debts
        .filter((d) => d.key !== t.key)
        .map((d) => {
          const old = before.projection.debts.find((x) => x.key === d.key);
          return {
            key: d.key,
            name: d.name,
            payoffBefore: old?.payoffDate ?? null,
            payoffAfter: d.payoffDate,
          };
        })
        .filter((d) => d.payoffBefore !== d.payoffAfter),
    };
  }

  /** Guarda el plan de un crédito o una tarjeta (reemplaza sus pasos). Solo proyecta: no mueve plata. */
  async save(
    userId: string,
    t: { creditId?: string; cardAccountId?: string },
    dto: SavePlanDto,
  ) {
    const target = await this.target(userId, t);
    await this.checkSteps(userId, target.key, dto.steps);
    await this.checkFrom(userId, dto.fromAccountId);
    const steps = dto.steps.map(dtoStep);
    // Que el motor lo acepte antes de guardarlo.
    await this.projectAll(userId, {
      key: target.key,
      steps: steps.map(stepSpec),
      fromAccountId: dto.fromAccountId,
    });
    await this.prisma.$transaction(async (tx) => {
      const where = target.creditId
        ? { creditId: target.creditId }
        : { cardAccountId: target.cardAccountId as string };
      const plan = await tx.financePaymentPlan.upsert({
        where,
        create: {
          userId,
          creditId: target.creditId,
          cardAccountId: target.cardAccountId,
          fromAccountId: dto.fromAccountId ?? null,
          note: dto.note?.trim() || null,
        },
        update: {
          fromAccountId:
            dto.fromAccountId === undefined ? undefined : dto.fromAccountId,
          note: dto.note === undefined ? undefined : dto.note.trim() || null,
        },
      });
      await tx.financePaymentPlanStep.deleteMany({
        where: { planId: plan.id },
      });
      if (steps.length)
        await tx.financePaymentPlanStep.createMany({
          data: steps.map((s, i) => ({
            planId: plan.id,
            kind: s.kind as PaymentPlanStepKind,
            amount: s.amount,
            startDate: s.startDate ? parseDateKey(s.startDate) : null,
            endDate: s.endDate ? parseDateKey(s.endDate) : null,
            repetitions: s.repetitions,
            afterCreditId: s.afterCreditId,
            afterCardAccountId: s.afterCardAccountId,
            label: s.label,
            sort: i,
          })),
        });
    });
    return this.overview(userId);
  }

  /** Quita el plan: la deuda vuelve a proyectarse con lo que pide su contrato. */
  async remove(userId: string, planId: string) {
    const plan = await this.prisma.financePaymentPlan.findFirst({
      where: { id: planId, userId },
    });
    if (!plan) throw new NotFoundException('No encontré ese plan.');
    await this.prisma.financePaymentPlan.delete({ where: { id: planId } });
    return this.overview(userId);
  }
}
