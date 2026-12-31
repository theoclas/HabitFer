import { Injectable } from '@nestjs/common';
import type { EvolutionDto } from './dto/forecast.dto';
import {
  addMonthsKey,
  dec,
  paidTowardFirst,
  debtEvolution,
  monthRange,
  moneyStr,
  percentOf,
  projectPlans,
  STRATEGY_NAMES,
  ZERO,
  type Dec,
} from './engine';
import { FernanceBalanceService } from './fernance-balance.service';
import { buildCashflow } from './fernance-cashflow.utils';
import { runEngine } from './fernance-credit-finance.utils';
import { FernanceForecastService } from './fernance-forecast.service';
import { commitmentOf } from './fernance-plans.service';

/** Cuántos meses proyectados se muestran en el flujo de caja (y otros tantos reales, con el de hoy). */
const NEXT_MONTHS = 6;

/**
 * El tablero de créditos: cómo baja la deuda en tres escenarios, el compromiso del mes frente a tus ingresos y el flujo
 * de caja mes a mes. Junta lo que ya calculan Planear, «Tu camino» y el Balance: no hay otra cuenta aquí. Solo lee.
 */
@Injectable()
export class FernanceDashboardService {
  constructor(
    private forecast: FernanceForecastService,
    private balance: FernanceBalanceService,
  ) {}

  /** Solo las cuotas, tu plan, y tu plan con abonos y las cuotas que se liberan. */
  async evolution(userId: string, dto: EvolutionDto) {
    const ctx = await this.forecast.context(userId);
    const saved = ctx.settings.strategy;
    const extraMonthly = dto.extraMonthly ?? saved?.extraMonthly ?? 0;
    const { debts, info, notes, factors } = this.forecast.strategyDebts(
      ctx,
      undefined,
      undefined,
      undefined,
      true,
    );
    const choice = {
      extraMonthly,
      savedExtraMonthly: saved?.extraMonthly ?? null,
      lumpSums: dto.lumpSums ?? [],
      savedMethod: saved?.method ?? null,
    };
    if (!debts.length)
      return { today: ctx.today, ...choice, evolution: null, notes };

    // «Solo las cuotas»: las mismas deudas, sin planes ni pagos planeados.
    const contract = runEngine(() =>
      projectPlans(
        ctx.specs.map((s) => ({ ...s, steps: [], defaultPayment: null })),
      ),
    );
    const contractOf = new Map(contract.debts.map((d) => [d.key, d]));
    const planOf = new Map(ctx.projection.debts.map((d) => [d.key, d]));
    const e = runEngine(() =>
      debtEvolution({
        today: ctx.today,
        debts: debts.map((d) => {
          const plan = planOf.get(d.key)!;
          const spec = ctx.specByKey.get(d.key);
          return {
            plan,
            contract: contractOf.get(d.key) ?? plan,
            factor: factors.get(d.key) ?? '1',
            monthlyRate: d.monthlyRate,
            foreign: d.foreign,
            card: d.card,
            nextPaid: spec ? paidTowardFirst(spec, ctx.today) : null,
          };
        }),
        extraMonthly,
        lumpSums: dto.lumpSums,
        method: dto.method ?? saved?.method ?? null,
        customOrder: saved?.customOrder,
        weights: saved?.weights,
      }),
    );
    // Una deuda sin fecha fija no pide nada; de una tarjeta no se sabe cuánto pedirá.
    const noDate = new Set(
      [...ctx.meta.values()].filter((m) => m.open).map((m) => m.name),
    );
    const quoted = (names: string[]) => names.map((n) => `«${n}»`).join(', ');
    const optional = e.contractFromPlan.filter((n) => noDate.has(n));
    const unknown = e.contractFromPlan.filter((n) => !noDate.has(n));
    if (optional.length)
      notes.push(
        `Sin fecha fija: ${quoted(optional)}. No tiene cuota, así que en «Solo las cuotas» va con tu pago sugerido.`,
      );
    if (unknown.length)
      notes.push(
        `No se sabe cuánto pedirá cada mes ${quoted(unknown)}: en «Solo las cuotas» va con lo que planeas pagar, que cuenta como su cuota.`,
      );
    const { comparison, ...rest } = e;
    return {
      today: ctx.today,
      ...choice,
      notes: [...new Set(notes)],
      evolution: {
        ...rest,
        methodName: STRATEGY_NAMES[e.method],
        recommended: comparison.recommended,
        /** Con el mismo presupuesto, a cuál deuda va primero cada estrategia y qué logra frente a tu plan. */
        strategies: comparison.strategies
          .filter((s) => s.method !== 'CUSTOM' || !!saved?.customOrder.length)
          .map((s) => ({
            method: s.method,
            name: s.name,
            first: s.order[0] ?? null,
            debtFreeDate: s.debtFreeDate,
            interestSaved: s.interestSaved,
            monthsEarlier: s.monthsEarlier,
            explanation: s.explanation,
          })),
        debts: e.debts.map((d) => {
          const i = info.find((x) => x.key === d.key);
          return {
            ...d,
            kind: i?.kind ?? ('credit' as const),
            rateLabel: i?.rateLabel ?? null,
          };
        }),
      },
    };
  }

