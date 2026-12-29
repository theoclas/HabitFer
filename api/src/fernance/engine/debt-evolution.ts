import {
  addDaysKey,
  addMonthsKey,
  monthOf,
  monthsBetween,
  type DateKey,
} from './dates';
import {
  cents,
  dec,
  maxDec,
  minDec,
  moneyStr,
  ZERO,
  type Dec,
  type DecLike,
} from './decimal';
import { EngineError } from './errors';
import type { DebtProjection } from './plan-projection';
import {
  compareStrategies,
  simulateDebts,
  strategyDebtFrom,
  type SimOptions,
  type SimResult,
  type StrategyComparison,
  type StrategyDebt,
  type StrategyMethod,
  type StrategyWeights,
} from './strategies';

/**
 * Cómo baja la deuda en tres escenarios, mes a mes y en pesos (tablero de créditos):
 * 1. CONTRACT: solo las cuotas o los mínimos obligatorios.
 * 2. PLAN: tu plan de hoy (la misma proyección de «Tu camino»).
 * 3. EXTRA: tu plan, más los abonos que escribas y las cuotas que se liberan, que pasan a la siguiente deuda.
 *
 * En cada mes se cumple, al centavo: capital de hoy = capital pendiente + capital pagado, y lo pagado = capital +
 * intereses + seguros y cargos. Solo proyecta: nunca mueve plata.
 */

export const EVOLUTION_SCENARIOS = ['CONTRACT', 'PLAN', 'EXTRA'] as const;
export type EvolutionScenarioKey = (typeof EVOLUTION_SCENARIOS)[number];

export interface EvolutionDebtInput {
  /** Su proyección con el plan de hoy. */
  plan: DebtProjection;
  /** Su proyección pagando solo lo que pide el contrato. */
  contract: DebtProjection;
  /** Pesos por cada unidad de su moneda, por tu parte de la deuda. */
  factor: DecLike;
  monthlyRate: DecLike | null;
  foreign?: boolean;
  card?: boolean;
  nextPaid?: DecLike | null;
}

export interface EvolutionInput {
  today: DateKey;
  debts: EvolutionDebtInput[];
  /** Lo que abonas de más cada mes, en pesos. */
  extraMonthly?: DecLike | null;
  lumpSums?: SimOptions['lumpSums'];
  /** A cuál deuda va primero lo de más. Sin elegir, la estrategia que menos intereses paga. */
  method?: StrategyMethod | null;
  customOrder?: string[] | null;
  weights?: StrategyWeights | null;
}

/** Cómo va la deuda en una fecha. Lo pagado es lo acumulado desde hoy. */
export interface EvolutionPoint {
  /** Hoy o el último día de cada mes. */
  date: DateKey;
  /** Capital pendiente. */
  principal: string;
  /** Capital pagado. */
  capital: string;
  interest: string;
  /** Seguros y cargos. */
  charges: string;
  paid: string;
  /** De lo pagado, lo que pasa de las cuotas obligatorias. */
  voluntary: string;
}

export interface EvolutionScenario {
  key: EvolutionScenarioKey;
  /** El día del último pago (null si alguna deuda no termina). */
  debtFreeDate: DateKey | null;
  /** Las deudas que no terminan en este escenario: sus totales no están completos. */
  unfinished: string[];
  totalInterest: string;
  totalCharges: string;
  /** Costo financiero: intereses + seguros y cargos. */
  cost: string;
  /** Total por pagar desde hoy. */
  totalPaid: string;
  voluntary: string;
  /** Costo que te ahorras frente a pagar solo las cuotas (null si alguno de los dos no termina). */
  saved: string | null;
  /** Meses antes que pagando solo las cuotas. */
  monthsEarlier: number | null;
  points: EvolutionPoint[];
}

export interface EvolutionResult {
  /** El capital de hoy, igual en los tres escenarios. */
  principal: string;
  debts: { key: string; name: string; principal: string }[];
  scenarios: EvolutionScenario[];
  /** Deudas sin cuotas futuras conocidas: en «solo las cuotas» van con lo que planeas pagarles. */
  contractFromPlan: string[];
  /** La estrategia del escenario con abonos. */
  method: StrategyMethod;
  comparison: StrategyComparison;
}

interface MonthSum {
  principal: Dec;
  interest: Dec;
  charges: Dec;
  voluntary: Dec;
}

const lastDayOf = (month: string): DateKey =>
  addDaysKey(addMonthsKey(`${month}-01`, 1), -1);
const maxKey = (list: (DateKey | null)[]) =>
  list.reduce<DateKey | null>((m, d) => (d && (!m || d > m) ? d : m), null);

