import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CardDetailMode,
  CardPurchaseKind,
  CardPurchaseLedger,
  CardPurchaseStatus,
  CreditAmortizationSystem,
  CreditRateKind,
  CreditRateSource,
  FinanceAccountKind,
  FinanceAuditAction,
  FinanceTxSource,
  FinanceTxType,
  Prisma,
  type CreditCardProfile,
  type CreditCardPurchase,
  type FinanceAccount,
} from '@prisma/client';
import { localTodayKey, parseDateKey, toDateKey } from '../common/date.utils';
import { PrismaService } from '../prisma/prisma.service';
import {
  CardProfileDto,
  CreateCardPurchaseDto,
  CreateCardStatementDto,
  PreviewCardPurchaseDto,
  RedeferDto,
  UpdateCardPurchaseDto,
  UpdateCardStatementDto,
  type CardPurchaseTermsDto,
} from './dto/card.dto';
import {
  addDaysKey,
  addMonthsKey,
  fmtMoney,
  longDateEs,
  pickRate,
  plural,
  projectDebt,
  purchaseSchedule,
  type AlreadyPaid,
  type CardPurchasePlan,
  type DateKey,
} from './engine';
import {
  cardDues,
  cardRateData,
  cardRateView,
  cardState,
  serializePurchase,
  sharedLimit,
  statementsWithStatus,
  type CardDays,
  type CardProfileLike,
  type PurchaseLike,
  purchasesWithPayments,
  withCovered,
  type SerializedPurchase,
  type StatementLike,
} from './fernance-cards.utils';
import { fxRateRows } from './fernance-credit-currency.utils';
import { runEngine } from './fernance-credit-finance.utils';
import {
  cardDebtSpec,
  paidTowardNext,
  paysOnOwnDay,
  stepOut,
  stepSpec,
} from './fernance-plan-steps.utils';
import { decimalToNumber, roundIn, roundMoney } from './fernance.utils';
import { FernanceAccountsService } from './fernance-accounts.service';
import { FernanceRequestKeysService } from './fernance-request-keys.service';
import { FernanceLedgerService } from './fernance-ledger.service';
import {
  clean,
  FernanceTransactionsService,
} from './fernance-transactions.service';

const num = (v: Prisma.Decimal | null | undefined) =>
  v === null || v === undefined ? null : decimalToNumber(v);
const keyOrNull = (d: Date | null | undefined) => (d ? toDateKey(d) : null);
/** Los gastos sin detallar que se ofrecen para detallar: de los últimos 120 días (o desde que se lleva el detalle). */
const UNLINKED_DAYS = 120;
const STATEMENTS_SHOWN = 24;

export function profileLike(
  p: CreditCardProfile | null,
): CardProfileLike | null {
  if (!p) return null;
  return {
    detailMode: p.detailMode,
    detailSince: keyOrNull(p.detailSince),
    creditLimit: num(p.creditLimit),
    availableReported: num(p.availableReported),
    availableReportedAt: keyOrNull(p.availableReportedAt),
    statementDay: p.statementDay,
    dueDay: p.dueDay,
    monthlyRate: p.monthlyRate?.toString() ?? null,
    rateSource: p.rateSource,
    handlingFee: num(p.handlingFee),
    plannedPayment: num(p.plannedPayment),
    extraEffect: p.extraEffect,
    payFromAccountId: p.payFromAccountId,
  };
}

function serializeProfile(p: CreditCardProfile | null) {
  if (!p) return null;
  return {
    ...profileLike(p),
    franchise: p.franchise,
    defaultInstallments: p.defaultInstallments,
    rate: cardRateView(p.rateInput, p.rateKind, p.rateSource),
    updatedAt: p.updatedAt.toISOString(),
  };
}

const daysOf = (p: CreditCardProfile | null): CardDays => ({
  statementDay: p?.statementDay ?? null,
  dueDay: p?.dueDay ?? null,
});

/** La compra con su tasa: la que se escribió, o la de la tarjeta. */
function purchaseRate(
  dto: Pick<CardPurchaseTermsDto, 'rate' | 'rateSource' | 'hasInterest'>,
  profile: CreditCardProfile | null,
) {
  if (!dto.hasInterest)
    return {
      rateInput: null,
      rateKind: null,
      monthlyRate: null,
      rateSource: CreditRateSource.NONE,
    };
  const own = cardRateData(dto.rate ?? null);
  if (own)
    return {
      rateInput: own.rateInput,
      rateKind: own.rateKind as CreditRateKind,
      monthlyRate: own.monthlyRate,
      rateSource: (dto.rateSource ?? 'CONTRACT') as CreditRateSource,
    };
  if (profile?.monthlyRate)
    return {
      rateInput: profile.rateInput,
      rateKind: profile.rateKind,
      monthlyRate: profile.monthlyRate.toString(),
      rateSource: profile.rateSource,
    };
  return {
    rateInput: null,
    rateKind: null,
    monthlyRate: null,
    rateSource: CreditRateSource.NONE,
  };
}

/** Lo mínimo para juntar los saldos de una tarjeta. */
type Built = {
  id: string;
  currency: string;
  debt: number;
  limit: number | null;
  availableEstimated: number | null;
  utilization: number | null;
};

/** Lo que es de toda la tarjeta: en el saldo de otra moneda no se cambia. */
const SHARED_FIELDS = [
  'creditLimit',
  'availableReported',
  'availableReportedAt',
  'statementDay',
  'dueDay',
  'handlingFee',
  'extraEffect',
  'payFromAccountId',
  'franchise',
] as const;

type Db = Prisma.TransactionClient | PrismaService;

/**
 * Tarjetas de crédito de FerFinance. La deuda es el saldo de la cuenta de la tarjeta (una sola fuente: nunca se cuenta
 * dos veces). Simplificada: solo el saldo, los extractos y el pago. Detallada: además, compra por compra con sus
 * cuotas; lo que no se detalla sale como «sin detallar». Pagar la tarjeta es una transferencia a ella.
 * Una tarjeta en pesos y en dólares es una sola: cada moneda lleva su saldo, sus compras y sus extractos, y las dos
 * comparten el cupo, el corte y la fecha de pago.
 */
@Injectable()
export class FernanceCardsService {
  constructor(
    private prisma: PrismaService,
    private accounts: FernanceAccountsService,
    private ledger: FernanceLedgerService,
    private transactions: FernanceTransactionsService,
    private keys: FernanceRequestKeysService,
  ) {}

