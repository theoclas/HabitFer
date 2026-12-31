import {
  addDaysKey,
  addMonthsKey,
  isDateKey,
  longDateEs,
  type DateKey,
} from './dates';
import {
  cents,
  dec,
  decOrNull,
  maxDec,
  minDec,
  moneyStr,
  ZERO,
  type Dec,
  type DecLike,
} from './decimal';
import { annuityPayment } from './annuity';
import {
  DEFAULT_CARD_EXTRA_EFFECT,
  scaledInstallment,
  type CardExtraEffect,
} from './card-extra';
import { EngineError, info, warning, type EngineMessage } from './errors';
import { fmtEM, fmtMoney, inCurrency } from './format';
import { dayInMonth } from './recurrence';
import { MAX_PERIODS } from './types';

/**
 * Planes de pago: cómo quedaría una deuda (un crédito o una tarjeta) si se paga como dice el plan. Solo proyecta:
 * nunca mueve plata. Mes a mes: intereses sobre lo que se debe, los cargos, lo que pide el contrato (la cuota o el
 * mínimo) y lo que el plan presupuesta. Se paga lo mayor de los dos; lo que se pague de más baja la deuda.
 *
 * Un abono es plata aparte: en un mes sin pago mensual del plan, en un crédito (o en una deuda con pago planeado) se
 * suma a la cuota o a ese pago. En una tarjeta sin pago planeado, el abono es el pago de ese mes (si es menos que el
 * mínimo, se paga el mínimo).
 *
 * Mientras se paga justo lo del contrato, se usan los intereses y cargos de cada cuota guardada (así, sin plan, la
 * proyección es la tabla del crédito). Desde el primer pago de más, los intereses salen del saldo: saldo × tasa.
 *
 * Los intereses se cuentan en la fecha límite de cada mes. La plata puede salir antes, el día que escojas (`cash`): eso
 * decide en qué día y en qué quincena se ve el pago, no lo que cuesta la deuda.
 *
 * Con varias deudas, una regla «al terminar X, pasar $300.000 a Y» se activa en el primer pago de Y después del día
 * en que la proyección termina X.
 */

export const PLAN_STEP_KINDS = [
  'RECURRING',
  'ONE_TIME',
  'PAYOFF',
  'ROLLOVER',
] as const;
export type PlanStepKind = (typeof PLAN_STEP_KINDS)[number];

export interface PlanStepSpec {
  kind: PlanStepKind;
  /**
   * El valor. En PAYOFF no se usa (lo que falte); en ROLLOVER, null = lo que pagaba la otra deuda; en RECURRING con su día,
   * null = la cuota de siempre: el paso solo dice qué día la pagas.
   */
  amount?: DecLike | null;
  /** Desde (RECURRING y ROLLOVER) o la fecha (ONE_TIME y PAYOFF). */
  startDate?: DateKey | null;
  /** Hasta (RECURRING), incluida. */
  endDate?: DateKey | null;
  /** O cuántas veces (RECURRING): un pago por mes desde `startDate`. */
  repetitions?: number | null;
  /** El día del mes en que lo pagas (RECURRING). Sin él, el día límite de la deuda. */
  dayOfMonth?: number | null;
  /** ROLLOVER: la otra deuda (su `key`). */
  afterDebt?: string | null;
  label?: string | null;
}

/** Lo que el contrato pide en una fecha (una cuota pendiente o un extracto). */
export interface DebtDue {
  date: DateKey;
  amount: DecLike;
  /** Intereses de esa cuota según su tabla. */
  interest?: DecLike | null;
  /** Seguros y cargos de esa cuota. */
  charges?: DecLike | null;
  /**
   * Lo que ya pagaste de esta cuota (`amount` es lo que falta): cuenta dentro de lo que presupuestas para esa fecha,
   * para no planear dos veces el mismo pago.
   */
  paid?: DecLike | null;
  /** Una tarjeta a cuotas: el capital de esta fecha, para bajar las cuotas que siguen si se paga de más. */
  installments?: DueInstallments | null;
}

/** Lo diferido en una tarjeta, en una fecha límite (todas sus compras juntas). */
export interface DueInstallments {
  /** Capital que falta antes y después de esta fecha, con lo que ya abonaste de más. */
  opening: DecLike;
  closing: DecLike;
  principal: DecLike;
  interest: DecLike;
  /** De `interest`, lo de las compras a cuota fija. */
  levelInterest: DecLike;
  /** Lo que pidió el banco en el extracto, sin descontar lo pagado (sin extracto, null). */
  asked: DecLike | null;
}

/** Lo que ya le abonaste al próximo pago de una tarjeta: cuenta dentro de lo que planeas para esa fecha. */
export interface AlreadyPaid {
  /** Lo pagado después del corte. */
  amount: DecLike;
  /** Lo pagado entre la fecha límite anterior y el corte: solo cuenta si planeas pagar un día propio. */
  early?: DecLike | null;
  /** Desde cuándo se cuenta `amount` (el corte, sin incluirlo). */
  since: DateKey;
}