/** Lo que se paga en cada fecha, tomado como la cuota de esa fecha. */
const asQuota = (p: DebtProjection): DebtProjection => ({
  ...p,
  rows: p.rows.map((r) => ({ ...r, required: r.payment })),
});

/** Un escenario que sale de las proyecciones: lo de cada deuda pasa a pesos y se redondea a centavos antes de sumar. */
function fromProjections(
  debts: { p: DebtProjection; factor: Dec }[],
  start: string,
) {
  const months = new Map<string, MonthSum>();
  const closings: { initial: Dec; byMonth: Map<string, Dec> }[] = [];
  const at = (m: string) => {
    const found = months.get(m);
    if (found) return found;
    const fresh = {
      principal: ZERO,
      interest: ZERO,
      charges: ZERO,
      voluntary: ZERO,
    };
    months.set(m, fresh);
    return fresh;
  };
  for (const { p, factor } of debts) {
    const cop = (v: DecLike) => cents(dec(v).times(factor));
    const byMonth = new Map<string, Dec>();
    for (const r of p.rows) {
      // Lo vencido de antes se paga en el mes de hoy.
      const month = monthOf(r.date) < start ? start : monthOf(r.date);
      const s = at(month);
      s.interest = s.interest.plus(cop(r.interest));
      s.charges = s.charges.plus(cop(r.charges));
      s.voluntary = s.voluntary.plus(
        maxDec(cop(dec(r.payment).minus(r.required)), ZERO),
      );
      byMonth.set(month, cop(r.closing));
    }
    closings.push({ initial: cop(p.rows[0]?.opening ?? 0), byMonth });
  }
  return { months, closings };
}

function build(
  key: EvolutionScenarioKey,
  today: DateKey,
  initial: Dec,
  last: string,
  sums: Map<string, MonthSum>,
  principalAt: (month: string) => Dec,
) {
  const start = monthOf(today);
  let interest = ZERO;
  let charges = ZERO;
  let voluntary = ZERO;
  const point = (date: DateKey, principal: Dec): EvolutionPoint => {
    const capital = initial.minus(principal);
    return {
      date,
      principal: moneyStr(principal),
      capital: moneyStr(capital),
      interest: moneyStr(interest),
      charges: moneyStr(charges),
      paid: moneyStr(capital.plus(interest).plus(charges)),
      voluntary: moneyStr(voluntary),
    };
  };
  const points = [point(today, initial)];
  for (let n = 0; ; n++) {
    const month = monthOf(addMonthsKey(`${start}-01`, n));
    if (month > last) break;
    const s = sums.get(month);
    if (s) {
      interest = interest.plus(s.interest);
      charges = charges.plus(s.charges);
      voluntary = voluntary.plus(s.voluntary);
    }
    const end = lastDayOf(month);
    if (n === 0 && end === today) points.pop();
    points.push(point(end, principalAt(month)));
  }
  return { key, points };
}