  private async assertCard(userId: string, accountId: string) {
    const account = await this.accounts.assertAccount(userId, accountId);
    if (account.kind !== FinanceAccountKind.CREDIT_CARD)
      throw new BadRequestException(
        `«${account.name}» no es una tarjeta de crédito. Cambia el tipo de la cuenta para llevarla como tarjeta.`,
      );
    const profile = await this.prisma.creditCardProfile.findUnique({
      where: { accountId },
    });
    return { account, profile };
  }

  private async assertActiveCard(userId: string, accountId: string) {
    const card = await this.assertCard(userId, accountId);
    if (card.account.archivedAt)
      throw new BadRequestException(
        `La tarjeta «${card.account.name}» está archivada: restáurala para usarla.`,
      );
    return card;
  }

  /** Lo que le entró a una tarjeta (pagos y devoluciones) desde una fecha, para saber cómo va cada extracto. */
  private async inflows(userId: string, accountId: string, since: DateKey) {
    const rows = await this.prisma.financeTransaction.findMany({
      where: {
        userId,
        date: { gt: parseDateKey(since) },
        OR: [
          { type: FinanceTxType.TRANSFER, toAccountId: accountId },
          { type: FinanceTxType.INCOME, accountId },
        ],
      },
      select: { date: true, type: true, amount: true, toAmount: true },
    });
    return rows.map((r) => ({
      date: toDateKey(r.date),
      payment: r.type === FinanceTxType.TRANSFER,
      amount:
        r.type === FinanceTxType.TRANSFER && r.toAmount !== null
          ? decimalToNumber(r.toAmount)
          : decimalToNumber(r.amount),
    }));
  }

  /** Las compras de contado de una tarjeta: gastos sin cuotas (los intereses anotados aparte no son una compra). */
  private async spotExpenses(
    userId: string,
    accountId: string,
    since: DateKey,
  ) {
    const rows = await this.prisma.financeTransaction.findMany({
      where: {
        userId,
        accountId,
        type: FinanceTxType.EXPENSE,
        cardPurchase: null,
        date: { gt: parseDateKey(since) },
      },
      select: {
        date: true,
        amount: true,
        category: { select: { name: true } },
      },
    });
    return rows
      .filter((r) => !/inter[eé]s/i.test(r.category?.name ?? ''))
      .map((r) => ({
        date: toDateKey(r.date),
        amount: decimalToNumber(r.amount),
      }));
  }

  private statementLike(s: {
    id: string;
    statementDate: Date;
    dueDate: Date;
    totalDue: Prisma.Decimal;
    minimumDue: Prisma.Decimal | null;
    interestCharged: Prisma.Decimal | null;
    feesCharged: Prisma.Decimal | null;
    note: string | null;
  }): StatementLike {
    return {
      id: s.id,
      statementDate: toDateKey(s.statementDate),
      dueDate: toDateKey(s.dueDate),
      totalDue: decimalToNumber(s.totalDue),
      minimumDue: num(s.minimumDue),
      interestCharged: num(s.interestCharged),
      feesCharged: num(s.feesCharged),
      note: s.note,
    };
  }

  /** Todo lo de una o varias tarjetas (cada saldo por aparte): saldo, extractos con su estado, compras con sus cuotas y lo que sigue. */
  async build(
    userId: string,
    cards: { account: FinanceAccount; profile: CreditCardProfile | null }[],
    opts: { allStatements?: boolean } = {},
  ) {
    if (!cards.length) return [];
    const today = localTodayKey();
    const ids = cards.map((c) => c.account.id);
    const [balances, statements, purchases, plans] = await Promise.all([
      this.ledger.balances(userId, today, ids),
      this.prisma.creditCardStatement.findMany({
        where: { userId, accountId: { in: ids } },
        orderBy: { statementDate: 'desc' },
      }),
      this.prisma.creditCardPurchase.findMany({
        where: { userId, accountId: { in: ids } },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      }),
      this.prisma.financePaymentPlan.findMany({
        where: { userId, cardAccountId: { in: ids } },
        include: { steps: { orderBy: { sort: 'asc' } } },
      }),
    ]);
    const out = [];
    for (const { account, profile } of cards) {
      const own = statements.filter((s) => s.accountId === account.id);
      const oldest = own.length
        ? toDateKey(own[own.length - 1].statementDate)
        : today;
      // Con extractos, desde el más viejo; siempre, lo de los dos últimos meses (para saber qué ya pagaste).
      let since = addMonthsKey(today, -2);
      if (oldest < since) since = oldest;
      // Con compras a cuotas, desde la más vieja: lo pagado de más baja las cuotas que siguen.
      const bought = purchases.filter(
        (p) =>
          p.accountId === account.id && p.status === CardPurchaseStatus.ACTIVE,
      );
      const firstBuy = bought.reduce<DateKey | null>((m, p) => {
        const d = toDateKey(
          p.balanceDeclared ? (p.balanceDate ?? p.date) : p.date,
        );
        return m === null || d < m ? d : m;
      }, null);
      // Un mes antes: lo que se pagó del extracto que ya había cortado.
      const from = firstBuy ? addMonthsKey(firstBuy, -1) : null;
      if (from && from < since) since = from;
      const [flows, spot] = await Promise.all([
        this.inflows(userId, account.id, since),
        from ? this.spotExpenses(userId, account.id, from) : [],
      ]);
      const withStatus = statementsWithStatus(
        own.map((s) => this.statementLike(s)),
        flows,
        today,
        account.currency,
      );
      const days = daysOf(profile);
      const like = profileLike(profile);
      const plan = plans.find((p) => p.cardAccountId === account.id) ?? null;
      const planSteps = (plan?.steps ?? []).map((s) => stepSpec(stepOut(s)));
      const { list, open } = purchasesWithPayments({
        purchases: purchases.filter((p) => p.accountId === account.id),
        days,
        payments: flows.filter((f) => f.payment),
        spot,
        statements: withStatus,
        debt: Math.max(0, -(balances.get(account.id) ?? 0)),
        fee: like?.handlingFee ?? null,
        effect: like?.extraEffect ?? null,
        ownDay: (due) => paysOnOwnDay(planSteps, due),
        today,
      });
      const state = cardState({
        balance: balances.get(account.id) ?? 0,
        currency: account.currency,
        profile: like,
        statements: withStatus,
        purchases: list,
        openPaid: open,
        today,
      });
      const dues = cardDues({
        state,
        purchases: list,
        profile: like,
        today,
        months: 24,
      });
      const due = state.next?.date ?? state.cycles?.next.due ?? null;
      const cutoff = state.next?.cutoff ?? state.cycles?.next.cutoff ?? null;
      const alreadyPaid =
        due && cutoff
          ? paidTowardNext({
              due,
              cutoff,
              payments: flows.filter((f) => f.payment),
              statements: withStatus,
              today,
            })
          : null;
      const next = this.nextWithPlan(
        { ...state, id: account.id, name: account.name },
        {
          currency: account.currency,
          profile: like,
          dues,
          alreadyPaid,
          steps: plan?.steps ?? [],
          today,
        },
      );
      out.push({
        id: account.id,
        name: account.name,
        color: account.color,
        institution: account.institution,
        last4: account.last4,
        type: account.type,
        currency: account.currency,
        archived: account.archivedAt !== null,
        partOfId: account.partOfId ?? null,
        balance: balances.get(account.id) ?? 0,
        profile: serializeProfile(profile),
        ...state,
        next,
        alreadyPaid,
        statements: opts.allStatements
          ? withStatus.slice(0, STATEMENTS_SHOWN)
          : withStatus.slice(0, 1),
        // Si ya pagaste la cuota que viene, cada compra lo dice sin esperar a que pase la fecha.
        purchaseList:
          next?.source === 'ESTIMATE' && !next.total && next.paid
            ? list.map((p) => withCovered(p, next.date))
            : list,
        dues,
        plan: plan ? { id: plan.id, steps: plan.steps.length } : null,
        today,
      });
    }
    return out;
  }