export interface DebtSpec {
  /** «credit:<id>» o «card:<id>». */
  key: string;
  name: string;
  /** La moneda de la deuda: todos sus valores van en ella (por defecto, pesos). */
  currency?: string | null;
  /**
   * Pesos por cada unidad de su moneda (1 en pesos; null = falta la tasa). Solo se usa para pasar lo de una deuda que
   * termina a otra en otra moneda.
   */
  toBase?: DecLike | null;
  /** Lo que se debe hoy: el capital (crédito) o el saldo (tarjeta), en la moneda de la deuda. */
  balance: DecLike;
  /** Tasa mensual en fracción. null = no se sabe (se proyecta sin intereses y se avisa). */
  monthlyRate: DecLike | null;
  /** La deuda no lleva tasa a propósito (un crédito sin información financiera): no se avisa que falta. */
  noRateInfo?: boolean;
  /** La tasa la supuso la persona (simulación estimada). */
  rateEstimated?: boolean;
  /** Cargo fijo de cada pago cuando ya no hay cuotas del contrato (la cuota de manejo). */
  monthlyFee?: DecLike | null;
  /** Lo que pide el contrato en cada fecha, en orden. */
  dues: DebtDue[];
  /** Las cuotas del contrato terminan la deuda (un crédito): la última cierra lo que falte. */
  duesCloseDebt?: boolean;
  /** Primera fecha de pago (la próxima cuota o la próxima fecha límite). */
  firstPaymentDate: DateKey;
  /** El día de pago de cada mes, después de las fechas del contrato. */
  paymentDay: number;
  /** Sin plan: lo que se paga cada mes (el pago mensual deseado). Si no hay, lo que pide el contrato. */
  defaultPayment?: DecLike | null;
  /** Una deuda de un solo pago (un préstamo de un amigo, una compra a una cuota): al terminarla no se libera nada al mes. */
  singlePayment?: boolean;
  /** Una tarjeta: si se paga completa en el próximo pago, tampoco se libera nada al mes (era un solo pago). */
  revolving?: boolean;
  /** La cuota de siempre del contrato (cuota fija): lo que se libera al terminar aunque la última cuota sea menor. */
  usualPayment?: DecLike | null;
  steps: PlanStepSpec[];
  /** Una tarjeta: lo que ya le abonaste a su próximo pago (el saldo ya lo descontó). */
  alreadyPaid?: AlreadyPaid | null;
  /** Una tarjeta a cuotas: qué hace el banco con lo que pagas de más. */
  extraEffect?: CardExtraEffect | null;
  /** Hoy: los abonos y las liquidaciones con fecha anterior ya pasaron y no se cuentan. */
  today?: DateKey | null;
  /**
   * Solo en simulaciones: desde el primer pago en o después de `from`, la deuda cambia de tasa. Con `termMonths` la
   * cuota se vuelve a calcular (anualidad sobre lo que se debe ese día) y el último pago de ese plazo la cierra:
   * refinanciar. Sin plazo, un crédito recalcula la cuota con las que le quedan y una tarjeta solo cambia de tasa.
   */
  repricing?: Repricing | null;
}

export interface Repricing {
  from: DateKey;
  /** La tasa mensual nueva, en fracción. */
  monthlyRate: DecLike;
  termMonths?: number | null;
}

/** Una parte de un pago: el día en que sale y cuánto de ella es un abono único. */
export interface CashPart {
  date: DateKey;
  amount: string;
  oneTime: string;
}

export interface ProjectionRow {
  date: DateKey;
  opening: string;
  interest: string;
  charges: string;
  /** Lo que pide el contrato ese mes. */
  required: string;
  /** Lo que presupuesta el plan ese mes. */
  planned: string;
  /** Lo que se paga (lo mayor de los dos, sin pasarse de lo que se debe). */
  payment: string;
  principal: string;
  closing: string;
  /** Lo presupuestado que no hizo falta (el último mes). */
  leftover: string;
  /** Lo de los abonos únicos del plan que entra en este pago (prima, cesantías…): no es un pago de cada mes. */
  oneTime: string;
  /** Cuándo sale la plata, si no es toda en `date` (la fecha límite). Suma `payment`. */
  cash?: CashPart[];
  /** Lo que ya habías pagado de este pago. */
  paidBefore?: string;
  /** «Abono de la prima», «Liquidar», «Llega lo de X»… */
  notes: string[];
}

/**
 * De dónde sale lo que se libera al terminar una deuda: la cuota del contrato, lo que presupuestaste (pago planeado o
 * plan), o nada al mes porque era un pago único.
 */
export type FreedKind = 'CONTRACT' | 'BUDGET' | 'ONE_TIME';

export interface DebtProjection {
  key: string;
  name: string;
  rows: ProjectionRow[];
  /** El día del último pago, o null si no termina en el horizonte. */
  payoffDate: DateKey | null;
  lastPayment: string | null;
  totalInterest: string;
  totalCharges: string;
  totalPaid: string;
  leftoverTotal: string;
  /**
   * Lo que queda libre cada mes después de terminar: lo de siempre (no la última cuota parcial), 0 si era un pago
   * único. `redirectedTo`: otra deuda que se lo lleva con un paso «al terminar…» (entonces no queda libre).
   */
  freed: {
    from: DateKey;
    monthly: string;
    kind: FreedKind;
    redirectedTo: string | null;
    /** De `monthly`, cuánto se lleva la otra deuda (solo si se lo lleva), en la moneda de esta. */
    redirectedMonthly?: string;
  } | null;
  rateUnknown: boolean;
  rateEstimated: boolean;
  hasPlan: boolean;
  messages: EngineMessage[];
  assumptions: string[];
}

export interface PlansProjection {
  debts: DebtProjection[];
  /** El día en que termina la última deuda (solo si todas terminan). */
  debtFreeDate: DateKey | null;
  /** Las deudas en el orden en que terminan. */
  timeline: {
    key: string;
    name: string;
    payoffDate: DateKey;
    freedMonthly: string;
  }[];
}

const HALF_CENT = dec('0.005');
/** Más que lo que acepta un crédito (1.000 % E.A. ≈ 22,1 % M.V.): una deuda guardada siempre se puede proyectar. */
const MAX_MONTHLY = dec('0.25');

interface Rollover {
  after: DateKey;
  amount: Dec;
  fromName: string;
}

/** Un paso que solo dice qué día se paga la cuota de siempre (sin valor propio). */
const onlyDay = (s: PlanStepSpec) =>
  s.kind === 'RECURRING' && !!s.dayOfMonth && (s.amount ?? null) === null;

