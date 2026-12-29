import { BadRequestException } from '@nestjs/common';
import type { ChargeDto, LoanTermsDto } from './dto/credit-finance.dto';
import {
  addMonthsKey,
  buildSchedule,
  checkDeclaredDebt,
  dec,
  decOrNull,
  EngineError,
  inCurrency,
  info,
  isZeroRate,
  longDateEs,
  moneyStr,
  normalizeRate,
  periodicRate,
  rateStr,
  solveLoan,
  sumDec,
  warning,
  ZERO,
  type AmortizationSystem,
  type ChargeCalc,
  type ChargeFrequency,
  type ChargeSpec,
  type ChargeType,
  type DateKey,
  type DayCount,
  type EngineMessage,
  type LoanSpec,
  type RateKind,
  type RateSource,
  type RateSpec,
  type RateTiming,
  type ScheduleResult,
  type ScheduleRow,
  type SolveResult,
} from './engine';

/**
 * Puente entre lo que escribe la persona, el motor y lo que se guarda. Todo aquí es puro (sin base de datos):
 * así se prueba con números y se usa igual al crear, al completar la información y al simular.
 */

/** Unas condiciones tal como se guardan (y con las que se vuelve a armar la misma tabla). Dinero en texto. */
export interface TermsData {
  system: AmortizationSystem;
  periodMonths: number;
  dayCount: DayCount;
  hasInterest: boolean;
  rateType: 'FIXED' | 'VARIABLE';
  /** La tasa en porcentaje (máximo 6 decimales) y su forma. null = sin tasa. */
  rateInput: string | null;
  rateKind: RateKind | null;
  compoundingPerYear: number | null;
  rateTiming: RateTiming | null;
  /** Normalizadas (fracciones), para mostrar. */
  eaRate: string | null;
  periodicRate: string | null;
  rateSource: RateSource;
  startDate: DateKey | null;
  principal: string;
  accruedInterest: string;
  lateInterest: string;
  otherAccrued: string;
  declaredDebt: string | null;
  periods: number | null;
  installment: string | null;
  firstDueDate: DateKey;
  customPlan: {
    payments: { dueDate: DateKey; amount: string }[];
    default: string | null;
  } | null;
  manualRows:
    | {
        dueDate: DateKey;
        amount: string;
        principal?: string | null;
        interest?: string | null;
        insurance?: string | null;
        fees?: string | null;
      }[]
    | null;
  note: string | null;
  /** Lo que sigue solo lo tienen las condiciones corregidas con el extracto del banco (en las demás, null). */
  dueDay: number | null;
  principalPart: string | null;
  firstInstallment: string | null;
  /** El capital de los cargos que son % del capital original, si el crédito no dice cuánto te prestaron. */
  referencePrincipal: string | null;
  accruedSince: DateKey | null;
  /** La fecha del extracto. */
  balanceDate: DateKey | null;
  arrears: ArrearsData[] | null;
}

/** Una cuota de antes que seguía sin pagar al corregir, con lo que le faltaba. */
export interface ArrearsData {
  dueDate: DateKey;
  principal: string;
  interest: string;
  insurance: string;
  fees: string;
  late: string;
}

/** Lo que solo tienen las condiciones corregidas con un extracto, vacío. */
const NOT_CORRECTED = {
  dueDay: null,
  principalPart: null,
  firstInstallment: null,
  referencePrincipal: null,
  accruedSince: null,
  balanceDate: null,
  arrears: null,
} as const;

/** Un seguro o cargo tal como se guarda. */
export interface ChargeData {
  name: string;
  type: ChargeType;
  calc: ChargeCalc;
  value: string;
  frequency: ChargeFrequency;
  startDate: DateKey | null;
  endDate: DateKey | null;
  included: boolean;
  accrued: string | null;
}

/** Una cuota lista para guardar. */
export interface InstallmentDraft {
  seq: number;
  dueDate: DateKey;
  amount: string;
  principalPart: string;
  interestPart: string;
  insurancePart: string;
  feesPart: string;
  lateInterestPart: string;
  openingBalance: string;
  closingBalance: string;
}

