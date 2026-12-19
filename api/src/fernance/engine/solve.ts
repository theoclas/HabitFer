import { annuityPayment, annuityPrincipal } from './annuity';
import { ChargeSchedule, type ChargeSpec } from './charges';
import { type DateKey } from './dates';
import {
  cents,
  dec,
  decOrNull,
  maxDec,
  moneyStr,
  ZERO,
  type Dec,
  type DecLike,
} from './decimal';
import { EngineError, info, warning, type EngineMessage } from './errors';
import { fmtEA, fmtMoney } from './format';
import { impliedPeriodicRate } from './implied-rate';
import {
  normalizeRate,
  periodicRate,
  rateFromPeriodic,
  type Rate,
  type RateOut,
  type RateSpec,
} from './rates';
import { buildSchedule } from './schedule';
import {
  MAX_PERIODS,
  type AccruedSpec,
  type DayCount,
  type LoanSpec,
  type ScheduleResult,
} from './types';

export type SolvableSystem = 'FRENCH' | 'GERMAN' | 'AMERICAN' | 'ZERO_INTEREST';
export type SolveField =
  'principal' | 'rate' | 'periods' | 'installment' | 'firstDueDate';
export type RateSource = 'CONTRACT' | 'IMPLIED' | 'USER_ESTIMATE' | 'NONE';

/** Lo que la persona sabe de su crédito. Lo que falte, el motor lo calcula si se puede. */
export interface SolveInput {
  system: SolvableSystem;
  principal?: DecLike | null;
  rate?: RateSpec | null;
  /** «Sin intereses». */
  noInterest?: boolean;
  /** La tasa es una suposición de la persona (no la del contrato): todo sale como simulación. */
  rateIsEstimate?: boolean;
  periods?: number | null;
  /** La cuota como la conoce la persona (con los cargos que vienen incluidos). */
  installment?: DecLike | null;
  periodMonths?: number;
  dayCount?: DayCount;
  startDate?: DateKey | null;
  firstDueDate?: DateKey | null;
  originalPrincipal?: DecLike | null;
  charges?: ChargeSpec[];
  accrued?: AccruedSpec | null;
}

export interface SolveResult {
  status: 'OK' | 'MISSING' | 'INCONSISTENT';
  solvedFor:
    'INSTALLMENT' | 'PERIODS' | 'PRINCIPAL' | 'RATE' | 'NOTHING' | null;
  rateSource: RateSource;
  values: {
    principal: string | null;
    periods: number | null;
    /** Cuota «nivel» (francés: financiera + cargos incluidos). */
    installment: string | null;
    /** Lo que pagarías en una cuota normal, con todos los cargos. */
    typicalPayment: string | null;
    lastPayment: string | null;
    rate: RateOut | null;
    noInterest: boolean;
  };
  missing: SolveField[];
  messages: EngineMessage[];
  assumptions: string[];
  /** Qué daría cada combinación cuando los datos no cuadran. */
  alternatives: { label: string; text: string }[];
  schedule: ScheduleResult | null;
  /** Los datos con que se armó la tabla (para guardarlos o volver a armarla igual). */
  spec: LoanSpec | null;
}

const FIELD_ES: Record<SolveField, string> = {
  principal: 'el valor de la deuda (capital)',
  rate: 'la tasa de interés',
  periods: 'el número de cuotas',
  installment: 'el valor de la cuota',
  firstDueDate: 'la fecha de la primera cuota',
};