function checkStep(s: PlanStepSpec, i: number) {
  const field = `steps.${i}`;
  if (!PLAN_STEP_KINDS.includes(s.kind))
    throw new EngineError(
      'INVALID_INPUT',
      'Un paso del plan no es válido.',
      field,
    );
  for (const [v, f] of [
    [s.startDate, 'startDate'],
    [s.endDate, 'endDate'],
  ] as const)
    if (v && !isDateKey(v))
      throw new EngineError(
        'INVALID_DATE',
        'Una fecha del plan no es válida.',
        `${field}.${f}`,
      );
  if (s.kind !== 'ROLLOVER' && !s.startDate)
    throw new EngineError(
      'MISSING_DATA',
      'Falta la fecha de un paso del plan.',
      `${field}.startDate`,
    );
  const a = decOrNull(s.amount ?? null);
  if (
    (s.kind === 'RECURRING' || s.kind === 'ONE_TIME') &&
    (a === null ? !onlyDay(s) : a.lte(0))
  )
    throw new EngineError(
      'INVALID_INPUT',
      'El valor de cada paso debe ser mayor que cero.',
      `${field}.amount`,
    );
  if (s.kind === 'ROLLOVER') {
    if (!s.afterDebt)
      throw new EngineError(
        'MISSING_DATA',
        'Falta de cuál deuda llega la plata.',
        `${field}.afterDebt`,
      );
    if (a !== null && a.lte(0))
      throw new EngineError(
        'INVALID_INPUT',
        'El valor de cada paso debe ser mayor que cero.',
        `${field}.amount`,
      );
  }
  if (s.endDate && s.startDate && s.endDate < s.startDate)
    throw new EngineError(
      'DATE_ORDER',
      'En un paso del plan, «hasta» es antes de «desde».',
      `${field}.endDate`,
    );
  if (
    s.repetitions !== null &&
    s.repetitions !== undefined &&
    (!Number.isInteger(s.repetitions) ||
      s.repetitions < 1 ||
      s.repetitions > MAX_PERIODS)
  )
    throw new EngineError(
      'INVALID_INPUT',
      'Las veces van de 1 a 600.',
      `${field}.repetitions`,
    );
  if (
    s.dayOfMonth !== null &&
    s.dayOfMonth !== undefined &&
    (!Number.isInteger(s.dayOfMonth) || s.dayOfMonth < 1 || s.dayOfMonth > 31)
  )
    throw new EngineError(
      'INVALID_INPUT',
      'El día en que pagas va de 1 a 31.',
      `${field}.dayOfMonth`,
    );
}

function checkDebt(d: DebtSpec) {
  if (dec(d.balance).lt(0))
    throw new EngineError(
      'INVALID_INPUT',
      'Lo que se debe no puede ser negativo.',
      'balance',
    );
  if (!isDateKey(d.firstPaymentDate))
    throw new EngineError(
      'INVALID_DATE',
      'La primera fecha de pago no es válida.',
      'firstPaymentDate',
    );
  if (!Number.isInteger(d.paymentDay) || d.paymentDay < 1 || d.paymentDay > 31)
    throw new EngineError(
      'INVALID_INPUT',
      'El día de pago va de 1 a 31.',
      'paymentDay',
    );
  const r = decOrNull(d.monthlyRate);
  if (r !== null && (r.lt(0) || r.gt(MAX_MONTHLY)))
    throw new EngineError(
      'RATE_OUT_OF_RANGE',
      'La tasa mensual debe estar entre 0 % y 25 %.',
      'monthlyRate',
    );
  d.steps.forEach(checkStep);
  const rp = d.repricing;
  if (rp) {
    if (!isDateKey(rp.from))
      throw new EngineError(
        'INVALID_DATE',
        'La fecha del cambio de tasa no es válida.',
        'repricing.from',
      );
    const nr = decOrNull(rp.monthlyRate);
    if (nr === null || nr.lt(0) || nr.gt(MAX_MONTHLY))
      throw new EngineError(
        'RATE_OUT_OF_RANGE',
        'La tasa nueva debe estar entre 0 % y 25 % mensual.',
        'repricing.monthlyRate',
      );
    const t = rp.termMonths;
    if (
      t !== null &&
      t !== undefined &&
      (!Number.isInteger(t) || t < 1 || t > MAX_PERIODS)
    )
      throw new EngineError(
        'INVALID_INPUT',
        'El plazo nuevo va de 1 a 600 meses.',
        'repricing.termMonths',
      );
  }
}

/** Un pago por mes: `repetitions` veces desde `startDate` es lo mismo que «hasta un día antes de N meses después». */
export function stepEnd(s: PlanStepSpec): DateKey | null {
  const byCount =
    s.repetitions && s.startDate
      ? addDaysKey(addMonthsKey(s.startDate, s.repetitions), -1)
      : null;
  if (byCount && s.endDate) return byCount < s.endDate ? byCount : s.endDate;
  return byCount ?? s.endDate ?? null;
}

/** La fecha de pago número k: primero las del contrato; después, mes a mes con el día de pago. */
function paymentDate(d: DebtSpec, dues: DebtDue[], k: number): DateKey {
  if (k < dues.length) return dues[k].date;
  if (!dues.length && k === 0) return d.firstPaymentDate;
  const anchor = dues.length ? dues[dues.length - 1].date : d.firstPaymentDate;
  const offset = dues.length ? k - dues.length + 1 : k;
  const shifted = addMonthsKey(anchor, offset);
  return dayInMonth(
    Number(shifted.slice(0, 4)),
    Number(shifted.slice(5, 7)),
    d.paymentDay,
  );
}

/** El último día `day` del mes que cae en la fecha límite o antes: cuándo se hace el pago de ese mes. */
export function payDayFor(due: DateKey, day: number): DateKey {
  const year = Number(due.slice(0, 4));
  const month = Number(due.slice(5, 7));
  const same = dayInMonth(year, month, day);
  if (same <= due) return same;
  return month === 1
    ? dayInMonth(year - 1, 12, day)
    : dayInMonth(year, month - 1, day);
}

interface DatedPayment {
  date: DateKey;
  amount: Dec;
  once: boolean;
}

/**
 * En qué días sale un pago: primero lo que tiene su propio día (sin lo que ya pagaste) y el resto en la fecha límite. Un
 * día que ya pasó se cuenta hoy: todavía falta pagarlo. undefined = todo en la fecha límite.
 */