const money = (v: number | null | undefined): string | null =>
  v === null || v === undefined ? null : moneyStr(v);

/** Convierte un error del motor en un 400 con su código y el campo, para que la pantalla lo marque. */
export function engineErrorToHttp(e: unknown): never {
  if (e instanceof EngineError)
    throw new BadRequestException({
      statusCode: 400,
      error: 'Bad Request',
      message: e.message,
      code: e.code,
      field: e.field ?? null,
    });
  throw e;
}

/**
 * Ejecuta algo del motor y devuelve sus errores como 400. Con la moneda del crédito, los avisos y las tolerancias de
 * redondeo van en ella (sin decirla, en pesos).
 */
export function runEngine<T>(fn: () => T, currency?: string | null): T {
  try {
    return inCurrency(currency, fn);
  } catch (e) {
    return engineErrorToHttp(e);
  }
}

export function chargesFromDto(charges: ChargeDto[] | undefined): ChargeData[] {
  return (charges ?? []).map((c) => ({
    name: c.name.trim(),
    type: c.type,
    calc: c.calc,
    value: dec(c.value).toFixed(),
    frequency: c.frequency,
    startDate: c.startDate ?? null,
    endDate: c.endDate ?? null,
    included: c.included,
    accrued: money(c.accrued),
  }));
}

export function chargesToSpec(charges: ChargeData[]): ChargeSpec[] {
  return charges.map((c) => ({
    name: c.name,
    type: c.type,
    calc: c.calc,
    value: c.value,
    frequency: c.frequency,
    startDate: c.startDate,
    endDate: c.endDate,
    included: c.included,
    accrued: c.accrued,
  }));
}

function rateSpecFromDto(dto: LoanTermsDto): RateSpec | null {
  if (!dto.rate || dto.noInterest) return null;
  return {
    percent: dto.rate.percent,
    kind: dto.rate.kind,
    compoundingPerYear: dto.rate.compoundingPerYear ?? null,
    timing: dto.rate.timing ?? null,
  };
}

const SOLVABLE: readonly AmortizationSystem[] = [
  'FRENCH',
  'GERMAN',
  'AMERICAN',
  'ZERO_INTEREST',
];

/**
 * Lo que la persona sabe → la tabla. Francés, alemán, americano y sin intereses pasan por `solveLoan` (calcula lo
 * que falte); cuotas personalizadas y cronograma manual se arman directo. Los errores del motor salen como 400.
 */
export function solveTerms(
  dto: LoanTermsDto,
  originalPrincipal?: number | null,
): SolveResult {
  return runEngine(() => {
    const charges = chargesToSpec(chargesFromDto(dto.charges));
    const accrued = {
      interest: dto.accrued?.interest ?? null,
      late: dto.accrued?.late ?? null,
      other: dto.accrued?.other ?? null,
    };
    const original = dto.originalPrincipal ?? originalPrincipal ?? null;
    if (SOLVABLE.includes(dto.system))
      return solveLoan({
        system: dto.system as
          'FRENCH' | 'GERMAN' | 'AMERICAN' | 'ZERO_INTEREST',
        principal: dto.principal ?? null,
        rate: rateSpecFromDto(dto),
        noInterest: dto.noInterest,
        rateIsEstimate: dto.rateIsEstimate,
        periods: dto.periods ?? null,
        installment: dto.installment ?? null,
        periodMonths: dto.periodMonths,
        dayCount: dto.dayCount,
        startDate: dto.startDate ?? null,
        firstDueDate: dto.firstDueDate ?? null,
        originalPrincipal: original,
        charges,
        accrued,
      });
    return buildDirect(dto, charges, accrued, original);
  }, dto.currency);
}

function missing(fields: SolveResult['missing'], text: string): SolveResult {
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
    missing: fields,
    messages: [info('MISSING_DATA', text)],
    assumptions: [],
    alternatives: [],
    schedule: null,
    spec: null,
  };
}

