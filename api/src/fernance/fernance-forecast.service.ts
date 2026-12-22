import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  FinanceAccountKind,
  FinanceOccurrenceStatus,
  FinanceTxType,
  Prisma,
  type FinanceAccount,
  type FinanceAccountType,
  type FinancePlanningSettings,
  type FinanceScenario,
} from '@prisma/client';
import { localTodayKey, parseDateKey, toDateKey } from '../common/date.utils';
import { PrismaService } from '../prisma/prisma.service';
import type {
  CapacityDto,
  PreviewScenarioDto,
  ProjectionQuery,
  ScenarioChangeDto,
  ScenarioDto,
  SettingsDto,
  StrategiesDto,
  StrategyChoiceDto,
} from './dto/forecast.dto';
import {
  addDaysKey,
  addMonthsKey,
  applyScenario,
  buildProjection,
  cardUsage,
  checkLoadRanges,
  compareStrategies,
  daysBetween,
  daysInMonth,
  dec,
  debtByMonth,
  debtCapacity,
  debtObligation,
  DEFAULT_WEIGHTS,
  flowsByMonth,
  fmtMoney,
  loadSeries,
  longDateEs,
  loadText,
  LOAD_DISCLAIMER,
  loanForPayment,
  MAX_PROJECTION_DAYS,
  monthlyFromEa,
  moneyStr,
  monthOf,
  occurrencesBetween,
  payMorePath,
  percentOf,
  projectPlans,
  simulateDebts,
  sliderSteps,
  STRATEGY_METHODS,
  STRATEGY_NAMES,
  strategyDebtFrom,
  strategyOrder,
  sumDec,
  type DateKey,
  type DebtSpec,
  type HealthFlow,
  type PlansProjection,
  type ProjectionEvent,
  type ProjectionLine,
  type ScenarioChange,
  type StrategyDebt,
  type StrategyMethod,
  type StrategyWeights,
} from './engine';
import { FernanceCreditFinanceService } from './fernance-credit-finance.service';
import { runEngine } from './fernance-credit-finance.utils';
import { FernanceFxService, type FxConverter } from './fernance-fx.service';
import { FernanceLedgerService } from './fernance-ledger.service';
import {
  converter,
  isCardAccount,
  viewCurrency,
} from './fernance-planning.service';
import { FernancePlansService, type DebtMeta } from './fernance-plans.service';
import {
  FernanceRecurringService,
  pendingOccurrences,
  ruleOf,
  type ActiveRecurring,
} from './fernance-recurring.service';
import { decimalToNumber, roundMoney } from './fernance.utils';

/** Máximo de escenarios guardados por persona. */
export const MAX_SCENARIOS = 30;

const num = (v: Prisma.Decimal | null | undefined) =>
  v === null || v === undefined ? null : decimalToNumber(v);

export interface StrategyChoice {
  method: StrategyMethod;
  extraMonthly: number;
  rollover: boolean;
  customOrder: string[];
  weights: StrategyWeights | null;
}

const isWeights = (w: unknown): w is StrategyWeights =>
  !!w &&
  typeof w === 'object' &&
  (['interest', 'liquidity', 'currency', 'count', 'endDate'] as const).every(
    (k) => {
      const v = (w as Record<string, unknown>)[k];
      return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 5;
    },
  );

/** La estrategia guardada (JSON): solo si tiene la forma esperada. */
export function parseStrategy(json: unknown): StrategyChoice | null {
  if (!json || typeof json !== 'object') return null;
  const s = json as Record<string, unknown>;
  if (!STRATEGY_METHODS.includes(s.method as StrategyMethod)) return null;
  return {
    method: s.method as StrategyMethod,
    extraMonthly:
      typeof s.extraMonthly === 'number' && s.extraMonthly >= 0
        ? s.extraMonthly
        : 0,
    rollover: s.rollover === true,
    customOrder: Array.isArray(s.customOrder)
      ? s.customOrder.filter((k): k is string => typeof k === 'string')
      : [],
    weights: isWeights(s.weights) ? s.weights : null,
  };
}

export function strategyJson(dto: StrategyChoiceDto): Prisma.InputJsonValue {
  return {
    method: dto.method,
    extraMonthly: dto.extraMonthly ?? 0,
    rollover: dto.rollover ?? false,
    customOrder: dto.customOrder ?? [],
    weights: dto.weights
      ? {
          interest: dto.weights.interest,
          liquidity: dto.weights.liquidity,
          currency: dto.weights.currency,
          count: dto.weights.count,
          endDate: dto.weights.endDate,
        }
      : null,
  };
}

export function settingsOut(row: FinancePlanningSettings | null) {
  return {
    saved: row !== null,
    loadLow: num(row?.loadLow) ?? 20,
    loadModerate: num(row?.loadModerate) ?? 30,
    loadHigh: num(row?.loadHigh) ?? 40,
    cardAlertPct: num(row?.cardAlertPct) ?? 80,
    capacityLimitPct: num(row?.capacityLimitPct) ?? 35,
    variableMonthly: num(row?.variableMonthly),
    essentialMonthly: num(row?.essentialMonthly),
    familyMonthly: num(row?.familyMonthly),
    minSavingsMonthly: num(row?.minSavingsMonthly),
    reserveMonthly: num(row?.reserveMonthly),
    strategy: parseStrategy(row?.strategy ?? null),
    updatedAt: row?.updatedAt.toISOString() ?? null,
  };
}
export type PlanningSettings = ReturnType<typeof settingsOut>;

/** Los cambios de un escenario guardado (JSON), con la forma del motor. */
export function parseChanges(json: unknown): ScenarioChange[] {
  if (!Array.isArray(json)) return [];
  return json
    .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
    .map((c) => ({
      kind: c.kind as ScenarioChange['kind'],
      debtKey: typeof c.debtKey === 'string' ? c.debtKey : null,
      amount: typeof c.amount === 'number' ? c.amount : null,
      date: typeof c.date === 'string' ? c.date : null,
      endDate: typeof c.endDate === 'string' ? c.endDate : null,
      eaRate: typeof c.eaRate === 'number' ? c.eaRate : null,
      termMonths: typeof c.termMonths === 'number' ? c.termMonths : null,
      name: typeof c.name === 'string' ? c.name : null,
    }));
}

/** Un cambio de la pantalla (tasa en %) para guardarlo (JSON, tasa en %). */
export function changeJson(c: ScenarioChangeDto) {
  return {
    kind: c.kind,
    debtKey: c.debtKey ?? null,
    amount: c.amount ?? null,
    date: c.date,
    endDate: c.endDate ?? null,
    eaRate: c.eaRate ?? null,
    termMonths: c.termMonths ?? null,
    name: c.name?.trim() || null,
  };
}

/** Para el motor la tasa va en fracción (25 % E.A. → 0,25). */
const engineChanges = (changes: ScenarioChange[]): ScenarioChange[] =>
  changes.map((c) => ({
    ...c,
    eaRate:
      c.eaRate === null || c.eaRate === undefined
        ? null
        : String(Number(c.eaRate) / 100),
  }));

export interface Ctx {
  today: DateKey;
  specs: DebtSpec[];
  specByKey: Map<string, DebtSpec>;
  meta: Map<string, DebtMeta>;
  notes: string[];
  cards: {
    id: string;
    name: string;
    currency: string;
    debt: number;
    limit: number | null;
    /** El próximo pago de la tarjeta (del extracto, estimado o el que planeas). */
    next: {
      date: DateKey;
      amount: number | null;
      overdue: boolean;
      estimated: boolean;
    } | null;
  }[];
  projection: PlansProjection;
  fx: FxConverter;
  settings: PlanningSettings;
}

/** Los gastos variables de un mes: los de los ajustes o el promedio de los últimos meses (siempre estimado). */
export interface VariableEstimate {
  monthly: number;
  source: 'SETTING' | 'AVERAGE' | 'NONE';
  months: number;
}

/** Lo que se lee una vez para varios cálculos (el resumen de los meses, varias simulaciones, los avisos). */
export interface PlanningData {
  ctx: Ctx;
  base: CashBase;
  variable: VariableEstimate;
  /** Lo que ya se calculó con estos datos (la proyección sin cambios, por ejemplo). */
  memo: Map<string, unknown>;
}