function cashParts(o: {
  due: DateKey;
  today: DateKey | null;
  payment: Dec;
  oneTime: Dec;
  dated: DatedPayment[];
  used: Dec;
}): CashPart[] | undefined {
  const { due, today } = o;
  const on = (date: DateKey) => {
    if (date >= due) return due;
    if (!today || date >= today) return date;
    return due < today ? due : today;
  };
  const parts = new Map<DateKey, { amount: Dec; once: Dec }>();
  let left = o.payment;
  let used = o.used;
  let onceLeft = o.oneTime;
  const add = (date: DateKey, amount: Dec, once: Dec) => {
    if (amount.lte(0)) return;
    const p = parts.get(date) ?? { amount: ZERO, once: ZERO };
    parts.set(date, {
      amount: p.amount.plus(amount),
      once: p.once.plus(once),
    });
  };
  for (const d of [...o.dated].sort((a, b) => a.date.localeCompare(b.date))) {
    const net = minDec(used, d.amount);
    used = used.minus(net);
    const amount = minDec(d.amount.minus(net), left);
    left = left.minus(amount);
    const once = d.once ? minDec(amount, onceLeft) : ZERO;
    onceLeft = onceLeft.minus(once);
    add(on(d.date), amount, once);
  }
  add(due, left, minDec(left, onceLeft));
  const out = [...parts]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, p]) => ({
      date,
      amount: moneyStr(p.amount),
      oneTime: moneyStr(p.once),
    }));
  return out.some((p) => p.date !== due) ? out : undefined;
}

/** Lo que ya le pagaste al próximo pago de una deuda: una parte de su cuota o lo que ya entró a la tarjeta. */
export function paidTowardFirst(d: DebtSpec, today: DateKey): DecLike | null {
  return (
    d.dues.find((x) => x.date >= today)?.paid ?? d.alreadyPaid?.amount ?? null
  );
}

export type CashRow = Pick<
  ProjectionRow,
  'date' | 'required' | 'planned' | 'payment' | 'oneTime' | 'notes'
> & {
  /** Lo que pide el contrato en el mes completo (un pago puede salir en varias partes). */
  asks: string;
  /** La fecha límite. */
  due: DateKey;
};

/**
 * Los pagos de una proyección en el día en que sale la plata. Una sola regla para el calendario, el presupuesto, la
 * proyección y el compromiso del mes. Lo que pide el contrato lo cubre primero la parte que sale antes.
 */
export function cashRows(rows: ProjectionRow[]): CashRow[] {
  return rows.flatMap((r): CashRow[] => {
    const base = { notes: r.notes, asks: r.required, due: r.date };
    if (!r.cash?.length)
      return [
        {
          ...base,
          date: r.date,
          required: r.required,
          planned: r.planned,
          payment: r.payment,
          oneTime: r.oneTime,
        },
      ];
    let required = dec(r.required);
    let planned = dec(r.planned);
    return r.cash.map((c, i, all) => {
      const last = i === all.length - 1;
      const req = last ? required : minDec(required, dec(c.amount));
      const plan = last ? planned : minDec(planned, dec(c.amount));
      required = required.minus(req);
      planned = planned.minus(plan);
      return {
        ...base,
        date: c.date,
        required: moneyStr(req),
        planned: moneyStr(plan),
        payment: c.amount,
        oneTime: c.oneTime,
      };
    });
  });
}

function emptyProjection(d: DebtSpec, rateUnknown: boolean): DebtProjection {
  return {
    key: d.key,
    name: d.name,
    rows: [],
    payoffDate: null,
    lastPayment: null,
    totalInterest: '0.00',
    totalCharges: '0.00',
    totalPaid: '0.00',
    leftoverTotal: '0.00',
    freed: null,
    rateUnknown,
    rateEstimated: Boolean(d.rateEstimated),
    hasPlan: d.steps.length > 0,
    messages: [info('NOTHING_OWED', 'Esta deuda está en cero.')],
    assumptions: [],
  };
}

/** Proyecta una deuda. `rollovers`: los pasos «al terminar otra» que ya tienen fecha (índice del paso → desde cuándo). */
export function projectDebt(
  d: DebtSpec,
  rollovers: Map<number, Rollover> = new Map(),
): DebtProjection {
  return inCurrency(d.currency ?? 'COP', () => projectOne(d, rollovers));
}

const currencyOf = (d: DebtSpec) => d.currency ?? 'COP';

/**
 * Lo que libera una deuda, en la moneda de la que lo recibe: pasa por pesos con las tasas de referencia. null = falta
 * una tasa (no se inventa: ese paso no se cuenta y se avisa).
 */
function acrossDebts(amount: Dec, from: DebtSpec, to: DebtSpec): Dec | null {
  if (currencyOf(from) === currencyOf(to)) return amount;
  const rate = (d: DebtSpec) =>
    currencyOf(d) === 'COP' ? dec(1) : decOrNull(d.toBase ?? null);
  const a = rate(from);
  const b = rate(to);
  return a === null || b === null || b.lte(0) ? null : amount.times(a).div(b);
}