export function debtEvolution(o: EvolutionInput): EvolutionResult {
  const debts = o.debts.filter((d) => d.plan.rows.length > 0);
  if (!debts.length)
    throw new EngineError(
      'MISSING_DATA',
      'No hay deudas para proyectar.',
      'debts',
    );
  const start = monthOf(o.today);
  const strategyOf = (d: EvolutionDebtInput, plan: DebtProjection) =>
    strategyDebtFrom(plan, {
      monthlyRate: d.monthlyRate,
      fx: d.factor,
      foreign: d.foreign,
      card: d.card,
      nextPaid: d.nextPaid,
    });
  const strategy: StrategyDebt[] = debts.map((d) => strategyOf(d, d.plan));
  const initial = strategy.reduce((s, d) => s.plus(d.balance), ZERO);

  // Una tarjeta solo dice el mínimo de su último extracto: sin saber los que siguen, va lo que planeas pagarle.
  const contractFromPlan: string[] = [];
  const contract = debts.map((d) => {
    if (d.contract.payoffDate || !d.plan.payoffDate) return d.contract;
    contractFromPlan.push(d.plan.name);
    return asQuota(d.plan);
  });
  // Ese pago es su cuota en los tres escenarios: no aparece como un abono de más.
  const plans = debts.map((d, i) =>
    contract[i] === d.contract ? d.plan : contract[i],
  );

  const comparison = compareStrategies(strategy, {
    start: o.today,
    extraMonthly: o.extraMonthly,
    rollover: true,
    customOrder: o.customOrder,
    weights: o.weights,
    lumpSums: o.lumpSums,
  });
  const method = o.method ?? comparison.recommended ?? 'AVALANCHE';
  const chosen = comparison.strategies.find((s) => s.method === method);
  const quotas = debts.map((d, i) => strategyOf(d, plans[i]));
  const sim: SimResult = simulateDebts(quotas, {
    start: o.today,
    order: chosen?.order.map((d) => d.key) ?? [],
    extraMonthly: o.extraMonthly,
    rollover: true,
    lumpSums: o.lumpSums,
  });

  const ends = [
    ...contract.map((p) => p.payoffDate),
    ...debts.map((d) => d.plan.payoffDate),
    ...sim.debts.map((d) => d.payoffDate),
  ];
  // La gráfica llega hasta la última deuda que termina (un año, si ninguna termina).
  const horizon = monthOf(addMonthsKey(`${start}-01`, 11));
  const lastEnd = maxKey(ends);
  const last = lastEnd ? monthOf(lastEnd) : horizon;

  const projected = (key: 'CONTRACT' | 'PLAN', list: DebtProjection[]) => {
    const { months, closings } = fromProjections(
      list.map((p, i) => ({ p, factor: dec(debts[i].factor) })),
      start,
    );
    const now = closings.map((c) => c.initial);
    const scenario = build(key, o.today, initial, last, months, (month) =>
      closings.reduce((s, c, i) => {
        now[i] = c.byMonth.get(month) ?? now[i];
        return s.plus(now[i]);
      }, ZERO),
    );
    const total = (pick: (m: MonthSum) => Dec) =>
      [...months.values()].reduce((s, m) => s.plus(pick(m)), ZERO);
    const unfinished = list.filter((p) => !p.payoffDate).map((p) => p.name);
    return {
      ...scenario,
      unfinished,
      debtFreeDate: unfinished.length
        ? null
        : maxKey(list.map((p) => p.payoffDate)),
      interest: total((m) => m.interest),
      charges: total((m) => m.charges),
      voluntary: total((m) => m.voluntary),
      left: closings.reduce((s, c) => {
        const final = [...c.byMonth.entries()].sort().at(-1)?.[1] ?? c.initial;
        return s.plus(final);
      }, ZERO),
    };
  };

  const simMonths = new Map<string, MonthSum>();
  const simBalance = new Map<string, Dec>();
  sim.months.forEach((m, i) => {
    const month = m.month < start ? start : m.month;
    const s = simMonths.get(month);
    simMonths.set(month, {
      principal: ZERO,
      interest: (s?.interest ?? ZERO).plus(m.interest),
      charges: (s?.charges ?? ZERO).plus(m.charges),
      voluntary: (s?.voluntary ?? ZERO).plus(m.voluntary),
    });
    simBalance.set(month, dec(sim.balances[i].balance));
  });
  let simNow = initial;
  const simUnfinished = sim.debts
    .filter((d) => !d.payoffDate)
    .map((d) => d.name);
  const extra = {
    ...build('EXTRA', o.today, initial, last, simMonths, (month) => {
      simNow = simBalance.get(month) ?? simNow;
      return simNow;
    }),
    unfinished: simUnfinished,
    debtFreeDate: sim.debtFreeDate,
    interest: dec(sim.totalInterest),
    charges: dec(sim.totalCharges),
    voluntary: [...simMonths.values()].reduce(
      (s, m) => s.plus(m.voluntary),
      ZERO,
    ),
    left: dec(sim.balances.at(-1)?.balance ?? initial),
  };

  const raw = [
    projected('CONTRACT', contract),
    projected('PLAN', plans),
    extra,
  ];
  const base = raw[0];
  const baseCost = base.interest.plus(base.charges);
  return {
    principal: moneyStr(initial),
    debts: strategy.map((d) => ({
      key: d.key,
      name: d.name,
      principal: moneyStr(dec(d.balance)),
    })),
    scenarios: raw.map((s) => {
      const cost = s.interest.plus(s.charges);
      const comparable = !!base.debtFreeDate && !!s.debtFreeDate;
      const isBase = s.key === 'CONTRACT';
      const paid = initial.minus(s.left).plus(cost);
      return {
        key: s.key,
        debtFreeDate: s.debtFreeDate,
        unfinished: s.unfinished,
        totalInterest: moneyStr(s.interest),
        totalCharges: moneyStr(s.charges),
        cost: moneyStr(cost),
        totalPaid: moneyStr(paid),
        voluntary: moneyStr(minDec(s.voluntary, paid)),
        saved: comparable && !isBase ? moneyStr(baseCost.minus(cost)) : null,
        monthsEarlier:
          comparable && !isBase
            ? monthsBetween(
                s.debtFreeDate as string,
                base.debtFreeDate as string,
              )
            : null,
        points: s.points,
      };
    }),
    contractFromPlan,
    method,
    comparison,
  };
}