/** Cuotas personalizadas o el cronograma del banco: no hay nada que despejar, se arma la tabla tal cual. */
function buildDirect(
  dto: LoanTermsDto,
  charges: ChargeSpec[],
  accrued: LoanSpec['accrued'],
  original: number | null,
): SolveResult {
  const manual = dto.system === 'MANUAL';
  const firstDue =
    dto.firstDueDate ??
    (manual
      ? [...(dto.manualRows ?? [])].sort((a, b) =>
          a.dueDate.localeCompare(b.dueDate),
        )[0]?.dueDate
      : undefined);
  if (!firstDue)
    return missing(['firstDueDate'], 'Falta la fecha de la primera cuota.');
  if (!dto.principal)
    return missing(['principal'], 'Falta el valor de la deuda (capital).');
  const rate = rateSpecFromDto(dto);
  if (!manual && !rate && !dto.noInterest)
    return missing(
      ['rate'],
      'Falta la tasa de interés (o marca «Sin intereses»).',
    );
  const spec: LoanSpec = {
    system: dto.system,
    principal: dto.principal,
    rate,
    periodMonths: dto.periodMonths,
    dayCount: dto.dayCount,
    startDate: dto.startDate ?? null,
    firstDueDate: firstDue,
    originalPrincipal: original,
    charges,
    accrued,
    customPayments: manual ? undefined : dto.customPayments,
    customDefault: manual ? undefined : (dto.customDefault ?? null),
    manualRows: manual ? dto.manualRows : undefined,
  };
  const schedule = buildSchedule(spec);
  const messages: EngineMessage[] = [];
  let rateSource: RateSource = 'NONE';
  if (rate && !isZeroRate(normalizeRate(rate))) {
    rateSource = dto.rateIsEstimate ? 'USER_ESTIMATE' : 'CONTRACT';
    if (dto.rateIsEstimate)
      messages.push(
        warning(
          'RATE_ESTIMATE',
          'Usaste una tasa supuesta: los resultados son una simulación, no las condiciones de tu crédito.',
          'rate',
        ),
      );
  } else if (manual && schedule.rate) rateSource = 'IMPLIED';
  return {
    status: 'OK',
    solvedFor: 'NOTHING',
    rateSource,
    values: {
      principal: moneyStr(dto.principal),
      periods: schedule.summary.periods,
      installment: schedule.summary.levelInstallment,
      typicalPayment: schedule.summary.typicalPayment,
      lastPayment: schedule.summary.lastPayment,
      rate: schedule.rate,
      noInterest: !rate && !schedule.rate,
    },
    missing: [],
    messages: [...messages, ...schedule.messages],
    assumptions: schedule.assumptions,
    alternatives: [],
    schedule,
    spec,
  };
}

/**
 * Lo que se guarda de un resultado ya resuelto. Una tasa implícita se guarda con 6 decimales (en porcentaje), y
 * la tabla que se guarda se vuelve a armar con esos datos: así lo guardado y lo que se recalcule después coinciden.
 */