function projectOne(
  d: DebtSpec,
  rollovers: Map<number, Rollover>,
): DebtProjection {
  checkDebt(d);
  const messages: EngineMessage[] = [];
  const assumptions: string[] = [];
  const today = d.today && isDateKey(d.today) ? d.today : null;
  const dues = d.dues
    .filter((x) => isDateKey(x.date))
    .sort((a, b) => a.date.localeCompare(b.date));
  const rate = decOrNull(d.monthlyRate);
  const rateUnknown = rate === null && !d.noRateInfo;
  const i = rate ?? ZERO;
  const fee = cents(d.monthlyFee ?? 0);
  const fallback = decOrNull(d.defaultPayment ?? null);
  // Abonos y liquidaciones que ya pasaron: no se cuentan (ya están en el saldo, si se hicieron).
  const steps = d.steps.map((s, idx) => ({ s, idx, end: stepEnd(s) }));
  const active = steps.filter(
    ({ s }) =>
      !(
        today &&
        (s.kind === 'ONE_TIME' || s.kind === 'PAYOFF') &&
        s.startDate &&
        s.startDate < today
      ),
  );
  const pastCount = steps.length - active.length;
  const hasPlan = d.steps.length > 0;
  if (pastCount)
    messages.push(
      info(
        'DERIVED_VALUE',
        pastCount === 1
          ? 'Un abono del plan ya pasó: no se cuenta (si lo hiciste, ya está en el saldo).'
          : `${pastCount} abonos del plan ya pasaron: no se cuentan (si los hiciste, ya están en el saldo).`,
      ),
    );

  const rows: ProjectionRow[] = [];
  let balance = cents(d.balance);
  if (balance.lte(HALF_CENT)) return emptyProjection(d, rateUnknown);
  let totalInterest = ZERO;
  let totalCharges = ZERO;
  let totalPaid = ZERO;
  let leftoverTotal = ZERO;
  let payoffDate: DateKey | null = null;
  let lastPayment: Dec | null = null;
  let growing = 0;
  let warnedBelow = false;
  /** Lo de siempre de cada pago (sin abonos únicos) y si sale de lo presupuestado o del contrato. */
  const regulars: { amount: Dec; budget: boolean }[] = [];
  let prevDate: DateKey | null = null;
  let onContract = true;
  let rolloverNoted = false;
  /** Tarjeta a cuotas: el capital diferido que de verdad falta (null = todavía el de la tabla). */
  let deferred: Dec | null = null;
  const rp = d.repricing ?? null;
  const rpRate = rp ? dec(rp.monthlyRate) : ZERO;
  let repriced: {
    k0: number;
    term: number | null;
    installment: Dec | null;
  } | null = null;

  for (let k = 0; k < MAX_PERIODS; k++) {
    const date = paymentDate(d, dues, k);
    const notes: string[] = [];
    if (rp && !repriced && date >= rp.from) {
      // Desde aquí, la tasa nueva y, con plazo, una cuota nueva sobre lo que se debe este día.
      const left = d.duesCloseDebt && k < dues.length ? dues.length - k : null;
      const term = rp.termMonths ?? left;
      const installment = term
        ? cents(annuityPayment(balance, rpRate, term))
        : null;
      repriced = { k0: k, term: term ?? null, installment };
      onContract = false;
      notes.push(
        installment
          ? `Desde aquí: ${fmtEM(rpRate)} y cuota de ${fmtMoney(installment)}`
          : `Desde aquí: ${fmtEM(rpRate)}`,
      );
    }
    const newTerm = repriced !== null && repriced.term !== null;
    const due = !newTerm && k < dues.length ? dues[k] : null;
    const opening = balance;
    const storedInterest =
      due?.interest !== undefined && due?.interest !== null
        ? cents(due.interest)
        : null;
    const inst = repriced ? null : (due?.installments ?? null);
    const left: Dec = inst ? (deferred ?? dec(inst.opening)) : ZERO;
    const scaled = inst
      ? scaledInstallment({
          ...inst,
          left,
          effect: d.extraEffect ?? DEFAULT_CARD_EXTRA_EFFECT,
        })
      : null;
    // Lo que ya entró a la tarjeta para este pago: el saldo ya lo descontó.
    const entered = k === 0 && inst ? dec(d.alreadyPaid?.amount ?? 0) : ZERO;
    /** Lo que no está diferido (compras de contado). */
    const loose = inst ? maxDec(opening.plus(entered).minus(left), ZERO) : ZERO;
    const interest = scaled
      ? inst?.asked != null
        ? (storedInterest ?? ZERO)
        : cents(scaled.interest.plus(onContract ? ZERO : loose.times(i)))
      : onContract && storedInterest !== null
        ? storedInterest
        : cents(opening.times(repriced ? rpRate : i));
    const charges =
      due?.charges !== undefined && due?.charges !== null
        ? cents(due.charges)
        : due
          ? ZERO
          : fee;
    const owed = opening.plus(interest).plus(charges);
    const lastDue = Boolean(d.duesCloseDebt && due && k === dues.length - 1);
    /** Lo que pide esta fecha antes de descontar lo que ya entró a la tarjeta. */
    const asked = scaled
      ? inst?.asked != null
        ? cents(inst.asked)
        : scaled.principal.plus(scaled.interest).plus(charges)
      : null;
    let required =
      repriced && newTerm
        ? k - repriced.k0 >= (repriced.term as number) - 1
          ? owed
          : minDec(repriced.installment as Dec, owed)
        : due
          ? lastDue
            ? owed
            : minDec(cents(asked ?? due.amount), owed)
          : ZERO;

    // Lo que presupuesta el plan para esta fecha: lo que cae después del pago anterior y hasta este.
    const inWindow = (on: DateKey | null | undefined) =>
      !!on && on <= date && (prevDate === null || on > prevDate);
    let planned = ZERO;
    let payoff = false;
    let recurringNow = ZERO;
    let monthlyNow = ZERO;
    let oneTimeNow = ZERO;
    let rolledNow = false;
    let ownDay = false;
    /** El día en que se paga la cuota de siempre, y lo de cada mes que no trae su propio día. */
    let usualDay: DateKey | null = null;
    let undated = ZERO;
    const dated: DatedPayment[] = [];
    let payoffOn: DateKey | null = null;
    for (const { s, idx, end } of active) {
      if (s.kind === 'RECURRING') {
        // Con un día propio, cuenta ese día (el que cae antes de la fecha límite); sin él, la fecha límite.
        const own = s.dayOfMonth ? payDayFor(date, s.dayOfMonth) : null;
        const on = own && (prevDate === null || own > prevDate) ? own : date;
        if (!s.startDate || s.startDate > on || (end && on > end)) continue;
        if (onlyDay(s)) {
          usualDay = on;
          continue;
        }
        const a = dec(s.amount as DecLike);
        if (s.dayOfMonth) {
          ownDay = true;
          dated.push({ date: on, amount: a, once: false });
        } else undated = undated.plus(a);
        planned = planned.plus(a);
        recurringNow = recurringNow.plus(a);
        monthlyNow = monthlyNow.plus(a);
      } else if (s.kind === 'ONE_TIME') {
        if (
          k === 0 ? !!s.startDate && s.startDate <= date : inWindow(s.startDate)
        ) {
          const a = dec(s.amount as DecLike);
          planned = planned.plus(a);
          oneTimeNow = oneTimeNow.plus(a);
          dated.push({ date: s.startDate as DateKey, amount: a, once: true });
          notes.push(s.label?.trim() || `Abono de ${fmtMoney(a)}`);
        }
      } else if (s.kind === 'PAYOFF') {
        if (
          k === 0 ? !!s.startDate && s.startDate <= date : inWindow(s.startDate)
        ) {
          payoff = true;
          payoffOn = s.startDate as DateKey;
          notes.push(s.label?.trim() || 'Liquidar');
        }
      } else {
        const r = rollovers.get(idx);
        if (!r || date <= r.after || (s.startDate && s.startDate > date))
          continue;
        planned = planned.plus(r.amount);
        recurringNow = recurringNow.plus(r.amount);
        rolledNow = true;
        if (!rolloverNoted) {
          rolloverNoted = true;
          notes.push(`Llega lo de «${r.fromName}»: ${fmtMoney(r.amount)}`);
        }
      }
    }
    // Lo que ya entró a una tarjeta cubre primero lo que pide su cuota.
    const enteredAll =
      asked === null
        ? ZERO
        : entered.plus(
            ownDay && k === 0 ? dec(d.alreadyPaid?.early ?? 0) : ZERO,
          );
    const full = required;
    if (asked !== null && enteredAll.gt(0))
      required = minDec(maxDec(asked.minus(enteredAll), ZERO), owed);
    let baseAdded = false;
    // Lo presupuestado de cada mes (pago planeado, pasos mensuales, lo que llega de otra deuda), sin abonos únicos.
    let budget = hasPlan ? recurringNow : ZERO;
    if (!hasPlan) {
      planned = fallback ?? full;
      if (fallback !== null) budget = fallback;
    } else if (monthlyNow.lte(0) && (fallback !== null || d.duesCloseDebt)) {
      // Este mes el plan no dice cuánto pagar: va lo de siempre (el pago planeado o la cuota del crédito) y encima los
      // abonos y lo que llega de otra deuda. En un crédito el abono es plata aparte de la cuota. En una tarjeta sin pago
      // planeado no hay «lo de siempre»: lo que dice el plan es el pago del mes (cubre el mínimo, si alcanza).
      planned = planned.plus(fallback ?? full);
      recurringNow = recurringNow.plus(
        fallback ??
          (newTerm && repriced?.installment
            ? repriced.installment
            : due
              ? cents(due.amount)
              : ZERO),
      );
      baseAdded = true;
      budget = fallback !== null ? budget.plus(fallback) : budget;
    }
    // El día que escogiste para la cuota: ese día sale lo de siempre (nunca menos de lo que pide el contrato).
    const usualAmount = baseAdded ? (fallback ?? full) : undated;
    if (usualDay && usualAmount.gt(0))
      dated.push({
        date: usualDay,
        amount: maxDec(usualAmount, full),
        once: false,
      });
    // Lo que ya pagaste de esta cuota sale de lo presupuestado para esta fecha: no se paga dos veces.
    let paidBefore = due?.paid ? maxDec(cents(due.paid), ZERO) : ZERO;
    let used = ZERO;
    let cap = budget;
    const ap = k === 0 && planned.gt(0) ? d.alreadyPaid : null;
    if (ap) {
      // Una tarjeta: también cubre los abonos únicos. Los que ya pasaron salen primero (son plata aparte del mes).
      const past = steps
        .filter(
          ({ s }) =>
            s.kind === 'ONE_TIME' &&
            !!today &&
            !!s.startDate &&
            s.startDate < today &&
            s.startDate > ap.since,
        )
        .reduce((sum, { s }) => sum.plus(dec(s.amount as DecLike)), ZERO);
      const all = dec(ap.amount).plus(ownDay ? dec(ap.early ?? 0) : ZERO);
      paidBefore = maxDec(cents(all.minus(past)), ZERO);
      cap = planned;
    }
    if (paidBefore.gt(0) && cap.gt(0)) {
      used = minDec(paidBefore, cap);
      planned = maxDec(planned.minus(used), ZERO);
      notes.push(
        dec(due?.amount ?? 0).gt(0)
          ? `Ya pagaste ${fmtMoney(paidBefore)} de esta cuota`
          : `Ya abonaste ${fmtMoney(paidBefore)} este mes`,
      );
    }

    let payment = payoff ? owed : maxDec(planned, required);
    payment = minDec(cents(payment), owed);
    if (payment.lte(0) && k >= dues.length - 1 && paidBefore.isZero()) {
      // Nada paga este mes: ¿viene algo después (un paso que empieza más tarde o la plata de otra deuda)?
      const comesLater = active.some(
        ({ s, idx, end }) =>
          (s.kind === 'ROLLOVER' && rollovers.has(idx)) ||
          (!!s.startDate && s.startDate > date && (!end || end > date)),
      );
      if (!comesLater) {
        messages.push(
          warning(
            'PLAN_SHORT',
            hasPlan
              ? `Desde el ${longDateEs(date)} el plan ya no paga y todavía se deben ${fmtMoney(balance)}: agrega un paso o alarga el último.`
              : 'No hay un pago mensual para proyectar esta deuda: escribe cuánto piensas pagar cada mes o arma un plan.',
            hasPlan ? 'steps' : 'plannedPayment',
          ),
        );
        break;
      }
    }
    // Sin plan: se avisa una vez si tu pago planeado no alcanza para la cuota (el banco cobra la cuota completa). No en
    // una cuota pagada en parte ni en la última, que pide todo lo que falta.
    if (
      (!hasPlan || (baseAdded && !!inst && planned.lt(required))) &&
      fallback !== null &&
      fallback.gt(0) &&
      paidBefore.isZero() &&
      !lastDue &&
      due &&
      fallback.lt(required) &&
      !warnedBelow
    ) {
      warnedBelow = true;
      messages.push(
        warning(
          'PLAN_BELOW_CONTRACT',
          `Tu pago planeado (${fmtMoney(fallback)}) es menor que la cuota del ${longDateEs(date)} (${fmtMoney(required)}): el banco cobra la cuota completa y así se cuenta.`,
          'plannedPayment',
        ),
      );
    }
    // Se avisa cuando lo que dice el plan para este mes no alcanza para lo que pide el contrato (no cuando el plan no
    // dice nada ese mes: ahí se paga lo de siempre).
    if (
      hasPlan &&
      !payoff &&
      !baseAdded &&
      paidBefore.isZero() &&
      planned.gt(0) &&
      planned.lt(required) &&
      !warnedBelow
    ) {
      warnedBelow = true;
      messages.push(
        warning(
          'PLAN_BELOW_CONTRACT',
          `El ${longDateEs(date)} el plan paga ${fmtMoney(planned)} y lo que pide el contrato es ${fmtMoney(required)}: se cuenta lo del contrato.`,
          'steps',
        ),
      );
    }
    const principal = payment.minus(interest).minus(charges);
    const closing = cents(owed.minus(payment));
    const leftover = hasPlan
      ? maxDec(cents(planned.minus(payment)), ZERO)
      : ZERO;
    if (payment.gt(required)) onContract = false;
    if (inst && scaled && asked !== null) {
      // Lo que se paga de más baja primero lo de contado y después el capital diferido. Lo que ya se abonó de más antes de
      // hoy viene descontado en la tabla.
      const before = maxDec(
        dec(inst.opening).minus(inst.principal).minus(inst.closing),
        ZERO,
      );
      const over = maxDec(payment.minus(required), ZERO);
      deferred = maxDec(
        left
          .minus(scaled.principal)
          .minus(before)
          .minus(maxDec(over.minus(loose), ZERO)),
        ZERO,
      );
      if (before.gt(0)) onContract = false;
    }
    if (payoff && closing.lte(HALF_CENT)) notes.push('Queda en cero');

    regulars.push({
      amount: hasPlan ? recurringNow : maxDec(fallback ?? ZERO, required),
      budget: hasPlan
        ? monthlyNow.gt(0) || rolledNow || (baseAdded && fallback !== null)
        : fallback !== null && fallback.gte(required),
    });
    const cash = cashParts({
      due: date,
      today,
      payment,
      oneTime: minDec(oneTimeNow, payment),
      dated:
        payoff && payoffOn
          ? [{ date: payoffOn, amount: payment, once: false }]
          : dated,
      used: payoff ? ZERO : used,
    });
    rows.push({
      date,
      opening: moneyStr(opening),
      interest: moneyStr(interest),
      charges: moneyStr(charges),
      required: moneyStr(required),
      planned: moneyStr(planned),
      payment: moneyStr(payment),
      principal: moneyStr(principal),
      closing: moneyStr(maxDec(closing, ZERO)),
      leftover: moneyStr(leftover),
      oneTime: moneyStr(minDec(oneTimeNow, payment)),
      ...(cash ? { cash } : {}),
      ...(used.gt(0) ? { paidBefore: moneyStr(paidBefore) } : {}),
      notes,
    });
    totalInterest = totalInterest.plus(interest);
    totalCharges = totalCharges.plus(charges);
    totalPaid = totalPaid.plus(payment);
    leftoverTotal = leftoverTotal.plus(leftover);
    balance = closing;
    prevDate = date;

    if (balance.lte(HALF_CENT)) {
      payoffDate = date;
      lastPayment = payment;
      break;
    }
    // Solo cuenta como «no baja» un mes en que sí se paga (esperar la plata de otra deuda no es eso).
    if (payment.gt(0)) growing = closing.gt(opening) ? growing + 1 : 0;
    if (growing >= 12) {
      messages.push(
        warning(
          'NEVER_AMORTIZES',
          'Con estos pagos la deuda no baja: los intereses y cargos se comen todo lo que pagas.',
          'steps',
        ),
      );
      break;
    }
  }

  if (
    !payoffDate &&
    !messages.some(
      (m) => m.code === 'PLAN_SHORT' || m.code === 'NEVER_AMORTIZES',
    )
  )
    messages.push(
      warning(
        'PLAN_SHORT',
        'Con estos pagos la deuda no termina en 50 años.',
        'steps',
      ),
    );
  if (rateUnknown) {
    messages.push(
      warning(
        'RATE_UNKNOWN',
        'No sabemos la tasa de esta deuda: la proyección no cuenta intereses y la fecha real puede ser más tarde.',
        'monthlyRate',
      ),
    );
  } else if (rate && !rate.isZero()) {
    assumptions.push(
      `Cuando pagas de más, los intereses salen del saldo: ${fmtEM(rate)} sobre lo que se debe, un mes completo en cada pago.`,
    );
    if (d.rateEstimated)
      assumptions.push(
        'La tasa es supuesta por ti: es una simulación estimada.',
      );
  } else if (d.noRateInfo) {
    assumptions.push(
      'Sin información financiera: pagar de más adelanta cuotas; no se calcula cuánto ahorras en intereses.',
    );
  }
  if (d.steps.some(onlyDay))
    assumptions.push(
      'El día que escogiste solo cambia cuándo sale la plata: los intereses se cuentan hasta la fecha de cada cuota.',
    );
  if (d.steps.some((s) => !onlyDay(s)))
    assumptions.push(
      'Lo que pagas de más que la cuota baja la deuda (en el banco se anota como abono a capital).',
    );
  if (rp && repriced) {
    const r = repriced as { installment: Dec | null; term: number | null };
    assumptions.push(
      `Simulación: desde el ${longDateEs(rp.from)} la tasa es ${fmtEM(rpRate)}${r.installment ? ` y la cuota ${fmtMoney(r.installment)} por ${r.term} meses` : ''}.`,
    );
    if (r.term !== null && d.duesCloseDebt)
      assumptions.push(
        'Después del cambio no se cuentan seguros ni cargos: el banco puede cobrarlos aparte.',
      );
  }
  if (active.some(({ s }) => s.kind === 'ONE_TIME' || s.kind === 'PAYOFF'))
    assumptions.push(
      'Un abono o una liquidación cuenta en el primer pago desde su fecha.',
    );

  const newInstallment = (repriced as { installment: Dec | null } | null)
    ?.installment;
  // Lo que se libera (auditoría, sección 9): lo de siempre de los dos últimos pagos (la última cuota puede ser parcial),
  // la cuota de siempre del contrato si solo queda un pago, o nada al mes si la deuda era de un solo pago.
  const tail = regulars.slice(-2);
  const tailMax = tail.reduce((m, r) => maxDec(m, r.amount), ZERO);
  const usual = decOrNull(d.usualPayment ?? null);
  let freedKind: FreedKind = 'CONTRACT';
  let freedMonthly = tailMax;
  if (newInstallment) freedMonthly = newInstallment;
  else if (
    (d.singlePayment && !tail.some((r) => r.budget)) ||
    (d.revolving && rows.length === 1 && !d.steps.length)
  ) {
    freedKind = 'ONE_TIME';
    freedMonthly = ZERO;
  } else if (tail.length && tail[0].budget) freedKind = 'BUDGET';
  else if (usual && tail.length < 2) freedMonthly = maxDec(tailMax, usual);
  const freed = payoffDate
    ? freedKind === 'ONE_TIME' || freedMonthly.gt(0)
      ? {
          from: paymentDate(d, dues, rows.length),
          monthly: moneyStr(freedMonthly),
          kind: freedKind,
          redirectedTo: null,
        }
      : null
    : null;

  return {
    key: d.key,
    name: d.name,
    rows,
    payoffDate,
    lastPayment: lastPayment ? moneyStr(lastPayment) : null,
    totalInterest: moneyStr(totalInterest),
    totalCharges: moneyStr(totalCharges),
    totalPaid: moneyStr(totalPaid),
    leftoverTotal: moneyStr(leftoverTotal),
    freed,
    rateUnknown,
    rateEstimated: Boolean(d.rateEstimated),
    hasPlan,
    messages,
    assumptions,
  };
}