  /** El compromiso de este mes y del que sigue frente a tus ingresos, y el flujo de caja. */
  async view(userId: string) {
    const pre = await this.forecast.loadPlanning(userId);
    const { ctx } = pre;
    const { today } = ctx;
    const month = today.slice(0, 7);
    const [s, real] = await Promise.all([
      this.forecast.snapshot(userId, pre),
      this.balance.view(
        userId,
        runEngine(() => monthRange(month)),
        true,
      ),
    ]);
    const nextMonth = addMonthsKey(`${month}-01`, 1).slice(0, 7);

    const commitments = [month, nextMonth].map((mo) =>
      commitmentOf(ctx, mo, ctx.fx),
    );
    type Line = (typeof commitments)[number]['lines'][number];
    /** Suma algo de las líneas que se escojan, en pesos. */
    const sumLines = (lines: Line[], pick: (l: Line) => Dec) =>
      lines.reduce((sum, l) => {
        const rate =
          l.currency === 'COP' ? '1' : ctx.fx.reference(l.currency)?.rate;
        return rate ? sum.plus(pick(l).times(rate)) : sum;
      }, ZERO);
    const ofCards = (lines: Line[], pick: (l: Line) => Dec) =>
      sumLines(
        lines.filter((l) => l.kind === 'card'),
        (l) => pick(l).times(l.share),
      );
    const now = commitments[0].totals;
    const toPay = (t: typeof now) => dec(t.payment).minus(t.alreadyPaid);
    // Lo que falta de las deudas que ayudas a pagar va con las responsabilidades.
    const helpingLeft = sumLines(
      commitments[0].lines.filter((l) => Number(l.share) === 0),
      (l) => dec(l.payment).minus(l.alreadyPaid),
    );
    // Lo que falta de las tarjetas va completo con las cuotas.
    const cardsLeft = ofCards(commitments[0].lines, (l) =>
      dec(l.payment).minus(l.alreadyPaid).minus(l.pending).minus(l.overdue),
    );

    const cash = real.cashflow!;
    const months = runEngine(() =>
      buildCashflow({
        thisMonth: month,
        real: cash.months,
        rest: {
          expected: cash.expected,
          pendingFixed: s.pendingFixed,
          variableLeft: dec(s.current.variable).minus(
            s.current.variableReal ?? 0,
          ),
          debtLeft: toPay(now),
          debtRequiredLeft: dec(now.pending).plus(now.overdue).plus(cardsLeft),
          helpingLeft,
        },
        next: s.months.slice(0, NEXT_MONTHS).map((m) => {
          const { lines } = commitmentOf(ctx, m.month, ctx.fx);
          return {
            ...m,
            cardAdditional: ofCards(lines, (l) => dec(l.additional)),
            cardOneTime: ofCards(lines, (l) => dec(l.oneTime)),
          };
        }),
      }),
    );

    const health = [s.current, s.months[0]];
    return {
      today,
      currency: 'COP',
      commitment: commitments.map((c, i) => {
        const t = c.totals;
        const h = health[i];
        const hasIncome = dec(h.income).gt(0);
        return {
          month: c.month,
          /** Cuotas y mínimos del mes; lo vencido de antes va aparte. */
          minimum: t.minimum,
          overdue: t.overdue,
          /** Todo lo que pagarías este mes con tu plan. */
          payment: t.payment,
          /** Lo que planeaste pagarle a cada deuda (o su cuota, si no planeaste nada). */
          planned: t.planned,
          additional: t.additional,
          oneTime: t.oneTime,
          alreadyPaid: t.alreadyPaid,
          /** Lo que falta por pagar este mes. */
          left: moneyStr(toPay(t)),
          income: hasIncome ? h.income : null,
          /** Qué parte de tus ingresos de cada mes se va en lo obligatorio y en todo lo que piensas pagar. */
          requiredPct: hasIncome ? h.load : null,
          paymentPct: percentOf(t.payment, h.income)?.toFixed(2) ?? null,
          /** Lo que te queda después de gastos, responsabilidades y deudas (la fórmula de Salud). */
          freeMoney: hasIncome ? h.freeMoney : null,
        };
      }),
      cashflow: {
        months,
        /** Falta escribir el ingreso de cada mes: sin él no se puede proyectar el dinero libre. */
        missingIncome: !months.some(
          (m) => m.kind === 'PROJECTED' && m.total.income > 0,
        ),
        hasCards: ctx.cards.length > 0,
        variable: s.variable,
      },
      notes: s.notes,
      missingRates: [...new Set([...s.missingRates, ...real.missingRates])],
    };
  }
}