export function termsDataFrom(
  result: SolveResult,
  dto: LoanTermsDto,
): TermsData {
  const spec = result.spec;
  if (result.status !== 'OK' || !spec)
    throw new BadRequestException(
      result.messages.map((m) => m.text).join(' ') ||
        'Faltan datos para calcular el crédito.',
    );
  const rate = spec.rate ?? null;
  const percent = rate ? dec(rate.percent).toDecimalPlaces(6) : null;
  const rounded: RateSpec | null =
    rate && percent && percent.gt(0)
      ? {
          percent,
          kind: rate.kind,
          compoundingPerYear: rate.compoundingPerYear ?? null,
          timing: rate.timing ?? null,
        }
      : null;
  const periodMonths = spec.periodMonths ?? 1;
  const normalized = rounded ? normalizeRate(rounded) : null;
  // Cronograma del banco sin tasa: la implícita sale de las filas (se recalcula igual cada vez).
  const shownEa =
    normalized?.ea ??
    (result.schedule?.rate ? dec(result.schedule.rate.ea) : null);
  const shownPeriodic = normalized
    ? periodicRate(normalized, periodMonths)
    : shownEa
      ? dec(1).plus(shownEa).pow(dec(periodMonths).div(12)).minus(1)
      : null;
  const customPayments = spec.customPayments ?? [];
  return {
    system: spec.system,
    periodMonths,
    dayCount: spec.dayCount ?? 'MONTHLY_UNIFORM',
    hasInterest: !!shownEa && shownEa.gt(0),
    rateType: dto.rateType ?? 'FIXED',
    rateInput: rounded ? dec(rounded.percent).toFixed() : null,
    rateKind: rounded ? rounded.kind : null,
    compoundingPerYear:
      rounded?.kind === 'NOMINAL' ? (rounded.compoundingPerYear ?? 12) : null,
    rateTiming: rounded ? (rounded.timing ?? 'VENCIDA') : null,
    eaRate: shownEa ? rateStr(shownEa) : null,
    periodicRate: shownPeriodic ? rateStr(shownPeriodic) : null,
    rateSource: result.rateSource,
    startDate: spec.startDate ?? null,
    principal: moneyStr(spec.principal),
    accruedInterest: moneyStr(spec.accrued?.interest ?? 0),
    lateInterest: moneyStr(spec.accrued?.late ?? 0),
    otherAccrued: moneyStr(spec.accrued?.other ?? 0),
    declaredDebt: money(dto.declaredDebt),
    periods: spec.periods ?? null,
    installment:
      spec.installment === null || spec.installment === undefined
        ? null
        : moneyStr(spec.installment),
    firstDueDate: spec.firstDueDate,
    customPlan:
      spec.system === 'CUSTOM'
        ? {
            payments: customPayments.map((p) => ({
              dueDate: p.dueDate,
              amount: moneyStr(p.amount),
            })),
            default:
              spec.customDefault === null || spec.customDefault === undefined
                ? null
                : moneyStr(spec.customDefault),
          }
        : null,
    manualRows:
      spec.system === 'MANUAL'
        ? (spec.manualRows ?? []).map((r) => ({
            dueDate: r.dueDate,
            amount: moneyStr(r.amount),
            principal:
              r.principal === undefined || r.principal === null
                ? null
                : moneyStr(r.principal),
            interest:
              r.interest === undefined || r.interest === null
                ? null
                : moneyStr(r.interest),
            insurance:
              r.insurance === undefined || r.insurance === null
                ? null
                : moneyStr(r.insurance),
            fees:
              r.fees === undefined || r.fees === null ? null : moneyStr(r.fees),
          }))
        : null,
    note: dto.note?.trim() || null,
    ...NOT_CORRECTED,
  };
}

/**
 * Las condiciones guardadas → lo que necesita el motor para volver a armar la tabla. `originalPrincipal`: lo que te
 * prestaron, si el crédito lo dice.
 */
export function termsToSpec(
  t: TermsData,
  charges: ChargeData[],
  originalPrincipal: string | null,
  currency?: string | null,
): LoanSpec {
  return {
    ...(currency ? { currency } : {}),
    system: t.system,
    principal: t.principal,
    rate:
      t.rateInput !== null && t.rateKind
        ? {
            percent: t.rateInput,
            kind: t.rateKind,
            compoundingPerYear: t.compoundingPerYear,
            timing: t.rateTiming,
          }
        : null,
    periodMonths: t.periodMonths,
    dayCount: t.dayCount,
    startDate: t.startDate,
    firstDueDate: t.firstDueDate,
    dueDay: t.dueDay,
    periods: t.periods,
    installment: t.installment,
    principalPart: t.principalPart,
    firstInstallment: t.firstInstallment,
    arrears: t.arrears,
    originalPrincipal: originalPrincipal ?? t.referencePrincipal,
    charges: chargesToSpec(charges),
    accrued: {
      interest: t.accruedInterest,
      since: t.accruedSince,
      late: t.lateInterest,
      other: t.otherAccrued,
    },
    customPayments: t.customPlan?.payments,
    customDefault: t.customPlan?.default ?? null,
    manualRows: t.manualRows ?? undefined,
  };
}