/**
 * Proyecta varias deudas juntas: primero sin las reglas «al terminar otra»; con las fechas en que termina cada una se
 * activan esas reglas y se vuelve a proyectar, hasta que nada cambie (una cadena A → B → C se resuelve en pocas
 * vueltas).
 */
export function projectPlans(debts: DebtSpec[]): PlansProjection {
  const byKey = new Map(debts.map((d) => [d.key, d]));
  let results = debts.map((d) => projectDebt(d));
  let signature = '';
  for (let round = 0; round <= debts.length + 1; round++) {
    const resultByKey = new Map(results.map((r) => [r.key, r]));
    const starts = new Map<string, Map<number, Rollover>>();
    const unresolved = new Map<string, string[]>();
    const withoutRate = new Map<string, string[]>();
    for (const d of debts) {
      d.steps.forEach((s, idx) => {
        if (s.kind !== 'ROLLOVER' || !s.afterDebt) return;
        const other = resultByKey.get(s.afterDebt);
        const otherSpec = byKey.get(s.afterDebt);
        if (
          !other ||
          !otherSpec ||
          s.afterDebt === d.key ||
          !other.payoffDate
        ) {
          const list = unresolved.get(d.key) ?? [];
          list.push(otherSpec?.name ?? 'otra deuda');
          unresolved.set(d.key, list);
          return;
        }
        // El valor escrito va en la moneda de esta deuda; lo que libera la otra, en la suya: se convierte.
        const amount =
          decOrNull(s.amount ?? null) ??
          acrossDebts(dec(other.freed?.monthly ?? 0), otherSpec, d);
        if (amount === null) {
          const list = withoutRate.get(d.key) ?? [];
          list.push(otherSpec.name);
          withoutRate.set(d.key, list);
          return;
        }
        if (amount.lte(0)) return;
        const map = starts.get(d.key) ?? new Map<number, Rollover>();
        map.set(idx, {
          after: other.payoffDate,
          amount: cents(amount),
          fromName: otherSpec.name,
        });
        starts.set(d.key, map);
      });
    }
    const next = JSON.stringify(
      [...starts.entries()].map(([k, m]) => [
        k,
        [...m.entries()].map(([i, r]) => [i, r.after, r.amount.toFixed(2)]),
      ]),
    );
    results = debts.map((d) => {
      const r = projectDebt(d, starts.get(d.key));
      for (const name of unresolved.get(d.key) ?? [])
        r.messages.push(
          warning(
            'ROLLOVER_UNRESOLVED',
            `La plata de «${name}» no llega en esta proyección: esa deuda no termina con lo que hay planeado.`,
            'steps',
          ),
        );
      for (const name of withoutRate.get(d.key) ?? [])
        r.messages.push(
          warning(
            'ROLLOVER_UNRESOLVED',
            `«${name}» está en otra moneda y falta la tasa de cambio para pasar lo que libera: escríbela en «Tasas de cambio» o pon el valor en el paso.`,
            'steps',
          ),
        );
      return r;
    });
    if (next === signature) break;
    signature = next;
  }

  // Lo que se libera y otra deuda se lleva con «al terminar…»: no queda libre.
  const resultOf = new Map(results.map((r) => [r.key, r]));
  for (const d of debts)
    for (const s of d.steps) {
      if (s.kind !== 'ROLLOVER' || !s.afterDebt || s.afterDebt === d.key)
        continue;
      const src = resultOf.get(s.afterDebt);
      if (!src?.freed || !src.payoffDate) continue;
      src.freed.redirectedTo = d.name;
      const own = dec(src.freed.monthly);
      const written = decOrNull(s.amount ?? null);
      // Sin tasa para pasar el valor de una moneda a otra, cuenta que se lleva todo (nunca se reparte dos veces).
      const taken =
        written === null
          ? own
          : (acrossDebts(written, d, byKey.get(s.afterDebt) as DebtSpec) ??
            own);
      src.freed.redirectedMonthly = moneyStr(
        minDec(own, cents(taken.plus(src.freed.redirectedMonthly ?? 0))),
      );
    }

  const finished = results.filter((r) => r.payoffDate && r.rows.length);
  const allDone = results.every((r) => r.payoffDate || !r.rows.length);
  const debtFreeDate =
    allDone && finished.length
      ? (finished
          .map((r) => r.payoffDate as DateKey)
          .sort()
          .at(-1) ?? null)
      : null;
  return {
    debts: results,
    debtFreeDate,
    timeline: finished
      .map((r) => ({
        key: r.key,
        name: r.name,
        payoffDate: r.payoffDate as DateKey,
        freedMonthly: r.freed?.monthly ?? '0.00',
      }))
      .sort((a, b) => a.payoffDate.localeCompare(b.payoffDate)),
  };
}