/** Meses entre dos fechas (por mes del calendario): de enero a abril, 3. */
export function monthsBetween(a: DateKey, b: DateKey): number {
  return (
    (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 +
    (Number(b.slice(5, 7)) - Number(a.slice(5, 7)))
  );
}

export interface CashBase {
  today: DateKey;
  accounts: FinanceAccount[];
  cash: FinanceAccount[];
  ids: Set<string>;
  byId: Map<string, FinanceAccount>;
  currency: string;
  convert: (amount: number, from: string, on?: DateKey | null) => number | null;
  missing: Set<string>;
  recurrings: ActiveRecurring[];
  opening: number;
}

/** Meta de una deuda nueva de un escenario (no existe en la base). */
function newDebtMeta(key: string, name: string): DebtMeta {
  return {
    key,
    kind: 'credit',
    id: key,
    name,
    currency: 'COP',
    accountId: '',
    fromAccountId: null,
    ownership: 'OWN',
    sharePct: null,
    balance: 0,
    rateLabel: null,
    plannedPayment: null,
    plan: null,
  };
}

const ONE_TIME_FREQ = new Set(['YEARLY', 'ONCE']);
/** Cambios de un escenario que pasan una sola vez (los demás son mensuales). */
const ONE_TIME_CHANGES: ReadonlySet<string> = new Set([
  'EXTRA_PAYMENT',
  'PAYOFF',
  'RATE_CHANGE',
  'REFINANCE',
  'NEW_DEBT',
  'INCOME_ONCE',
  'EXPENSE_ONCE',
]);

/**
 * Planear a futuro: la proyección de la plata hasta 36 meses, la salud financiera, la capacidad de endeudamiento, las
 * estrategias para salir de deudas y los escenarios. Todo es proyección: nada de aquí mueve plata ni cambia un crédito,
 * una tarjeta o un plan. Lo que se suma de varias monedas va en pesos con la tasa de referencia y se marca estimado.
 */
@Injectable()
export class FernanceForecastService {
  constructor(
    private prisma: PrismaService,
    private ledger: FernanceLedgerService,
    private fx: FernanceFxService,
    private recurring: FernanceRecurringService,
    private plans: FernancePlansService,
    private finance: FernanceCreditFinanceService,
  ) {}

  // ---------------------------------------------------------------- ajustes

  async settings(userId: string) {
    const row = await this.prisma.financePlanningSettings.findUnique({
      where: { userId },
    });
    return settingsOut(row);
  }

  async saveSettings(userId: string, dto: SettingsDto) {
    const current = await this.settings(userId);
    const ranges = {
      low: dto.loadLow ?? current.loadLow,
      moderate: dto.loadModerate ?? current.loadModerate,
      high: dto.loadHigh ?? current.loadHigh,
    };
    runEngine(() => checkLoadRanges(ranges));
    const data = {
      loadLow: ranges.low,
      loadModerate: ranges.moderate,
      loadHigh: ranges.high,
      ...(dto.cardAlertPct !== undefined
        ? { cardAlertPct: dto.cardAlertPct }
        : {}),
      ...(dto.capacityLimitPct !== undefined
        ? { capacityLimitPct: dto.capacityLimitPct }
        : {}),
      ...(dto.variableMonthly !== undefined
        ? { variableMonthly: dto.variableMonthly }
        : {}),
      ...(dto.essentialMonthly !== undefined
        ? { essentialMonthly: dto.essentialMonthly }
        : {}),
      ...(dto.familyMonthly !== undefined
        ? { familyMonthly: dto.familyMonthly }
        : {}),
      ...(dto.minSavingsMonthly !== undefined
        ? { minSavingsMonthly: dto.minSavingsMonthly }
        : {}),
      ...(dto.reserveMonthly !== undefined
        ? { reserveMonthly: dto.reserveMonthly }
        : {}),
      ...(dto.strategy !== undefined
        ? {
            strategy: dto.strategy ? strategyJson(dto.strategy) : Prisma.DbNull,
          }
        : {}),
    };
    const row = await this.prisma.financePlanningSettings.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    return settingsOut(row);
  }

  // ---------------------------------------------------------------- base

  /** Las deudas proyectadas con sus planes, las tasas y los ajustes. */
  private async context(userId: string): Promise<Ctx> {
    const today = localTodayKey();
    const [debts, rates, settingsRow] = await Promise.all([
      this.plans.debts(userId, today),
      this.fx.rows(userId),
      this.prisma.financePlanningSettings.findUnique({ where: { userId } }),
    ]);
    const projection = runEngine(() => projectPlans(debts.specs));
    return {
      today,
      specs: debts.specs,
      specByKey: new Map(debts.specs.map((s) => [s.key, s])),
      meta: debts.meta,
      notes: debts.notes,
      cards: debts.cards,
      projection,
      fx: this.fx.converterFrom(rates),
      settings: settingsOut(settingsRow),
    };
  }

  /** Las deudas, las cuentas de plata y los gastos variables, leídos una sola vez. */
  async loadPlanning(userId: string): Promise<PlanningData> {
    const [ctx, base] = await Promise.all([
      this.context(userId),
      this.cashBase(userId, {}),
    ]);
    const variable = await this.variableEstimate(
      userId,
      base.cash,
      base.convert,
      ctx.settings,
      ctx.today,
    );
    return { ctx, base, variable, memo: new Map() };
  }

  /** Pesos por cada unidad de una moneda (la tasa de referencia más reciente). null = falta. */
  private fxRate(ctx: Ctx, currency: string): string | null {
    if (currency === 'COP') return '1';
    return ctx.fx.reference(currency)?.rate ?? null;
  }

  /**
   * Las deudas para las estrategias, en pesos. Las de alguien a quien ayudas no cuentan (no son tuyas); las
   * compartidas cuentan completas.
   */
  private strategyDebts(
    ctx: Ctx,
    projection: PlansProjection = ctx.projection,
    specByKey: Map<string, DebtSpec> = ctx.specByKey,
    meta: Map<string, DebtMeta> = ctx.meta,
  ) {
    const debts: StrategyDebt[] = [];
    const info: {
      key: string;
      name: string;
      kind: 'credit' | 'card';
      currency: string;
      balance: string;
      monthlyRate: string | null;
      rateLabel: string | null;
      obligation: string;
      payments: number;
      payoffDate: DateKey | null;
      shared: boolean;
      /** De un solo pago: la pantalla dice «un solo pago» y no «al mes». */
      oneTime: boolean;
    }[] = [];
    const notes: string[] = [];
    const third: string[] = [];
    const missing = new Set<string>();
    for (const p of projection.debts) {
      const m = meta.get(p.key) ?? newDebtMeta(p.key, p.name);
      if (m.ownership === 'THIRD_PARTY') {
        third.push(m.name);
        continue;
      }
      if (!p.rows.length) continue;
      const rate = this.fxRate(ctx, m.currency);
      if (rate === null) {
        missing.add(m.currency);
        continue;
      }
      const spec = specByKey.get(p.key);
      const d = strategyDebtFrom(p, {
        monthlyRate: spec?.monthlyRate ?? null,
        fx: rate,
        foreign: m.currency !== 'COP',
        // Una tarjeta del módulo de tarjetas o una anotada como crédito: las dos cuentan para «sin tarjetas el…».
        card: m.kind === 'card' || Boolean(m.creditCard),
        // Lo ya abonado a su próxima cuota: lo que pide al mes es la cuota completa.
        nextPaid: spec?.dues.find((x) => x.date >= ctx.today)?.paid ?? null,
      });
      debts.push(d);
      info.push({
        key: d.key,
        name: d.name,
        kind: m.kind,
        currency: m.currency,
        balance: String(d.balance),
        monthlyRate: d.monthlyRate === null ? null : String(d.monthlyRate),
        rateLabel: m.rateLabel,
        obligation: moneyStr(debtObligation(d, ctx.today)),
        payments: d.rows.filter((r) => r.date >= ctx.today).length,
        payoffDate: p.payoffDate,
        shared: m.ownership === 'SHARED',
        oneTime: Boolean(d.oneTime),
      });
    }
    if (third.length)
      notes.push(
        `No cuentan las deudas de alguien a quien ayudas: ${third.map((n) => `«${n}»`).join(', ')}.`,
      );
    if (info.some((d) => d.shared))
      notes.push(
        'Las deudas compartidas cuentan completas: la estrategia mira toda la deuda.',
      );
    if (missing.size)
      notes.push(
        `Falta la tasa de ${[...missing].join(' y ')}: esas deudas no se tuvieron en cuenta. Escríbela en «Tasas de cambio».`,
      );
    if (info.some((d) => d.currency !== 'COP'))
      notes.push(
        'Lo que está en otra moneda se pasa a pesos con la tasa de referencia más reciente: es estimado.',
      );
    return { debts, info, notes };
  }

  // ---------------------------------------------------------------- estrategias

  private strategyChoice(
    ctx: Ctx,
    dto: Partial<StrategyChoiceDto> & { lumpSums?: unknown },
  ) {
    const saved = ctx.settings.strategy;
    return {
      extraMonthly: dto.extraMonthly ?? saved?.extraMonthly ?? 0,
      rollover: dto.rollover ?? saved?.rollover ?? false,
      customOrder: dto.customOrder ?? saved?.customOrder ?? [],
      weights: dto.weights ?? saved?.weights ?? null,
    };
  }

  /** Las cinco estrategias con el mismo presupuesto, frente a tu plan de hoy. No guarda nada. */
  async strategies(userId: string, dto: StrategiesDto) {
    const ctx = await this.context(userId);
    const { debts, info, notes } = this.strategyDebts(ctx);
    const choice = this.strategyChoice(ctx, dto);
    if (!debts.length)
      return {
        today: ctx.today,
        ...choice,
        weights: choice.weights ?? DEFAULT_WEIGHTS,
        chosen: ctx.settings.strategy?.method ?? null,
        debts: info,
        current: null,
        strategies: [],
        recommended: null,
        notes,
        planNotes: ctx.notes,
      };
    const comparison = runEngine(() =>
      compareStrategies(debts, {
        start: ctx.today,
        extraMonthly: choice.extraMonthly,
        rollover: choice.rollover,
        customOrder: choice.customOrder,
        weights: choice.weights,
      }),
    );
    // Un abono de una vez (la prima) con la estrategia elegida o la recomendada.
    let lump: {
      method: StrategyMethod;
      debtFreeDate: DateKey | null;
      totalInterest: string;
    } | null = null;
    if (dto.lumpSums?.length) {
      const method =
        ctx.settings.strategy?.method ?? comparison.recommended ?? 'AVALANCHE';
      const ord = runEngine(() =>
        strategyOrder(debts, method, {
          start: ctx.today,
          customOrder: choice.customOrder,
          weights: choice.weights,
        }),
      );
      const r = runEngine(() =>
        simulateDebts(debts, {
          start: ctx.today,
          order: ord.order,
          extraMonthly: choice.extraMonthly,
          rollover: choice.rollover,
          lumpSums: dto.lumpSums,
        }),
      );
      lump = {
        method,
        debtFreeDate: r.debtFreeDate,
        totalInterest: r.totalInterest,
      };
    }
    return {
      today: ctx.today,
      ...choice,
      weights: choice.weights ?? DEFAULT_WEIGHTS,
      chosen: ctx.settings.strategy?.method ?? null,
      debts: info,
      ...comparison,
      lump,
      notes: [...notes, ...comparison.notes],
      // Lo que falta en tus planes: «Tus planes» ya lo muestra; va aparte para no repetirlo.
      planNotes: ctx.notes,
    };
  }

  /**
   * «¿Qué pasa si pagas más?»: el deslizador de «Tu camino». La API calcula cada valor (con la avalancha, encima de tus
   * planes) y la pantalla solo elige el punto: responde al instante.
   */
  async path(userId: string) {
    const [ctx, camino] = await Promise.all([
      this.context(userId),
      this.caminoOf(userId),
    ]);
    const { debts, info, notes } = this.strategyDebts(ctx);
    if (!debts.length)
      return {
        today: ctx.today,
        currentDebt: camino ? moneyStr(camino.currentDebt) : '0.00',
        monthlyCommitted: camino ? moneyStr(camino.monthlyCommitted) : '0.00',
        order: [],
        points: [],
        debts: info,
        notes,
        planNotes: ctx.notes,
      };
    const monthly = sumDec(debts.map((d) => debtObligation(d, ctx.today)));
    const steps = sliderSteps(monthly);
    const path = runEngine(() =>
      payMorePath(debts, { start: ctx.today, steps }),
    );
    return {
      today: ctx.today,
      // La deuda de hoy y lo que pagas cada mes son los de «Tu camino» (una sola fuente); sin él, los del deslizador.
      currentDebt: camino
        ? moneyStr(camino.currentDebt)
        : moneyStr(sumDec(debts.map((d) => dec(d.balance)))),
      monthlyCommitted: camino
        ? moneyStr(camino.monthlyCommitted)
        : moneyStr(monthly),
      ...path,
      debts: info,
      // La regla (avalancha encima de tus planes) la dice la pantalla junto al deslizador.
      notes,
      planNotes: ctx.notes,
    };
  }

  /**
   * «Tu camino» del resumen de Créditos, armado igual que allá (la misma proyección de Planear y la deuda de hoy de
   * cada crédito). null si no se pudo armar: el deslizador sigue con sus propias cifras.
   */
  private async caminoOf(userId: string) {
    const inputs = await this.plans.pathInputs(userId);
    if (!inputs) return null;
    return (await this.finance.overview(userId, inputs)).path;
  }

  // ---------------------------------------------------------------- la plata, día a día

  /** Las cuentas de plata que se miran (sin tarjetas ni inversiones), sus fijos y el saldo de hoy. */
  private async cashBase(
    userId: string,
    q: { book?: FinanceAccountType; accountId?: string },
  ): Promise<CashBase> {
    const today = localTodayKey();
    const scope = await this.ledger.scope(
      userId,
      q.accountId ?? null,
      q.book ?? null,
    );
    if (scope.account && isCardAccount(scope.account))
      throw new BadRequestException(
        'La proyección es de las cuentas de plata: la de una tarjeta está en su detalle.',
      );
    const cash = scope.accounts.filter(
      (a) =>
        scope.ids.has(a.id) &&
        !isCardAccount(a) &&
        (scope.account !== null || a.kind !== FinanceAccountKind.INVESTMENT),
    );
    const ids = new Set(cash.map((a) => a.id));
    const currency = viewCurrency(cash);
    const [rates, recurrings, balances] = await Promise.all([
      this.fx.rows(userId),
      this.recurring.activeRows(userId),
      ids.size
        ? this.ledger.balances(userId, today, [...ids])
        : new Map<string, number>(),
    ]);
    const { convert, missing } = converter(rates, currency, 'REFERENCE');
    let opening = 0;
    for (const a of cash) {
      const v = convert(balances.get(a.id) ?? 0, a.currency, today);
      if (v !== null) opening += v;
    }
    return {
      today,
      accounts: scope.accounts,
      cash,
      ids,
      byId: new Map(scope.accounts.map((a) => [a.id, a])),
      currency,
      convert,
      missing,
      recurrings,
      opening: roundMoney(opening),
    };
  }

  /** Las tarjetas que se pagan con un fijo (una transferencia que se repite): su pago ya está en ese fijo. */
  private cardsPaidByRecurring(base: CashBase) {
    return new Set(
      base.recurrings
        .filter((r) => {
          const target = r.toAccountId ? base.byId.get(r.toAccountId) : null;
          return (
            r.type === FinanceTxType.TRANSFER &&
            base.ids.has(r.accountId) &&
            !!target &&
            isCardAccount(target)
          );
        })
        .map((r) => r.toAccountId as string),
    );
  }

  /** La línea de un fijo en la proyección (o null si no mueve la plata que se mira). */
  private recurringLine(
    r: ActiveRecurring,
    base: CashBase,
  ): { line: ProjectionLine; sign: 1 | -1 } | null {
    const acc = base.byId.get(r.accountId);
    if (!acc) return null;
    const target = r.toAccountId ? base.byId.get(r.toAccountId) : null;
    const fromIn = base.ids.has(r.accountId);
    const toIn = !!target && base.ids.has(target.id);
    if (r.type === FinanceTxType.INCOME)
      return fromIn
        ? {
            line: ONE_TIME_FREQ.has(r.frequency) ? 'EXTRA_INCOME' : 'INCOME',
            sign: 1,
          }
        : null;
    if (r.type === FinanceTxType.EXPENSE)
      return fromIn ? { line: r.family ? 'FAMILY' : 'FIXED', sign: -1 } : null;
    if (r.type !== FinanceTxType.TRANSFER || !target) return null;
    if (fromIn && !toIn) {
      if (isCardAccount(target)) return { line: 'MIN_PAYMENT', sign: -1 };
      if (target.kind === FinanceAccountKind.INVESTMENT)
        return { line: 'SAVINGS', sign: -1 };
      return { line: r.family ? 'FAMILY' : 'OTHER_OUT', sign: -1 };
    }
    if (!fromIn && toIn) return { line: 'OTHER_IN', sign: 1 };
    return null;
  }

  /** Lo que entra y sale de la plata que se mira, de hoy a `to`: los fijos y los pagos de las deudas. */
  private cashEvents(
    base: CashBase,
    projection: PlansProjection,
    meta: Map<string, DebtMeta>,
    to: DateKey,
  ) {
    const { today } = base;
    const events: ProjectionEvent[] = [];
    const notes: string[] = [];
    for (const r of base.recurrings) {
      const l = this.recurringLine(r, base);
      if (!l) continue;
      const acc = base.byId.get(r.accountId) as FinanceAccount;
      const rule = ruleOf(r);
      const done = new Set(r.occurrences.map((o) => toDateKey(o.dueDate)));
      const amount = decimalToNumber(r.amount);
      for (const o of runEngine(() => occurrencesBetween(rule, today, to))) {
        if (done.has(o.dueDate)) continue;
        const v = base.convert(amount, acc.currency, o.date);
        if (v === null) continue;
        events.push({
          date: o.date,
          amount: l.sign * v,
          line: l.line,
          label: r.name,
          estimated: r.estimated,
          ref: `recurring:${r.id}`,
        });
      }
      // Un gasto que ya pasó sin confirmar se cuenta hoy; un ingreso sin confirmar no (no se sabe si llegó).
      if (l.sign < 0)
        for (const o of pendingOccurrences(rule, done, today)) {
          const v = base.convert(amount, acc.currency, o.date);
          if (v === null) continue;
          events.push({
            date: today,
            amount: -v,
            line: l.line,
            label: `Pendiente: ${r.name}`,
            estimated: r.estimated,
            ref: `recurring:${r.id}`,
          });
        }
    }

    const paidByRecurring = this.cardsPaidByRecurring(base);
    const own = new Map<string, number>();
    const points: { date: DateKey; key: string; balance: number }[] = [];
    const unassigned: string[] = [];
    for (const d of projection.debts) {
      const m = meta.get(d.key) ?? newDebtMeta(d.key, d.name);
      const isNew = d.key.startsWith('new:');
      const third = m.ownership === 'THIRD_PARTY';
      // Lo que se debe (las tuyas): al empezar y después de cada pago.
      if (!third && d.rows.length) {
        const start = base.convert(
          Number(d.rows[0].opening),
          m.currency,
          today,
        );
        if (start !== null) {
          own.set(d.key, start);
          for (const r of d.rows) {
            if (r.date > to) break;
            const v = base.convert(Number(r.closing), m.currency, r.date);
            if (v !== null)
              points.push({
                date: r.date < today ? today : r.date,
                key: d.key,
                balance: v,
              });
          }
        }
      }
      const payer = m.fromAccountId;
      if (!isNew && (!payer || !base.ids.has(payer))) {
        if (!payer && d.rows.some((r) => r.date <= to)) unassigned.push(m.name);
        continue;
      }
      if (m.kind === 'card' && paidByRecurring.has(m.id)) continue;
      for (const r of d.rows) {
        const payment = Number(r.payment);
        if (payment <= 0 || r.date > to) continue;
        const date = r.date < today ? today : r.date;
        const required = Number(r.required);
        const min = required > 0 ? Math.min(required, payment) : payment;
        const extra = roundMoney(payment - min);
        const estimated = m.kind === 'card' || d.rateEstimated;
        const minV = base.convert(min, m.currency, r.date);
        if (minV !== null && minV > 0)
          events.push({
            date,
            amount: -minV,
            line: third ? 'FAMILY' : 'MIN_PAYMENT',
            label:
              m.kind === 'card'
                ? `Pago tarjeta: ${m.name}`
                : `Cuota: ${m.name}`,
            estimated,
            ref: d.key,
          });
        const extraV =
          extra > 0 ? base.convert(extra, m.currency, r.date) : null;
        if (extraV !== null && extraV > 0)
          events.push({
            date,
            amount: -extraV,
            line: third ? 'FAMILY' : 'EXTRA_PAYMENT',
            label: `Pago adicional: ${m.name}`,
            estimated,
            ref: d.key,
          });
      }
    }
    for (const name of unassigned)
      notes.push(
        `Elige de qué cuenta pagas «${name}» para verla en la proyección.`,
      );
    // Lo que se debe en total después de cada pago (para la línea «Deuda restante»).
    points.sort((a, b) => a.date.localeCompare(b.date));
    const running = new Map(own);
    const debtPoints = points.map((p) => {
      running.set(p.key, p.balance);
      return {
        date: p.date,
        balance: roundMoney([...running.values()].reduce((s, v) => s + v, 0)),
      };
    });
    const start = roundMoney([...own.values()].reduce((s, v) => s + v, 0));
    return {
      events,
      notes,
      debt: own.size ? { start, points: debtPoints } : null,
    };
  }

  /**
   * Los gastos variables de un mes: los que escribiste en los ajustes o, si no, el promedio de los últimos 3 meses
   * completos de gastos que no son fijos (en las cuentas de plata que se miran). Siempre es un estimado.
   */
  private async variableEstimate(
    userId: string,
    accounts: FinanceAccount[],
    convert: (
      amount: number,
      from: string,
      on?: DateKey | null,
    ) => number | null,
    settings: PlanningSettings,
    today: DateKey,
  ): Promise<VariableEstimate> {
    if (settings.variableMonthly !== null)
      return {
        monthly: settings.variableMonthly,
        source: 'SETTING',
        months: 0,
      };
    if (!accounts.length) return { monthly: 0, source: 'NONE', months: 0 };
    const thisMonth = `${today.slice(0, 7)}-01`;
    const first = await this.prisma.financeTransaction.findFirst({
      where: { userId, accountId: { in: accounts.map((a) => a.id) } },
      orderBy: { date: 'asc' },
      select: { date: true },
    });
    if (!first) return { monthly: 0, source: 'NONE', months: 0 };
    const firstMonth = `${toDateKey(first.date).slice(0, 7)}-01`;
    const lookback = addMonthsKey(thisMonth, -3);
    const from = firstMonth > lookback ? firstMonth : lookback;
    const to = addDaysKey(thisMonth, -1);
    if (from > to) return { monthly: 0, source: 'NONE', months: 0 };
    const months =
      (Number(thisMonth.slice(0, 4)) - Number(from.slice(0, 4))) * 12 +
      (Number(thisMonth.slice(5, 7)) - Number(from.slice(5, 7)));
    const rows = await this.prisma.financeTransaction.findMany({
      where: {
        userId,
        type: FinanceTxType.EXPENSE,
        accountId: { in: accounts.map((a) => a.id) },
        date: { gte: parseDateKey(from), lte: parseDateKey(to) },
        recurringOccurrence: { is: null },
      },
      select: { amount: true, date: true, accountId: true },
    });
    const currencyOf = new Map(accounts.map((a) => [a.id, a.currency]));
    let total = 0;
    for (const r of rows) {
      const v = convert(
        decimalToNumber(r.amount),
        currencyOf.get(r.accountId) ?? 'COP',
        toDateKey(r.date),
      );
      if (v !== null) total += v;
    }
    return {
      monthly: roundMoney(total / Math.max(1, months)),
      source: 'AVERAGE',
      months,
    };
  }

  private horizon(today: DateKey, months?: number | null, to?: string | null) {
    const end = to ?? addDaysKey(addMonthsKey(today, months ?? 12), -1);
    if (end < today)
      throw new BadRequestException('«Hasta» tiene que ser hoy o después.');
    if (daysBetween(today, end) + 1 > MAX_PROJECTION_DAYS)
      throw new BadRequestException('La proyección llega hasta 36 meses.');
    return end;
  }

  /** La proyección de la plata hasta 36 meses, con o sin un escenario guardado. */
  async projection(userId: string, q: ProjectionQuery) {
    const today = localTodayKey();
    const to = this.horizon(today, q.months ? Number(q.months) : 12, q.to);
    const view = q.view ?? 'MONTH';
    const [base, ctx] = await Promise.all([
      this.cashBase(userId, q),
      this.context(userId),
    ]);
    let projection = ctx.projection;
    let meta = ctx.meta;
    const extra: ProjectionEvent[] = [];
    const notes = [...ctx.notes];
    const assumptions: string[] = [];
    let scenario: { id: string; name: string } | null = null;
    let strategyDebt: {
      start: number;
      points: { date: DateKey; balance: number }[];
    } | null = null;
    if (q.scenarioId) {
      const row = await this.scenarioRow(userId, q.scenarioId);
      const s = this.applyScenarioRow(ctx, row, to);
      projection = s.projection;
      meta = s.meta;
      notes.push(...s.notes);
      assumptions.push(...s.assumptions);
      for (const e of s.cash) {
        const v = base.convert(Number(e.amount), 'COP', e.date);
        if (v !== null) extra.push({ ...e, amount: v });
      }
      if (s.strategy)
        strategyDebt = this.strategyDebtPoints(s.strategy, base, today, to);
      scenario = { id: row.id, name: row.name };
    }
    const built = this.cashEvents(base, projection, meta, to);
    notes.push(...built.notes);
    const variable = await this.variableEstimate(
      userId,
      base.cash,
      base.convert,
      ctx.settings,
      today,
    );
    const result = runEngine(() =>
      buildProjection({
        from: today,
        to,
        opening: base.opening,
        events: [...built.events, ...extra],
        variableMonthly: variable.monthly,
        debt: strategyDebt ?? built.debt,
        view,
      }),
    );
    if (base.missing.size)
      notes.push(
        `Falta la tasa de ${[...base.missing].join(' y ')}: lo que está en esa moneda no se sumó.`,
      );
    assumptions.push(
      'Empieza con el saldo real de hoy de tus cuentas de plata (sin tarjetas ni inversiones). Lo proyectado nunca cambia el saldo real.',
      'Los ingresos sin confirmar que ya pasaron no se cuentan; los gastos fijos sin confirmar se cuentan hoy.',
      variable.source === 'SETTING'
        ? 'Gastos variables: los que escribiste en los ajustes, repartidos por día.'
        : variable.source === 'AVERAGE'
          ? `Gastos variables estimados: el promedio de ${variable.months === 1 ? 'el último mes completo' : `los últimos ${variable.months} meses completos`} de gastos que no son fijos, repartido por día.`
          : 'Todavía no hay meses completos para estimar los gastos variables: escríbelos en los ajustes.',
      'Las cuotas y los pagos de las tarjetas salen de tus planes (o de lo que pide cada deuda). Los de una tarjeta son estimados.',
    );
    return {
      ...result,
      today,
      currency: base.currency,
      accounts: base.cash.map((a) => ({
        id: a.id,
        name: a.name,
        currency: a.currency,
      })),
      variable,
      scenario,
      notes: [...new Set(notes)],
      assumptions,
      missingRates: [...base.missing],
    };
  }

  // ---------------------------------------------------------------- salud financiera

  /** Todo lo de cada mes (próximos 12) en pesos: fijos, deudas, carga y lo que te queda. */
  async snapshot(userId: string, pre?: PlanningData) {
    const ctx = pre?.ctx ?? (await this.context(userId));
    const { today, fx } = ctx;
    const [base, accountBalances] = await Promise.all([
      pre ? Promise.resolve(pre.base) : this.cashBase(userId, {}),
      this.accountsInCop(userId, ctx),
    ]);
    const months = Array.from({ length: 12 }, (_, k) =>
      monthOf(addMonthsKey(`${today.slice(0, 7)}-01`, k + 1)),
    );
    const notes = [...ctx.notes];
    const missing = new Set<string>();
    const toCop = (amount: number, currency: string) => {
      if (currency === 'COP') return amount;
      const v = fx.latestToBase(amount, currency);
      if (v === null) missing.add(currency);
      return v;
    };

    // Los fijos de cada mes.
    const flows: HealthFlow[] = [];
    for (const r of base.recurrings) {
      const l = this.recurringLine(r, base);
      if (!l) continue;
      const acc = base.byId.get(r.accountId) as FinanceAccount;
      const amount = toCop(decimalToNumber(r.amount), acc.currency);
      if (amount === null) continue;
      const kind =
        l.line === 'INCOME' || l.line === 'EXTRA_INCOME'
          ? l.line
          : l.line === 'FAMILY'
            ? 'FAMILY'
            : l.line === 'SAVINGS'
              ? 'SAVINGS'
              : l.line === 'FIXED' || l.line === 'OTHER_OUT'
                ? 'FIXED'
                : null;
      // Lo que pagas a una tarjeta con un fijo ya está en las deudas (su proyección); lo que llega de otra cuenta no
      // es un ingreso tuyo.
      if (!kind) continue;
      const skipped = r.occurrences
        .filter((o) => o.status === FinanceOccurrenceStatus.SKIPPED)
        .map((o) => toDateKey(o.dueDate));
      flows.push({ kind, amount, rule: ruleOf(r), skip: skipped });
    }
    const byMonth = runEngine(() => flowsByMonth(flows, months));

    // Las deudas de cada mes, en pesos.
    const rows: {
      date: DateKey;
      required: number;
      payment: number;
      family: boolean;
    }[] = [];
    const debts: {
      key: string;
      name: string;
      kind: 'credit' | 'card';
      currency: string;
      ownership: string;
      balance: number;
      balanceCop: number | null;
      interestLeft: number | null;
      payoffDate: DateKey | null;
      rateLabel: string | null;
      estimated: boolean;
    }[] = [];
    for (const d of ctx.projection.debts) {
      const m = ctx.meta.get(d.key) as DebtMeta;
      const rate = this.fxRate(ctx, m.currency);
      if (rate === null) missing.add(m.currency);
      const k = rate === null ? null : Number(rate);
      const spec = ctx.specByKey.get(d.key);
      debts.push({
        key: d.key,
        name: m.name,
        kind: m.kind,
        currency: m.currency,
        ownership: m.ownership,
        balance: m.balance,
        balanceCop: k === null ? null : roundMoney(m.balance * k),
        interestLeft:
          k === null ? null : roundMoney(Number(d.totalInterest) * k),
        payoffDate: d.payoffDate,
        rateLabel: m.rateLabel,
        estimated:
          m.kind === 'card' ||
          d.rateEstimated ||
          d.rateUnknown ||
          !!spec?.noRateInfo ||
          m.currency !== 'COP',
      });
      if (k === null) continue;
      for (const r of d.rows)
        rows.push({
          date: r.date,
          required: roundMoney(Number(r.required) * k),
          payment: roundMoney(Number(r.payment) * k),
          family: m.ownership === 'THIRD_PARTY',
        });
    }
    const debtMonths = runEngine(() => debtByMonth(rows, months));
    const ranges = {
      low: ctx.settings.loadLow,
      moderate: ctx.settings.loadModerate,
      high: ctx.settings.loadHigh,
    };
    const income = Object.fromEntries(
      months.map((mo) => [mo, byMonth[mo].INCOME]),
    );
    const series = runEngine(() =>
      loadSeries(months, income, debtMonths, ranges),
    );
    const variable =
      pre?.variable ??
      (await this.variableEstimate(
        userId,
        base.cash,
        (amount, cur, on) => base.convert(amount, cur, on),
        ctx.settings,
        today,
      ));
    // Si la plata se ve en otra moneda (todas tus cuentas en dólares), el estimado se pasa a pesos.
    const variableCop =
      base.currency === 'COP'
        ? variable.monthly
        : (toCop(variable.monthly, base.currency) ?? 0);
    const monthsOut = months.map((mo, i) => {
      const f = byMonth[mo];
      const dm = debtMonths[mo];
      const p = series[i];
      const inflow = Number(f.INCOME) + Number(f.EXTRA_INCOME);
      const outflow =
        Number(f.FIXED) +
        variableCop +
        Number(f.FAMILY) +
        Number(dm.family) +
        Number(f.SAVINGS) +
        Number(dm.planned);
      return {
        month: mo,
        income: f.INCOME,
        extraIncome: f.EXTRA_INCOME,
        fixed: f.FIXED,
        variable: moneyStr(variableCop),
        family: moneyStr(Number(f.FAMILY) + Number(dm.family)),
        savings: f.SAVINGS,
        required: dm.required,
        planned: dm.planned,
        additional: moneyStr(
          Math.max(0, Number(dm.planned) - Number(dm.required)),
        ),
        liquidity: moneyStr(roundMoney(inflow - outflow)),
        load: p.load,
        budgeted: p.budgeted,
        level: p.level,
      };
    });

    // Lo que tienes y lo que debes (hoy).
    const ownDebts = debts.filter((d) => d.ownership !== 'THIRD_PARTY');
    // Lo tuyo de una deuda compartida: tu parte (la mitad si no se dijo), como en la pantalla de créditos.
    const shareOf = (d: (typeof debts)[number]) =>
      d.ownership === 'SHARED'
        ? (ctx.meta.get(d.key)?.sharePct ?? 50) / 100
        : 1;
    const principal = roundMoney(
      ownDebts.reduce((s, d) => s + (d.balanceCop ?? 0) * shareOf(d), 0),
    );
    const interestLeft = roundMoney(
      ownDebts.reduce((s, d) => s + (d.interestLeft ?? 0) * shareOf(d), 0),
    );
    const helping = roundMoney(
      debts
        .filter((d) => d.ownership === 'THIRD_PARTY')
        .reduce((s, d) => s + (d.balanceCop ?? 0), 0),
    );
    const ownAll = ownDebts.every((d) => d.payoffDate);
    const debtFreeDate =
      ownDebts.length && ownAll
        ? (ownDebts
            .map((d) => d.payoffDate as string)
            .sort()
            .at(-1) ?? null)
        : null;
    const assets = accountBalances.total;
    const simple = ctx.specs.some(
      (s) => s.noRateInfo && ctx.meta.get(s.key)?.ownership !== 'THIRD_PARTY',
    );

    // Las tarjetas: uso del cupo (en pesos).
    const usage = runEngine(() =>
      cardUsage(
        ctx.cards.map((c) => {
          const k = this.fxRate(ctx, c.currency);
          return {
            key: c.id,
            name: c.name,
            owed: k === null ? 0 : roundMoney(c.debt * Number(k)),
            limit:
              c.limit === null || k === null
                ? null
                : roundMoney(c.limit * Number(k)),
          };
        }),
        ctx.settings.cardAlertPct,
      ),
    );
    if (missing.size)
      notes.push(
        `Falta la tasa de ${[...missing].join(' y ')}: lo que está en esa moneda no se sumó. Escríbela en «Tasas de cambio».`,
      );
    return {
      today,
      ctx,
      base,
      months: monthsOut,
      series,
      ranges,
      variable,
      debts,
      principal,
      interestLeft,
      helping,
      debtFreeDate,
      pendingDebtFree: ownDebts.length > 0 && !ownAll,
      assets,
      accounts: accountBalances.accounts,
      netWorth: roundMoney(assets - principal),
      netWorthEstimated:
        simple || accountBalances.converted || missing.size > 0,
      usage,
      notes: [...new Set(notes)],
      missingRates: [...missing],
    };
  }

  /** Los saldos de hoy de tus cuentas (sin tarjetas), en pesos. */
  private async accountsInCop(userId: string, ctx: Ctx) {
    const accounts = await this.prisma.financeAccount.findMany({
      where: { userId, archivedAt: null },
      orderBy: { createdAt: 'asc' },
    });
    const plain = accounts.filter((a) => !isCardAccount(a));
    const balances = plain.length
      ? await this.ledger.balances(
          userId,
          ctx.today,
          plain.map((a) => a.id),
        )
      : new Map<string, number>();
    let total = 0;
    let converted = false;
    const out = plain.map((a) => {
      const balance = balances.get(a.id) ?? 0;
      const rate = this.fxRate(ctx, a.currency);
      const cop = rate === null ? null : roundMoney(balance * Number(rate));
      if (a.currency !== 'COP') converted = true;
      if (cop !== null) total += cop;
      return {
        id: a.id,
        name: a.name,
        kind: a.kind,
        currency: a.currency,
        balance,
        balanceCop: cop,
      };
    });
    return { accounts: out, total: roundMoney(total), converted };
  }

  /** La salud financiera: indicadores del próximo mes, la carga de 12 meses, tarjetas, patrimonio y capacidad. */
  async health(userId: string) {
    const s = await this.snapshot(userId);
    const next = s.months[0];
    const load =
      next.load === null ? null : percentOf(next.required, next.income);
    const savingsRate = percentOf(next.savings, next.income);
    const capacity = this.capacityFrom(s, {});
    return {
      today: s.today,
      month: next.month,
      indicators: {
        income: next.income,
        extraIncome: next.extraIncome,
        extraIncomeYear: moneyStr(
          s.months.reduce((t, m) => t + Number(m.extraIncome), 0),
        ),
        fixed: next.fixed,
        variable: next.variable,
        variableSource: s.variable.source,
        family: next.family,
        savings: next.savings,
        required: next.required,
        additional: next.additional,
        planned: next.planned,
        liquidity: next.liquidity,
        savingsRate: savingsRate ? savingsRate.toFixed(2) : null,
        load: next.load,
        budgeted: next.budgeted,
        level: next.level,
        loadText: loadText(next.required, next.income, load),
        principal: moneyStr(s.principal),
        interestLeft: moneyStr(s.interestLeft),
        totalDebt: moneyStr(s.principal + s.interestLeft),
        helping: moneyStr(s.helping),
        debtFreeDate: s.debtFreeDate,
        pendingDebtFree: s.pendingDebtFree,
        assets: moneyStr(s.assets),
        netWorth: moneyStr(s.netWorth),
        netWorthEstimated: s.netWorthEstimated,
      },
      months: s.months,
      ranges: s.ranges,
      disclaimer: LOAD_DISCLAIMER,
      cards: s.usage,
      cardAlertPct: s.ctx.settings.cardAlertPct,
      debts: s.debts,
      accounts: s.accounts,
      capacity,
      settings: s.ctx.settings,
      notes: s.notes,
      missingRates: s.missingRates,
    };
  }

  private capacityFrom(
    s: Awaited<ReturnType<FernanceForecastService['snapshot']>>,
    dto: CapacityDto,
  ) {
    const next = s.months[0];
    const set = s.ctx.settings;
    const inputs = {
      income: dto.income ?? Number(next.income),
      payments: dto.payments ?? Number(next.required),
      essential:
        dto.essential ??
        set.essentialMonthly ??
        roundMoney(Number(next.fixed) + Number(next.variable)),
      family: dto.family ?? set.familyMonthly ?? Number(next.family),
      minSavings:
        dto.minSavings ?? set.minSavingsMonthly ?? Number(next.savings),
      reserve: dto.reserve ?? set.reserveMonthly ?? 0,
      limitPct: dto.limitPct ?? set.capacityLimitPct,
    };
    const result = runEngine(() => debtCapacity(inputs));
    let loan: {
      eaRate: number;
      termMonths: number;
      amount: string;
      monthlyRate: string;
    } | null = null;
    if (dto.eaRate !== undefined && dto.termMonths !== undefined) {
      const monthly = monthlyFromEa(dto.eaRate / 100);
      loan = {
        eaRate: dto.eaRate,
        termMonths: dto.termMonths,
        amount: runEngine(() =>
          loanForPayment(result.margin, monthly, dto.termMonths as number),
        ),
        monthlyRate: monthly.toDecimalPlaces(10).toString(),
      };
    }
    return {
      month: next.month,
      inputs: Object.fromEntries(
        Object.entries(inputs).map(([k, v]) => [k, Number(v)]),
      ),
      sources: {
        essential:
          dto.essential !== undefined
            ? 'INPUT'
            : set.essentialMonthly !== null
              ? 'SETTING'
              : 'ESTIMATE',
        family:
          dto.family !== undefined
            ? 'INPUT'
            : set.familyMonthly !== null
              ? 'SETTING'
              : 'ESTIMATE',
        minSavings:
          dto.minSavings !== undefined
            ? 'INPUT'
            : set.minSavingsMonthly !== null
              ? 'SETTING'
              : 'ESTIMATE',
        reserve:
          dto.reserve !== undefined
            ? 'INPUT'
            : set.reserveMonthly !== null
              ? 'SETTING'
              : 'NONE',
      },
      ...result,
      loan,
    };
  }

  /** La capacidad de endeudamiento con otros valores. No guarda. */
  async capacity(userId: string, dto: CapacityDto) {
    const s = await this.snapshot(userId);
    return this.capacityFrom(s, dto);
  }

  /** La capacidad con tus datos de siempre (para «¿Puedo permitirme esta compra?»). */
  capacityOf(s: Awaited<ReturnType<FernanceForecastService['snapshot']>>) {
    return this.capacityFrom(s, {});
  }

  /**
   * La plata de los próximos días con todo lo proyectado y sin los ingresos extraordinarios (primas, bonos y lo que
   * pasa una vez), que todavía no llegan. Para los avisos.
   */
  cashOutlook(pre: PlanningData, days: number) {
    const { ctx, base, variable } = pre;
    const today = ctx.today;
    const to = addDaysKey(today, Math.max(1, days) - 1);
    const built = this.cashEvents(base, ctx.projection, ctx.meta, to);
    const run = (events: ProjectionEvent[]) =>
      runEngine(() =>
        buildProjection({
          from: today,
          to,
          opening: base.opening,
          events,
          variableMonthly: variable.monthly,
          debt: null,
          view: 'MONTH',
        }),
      );
    const all = run(built.events);
    const extras = built.events.filter(
      (e) => e.line === 'EXTRA_INCOME' && Number(e.amount) > 0,
    );
    const without = extras.length
      ? run(built.events.filter((e) => e.line !== 'EXTRA_INCOME'))
      : null;
    return {
      today,
      to,
      currency: base.currency,
      opening: base.opening,
      with: { firstRedDay: all.firstRedDay, lowest: all.lowest },
      without: without
        ? {
            firstRedDay: without.firstRedDay,
            lowest: without.lowest,
            extraTotal: moneyStr(sumDec(extras.map((e) => dec(e.amount)))),
            names: [...new Set(extras.map((e) => e.label))],
          }
        : null,
    };
  }

  /**
   * ¿Y si abonas hoy? Para los créditos tuyos en pesos con tasa conocida (los 5 de tasa más alta), un abono de lo que
   * dice la regla: el 10 % de lo que debes, sin pasar de la mitad de tu saldo más bajo de los próximos días (`lowest`),
   * redondeado a miles hacia abajo y desde $ 50.000. Se simula con el motor de los escenarios; no guarda nada.
   */
  extraTips(pre: PlanningData, lowest: number) {
    const { ctx } = pre;
    const out: {
      creditId: string;
      name: string;
      amount: string;
      monthsSaved: number;
      interestSaved: string;
      newEndDate: DateKey | null;
      affordable: boolean;
    }[] = [];
    if (!(lowest > 0)) return out;
    const before = new Map(ctx.projection.debts.map((d) => [d.key, d]));
    const candidates = ctx.specs
      .filter((s) => {
        const m = ctx.meta.get(s.key);
        return (
          s.key.startsWith('credit:') &&
          !s.noRateInfo &&
          s.monthlyRate !== null &&
          s.monthlyRate !== undefined &&
          Number(s.monthlyRate) > 0 &&
          !!m &&
          m.ownership !== 'THIRD_PARTY' &&
          m.currency === 'COP' &&
          !!before.get(s.key)?.payoffDate
        );
      })
      .sort((a, b) => Number(b.monthlyRate) - Number(a.monthlyRate))
      .slice(0, 5);
    for (const s of candidates) {
      const m = ctx.meta.get(s.key) as DebtMeta;
      const b = before.get(s.key);
      const amount =
        Math.floor(Math.min(Number(s.balance) * 0.1, lowest * 0.5) / 1000) *
        1000;
      if (!b?.payoffDate || amount < 50000) continue;
      const applied = runEngine(() =>
        applyScenario(
          ctx.specs,
          engineChanges([
            {
              kind: 'EXTRA_PAYMENT',
              debtKey: s.key,
              date: ctx.today,
              amount: String(amount),
            },
          ]),
          { today: ctx.today, until: addMonthsKey(ctx.today, 36) },
        ),
      );
      const after = runEngine(() => projectPlans(applied.specs)).debts.find(
        (d) => d.key === s.key,
      );
      if (!after) continue;
      out.push({
        creditId: m.id,
        name: m.name,
        amount: moneyStr(amount),
        monthsSaved: after.payoffDate
          ? Math.max(0, monthsBetween(after.payoffDate, b.payoffDate))
          : 0,
        interestSaved: moneyStr(
          Math.max(0, Number(b.totalInterest) - Number(after.totalInterest)),
        ),
        newEndDate: after.payoffDate,
        affordable: amount <= lowest,
      });
    }
    return out;
  }

  // ---------------------------------------------------------------- escenarios

  private async scenarioRow(userId: string, id: string) {
    const row = await this.prisma.financeScenario.findFirst({
      where: { id, userId },
    });
    if (!row) throw new NotFoundException('No encontré ese escenario.');
    return row;
  }

  private scenarioOut(row: FinanceScenario) {
    return {
      id: row.id,
      name: row.name,
      note: row.note,
      horizonMonths: row.horizonMonths,
      changes: parseChanges(row.changes),
      strategy: parseStrategy(row.strategy),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async scenarios(userId: string) {
    const rows = await this.prisma.financeScenario.findMany({
      where: { userId },
      orderBy: [{ updatedAt: 'desc' }],
    });
    return rows.map((r) => this.scenarioOut(r));
  }

  async getScenario(userId: string, id: string) {
    return this.scenarioOut(await this.scenarioRow(userId, id));
  }

  /** Revisa que los cambios sean de deudas tuyas (las borradas o terminadas se avisan al proyectar). */
  private async checkChanges(userId: string, changes: ScenarioChangeDto[]) {
    const ctx = await this.context(userId);
    const today = ctx.today;
    runEngine(() =>
      applyScenario(ctx.specs, engineChanges(changes.map(changeJson)), {
        today,
        until: addMonthsKey(today, 36),
      }),
    );
    this.strictChanges(ctx, changes);
  }

  /** Lo que se escribe hoy mira de hoy en adelante y solo con deudas que se proyectan. */
  private strictChanges(
    ctx: Ctx,
    changes: { date?: string | null; debtKey?: string | null }[],
  ) {
    for (const c of changes) {
      if (c.date && c.date < ctx.today)
        throw new BadRequestException(
          'La fecha de un cambio ya pasó: un escenario mira de hoy en adelante.',
        );
      if (c.debtKey && !ctx.meta.has(c.debtKey))
        throw new BadRequestException(
          'Un cambio es de una deuda que no está entre las que se proyectan.',
        );
    }
  }

  async createScenario(userId: string, dto: ScenarioDto) {
    const count = await this.prisma.financeScenario.count({
      where: { userId },
    });
    if (count >= MAX_SCENARIOS)
      throw new BadRequestException(
        `Puedes guardar hasta ${MAX_SCENARIOS} escenarios: borra uno que ya no uses.`,
      );
    await this.checkChanges(userId, dto.changes);
    const row = await this.prisma.financeScenario.create({
      data: {
        userId,
        name: dto.name.trim(),
        note: dto.note?.trim() || null,
        horizonMonths: dto.horizonMonths ?? 12,
        changes: dto.changes.map(changeJson),
        strategy: dto.strategy ? strategyJson(dto.strategy) : Prisma.DbNull,
      },
    });
    return this.scenarioOut(row);
  }

  async updateScenario(userId: string, id: string, dto: ScenarioDto) {
    await this.scenarioRow(userId, id);
    await this.checkChanges(userId, dto.changes);
    const row = await this.prisma.financeScenario.update({
      where: { id },
      data: {
        name: dto.name.trim(),
        note: dto.note?.trim() || null,
        horizonMonths: dto.horizonMonths ?? 12,
        changes: dto.changes.map(changeJson),
        strategy: dto.strategy ? strategyJson(dto.strategy) : Prisma.DbNull,
      },
    });
    return this.scenarioOut(row);
  }

  /** Borra el escenario (solo la simulación: tus datos reales no cambian). */
  async removeScenario(userId: string, id: string) {
    await this.scenarioRow(userId, id);
    await this.prisma.financeScenario.delete({ where: { id } });
    return { ok: true };
  }

  /** Aplica un escenario a copias de tus deudas: proyección, deudas nuevas, plata de más o de menos y estrategia. */
  private applyScenarioDto(
    ctx: Ctx,
    input: {
      changes: ScenarioChange[];
      strategy: StrategyChoice | null;
    },
    to: DateKey,
  ) {
    // Un escenario guardado hace días puede tener cambios que ya pasaron: no se cuentan y se avisa.
    const past: string[] = [];
    const current = input.changes.filter((c) => {
      const end = ONE_TIME_CHANGES.has(c.kind) ? c.date : c.endDate;
      if (!end || end >= ctx.today) return true;
      past.push(
        `Un cambio («${c.name?.trim() || 'sin nombre'}») era hasta el ${longDateEs(end)}, que ya pasó: no se tuvo en cuenta. Cámbialo si lo quieres ver.`,
      );
      return false;
    });
    const applied = runEngine(() =>
      applyScenario(ctx.specs, engineChanges(current), {
        today: ctx.today,
        until: to,
      }),
    );
    const projection = runEngine(() => projectPlans(applied.specs));
    const meta = new Map(ctx.meta);
    for (const key of applied.newDebts) {
      const spec = applied.specs.find((s) => s.key === key) as DebtSpec;
      meta.set(key, newDebtMeta(key, spec.name));
    }
    const specByKey = new Map(applied.specs.map((s) => [s.key, s]));
    const notes = [...past, ...applied.notes];
    const assumptions = [
      'Simulación: nada de esto cambia tus cuentas, créditos, tarjetas ni planes.',
    ];
    if (applied.newDebts.length)
      assumptions.push(
        'Una deuda nueva se proyecta con su cuota fija; la plata del crédito no se suma a tu saldo (se supone que se usa en la compra).',
      );
    let strategy: {
      method: StrategyMethod;
      name: string;
      extraMonthly: number;
      result: ReturnType<typeof simulateDebts>;
    } | null = null;
    const cash = [...applied.cash];
    if (input.strategy && input.strategy.extraMonthly > 0) {
      const { debts } = this.strategyDebts(ctx, projection, specByKey, meta);
      if (debts.length) {
        const st = input.strategy;
        const ord = runEngine(() =>
          strategyOrder(debts, st.method, {
            start: ctx.today,
            customOrder: st.customOrder,
            weights: st.weights,
          }),
        );
        const result = runEngine(() =>
          simulateDebts(debts, {
            start: ctx.today,
            order: ord.order,
            extraMonthly: st.extraMonthly,
            rollover: st.rollover,
          }),
        );
        strategy = {
          method: st.method,
          name: STRATEGY_NAMES[st.method],
          extraMonthly: st.extraMonthly,
          result,
        };
        // La plata adicional sale cada mes (el mismo día de hoy) hasta el mes en que terminan todas.
        const last = result.debtFreeDate
          ? monthOf(result.debtFreeDate)
          : monthOf(to);
        for (let k = 0; k < 600; k++) {
          const date = addMonthsKey(ctx.today, k);
          if (date > to || monthOf(date) > last) break;
          cash.push({
            date,
            amount: String(-st.extraMonthly),
            line: 'EXTRA_PAYMENT',
            label: `Plata adicional para deudas (${STRATEGY_NAMES[st.method]})`,
            ref: 'scenario:strategy',
          });
        }
        assumptions.push(
          `Estrategia: ${STRATEGY_NAMES[st.method]} con ${fmtMoney(st.extraMonthly)} adicionales cada mes, encima de tus planes.`,
        );
      }
    }
    return { projection, meta, specByKey, cash, notes, assumptions, strategy };
  }

  private applyScenarioRow(ctx: Ctx, row: FinanceScenario, to: DateKey) {
    return this.applyScenarioDto(
      ctx,
      {
        changes: parseChanges(row.changes),
        strategy: parseStrategy(row.strategy),
      },
      to,
    );
  }

  /** Lo que se debe al final de cada mes según la estrategia (en la moneda de la vista). */
  private strategyDebtPoints(
    strategy: { result: ReturnType<typeof simulateDebts> },
    base: CashBase,
    today: DateKey,
    to: DateKey,
  ) {
    const points: { date: DateKey; balance: number }[] = [];
    for (const b of strategy.result.balances) {
      const [y, m] = b.month.split('-').map(Number);
      const date = `${b.month}-${String(daysInMonth(y, m - 1)).padStart(2, '0')}`;
      if (date < today) continue;
      if (b.month > monthOf(to)) break;
      const v = base.convert(Number(b.balance), 'COP', date);
      if (v !== null) points.push({ date, balance: v });
    }
    const start = strategy.result.debts.reduce(
      (s, d) =>
        s +
        Number(d.totalPaid) -
        Number(d.totalInterest) -
        Number(d.totalCharges),
      0,
    );
    return {
      start: roundMoney(base.convert(start, 'COP', today) ?? 0),
      points,
    };
  }

  /** Antes y después de un escenario: deudas, intereses, fechas y la plata de cada mes. No guarda nada. */
  async previewScenario(userId: string, dto: PreviewScenarioDto) {
    const changes = dto.changes.map(changeJson);
    return this.compare(userId, {
      horizonMonths: dto.horizonMonths ?? 12,
      changes,
      strategy: dto.strategy ? parseStrategy(strategyJson(dto.strategy)) : null,
      strict: true,
    });
  }

  async previewSaved(userId: string, id: string) {
    const row = await this.scenarioRow(userId, id);
    const out = await this.compare(userId, {
      horizonMonths: row.horizonMonths,
      changes: parseChanges(row.changes),
      strategy: parseStrategy(row.strategy),
    });
    return { ...out, scenario: this.scenarioOut(row) };
  }

  private async compare(
    userId: string,
    input: {
      horizonMonths: number;
      changes: ScenarioChange[];
      strategy: StrategyChoice | null;
      /** Un escenario sin guardar: sus fechas y deudas se revisan (uno guardado solo avisa). */
      strict?: boolean;
    },
  ) {
    const pre = await this.loadPlanning(userId);
    if (input.strict) this.strictChanges(pre.ctx, input.changes);
    return this.compareLoaded(pre, input);
  }

  /** Antes y después de un escenario con los datos ya leídos (varias simulaciones con una sola lectura). */
  compareLoaded(
    pre: PlanningData,
    input: {
      horizonMonths: number;
      changes: ScenarioChange[];
      strategy: StrategyChoice | null;
    },
  ) {
    const { ctx, base, variable } = pre;
    const today = ctx.today;
    const to = this.horizon(today, input.horizonMonths, null);
    const sim = this.applyScenarioDto(ctx, input, to);
    const cashOf = (
      projection: PlansProjection,
      meta: Map<string, DebtMeta>,
      extra: ProjectionEvent[],
      debtOverride: ReturnType<
        FernanceForecastService['strategyDebtPoints']
      > | null,
    ) => {
      const built = this.cashEvents(base, projection, meta, to);
      const events = [...built.events];
      for (const e of extra) {
        const v = base.convert(Number(e.amount), 'COP', e.date);
        if (v !== null) events.push({ ...e, amount: v });
      }
      return runEngine(() =>
        buildProjection({
          from: today,
          to,
          opening: base.opening,
          events,
          variableMonthly: variable.monthly,
          debt: debtOverride ?? built.debt,
          view: 'MONTH',
        }),
      );
    };
    // Sin cambios, la proyección es la misma en cada simulación con estos datos: se calcula una vez.
    const memoKey = `before:${to}`;
    const before =
      (pre.memo.get(memoKey) as ReturnType<typeof buildProjection>) ??
      cashOf(ctx.projection, ctx.meta, [], null);
    pre.memo.set(memoKey, before);
    const after = cashOf(
      sim.projection,
      sim.meta,
      sim.cash,
      sim.strategy
        ? this.strategyDebtPoints(sim.strategy, base, today, to)
        : null,
    );

    const beforeDebts = this.strategyDebts(ctx);
    const afterDebts = this.strategyDebts(
      ctx,
      sim.projection,
      sim.specByKey,
      sim.meta,
    );
    const totals = (
      debts: StrategyDebt[],
      simResult: ReturnType<typeof simulateDebts> | null,
    ) => {
      const r =
        simResult ??
        runEngine(() =>
          simulateDebts(debts, { start: today, order: [], extraMonthly: 0 }),
        );
      return {
        debtFreeDate: r.debtFreeDate,
        totalInterest: r.totalInterest,
        totalPaid: r.totalPaid,
        debts: r.debts.map((d) => ({
          key: d.key,
          name: d.name,
          payoffDate: d.payoffDate,
          totalInterest: d.totalInterest,
        })),
        timeline: r.timeline,
      };
    };
    const b = totals(beforeDebts.debts, null);
    const a = totals(afterDebts.debts, sim.strategy?.result ?? null);
    const monthsEarlier =
      a.debtFreeDate && b.debtFreeDate
        ? (Number(b.debtFreeDate.slice(0, 4)) -
            Number(a.debtFreeDate.slice(0, 4))) *
            12 +
          (Number(b.debtFreeDate.slice(5, 7)) -
            Number(a.debtFreeDate.slice(5, 7)))
        : null;
    const cashSummary = (p: ReturnType<typeof buildProjection>) => ({
      closing: p.closing,
      lowest: p.lowest,
      firstRedDay: p.firstRedDay,
      redDays: p.redDays,
      endDebt: p.endDebt,
      periods: p.periods.map((x) => ({
        key: x.key,
        income: x.income,
        expense: x.expense,
        net: x.net,
        closing: x.closing,
        lowest: x.lowest,
        lowestDate: x.lowestDate,
        redDays: x.redDays,
        hiddenRed: x.hiddenRed,
        debt: x.debt,
        lines: x.lines,
      })),
    });
    const names = new Map(
      [...sim.meta.values()].map((m) => [m.key, m.name] as const),
    );
    return {
      today,
      to,
      horizonMonths: input.horizonMonths,
      currency: base.currency,
      before: { ...b, cash: cashSummary(before) },
      after: { ...a, cash: cashSummary(after) },
      diff: {
        monthsEarlier,
        interestSaved: moneyStr(
          Number(b.totalInterest) - Number(a.totalInterest),
        ),
        closing: moneyStr(Number(after.closing) - Number(before.closing)),
        lowest: moneyStr(
          Number(after.lowest.balance) - Number(before.lowest.balance),
        ),
      },
      strategy: sim.strategy
        ? {
            method: sim.strategy.method,
            name: sim.strategy.name,
            extraMonthly: sim.strategy.extraMonthly,
          }
        : null,
      changes: input.changes.map((c) => ({
        ...c,
        debtName: c.debtKey ? (names.get(c.debtKey) ?? null) : null,
      })),
      variable,
      notes: [...new Set([...ctx.notes, ...sim.notes, ...afterDebts.notes])],
      assumptions: sim.assumptions,
    };
  }
}