  /**
   * El próximo pago como lo dice tu plan: cuánto falta (sin lo que ya pagaste) y qué día. Lo calcula el mismo motor del
   * calendario. Si un paso espera la plata de otra deuda, eso solo se sabe en Planear: aquí queda lo de siempre.
   */
  private nextWithPlan(
    state: ReturnType<typeof cardState> & { id: string; name: string },
    o: {
      currency: string;
      profile: CardProfileLike | null;
      dues: ReturnType<typeof cardDues>;
      alreadyPaid: AlreadyPaid | null;
      steps: Parameters<typeof stepOut>[0][];
      today: DateKey;
    },
  ) {
    const paidNow = Number(o.alreadyPaid?.amount ?? 0);
    // La cuota estimada, sin lo que ya entró.
    const next =
      state.next?.source === 'ESTIMATE' && paidNow > 0
        ? {
            ...state.next,
            total: roundMoney(Math.max(0, (state.next.total ?? 0) - paidNow)),
            minimum: roundMoney(
              Math.max(0, (state.next.minimum ?? 0) - paidNow),
            ),
            paid: paidNow,
          }
        : state.next;
    if (!next || o.steps.some((s) => s.kind === 'ROLLOVER')) return next;
    const spec = cardDebtSpec(
      { ...state, ...o },
      {
        steps: o.steps.map((s) => stepSpec(stepOut(s))),
        toBase: null,
        today: o.today,
      },
    );
    if (!spec) return next;
    try {
      const row = projectDebt(spec).rows[0];
      if (!row || row.date !== next.date) return next;
      const first = row.cash?.[0]?.date ?? null;
      return {
        ...next,
        planned:
          next.planned === null && !o.steps.length
            ? null
            : Math.min(Number(row.payment), state.debt),
        payOn: first && first < next.date ? first : null,
        paid: row.paidBefore ? Number(row.paidBefore) : (next.paid ?? 0),
      };
    } catch {
      // Un plan con datos raros no tumba la tarjeta: sus avisos salen en Planear.
      return next;
    }
  }

  /** La tarjeta con sus saldos en otras monedas: un solo cupo para todos. */
  private async joined<T extends Built>(userId: string, card: T, parts: T[]) {
    if (!parts.length) return { ...card, parts, shared: null };
    const rows = await fxRateRows(this.prisma, userId);
    const shared = runEngine(() =>
      sharedLimit(card, parts, (currency) =>
        pickRate(rows, currency, 'REFERENCE'),
      ),
    );
    return {
      ...card,
      availableEstimated: shared.available,
      utilization: shared.utilization,
      parts,
      shared: {
        used: shared.used,
        estimated: shared.estimated,
        rates: shared.rates,
        missingRates: shared.missingRates,
      },
    };
  }

  /** Tus tarjetas (las activas), con lo esencial de cada una. */
  async list(userId: string) {
    const accounts = await this.prisma.financeAccount.findMany({
      where: {
        userId,
        archivedAt: null,
        kind: FinanceAccountKind.CREDIT_CARD,
      },
      orderBy: { createdAt: 'asc' },
      include: { cardProfile: true },
    });
    const built = await this.build(
      userId,
      accounts.map((a) => ({ account: a, profile: a.cardProfile })),
    );
    // La lista no necesita las filas de cada compra.
    const all = built.map(({ purchaseList, ...card }) => ({
      ...card,
      purchaseCount: purchaseList.filter(
        (p) => p.status === 'ACTIVE' && !p.state?.done,
      ).length,
    }));
    return Promise.all(
      all
        .filter((c) => !c.partOfId)
        .map((c) =>
          this.joined(
            userId,
            c,
            all.filter((p) => p.partOfId === c.id),
          ),
        ),
    );
  }

  /** Una tarjeta con todo, y con sus saldos en otras monedas. El saldo en otra moneda dice de qué tarjeta es. */
  async getOne(userId: string, accountId: string) {
    const { account, profile } = await this.assertCard(userId, accountId);
    const card = await this.detail(userId, account, profile);
    if (account.partOfId) return { ...card, parts: [], shared: null };
    const rows = await this.prisma.financeAccount.findMany({
      where: {
        userId,
        partOfId: account.id,
        archivedAt: account.archivedAt,
      },
      orderBy: { createdAt: 'asc' },
      include: { cardProfile: true },
    });
    const parts = await Promise.all(
      rows.map((r) => this.detail(userId, r, r.cardProfile)),
    );
    return this.joined(userId, card, parts);
  }