function listEs(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`;
}

function missingResult(
  missing: SolveField[],
  text: string,
  base: Partial<SolveResult> = {},
): SolveResult {
  return {
    status: 'MISSING',
    solvedFor: null,
    rateSource: 'NONE',
    values: {
      principal: null,
      periods: null,
      installment: null,
      typicalPayment: null,
      lastPayment: null,
      rate: null,
      noInterest: false,
    },
    missing,
    messages: [info('MISSING_DATA', text)],
    assumptions: [],
    alternatives: [],
    schedule: null,
    spec: null,
    ...base,
  };
}

/** Diferencia que se acepta entre la cuota calculada y la que dio el banco: $ 1 o el 0,1 %. */
function tolerance(c: Dec): Dec {
  return maxDec(dec(1), c.times('0.001'));
}

/**
 * Recibe lo que sabes, calcula lo que falta (cuota, plazo, capital o tasa implícita),
 * dice qué dato falta, o avisa si los datos no cuadran. Nunca inventa una tasa.
 */
export function solveLoan(input: SolveInput): SolveResult {
  const messages: EngineMessage[] = [];
  const assumptions: string[] = [];
  if (!input.firstDueDate)
    return missingResult(['firstDueDate'], `Falta ${FIELD_ES.firstDueDate}.`);

  const P = decOrNull(input.principal ?? null);
  const C = decOrNull(input.installment ?? null);
  const n = input.periods ?? null;
  const periodMonths = input.periodMonths ?? 1;
  let rate: Rate | null = null;
  if (input.rate && !input.noInterest && input.system !== 'ZERO_INTEREST') {
    rate = normalizeRate(input.rate);
    if (rate.ea.isZero()) rate = null;
  }
  const noInterest =
    input.noInterest === true ||
    input.system === 'ZERO_INTEREST' ||
    (!!input.rate && !rate);
  if (P && P.lte(0))
    throw new EngineError(
      'INVALID_INPUT',
      'El capital debe ser mayor que cero.',
      'principal',
    );
  if (C && C.lte(0))
    throw new EngineError(
      'INVALID_INPUT',
      'La cuota debe ser mayor que cero.',
      'installment',
    );
  if (n !== null && (!Number.isInteger(n) || n < 1 || n > MAX_PERIODS))
    throw new EngineError(
      'INVALID_INPUT',
      `El número de cuotas debe estar entre 1 y ${MAX_PERIODS}.`,
      'periods',
    );

  let rateSource: RateSource = rate
    ? input.rateIsEstimate
      ? 'USER_ESTIMATE'
      : 'CONTRACT'
    : 'NONE';
  if (rateSource === 'USER_ESTIMATE')
    messages.push(
      warning(
        'RATE_ESTIMATE',
        'Usaste una tasa supuesta: los resultados son una simulación, no las condiciones de tu crédito.',
        'rate',
      ),
    );

  const base: Omit<LoanSpec, 'system' | 'principal'> = {
    rate: rate ? input.rate : null,
    periodMonths,
    dayCount: input.dayCount,
    startDate: input.startDate,
    firstDueDate: input.firstDueDate,
    originalPrincipal: input.originalPrincipal,
    charges: input.charges,
    accrued: input.accrued,
  };
  const structure = new ChargeSchedule(
    input.charges ?? [],
    decOrNull(input.originalPrincipal ?? null) ?? P ?? ZERO,
    periodMonths,
  ).regularStructure();
  if (structure.ignored > 0 && C)
    assumptions.push(
      'Para cuadrar la cuota usé solo los cargos incluidos que se cobran en todas las cuotas.',
    );

  const done = (
    solvedFor: SolveResult['solvedFor'],
    spec: LoanSpec,
    status: SolveResult['status'] = 'OK',
    alternatives: SolveResult['alternatives'] = [],
  ): SolveResult => {
    const schedule = buildSchedule(spec);
    return {
      status,
      solvedFor,
      rateSource,
      values: {
        principal: moneyStr(dec(spec.principal)),
        periods: schedule.summary.periods,
        installment: schedule.summary.levelInstallment,
        typicalPayment: schedule.summary.typicalPayment,
        lastPayment: schedule.summary.lastPayment,
        rate: schedule.rate,
        noInterest,
      },
      missing: [],
      messages: [...messages, ...schedule.messages],
      assumptions: [...assumptions, ...schedule.assumptions],
      alternatives,
      schedule,
      spec,
    };
  };

  // Alemán y americano: necesitan capital, tasa (o sin intereses) y plazo. La cuota sale de cada periodo.
  if (input.system === 'GERMAN' || input.system === 'AMERICAN') {
    const missing: SolveField[] = [];
    if (!P) missing.push('principal');
    if (!n) missing.push('periods');
    if (!rate && !noInterest) missing.push('rate');
    if (missing.length)
      return missingResult(
        missing,
        `Para este sistema necesito ${listEs(missing.map((f) => FIELD_ES[f]))}.`,
      );
    if (C)
      assumptions.push(
        'En este sistema la cuota cambia cada mes: no usé el valor de cuota que escribiste.',
      );
    return done('INSTALLMENT', {
      ...base,
      system: input.system,
      principal: P!,
      periods: n,
    });
  }

  // Sin intereses: con dos de tres datos (capital, cuotas, cuota) sale el tercero.
  if (noInterest) {
    const spec = { ...base, rate: null, system: 'ZERO_INTEREST' as const };
    if (P && n && C) {
      const needed = Math.ceil(P.div(C).toNumber() - 1e-9);
      if (needed !== n)
        return {
          ...done(
            'NOTHING',
            { ...spec, principal: P, periods: n },
            'INCONSISTENT',
          ),
          messages: [
            warning(
              'INCONSISTENT',
              `Sin intereses, ${n} cuotas de ${fmtMoney(C)} suman ${fmtMoney(C.times(n))}, no ${fmtMoney(P)}. Revisa el valor, la cuota o el número de cuotas.`,
            ),
          ],
        };
      return done('NOTHING', {
        ...spec,
        principal: P,
        periods: n,
        installment: C,
      });
    }
    if (P && n)
      return done('INSTALLMENT', { ...spec, principal: P, periods: n });
    if (P && C)
      return done('PERIODS', { ...spec, principal: P, installment: C });
    if (C && n)
      return done('PRINCIPAL', {
        ...spec,
        principal: cents(C.times(n)),
        periods: n,
        installment: C,
      });
    const missing: SolveField[] = [];
    if (!P) missing.push('principal');
    if (!n) missing.push('periods');
    if (!C) missing.push('installment');
    return missingResult(
      missing,
      `Sin intereses necesito dos de estos tres datos: el valor, el número de cuotas y la cuota. Falta ${listEs(missing.map((f) => FIELD_ES[f]))}.`,
    );
  }

  // Francés con intereses: con tres de los cuatro datos (capital, tasa, cuotas, cuota) sale el cuarto.
  const spec = { ...base, system: 'FRENCH' as const };
  if (rate) {
    const i = periodicRate(rate, periodMonths);
    const iTotal = i.plus(structure.pctBalanceIncluded);
    if (P && n && C) {
      const calc = cents(annuityPayment(P, iTotal, n)).plus(
        structure.fixedIncluded,
      );
      if (calc.minus(C).abs().lte(tolerance(C)))
        return done('NOTHING', {
          ...spec,
          principal: P,
          periods: n,
          installment: C,
        });
      const alternatives: SolveResult['alternatives'] = [
        {
          label: 'Con tu tasa y tu plazo',
          text: `La cuota sería ${fmtMoney(calc)} (escribiste ${fmtMoney(C)}).`,
        },
      ];
      try {
        const implied = impliedPeriodicRate(
          P,
          C.minus(structure.fixedIncluded),
          n,
        );
        const r = rateFromPeriodic(
          implied.root.minus(structure.pctBalanceIncluded),
          periodMonths,
        );
        alternatives.push({
          label: 'Con tu cuota y tu plazo',
          text: `La tasa sería de unos ${fmtEA(r.ea)} (tasa implícita estimada).`,
        });
      } catch {
        // Sin tasa posible con esa cuota y ese plazo: no se ofrece esa alternativa.
      }
      const result = done(
        'NOTHING',
        { ...spec, principal: P, periods: n },
        'INCONSISTENT',
        alternatives,
      );
      return {
        ...result,
        messages: [
          warning(
            'INCONSISTENT',
            `Los datos no cuadran: con esa tasa y ${n} cuotas, la cuota sería ${fmtMoney(calc)}, no ${fmtMoney(C)}. La tabla de abajo usa la cuota calculada; revisa cuál dato está mal.`,
            'installment',
          ),
          ...result.messages,
        ],
      };
    }
    if (P && n)
      return done('INSTALLMENT', { ...spec, principal: P, periods: n });
    if (P && C)
      return done('PERIODS', { ...spec, principal: P, installment: C });
    if (C && n) {
      const fin = C.minus(structure.fixedIncluded);
      if (fin.lte(0))
        throw new EngineError(
          'INVALID_INPUT',
          'Los cargos incluidos son más que la cuota.',
          'installment',
        );
      const principal = cents(annuityPrincipal(fin, iTotal, n));
      assumptions.push(
        'El capital sale de la cuota, la tasa y el plazo (fórmula del valor presente).',
      );
      return done('PRINCIPAL', {
        ...spec,
        principal,
        periods: n,
        installment: C,
      });
    }
    const missing: SolveField[] = [];
    if (!P) missing.push('principal');
    if (!n) missing.push('periods');
    if (!C) missing.push('installment');
    return missingResult(
      missing,
      `Con la tasa, necesito dos de estos tres datos: el valor, el número de cuotas y la cuota. Falta ${listEs(missing.map((f) => FIELD_ES[f]))}.`,
    );
  }

  // Sin tasa: solo se puede estimar la implícita con capital, cuota y número de cuotas.
  if (P && n && C) {
    const fin = C.minus(structure.fixedIncluded);
    if (fin.lte(0))
      throw new EngineError(
        'INVALID_INPUT',
        'Los cargos incluidos son más que la cuota.',
        'installment',
      );
    const implied = impliedPeriodicRate(P, fin, n);
    const iFin = implied.root.minus(structure.pctBalanceIncluded);
    if (iFin.isNegative())
      throw new EngineError(
        'INCONSISTENT',
        'Con esos seguros incluidos la tasa saldría negativa: revisa la cuota o los seguros.',
        'installment',
      );
    rateSource = 'IMPLIED';
    const r = rateFromPeriodic(iFin, periodMonths);
    messages.push(
      info(
        'IMPLIED_RATE',
        'Tasa implícita estimada a partir de los datos ingresados.',
        'rate',
      ),
    );
    if (structure.fixedIncluded.gt(0) || structure.pctBalanceIncluded.gt(0))
      assumptions.push(
        'Antes de estimar la tasa descontamos de la cuota los seguros y cargos incluidos.',
      );
    if (input.accrued?.interest || input.startDate)
      assumptions.push(
        'La tasa implícita supone periodos iguales; la primera cuota con días de más no cambia la estimación.',
      );
    const rateSpec: RateSpec = {
      percent: periodMonths === 1 ? r.em.times(100) : r.ea.times(100),
      kind: periodMonths === 1 ? 'EM' : 'EA',
    };
    return done('RATE', {
      ...spec,
      rate: rateSpec,
      principal: P,
      periods: n,
      installment: C,
    });
  }
  const missing: SolveField[] = ['rate'];
  if (!P) missing.push('principal');
  if (!n) missing.push('periods');
  if (!C) missing.push('installment');
  return missingResult(
    missing,
    missing.length === 1
      ? 'Falta la tasa de interés.'
      : `Sin la tasa, puedo estimarla si me das el valor, la cuota y el número de cuotas. Falta ${listEs(missing.filter((f) => f !== 'rate').map((f) => FIELD_ES[f]))}.`,
  );
}