/** Las filas de cuotas de la tabla, desde `fromKey` (las de antes ya pasaron) y sin las de $ 0. */
export function installmentDrafts(
  schedule: ScheduleResult,
  fromKey: DateKey,
): InstallmentDraft[] {
  return schedule.rows
    .filter(
      (r): r is ScheduleRow & { seq: number } =>
        r.kind === 'INSTALLMENT' &&
        r.seq !== null &&
        r.date >= fromKey &&
        dec(r.payment).gt(0),
    )
    .map((r) => ({
      seq: r.seq,
      dueDate: r.date,
      amount: r.payment,
      principalPart: r.principal,
      interestPart: r.interest,
      insurancePart: r.insurance,
      feesPart: r.fees,
      lateInterestPart: r.lateInterest,
      openingBalance: r.openingBalance,
      closingBalance: r.closingBalance,
    }));
}

/** Las cuotas de la tabla anteriores a hoy: no se anotan (no se inventa historia); se toman como ya pagadas. */
export function pastRowsNotice(
  schedule: ScheduleResult,
  todayKey: DateKey,
): { count: number; message: EngineMessage | null } {
  const past = schedule.rows.filter(
    (r) => r.kind === 'INSTALLMENT' && r.date < todayKey,
  );
  if (!past.length) return { count: 0, message: null };
  const last = past[past.length - 1];
  return {
    count: past.length,
    message: warning(
      'DERIVED_VALUE',
      `${past.length === 1 ? 'La cuota anterior a hoy se toma como ya pagada' : `Las ${past.length} cuotas anteriores a hoy se toman como ya pagadas`} según la tabla (hasta el ${longDateEs(last.date)}): no se anotan como pagos ni cambian el saldo de tus cuentas. Si debes alguna, mejor escribe el saldo de hoy y la fecha de la próxima cuota.`,
      'firstDueDate',
    ),
  };
}

/** El día en que empiezan a regir unas condiciones: el inicio que se dio o un periodo antes de la primera cuota. */
export function effectiveFrom(t: TermsData): DateKey {
  return t.startDate ?? addMonthsKey(t.firstDueDate, -t.periodMonths, t.dueDay);
}

/** Totales de unas cuotas guardadas o por guardar (dinero en texto). */
export function draftTotals(drafts: InstallmentDraft[]) {
  const sum = (pick: (d: InstallmentDraft) => string) =>
    moneyStr(sumDec(drafts.map((d) => dec(pick(d)))));
  return {
    count: drafts.length,
    total: sum((d) => d.amount),
    interest: sum((d) => d.interestPart),
    charges: moneyStr(
      sumDec(drafts.map((d) => dec(d.insurancePart).plus(d.feesPart))),
    ),
    endDate: drafts.length ? drafts[drafts.length - 1].dueDate : null,
  };
}

/** La cuota «típica» para mostrar en la lista: la segunda guardada (la primera puede traer días de más). */
export function typicalAmount(
  drafts: InstallmentDraft[],
  schedule: ScheduleResult,
): string {
  if (drafts.length >= 2) return drafts[1].amount;
  if (drafts.length === 1) return drafts[0].amount;
  return schedule.summary.typicalPayment;
}

/** Revisa la deuda que dice el banco contra capital + causados (solo informa: nunca bloquea). */
export function debtCheck(t: TermsData, charges: ChargeData[]) {
  return checkDeclaredDebt({
    principal: t.principal,
    accruedInterest: t.accruedInterest,
    lateInterest: t.lateInterest,
    otherAccrued: t.otherAccrued,
    chargesAccrued: sumDec(charges.map((c) => decOrNull(c.accrued) ?? ZERO)),
    declaredDebt: t.declaredDebt,
  });
}