  /** Un saldo de la tarjeta: extractos, compras y sus cuotas, y los gastos que faltan por detallar. */
  private async detail(
    userId: string,
    account: FinanceAccount,
    profile: CreditCardProfile | null,
  ) {
    const accountId = account.id;
    const [card] = await this.build(userId, [{ account, profile }], {
      allStatements: true,
    });
    const since =
      profile?.detailMode === CardDetailMode.DETAILED && profile.detailSince
        ? toDateKey(profile.detailSince)
        : addDaysKey(card.today, -UNLINKED_DAYS);
    const [unlinked, recentPayments, payFrom] = await Promise.all([
      this.prisma.financeTransaction.findMany({
        where: {
          userId,
          accountId,
          type: FinanceTxType.EXPENSE,
          cardPurchase: null,
          date: { gte: parseDateKey(since) },
        },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        take: 50,
        include: { category: { select: { name: true, icon: true } } },
      }),
      this.prisma.financeTransaction.findMany({
        where: {
          userId,
          OR: [
            { type: FinanceTxType.TRANSFER, toAccountId: accountId },
            { type: FinanceTxType.INCOME, accountId },
          ],
        },
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        take: 8,
        include: { account: { select: { name: true, currency: true } } },
      }),
      profile?.payFromAccountId
        ? this.prisma.financeAccount.findFirst({
            where: { id: profile.payFromAccountId, userId },
            select: { id: true, name: true, currency: true, archivedAt: true },
          })
        : null,
    ]);
    return {
      ...card,
      payFrom: payFrom
        ? {
            id: payFrom.id,
            name: payFrom.name,
            currency: payFrom.currency,
            archived: payFrom.archivedAt !== null,
          }
        : null,
      unlinkedExpenses: unlinked.map((t) => ({
        id: t.id,
        date: toDateKey(t.date),
        amount: decimalToNumber(t.amount),
        merchant: t.merchant,
        note: t.note,
        categoryName: t.category?.name ?? null,
        categoryIcon: t.category?.icon ?? null,
      })),
      recentPayments: recentPayments.map((t) => ({
        id: t.id,
        date: toDateKey(t.date),
        type: t.type,
        amount:
          t.type === FinanceTxType.TRANSFER && t.toAmount !== null
            ? decimalToNumber(t.toAmount)
            : decimalToNumber(t.amount),
        fromName: t.type === FinanceTxType.TRANSFER ? t.account.name : null,
        fromCurrency:
          t.type === FinanceTxType.TRANSFER ? t.account.currency : null,
        sent:
          t.type === FinanceTxType.TRANSFER && t.toAmount !== null
            ? decimalToNumber(t.amount)
            : null,
        note: t.note,
      })),
    };
  }

  private async audit(
    db: Db,
    userId: string,
    action: FinanceAuditAction,
    detail: Prisma.InputJsonValue,
  ) {
    await db.financeAudit.create({ data: { userId, action, detail } });
  }

  /** Crea o cambia los datos de la tarjeta. Pasar a detallada marca desde cuándo se lleva compra por compra. */
  async saveProfile(userId: string, accountId: string, dto: CardProfileDto) {
    const { account, profile } = await this.assertActiveCard(userId, accountId);
    if (account.partOfId && SHARED_FIELDS.some((f) => dto[f] !== undefined))
      throw new BadRequestException(
        'El cupo, los días de corte y de pago, la cuota de manejo y la cuenta de donde la pagas son de toda la tarjeta: cámbialos en ella.',
      );
    if (dto.payFromAccountId) {
      if (dto.payFromAccountId === accountId)
        throw new BadRequestException(
          'La tarjeta no se puede pagar desde ella misma.',
        );
      const from = await this.accounts.assertActiveAccount(
        userId,
        dto.payFromAccountId,
      );
      if (from.kind === FinanceAccountKind.CREDIT_CARD)
        throw new BadRequestException(
          'Elige una cuenta de donde sale la plata (no otra tarjeta).',
        );
    }
    const rate = dto.rate === undefined ? undefined : cardRateData(dto.rate);
    const days = {
      statementDay:
        dto.statementDay !== undefined
          ? dto.statementDay
          : (profile?.statementDay ?? null),
      dueDay: dto.dueDay !== undefined ? dto.dueDay : (profile?.dueDay ?? null),
    };
    if ((days.statementDay === null) !== (days.dueDay === null))
      throw new BadRequestException(
        'Escribe los dos días: el de corte y el límite de pago.',
      );
    if (days.statementDay !== null && days.statementDay === days.dueDay)
      throw new BadRequestException(
        'El día de corte y el día límite de pago no pueden ser el mismo.',
      );
    const money = (v: number | null | undefined) =>
      v === undefined
        ? undefined
        : v === null
          ? null
          : roundIn(account.currency, v);
    const today = localTodayKey();
    const toDetailed =
      dto.detailMode === 'DETAILED' &&
      profile?.detailMode !== CardDetailMode.DETAILED;
    const data = {
      detailMode: dto.detailMode as CardDetailMode | undefined,
      detailSince: toDetailed ? parseDateKey(today) : undefined,
      franchise:
        dto.franchise === undefined
          ? undefined
          : dto.franchise === null
            ? null
            : dto.franchise.trim() || null,
      creditLimit: money(dto.creditLimit),
      availableReported: money(dto.availableReported),
      availableReportedAt:
        dto.availableReportedAt === undefined
          ? dto.availableReported !== undefined &&
            dto.availableReported !== null
            ? parseDateKey(today)
            : undefined
          : dto.availableReportedAt === null
            ? null
            : parseDateKey(dto.availableReportedAt),
      statementDay: dto.statementDay,
      dueDay: dto.dueDay,
      ...(rate === undefined
        ? {}
        : rate === null
          ? {
              rateInput: null,
              rateKind: null,
              eaRate: null,
              monthlyRate: null,
              rateSource: CreditRateSource.NONE,
            }
          : {
              rateInput: rate.rateInput,
              rateKind: rate.rateKind as CreditRateKind,
              eaRate: rate.eaRate,
              monthlyRate: rate.monthlyRate,
              rateSource: (dto.rateSource ?? 'CONTRACT') as CreditRateSource,
            }),
      ...(rate === undefined && dto.rateSource && profile?.monthlyRate
        ? { rateSource: dto.rateSource as CreditRateSource }
        : {}),
      handlingFee: money(dto.handlingFee),
      plannedPayment: money(dto.plannedPayment),
      defaultInstallments: dto.defaultInstallments,
      extraEffect: dto.extraEffect,
      payFromAccountId: dto.payFromAccountId,
    };
    await this.prisma.$transaction(async (tx) => {
      const saved = await tx.creditCardProfile.upsert({
        where: { accountId },
        create: {
          userId,
          accountId,
          ...Object.fromEntries(
            Object.entries(data).filter(([, v]) => v !== undefined),
          ),
        },
        update: data,
      });
      // Los días, la franquicia y la cuenta de pago son los mismos en todas las monedas de la tarjeta.
      const same = {
        statementDay: saved.statementDay,
        dueDay: saved.dueDay,
        franchise: saved.franchise,
        payFromAccountId: saved.payFromAccountId,
        extraEffect: saved.extraEffect,
      };
      const parts = await tx.financeAccount.findMany({
        where: { userId, partOfId: accountId },
        select: { id: true },
      });
      for (const p of parts)
        await tx.creditCardProfile.upsert({
          where: { accountId: p.id },
          create: { userId, accountId: p.id, ...same },
          update: same,
        });
      await this.audit(tx, userId, FinanceAuditAction.CARD_UPDATED, {
        accountId,
        changed: Object.keys(dto),
        detailMode: dto.detailMode ?? profile?.detailMode ?? 'SIMPLE',
      });
    });
    return this.getOne(userId, accountId);
  }

  // ─── Extractos ───────────────────────────────────────────────────────────────────────────────────────────────

  private checkStatement(s: {
    statementDate: string;
    dueDate: string;
    totalDue: number;
    minimumDue: number | null;
  }) {
    if (s.dueDate <= s.statementDate)
      throw new BadRequestException(
        'La fecha límite de pago va después de la fecha de corte.',
      );
    if (s.minimumDue !== null && s.minimumDue > s.totalDue)
      throw new BadRequestException(
        'El pago mínimo no puede ser más que el pago total.',
      );
  }

  async createStatement(
    userId: string,
    accountId: string,
    dto: CreateCardStatementDto,
  ) {
    const { account } = await this.assertActiveCard(userId, accountId);
    this.checkStatement({
      statementDate: dto.statementDate,
      dueDate: dto.dueDate,
      totalDue: dto.totalDue,
      minimumDue: dto.minimumDue ?? null,
    });
    const r = (v: number | null | undefined) =>
      v === undefined || v === null ? null : roundIn(account.currency, v);
    try {
      await this.prisma.creditCardStatement.create({
        data: {
          userId,
          accountId,
          statementDate: parseDateKey(dto.statementDate),
          dueDate: parseDateKey(dto.dueDate),
          totalDue: roundIn(account.currency, dto.totalDue),
          minimumDue: r(dto.minimumDue),
          interestCharged: r(dto.interestCharged),
          feesCharged: r(dto.feesCharged),
          note: clean(dto.note, 300) ?? null,
        },
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      )
        throw new ConflictException(
          `Ya anotaste el extracto con corte del ${longDateEs(dto.statementDate)}.`,
        );
      throw e;
    }
    return this.getOne(userId, accountId);
  }

  private async assertStatement(userId: string, id: string) {
    const row = await this.prisma.creditCardStatement.findFirst({
      where: { id, userId },
      include: { account: true },
    });
    if (!row) throw new NotFoundException('No encontré ese extracto.');
    return row;
  }

  async updateStatement(
    userId: string,
    id: string,
    dto: UpdateCardStatementDto,
  ) {
    const row = await this.assertStatement(userId, id);
    const cur = row.account.currency;
    const next = {
      statementDate: dto.statementDate ?? toDateKey(row.statementDate),
      dueDate: dto.dueDate ?? toDateKey(row.dueDate),
      totalDue: dto.totalDue ?? decimalToNumber(row.totalDue),
      minimumDue:
        dto.minimumDue !== undefined ? dto.minimumDue : num(row.minimumDue),
    };
    this.checkStatement(next);
    const r = (v: number | null | undefined) =>
      v === undefined ? undefined : v === null ? null : roundIn(cur, v);
    try {
      await this.prisma.creditCardStatement.update({
        where: { id },
        data: {
          statementDate: dto.statementDate
            ? parseDateKey(dto.statementDate)
            : undefined,
          dueDate: dto.dueDate ? parseDateKey(dto.dueDate) : undefined,
          totalDue:
            dto.totalDue !== undefined ? roundIn(cur, dto.totalDue) : undefined,
          minimumDue: r(dto.minimumDue),
          interestCharged: r(dto.interestCharged),
          feesCharged: r(dto.feesCharged),
          note: clean(dto.note, 300),
        },
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === 'P2002'
      )
        throw new ConflictException(
          'Ya hay otro extracto con esa fecha de corte.',
        );
      throw e;
    }
    return this.getOne(userId, row.accountId);
  }

  async removeStatement(userId: string, id: string) {
    const row = await this.assertStatement(userId, id);
    await this.prisma.creditCardStatement.delete({ where: { id } });
    return this.getOne(userId, row.accountId);
  }

  // ─── Compras ─────────────────────────────────────────────────────────────────────────────────────────────────

  /** Lo que se guarda de una compra (sin la cuenta ni el movimiento). */
  private purchaseData(
    dto: CardPurchaseTermsDto & {
      amount: number;
      date: string;
      description: string;
      kind?: string;
      paidInstallmentsDeclared?: number | null;
      balanceDate?: string | null;
      balanceDeclared?: number | null;
      firstDueDate?: string | null;
      originalAmount?: number | null;
      originalCurrency?: string | null;
      note?: string;
    },
    account: FinanceAccount,
    profile: CreditCardProfile | null,
  ) {
    const rate = purchaseRate(dto, profile);
    return {
      kind: (dto.kind ?? 'PURCHASE') as CardPurchaseKind,
      description: dto.description.trim().slice(0, 120),
      date: parseDateKey(dto.date),
      amount: roundIn(account.currency, dto.amount),
      originalAmount:
        dto.originalAmount !== undefined && dto.originalAmount !== null
          ? roundMoney(dto.originalAmount)
          : null,
      originalCurrency: dto.originalCurrency ?? null,
      installments: dto.installments,
      system: (dto.system ?? 'GERMAN') as CreditAmortizationSystem,
      hasInterest: dto.hasInterest,
      rateInput: rate.rateInput,
      rateKind: rate.rateKind,
      monthlyRate: rate.monthlyRate,
      rateSource: rate.rateSource,
      paidInstallmentsDeclared: dto.paidInstallmentsDeclared ?? null,
      balanceDate: dto.balanceDate ? parseDateKey(dto.balanceDate) : null,
      balanceDeclared:
        dto.balanceDeclared !== undefined && dto.balanceDeclared !== null
          ? roundIn(account.currency, dto.balanceDeclared)
          : null,
      firstDueDate: dto.firstDueDate ? parseDateKey(dto.firstDueDate) : null,
      note: clean(dto.note, 300) ?? null,
    };
  }

  /** Las cuotas que tendría (sin guardar): con los errores del motor como 400. */
  private planFor(
    data: ReturnType<FernanceCardsService['purchaseData']>,
    profile: CreditCardProfile | null,
  ): CardPurchasePlan {
    return runEngine(() =>
      purchaseSchedule({
        amount: data.amount,
        date: toDateKey(data.date),
        installments: data.installments,
        system: data.system === 'FRENCH' ? 'FRENCH' : 'GERMAN',
        hasInterest: data.hasInterest,
        monthlyRate: data.monthlyRate,
        paidInstallmentsDeclared: data.paidInstallmentsDeclared,
        balanceDate: data.balanceDate ? toDateKey(data.balanceDate) : null,
        balanceDeclared: data.balanceDeclared,
        statementDay: profile?.statementDay ?? null,
        dueDay: profile?.dueDay ?? null,
        firstDueDate: data.firstDueDate ? toDateKey(data.firstDueDate) : null,
      }),
    );
  }

  /** ¿Cómo quedarían las cuotas de esta compra? No guarda nada. */
  async previewPurchase(userId: string, dto: PreviewCardPurchaseDto) {
    const { account, profile } = await this.assertCard(userId, dto.accountId);
    if (dto.amount === undefined)
      throw new BadRequestException('Escribe el valor de la compra.');
    const data = this.purchaseData(
      { ...dto, amount: dto.amount },
      account,
      profile,
    );
    this.planFor(data, profile);
    return serializePurchase(
      {
        ...data,
        id: 'preview',
        status: 'ACTIVE',
        ledger: 'IN_BALANCE',
      } as PurchaseLike,
      daysOf(profile),
      localTodayKey(),
    );
  }

  async createPurchase(
    userId: string,
    accountId: string,
    dto: CreateCardPurchaseDto,
  ) {
    const { idempotencyKey, ...body } = dto;
    const request = {
      userId,
      kind: 'CARD_PURCHASE' as const,
      key: idempotencyKey,
      body: { ...body, accountId },
    };
    const prior = await this.keys.prior(request);
    if (prior) return this.createdPurchase(userId, prior.id);
    const { account, profile } = await this.assertActiveCard(userId, accountId);
    let amount = dto.amount;
    let linked: { id: string; amount: number; date: string } | null = null;
    if (dto.ledger === 'LINKED') {
      if (!dto.transactionId)
        throw new BadRequestException('Elige el gasto que vas a detallar.');
      const tx = await this.prisma.financeTransaction.findFirst({
        where: { id: dto.transactionId, userId },
        include: { cardPurchase: { select: { id: true } } },
      });
      if (!tx) throw new NotFoundException('No encontré ese gasto.');
      if (tx.type !== FinanceTxType.EXPENSE || tx.accountId !== accountId)
        throw new BadRequestException(
          'Solo se detalla un gasto anotado en esta tarjeta.',
        );
      if (tx.cardPurchase)
        throw new ConflictException('Ese gasto ya está detallado.');
      linked = {
        id: tx.id,
        amount: decimalToNumber(tx.amount),
        date: toDateKey(tx.date),
      };
      if (amount === undefined) amount = linked.amount;
      else if (
        Math.abs(roundIn(account.currency, amount) - linked.amount) > 0.001
      )
        throw new BadRequestException(
          `El valor no coincide con el gasto (${fmtMoney(linked.amount, account.currency)}). Si cambió, corrígelo en el gasto.`,
        );
    }
    if (amount === undefined)
      throw new BadRequestException('Escribe el valor de la compra.');
    const data = this.purchaseData(
      { ...dto, amount, date: linked?.date ?? dto.date },
      account,
      profile,
    );
    this.planFor(data, profile);

    let categoryId: string | null = null;
    if (dto.ledger === 'NEW_MOVEMENT' && dto.categoryId)
      categoryId = await this.transactions.checkCategory(
        userId,
        dto.categoryId,
        FinanceTxType.EXPENSE,
      );

    const saved = await this.keys.once(request, async (tx) => {
      let transactionId: string | null = linked?.id ?? null;
      if (dto.ledger === 'NEW_MOVEMENT') {
        const movement = await tx.financeTransaction.create({
          data: {
            userId,
            type: FinanceTxType.EXPENSE,
            accountId,
            amount: data.amount,
            date: data.date,
            categoryId,
            merchant: data.description,
            note:
              data.installments > 1
                ? `A ${data.installments} cuotas`
                : (data.note ?? null),
            source: FinanceTxSource.MANUAL,
          },
        });
        transactionId = movement.id;
      }
      const purchase = await tx.creditCardPurchase.create({
        data: {
          ...data,
          userId,
          accountId,
          ledger: dto.ledger as CardPurchaseLedger,
          transactionId,
        },
      });
      return purchase.id;
    });
    return this.createdPurchase(userId, saved.id);
  }

  private async createdPurchase(userId: string, id: string | null) {
    const row = id
      ? await this.prisma.creditCardPurchase.findFirst({
          where: { id, userId },
          select: { id: true },
        })
      : null;
    if (!row)
      throw new ConflictException(
        'Esa compra ya se había guardado y después se borró. Si hace falta, anótala otra vez.',
      );
    return this.purchaseView(userId, row.id);
  }

  private async assertPurchase(userId: string, id: string) {
    const row = await this.prisma.creditCardPurchase.findFirst({
      where: { id, userId },
      include: { account: { include: { cardProfile: true } } },
    });
    if (!row) throw new NotFoundException('No encontré esa compra.');
    return row;
  }

  /** Una compra con sus cuotas, mirada hoy. */
  async purchaseView(userId: string, id: string) {
    const row = await this.assertPurchase(userId, id);
    return serializePurchase(
      row as PurchaseLike,
      daysOf(row.account.cardProfile),
      localTodayKey(),
    );
  }

  /**
   * Cambia una compra. El valor y la fecha también cambian el gasto enlazado (son el mismo dinero). Una compra
   * rediferida o anulada ya es historia: solo se le cambian la descripción y la nota.
   */
  async updatePurchase(userId: string, id: string, dto: UpdateCardPurchaseDto) {
    const row = await this.assertPurchase(userId, id);
    const profile = row.account.cardProfile;
    const onlyText = Object.keys(dto).every((k) =>
      ['description', 'note'].includes(k),
    );
    if (row.status !== CardPurchaseStatus.ACTIVE && !onlyText)
      throw new BadRequestException(
        'Esta compra ya se rediferió o se anuló: solo se le cambian la descripción y la nota.',
      );
    if (
      row.kind === CardPurchaseKind.REDEFERRED &&
      (dto.amount !== undefined || dto.date !== undefined)
    )
      throw new BadRequestException(
        'El valor y la fecha de un rediferido salen de las compras que juntó.',
      );
    const keepRate =
      dto.rate === undefined &&
      (dto.hasInterest === undefined || dto.hasInterest === row.hasInterest);
    const merged = {
      kind: row.kind,
      description: dto.description ?? row.description,
      date: dto.date ?? toDateKey(row.date),
      amount: dto.amount ?? decimalToNumber(row.amount),
      installments: dto.installments ?? row.installments,
      system: (dto.system ?? row.system) as 'GERMAN' | 'FRENCH',
      hasInterest: dto.hasInterest ?? row.hasInterest,
      rate: dto.rate === undefined ? undefined : dto.rate,
      rateSource: dto.rateSource,
      paidInstallmentsDeclared:
        dto.paidInstallmentsDeclared !== undefined
          ? dto.paidInstallmentsDeclared
          : row.paidInstallmentsDeclared,
      balanceDate:
        dto.balanceDate !== undefined
          ? dto.balanceDate
          : keyOrNull(row.balanceDate),
      balanceDeclared:
        dto.balanceDeclared !== undefined
          ? dto.balanceDeclared
          : num(row.balanceDeclared),
      firstDueDate:
        dto.firstDueDate !== undefined
          ? dto.firstDueDate
          : keyOrNull(row.firstDueDate),
      originalAmount:
        dto.originalAmount !== undefined
          ? dto.originalAmount
          : num(row.originalAmount),
      originalCurrency:
        dto.originalCurrency !== undefined
          ? dto.originalCurrency
          : row.originalCurrency,
      note: dto.note !== undefined ? dto.note : (row.note ?? undefined),
    };
    const data = this.purchaseData(merged, row.account, profile);
    if (keepRate) {
      // La tasa de antes se queda (aunque la de la tarjeta haya cambiado).
      data.rateInput = row.rateInput;
      data.rateKind = row.rateKind;
      data.monthlyRate = row.monthlyRate?.toString() ?? null;
      data.rateSource = dto.rateSource
        ? (dto.rateSource as CreditRateSource)
        : row.rateSource;
    }
    this.planFor(data, profile);
    await this.prisma.$transaction(async (tx) => {
      await tx.creditCardPurchase.update({ where: { id }, data });
      if (
        row.transactionId &&
        (dto.amount !== undefined || dto.date !== undefined)
      )
        await tx.financeTransaction.update({
          where: { id: row.transactionId },
          data: { amount: data.amount, date: data.date },
        });
    });
    return this.purchaseView(userId, id);
  }

  /** Deja de seguir una compra en el detalle (la plata ya gastada sigue en el saldo). */
  async cancelPurchase(userId: string, id: string) {
    const row = await this.assertPurchase(userId, id);
    if (row.status !== CardPurchaseStatus.ACTIVE)
      throw new BadRequestException('Esta compra ya no está activa.');
    await this.prisma.creditCardPurchase.update({
      where: { id },
      data: { status: CardPurchaseStatus.CANCELLED, closedAt: new Date() },
    });
    return this.purchaseView(userId, id);
  }

  /**
   * Borra una compra. Si se anotó con su gasto (NEW_MOVEMENT), el gasto también se borra; si era un gasto que ya
   * existía, el gasto se queda. Borrar un rediferido devuelve las compras que había juntado.
   */
  async removePurchase(userId: string, id: string) {
    const row = await this.assertPurchase(userId, id);
    await this.prisma.$transaction(async (tx) => {
      if (row.kind === CardPurchaseKind.REDEFERRED) {
        await tx.creditCardPurchase.updateMany({
          where: {
            userId,
            redeferredIntoId: row.id,
            status: CardPurchaseStatus.REDEFERRED,
          },
          data: {
            status: CardPurchaseStatus.ACTIVE,
            closedAt: null,
            redeferredIntoId: null,
          },
        });
        await this.audit(tx, userId, FinanceAuditAction.CARD_REDEFERRED, {
          accountId: row.accountId,
          undone: row.id,
          amount: row.amount.toString(),
        });
      }
      if (row.ledger === CardPurchaseLedger.NEW_MOVEMENT && row.transactionId)
        // Borra el gasto; la compra se va con él (en cascada).
        await tx.financeTransaction.delete({
          where: { id: row.transactionId },
        });
      else await tx.creditCardPurchase.delete({ where: { id } });
    });
    return { ok: true, accountId: row.accountId };
  }

  // ─── Rediferir ───────────────────────────────────────────────────────────────────────────────────────────────

  private async redeferInput(
    userId: string,
    accountId: string,
    dto: RedeferDto,
  ) {
    const { account, profile } = await this.assertActiveCard(userId, accountId);
    const today = localTodayKey();
    const days = daysOf(profile);
    let sources: (CreditCardPurchase & { view: SerializedPurchase })[] = [];
    let amount: number;
    if (dto.purchaseIds?.length) {
      const rows = await this.prisma.creditCardPurchase.findMany({
        where: { userId, accountId, id: { in: dto.purchaseIds } },
      });
      if (rows.length !== new Set(dto.purchaseIds).size)
        throw new NotFoundException('No encontré alguna de esas compras.');
      const closed = rows.find((r) => r.status !== CardPurchaseStatus.ACTIVE);
      if (closed)
        throw new ConflictException(
          `«${closed.description}» ya no está activa (¿ya la rediferiste?).`,
        );
      sources = rows.map((r) => ({
        ...r,
        view: serializePurchase(r as PurchaseLike, days, today),
      }));
      const broken = sources.find((s) => !s.view.state);
      if (broken)
        throw new BadRequestException(
          `No se pueden calcular las cuotas de «${broken.description}»: ${broken.view.planError ?? 'falta un dato'}.`,
        );
      amount = roundMoney(
        sources.reduce((s, r) => s + (r.view.state?.outstanding ?? 0), 0),
      );
      if (dto.amount !== undefined && Math.abs(dto.amount - amount) > 1)
        throw new BadRequestException(
          `Lo que falta de esas compras es ${fmtMoney(amount, account.currency)}: el rediferido es por ese valor.`,
        );
    } else {
      const balances = await this.ledger.balances(userId, today, [accountId]);
      const debt = roundMoney(Math.max(0, -(balances.get(accountId) ?? 0)));
      amount = dto.amount ?? debt;
      if (amount <= 0)
        throw new BadRequestException(
          'La tarjeta no tiene saldo para rediferir.',
        );
      if (amount > debt + 1)
        throw new BadRequestException(
          `La tarjeta debe ${fmtMoney(debt, account.currency)}: no se puede rediferir más que eso.`,
        );
    }
    if (amount <= 0)
      throw new BadRequestException('A esas compras ya no les falta nada.');
    const data = this.purchaseData(
      {
        ...dto,
        kind: 'PURCHASE',
        amount,
        description:
          dto.description?.trim() ||
          (sources.length === 1
            ? `Rediferido: ${sources[0].description}`
            : sources.length
              ? `Rediferido de ${plural(sources.length, 'compra', 'compras')}`
              : 'Rediferido del saldo'),
      },
      account,
      profile,
    );
    const after = this.planFor(data, profile);
    return { account, profile, sources, amount, data, after, today, days };
  }

  /** Antes y después de rediferir: cuota del primer mes, intereses que faltan y fecha final. No guarda. */
  async previewRedefer(userId: string, accountId: string, dto: RedeferDto) {
    const { account, profile, sources, amount, after, today, days } =
      await this.redeferInput(userId, accountId, dto);
    let before: {
      firstPayment: number;
      remainingInterest: number;
      remainingTotal: number;
      endDate: string | null;
      installments: number;
    } | null = null;
    const notes: string[] = [];
    if (sources.length) {
      let first = 0;
      let interest = 0;
      let total = 0;
      let end: string | null = null;
      let firstDue: string | null = null;
      const rows = sources.flatMap((s) =>
        (s.view.schedule?.rows ?? []).filter((r) => r.due >= today),
      );
      for (const r of rows) {
        if (!firstDue || r.due < firstDue) firstDue = r.due;
        interest += r.interest;
        total += r.payment;
        if (!end || r.due > end) end = r.due;
      }
      for (const r of rows) if (r.due === firstDue) first += r.payment;
      before = {
        firstPayment: roundMoney(first),
        remainingInterest: roundMoney(interest),
        remainingTotal: roundMoney(total),
        endDate: end,
        installments: Math.max(
          0,
          ...sources.map((s) => s.view.state?.remaining ?? 0),
        ),
      };
    } else if (dto.previousInstallments && profile?.monthlyRate) {
      const prev = runEngine(() =>
        purchaseSchedule({
          amount,
          date: dto.date,
          installments: dto.previousInstallments as number,
          system: 'GERMAN',
          hasInterest: true,
          monthlyRate: profile.monthlyRate!.toString(),
          statementDay: days.statementDay,
          dueDay: days.dueDay,
          firstDueDate: after.rows[0]?.due ?? null,
        }),
      );
      before = {
        firstPayment: Number(prev.rows[0]?.payment ?? 0),
        remainingInterest: Number(prev.totalInterest),
        remainingTotal: roundMoney(
          prev.rows.reduce((s, r) => s + Number(r.payment), 0),
        ),
        endDate: prev.rows[prev.rows.length - 1]?.due ?? null,
        installments: dto.previousInstallments,
      };
      notes.push(
        `«Antes» supone ${plural(dto.previousInstallments, 'cuota', 'cuotas')} con capital fijo a la tasa de la tarjeta.`,
      );
    } else {
      notes.push(
        sources.length
          ? ''
          : 'Para comparar el ahorro, di a cuántas cuotas te faltaba y la tasa de la tarjeta.',
      );
    }
    const afterOut = {
      firstPayment: Number(after.rows[0]?.payment ?? 0),
      remainingInterest: Number(after.totalInterest),
      remainingTotal: roundMoney(
        after.rows.reduce((s, r) => s + Number(r.payment), 0),
      ),
      endDate: after.rows[after.rows.length - 1]?.due ?? null,
      installments: after.rows.length,
    };
    return {
      currency: account.currency,
      amount,
      sources: sources.map((s) => ({
        id: s.id,
        description: s.description,
        outstanding: s.view.state?.outstanding ?? 0,
        remaining: s.view.state?.remaining ?? 0,
      })),
      before,
      after: afterOut,
      difference: before
        ? {
            firstPayment: roundMoney(
              afterOut.firstPayment - before.firstPayment,
            ),
            interest: roundMoney(
              afterOut.remainingInterest - before.remainingInterest,
            ),
            total: roundMoney(afterOut.remainingTotal - before.remainingTotal),
          }
        : null,
      schedule: {
        rows: after.rows.map((r) => ({
          seq: r.seq,
          cutoff: r.cutoff,
          due: r.due,
          principal: Number(r.principal),
          interest: Number(r.interest),
          payment: Number(r.payment),
          closingBalance: Number(r.closingBalance),
        })),
        rateUnknown: after.rateUnknown,
        messages: after.messages,
        assumptions: after.assumptions,
      },
      switchesToDetailed: profile?.detailMode !== CardDetailMode.DETAILED,
      notes: notes.filter(Boolean),
    };
  }

  /**
   * Rediferir de verdad: crea la compra nueva (ya está en el saldo: no mueve plata) y cierra las que juntó, con
   * rastro. Si la tarjeta era simplificada, pasa a detallada desde hoy.
   */
  async applyRedefer(userId: string, accountId: string, dto: RedeferDto) {
    const { profile, sources, amount, data, today } = await this.redeferInput(
      userId,
      accountId,
      dto,
    );
    const first = sources[0] ?? null;
    const created = await this.prisma.$transaction(async (tx) => {
      // Si otra petición ya cerró alguna de estas compras, no se rediferen dos veces.
      if (sources.length) {
        const still = await tx.creditCardPurchase.count({
          where: {
            id: { in: sources.map((s) => s.id) },
            status: CardPurchaseStatus.ACTIVE,
          },
        });
        if (still !== sources.length)
          throw new ConflictException(
            'Alguna de esas compras ya se rediferió. Recarga para ver cómo quedó.',
          );
      }
      const row = await tx.creditCardPurchase.create({
        data: {
          ...data,
          userId,
          accountId,
          kind: CardPurchaseKind.REDEFERRED,
          ledger: CardPurchaseLedger.IN_BALANCE,
          previousMonthlyRate:
            first?.monthlyRate ?? profile?.monthlyRate ?? null,
          previousSystem: first?.system ?? null,
          previousInstallments:
            first?.installments ?? dto.previousInstallments ?? null,
        },
      });
      if (sources.length)
        await tx.creditCardPurchase.updateMany({
          where: { id: { in: sources.map((s) => s.id) } },
          data: {
            status: CardPurchaseStatus.REDEFERRED,
            closedAt: new Date(),
            redeferredIntoId: row.id,
          },
        });
      if (profile?.detailMode !== CardDetailMode.DETAILED)
        await tx.creditCardProfile.upsert({
          where: { accountId },
          create: {
            userId,
            accountId,
            detailMode: CardDetailMode.DETAILED,
            detailSince: parseDateKey(today),
          },
          update: {
            detailMode: CardDetailMode.DETAILED,
            detailSince: parseDateKey(today),
          },
        });
      await this.audit(tx, userId, FinanceAuditAction.CARD_REDEFERRED, {
        accountId,
        purchaseId: row.id,
        amount: amount.toFixed(2),
        installments: data.installments,
        monthlyRate: data.monthlyRate,
        sources: sources.map((s) => ({
          id: s.id,
          outstanding: s.view.state?.outstanding ?? 0,
          installments: s.installments,
        })),
      });
      return row;
    });
    return this.purchaseView(userId, created.id);
  }
}
