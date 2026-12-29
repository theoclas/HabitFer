import {
  ALLOCATION_BUCKETS,
  emptyBuckets,
  type AllocationBucket,
  type BucketAmounts,
} from './allocation';
import { isInsurance } from './charges';
import {
  addDaysKey,
  days30E360,
  daysBetween,
  longDateEs,
  type DateKey,
} from './dates';
import {
  cents,
  D,
  dec,
  moneyStr,
  ONE,
  sumDec,
  ZERO,
  type Dec,
} from './decimal';
import { EngineError } from './errors';
import { lastExtraRowOn, manualAsCustom } from './extra-payment';
import {
  activeCurrency,
  fmtEA,
  fmtMoney,
  pesosTolerance,
  plural,
} from './format';
import {
  positionOf,
  stateAt,
  type LoanHistory,
  type LoanState,
  type RecordedPayment,
} from './loan-state';
import { planPayment, type OpenInstallment } from './payment-plan';
import {
  buildSchedule,
  gridDateOf,
  gridOf,
  gridPositionOf,
  interestOver,
  MAX_MONEY,
  prepareLoan,
  type PreparedLoan,
} from './schedule';
import type { DayCount, LoanSpec } from './types';

/**
 * Por qué el banco y FerFinance no dicen lo mismo. Cada causa se prueba con números: se vuelve a calcular el crédito
 * como si esa fuera la razón y se mira si da igual que el extracto. Si ninguna cuadra, se dice y no se inventa una.
 */

/** Lo que se compara con el extracto. */
export const RECONCILE_CONCEPTS = [
  'PRINCIPAL',
  'INTEREST',
  'LATE_INTEREST',
  'INSURANCE',
  'FEES',
  'TOTAL',
  'NEXT_PAYMENT',
  'NEXT_DUE_DATE',
] as const;
export type ReconcileConcept = (typeof RECONCILE_CONCEPTS)[number];

export type ReconcileCauseCode =
  | 'PAID_OFF_HERE'
  | 'TOTAL_IS_PRINCIPAL'
  | 'OTHER_CONCEPT'
  | 'PAYMENT_MISSING'
  | 'REST_NOT_OWED'
  | 'PAYMENT_NOT_IN_BANK'
  | 'PAYMENT_REPEATED'
  | 'APPLIED_WHEN_PAID'
  | 'EXTRA_DATE'
  | 'OVERDUE_APART'
  | 'PRINCIPAL_LOWER'
  | 'PRINCIPAL_HIGHER'
  | 'INTEREST_NOT_SHOWN'
  | 'INTEREST_WHOLE_INSTALLMENT'
  | 'INTEREST_FROM_PRINCIPAL'
  | 'DAY_COUNT'
  | 'SIMPLE_INTEREST'
  | 'INTEREST_DAYS'
  | 'RATE'
  | 'NO_RATE'
  | 'CHARGE_RUNNING'
  | 'CHARGE_NOT_SHOWN'
  | 'CHARGE_MISSING'
  | 'CHARGE_VALUE'
  | 'LATE_NOT_RECORDED'
  | 'LATE_LOWER'
  | 'NEXT_FULL_INSTALLMENT'
  | 'NEXT_WITH_OVERDUE'
  | 'NEXT_WITHOUT_CHARGES'
  | 'NEXT_FIRST_DIFFERENT'
  | 'NEXT_VALUE'
  | 'NEXT_NONE'
  | 'DUE_WEEKEND'
  | 'DUE_ALREADY_PAID'
  | 'DUE_STILL_PENDING'
  | 'DUE_OTHER_DAY'
  | 'ROUNDING'
  | 'STATEMENT_SUM'
  | 'UNKNOWN';

/**
 * EXACT: con esa causa da igual que el banco. LIKELY: es lo más probable o explica una parte. CHECK: hay que revisarlo,
 * no se pudo comprobar con números.
 */
export type CauseCertainty = 'EXACT' | 'LIKELY' | 'CHECK';

/** Qué conviene hacer con una diferencia. */
export type ReconcileAction =
  | 'NONE'
  | 'REGISTER_PAYMENT'
  | 'REVIEW_PAYMENTS'
  | 'WAIT'
  | 'CORRECT'
  | 'CHANGE_TERMS'
  | 'CHECK_STATEMENT';

export interface ReconcileCause {
  code: ReconcileCauseCode;
  title: string;
  text: string;
  certainty: CauseCertainty;
  /** No es un error de ninguno de los dos: solo se cuenta distinto. */
  harmless: boolean;
  /** Qué renglones explica. */
  concepts: ReconcileConcept[];
  /** Cuánta diferencia explica (banco − FerFinance), si es de plata. */
  amount: string | null;
  action: ReconcileAction;
  /** Con esta forma de contar los días da igual que el banco. */
  dayCount?: DayCount;
}

export interface CauseInput {
  date: DateKey;
  history: LoanHistory;
  /** El crédito como estaba ese día. */
  state: LoanState;
  /** Lo que dice FerFinance ese día, por concepto. */
  ours: BucketAmounts;
  /** Lo que dice el banco, por concepto (lo que falta no lo dice). */
  known: Partial<BucketAmounts>;
  total: Dec | null;
  nextPayment: Dec | null;
  nextDueDate: DateKey | null;
}

/** Un peso: menos que eso es redondeo. */
export const reconcileTolerance = () => pesosTolerance(1);

/** Una diferencia de un día de intereses por debajo de esto no se puede distinguir del redondeo. */
const minDayInterest = () => pesosTolerance(25);
const MAX_DAYS_SHIFT = 15;
/** Hasta aquí una diferencia en el total es redondeo de sus partes. */
const totalRounding = () => pesosTolerance(5);

const CONCEPT_ES: Record<AllocationBucket, string> = {
  PRINCIPAL: 'capital',
  INTEREST: 'intereses corrientes',
  LATE_INTEREST: 'intereses de mora',
  INSURANCE: 'seguros',
  FEES: 'otros cargos',
};

/** En el orden en que se prueban: primero la que más usan los bancos aquí. */
const DAY_COUNT_ORDER: readonly DayCount[] = [
  'D30_360',
  'ACT_365',
  'ACT_360',
  'MONTHLY_UNIFORM',
];

const DAY_COUNT_ES: Record<DayCount, string> = {
  MONTHLY_UNIFORM: 'como si todos los meses fueran iguales',
  ACT_365: 'por días reales, con un año de 365',
  ACT_360: 'por días reales, con un año de 360',
  D30_360: 'con meses de 30 días (30/360)',
};

const close = (a: Dec, b: Dec, tolerance: Dec = reconcileTolerance()) =>
  a.minus(b).abs().lte(tolerance);

const sumParts = (p: BucketAmounts): Dec =>
  sumDec(ALLOCATION_BUCKETS.map((k) => p[k]));

const owed = (i: OpenInstallment, k: AllocationBucket): Dec =>
  cents(i.owed[k] ?? 0);

const owedTotal = (i: OpenInstallment): Dec =>
  sumDec(ALLOCATION_BUCKETS.map((k) => owed(i, k)));

/** La misma cuota, aunque el banco corra la fecha por un fin de semana o un festivo. */
export const sameDue = (a: DateKey, b: DateKey) =>
  Math.abs(daysBetween(a, b)) <= 3;

/** Prueba una hipótesis: si el motor no puede con esos datos, esa causa no aplica. Otro error sí se muestra. */
function attempt<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch (e) {
    if (e instanceof EngineError) return null;
    throw e;
  }
}

/** Un cronograma del banco se calcula como pagos fijos en sus fechas. */
const calcLoanOf = (loan: LoanSpec): LoanSpec =>
  loan.system === 'MANUAL' ? manualAsCustom(loan) : loan;

/** Lo que se debe ese día, por concepto. */
export function partsAt(state: LoanState): BucketAmounts {
  const p = positionOf(state);
  return {
    PRINCIPAL: dec(p.principal),
    INTEREST: dec(p.interest),
    LATE_INTEREST: dec(p.lateInterest),
    INSURANCE: dec(p.insurance),
    FEES: dec(p.fees),
  };
}

/** De dónde salen los intereses de un día. */
export interface AccrualDetail {
  /** Los de cuotas vencidas o ya empezadas a pagar. */
  fixed: Dec;
  /** Los que venían causados desde antes. */
  carry: Dec;
  /** El capital sobre el que corren. */
  base: Dec;
  /** Desde qué día corren: el último vencimiento, el último abono o la fecha del saldo. */
  from: DateKey;
  to: DateKey;
  prep: PreparedLoan;
}

/** Desde qué día y sobre cuánto capital corren los intereses que van causados. */
export function accrualDetail(state: LoanState): AccrualDetail | null {
  if (!state.open.length) return null;
  const plan = planPayment({
    kind: 'PAYOFF',
    date: state.date,
    amount: MAX_MONEY,
    open: state.open,
    loan: state.loan,
    notBefore: state.notBefore,
    startsOn: state.startsOn,
  });
  if (!plan.extra) return null;
  const prep = prepareLoan(calcLoanOf(state.loan));
  const to = plan.extra.date;
  let from = prep.start;
  const periods = Math.floor(gridPositionOf(prep, to).toNumber());
  if (periods >= 0) {
    const lastDue = gridDateOf(prep, periods);
    if (lastDue > from) from = lastDue;
  }
  for (const e of prep.extras) if (e.date <= to && e.date > from) from = e.date;
  const base = dec(plan.extra.principal);
  const running = interestOver(prep, base, from, to);
  const carry = dec(plan.extra.interest).minus(running);
  if (carry.lt('-0.01')) return null;
  const fixed = sumDec(
    plan.allocations
      .filter((a) => a.installmentId !== null && a.part === 'INTEREST')
      .map((a) => dec(a.amount)),
  );
  return {
    fixed,
    carry: carry.isNegative() ? ZERO : carry,
    base,
    from,
    to,
    prep,
  };
}

/** Los intereses de ese día si corrieran sobre otro capital o hasta otro día, con las mismas condiciones. */
export function interestWith(
  a: AccrualDetail,
  { base = a.base, to = a.to }: { base?: Dec; to?: DateKey } = {},
): Dec {
  return a.fixed.plus(a.carry).plus(interestOver(a.prep, base, a.from, to));
}

/** Años entre dos fechas según la convención de días: con eso se despeja la tasa que cobró el banco. */
function yearsBetween(prep: PreparedLoan, from: DateKey, to: DateKey): Dec {
  switch (prep.dayCount) {
    case 'MONTHLY_UNIFORM':
      return gridPositionOf(prep, to)
        .minus(gridPositionOf(prep, from))
        .times(prep.periodMonths)
        .div(12);
    case 'ACT_365':
      return new D(daysBetween(from, to)).div(365);
    case 'ACT_360':
      return new D(daysBetween(from, to)).div(360);
    case 'D30_360':
      return new D(days30E360(from, to)).div(360);
  }
}

/**
 * El crédito si el banco aplica cada pago el día en que se hace, no en la fecha de la cuota: primero los intereses
 * causados hasta ese día y lo demás a capital. Los seguros y cargos que cubrió cada pago quedan aparte.
 */
export function appliedWhenPaid(
  history: LoanHistory,
  state: LoanState,
): { principal: Dec; interest: Dec; since: DateKey } | null {
  const loan = calcLoanOf(history.loan);
  const prep = prepareLoan(loan);
  if (!prep.rate || state.date < prep.start) return null;
  const rows = new Map(
    state.schedule.rows
      .filter((r) => r.kind === 'INSTALLMENT')
      .map((r) => [r.date, r]),
  );
  const flows = [
    ...history.closed
      .filter((c) => c.on <= state.date)
      .map((c) => {
        const row = rows.get(c.dueDate);
        return {
          date: c.on,
          due: c.dueDate,
          amount: row ? dec(row.interest).plus(row.principal) : ZERO,
        };
      }),
    ...state.payments.map((p) => ({
      date: p.date,
      due: p.covers.length === 1 && !p.extra ? p.covers[0].dueDate : null,
      amount: cents(p.toLoan),
    })),
  ];
  // Si todo se pagó justo en la fecha de su cuota, las dos formas dan lo mismo.
  if (flows.every((f) => f.due === f.date)) return null;
  let beyond = 0;
  while (gridDateOf(prep, beyond) <= state.date) beyond++;
  const run = buildSchedule({
    ...loan,
    system: 'CUSTOM',
    periods: null,
    installment: null,
    charges: [],
    arrears: null,
    accrued: {
      interest: sumDec([
        cents(loan.accrued?.interest ?? 0),
        ...(loan.arrears ?? []).map((a) => cents(a.interest ?? 0)),
      ]),
      since: loan.accrued?.since ?? null,
    },
    customPayments: [
      {
        dueDate: gridDateOf(prep, beyond),
        amount: '0',
      },
    ],
    customDefault: null,
    extraPayments: [
      ...flows
        .filter((f) => f.amount.gt(0))
        .map((f) => ({
          date: f.date < prep.start ? prep.start : f.date,
          amount: f.amount,
        })),
      { date: state.date, amount: MAX_MONEY },
    ],
  });
  const row = lastExtraRowOn(run, state.date);
  // Desde el último pago corren los intereses que todavía no se han pagado.
  const since = flows.reduce(
    (last, f) => (f.amount.gt(0) && f.date > last ? f.date : last),
    prep.start,
  );
  return row
    ? { principal: dec(row.principal), interest: dec(row.interest), since }
    : null;
}

interface Hypothesis {
  cause: Omit<ReconcileCause, 'concepts' | 'amount'>;
  parts: BucketAmounts;
  state?: LoanState;
}

type Fits = (parts: BucketAmounts, tolerance?: Dec) => boolean;

class CauseFinder {
  private readonly causes: ReconcileCause[] = [];
  /** Lo que diría FerFinance con las causas encontradas hasta aquí. */
  private parts: BucketAmounts;
  private state: LoanState;
  /** Lo que se cambió de concepto: se vuelve a aplicar si una causa rehace el estado. */
  private readonly moved = emptyBuckets();
  private readonly small: { concept: ReconcileConcept; gap: Dec }[] = [];
  /** El total ya tiene explicación. */
  private totalExplained = false;
  /** La causa que cambió el estado del crédito (un pago que falta, por ejemplo): también explica la próxima cuota. */
  private stateCause: ReconcileCause | null = null;
  /** La causa encontrada no deja un estado del crédito: no se puede ver de qué días salen los intereses. */
  private withoutState = false;
  /** La próxima cuota del banco es la que sigue en FerFinance: la causa de la fecha también explica el valor. */
  private nextIsLater = false;

  constructor(private readonly input: CauseInput) {
    this.parts = { ...input.ours };
    this.state = input.state;
  }

  run(): ReconcileCause[] {
    if (!this.input.state.open.length) this.paidOffHere();
    else {
      this.totalIsPrincipal();
      this.otherConcept();
      this.principal();
      this.interest();
      this.charge('INSURANCE');
      this.charge('FEES');
      this.lateInterest();
    }
    this.nextPayment();
    this.nextDueDate();
    this.leftovers();
    const rank: Record<CauseCertainty, number> = {
      EXACT: 0,
      LIKELY: 1,
      CHECK: 2,
    };
    return this.causes
      .map((c, k) => ({ c, k }))
      .sort((a, b) => rank[a.c.certainty] - rank[b.c.certainty] || a.k - b.k)
      .map(({ c }) => c);
  }

  // ---------- Ayudas ----------

  private get known() {
    return this.input.known;
  }

  private gapOf(k: AllocationBucket): Dec | null {
    const v = this.known[k];
    return v === undefined ? null : v.minus(this.parts[k]);
  }

  private off(k: AllocationBucket): boolean {
    const gap = this.gapOf(k);
    return gap !== null && gap.abs().gt(reconcileTolerance());
  }

  private add(cause: ReconcileCause) {
    this.causes.push(cause);
  }

  /** Cuánto se puede alejar un concepto solo por redondeo: unos centavos o un peso por cada cuota o por cada día. */
  private roundingLimit(k: AllocationBucket): Dec {
    if (k === 'PRINCIPAL')
      return dec(Math.min(20, 2 + this.input.state.complete.size));
    if (k === 'INTEREST') return pesosTolerance(5);
    return pesosTolerance(2);
  }

  private adopt(h: Hypothesis, concepts: ReconcileConcept[]) {
    const amount = concepts.includes('PRINCIPAL')
      ? h.parts.PRINCIPAL.minus(this.parts.PRINCIPAL)
      : sumParts(h.parts).minus(sumParts(this.parts));
    const pending = ALLOCATION_BUCKETS.filter((k) => this.off(k));
    this.parts = h.parts;
    // La misma causa también explica lo que con ella ya da igual que el banco (los intereses, por ejemplo).
    for (const k of pending)
      if (!this.off(k) && !concepts.includes(k)) concepts.push(k);
    const cause = { ...h.cause, concepts, amount: moneyStr(amount) };
    if (h.state) {
      this.state = h.state;
      this.stateCause = cause;
    } else this.withoutState = true;
    this.add(cause);
  }

  /** Lo que se debe en un estado rehecho, con lo que ya se vio que va en otro concepto. */
  private partsOf(state: LoanState): BucketAmounts {
    const parts = partsAt(state);
    for (const k of ALLOCATION_BUCKETS) parts[k] = parts[k].plus(this.moved[k]);
    return parts;
  }

  // ---------- Causas ----------

  private paidOffHere() {
    const owes = this.input.total ?? sumDec(Object.values(this.known));
    if (owes.lte(reconcileTolerance())) return;
    const payoff = [...this.input.state.payments]
      .reverse()
      .find((p) => p.paysOff);
    const concepts: ReconcileConcept[] = ALLOCATION_BUCKETS.filter((k) =>
      this.off(k),
    );
    if (this.input.total) concepts.push('TOTAL');
    this.add({
      code: 'PAID_OFF_HERE',
      title: 'En FerFinance ya está pagado',
      text: `En FerFinance este crédito quedó en cero${payoff ? ` con tu pago del ${longDateEs(payoff.date)}` : ''} y el banco todavía cobra ${fmtMoney(owes)}. Suele ser el seguro o los intereses de los últimos días que no entraron al cancelar: pregúntale al banco qué es. Si ya lo pagaste, reversa ese pago y regístralo otra vez con el valor completo.`,
      certainty: 'CHECK',
      harmless: false,
      concepts,
      amount: moneyStr(owes),
      action: 'REVIEW_PAYMENTS',
    });
    for (const k of ALLOCATION_BUCKETS)
      this.parts[k] = this.known[k] ?? this.parts[k];
    this.totalExplained = true;
  }

  /** El «saldo total» del extracto es solo el capital: no suma lo que va causado. */
  private totalIsPrincipal() {
    const { total, known } = this.input;
    if (!total || !known.PRINCIPAL || !close(total, known.PRINCIPAL)) return;
    const rest = sumParts(
      ALLOCATION_BUCKETS.reduce(
        (b, k) => {
          if (k !== 'PRINCIPAL') b[k] = known[k] ?? this.parts[k];
          return b;
        },
        { ...emptyBuckets() },
      ),
    );
    if (rest.lte(reconcileTolerance())) return;
    this.totalExplained = true;
    this.add({
      code: 'TOTAL_IS_PRINCIPAL',
      title: 'El saldo total del extracto es solo el capital',
      text: `El saldo total del extracto es igual al capital: no suma ${fmtMoney(rest)} de intereses, seguros y cargos que ya van corriendo. FerFinance sí los suma, porque eso pagarías si cancelaras ese día.`,
      certainty: 'EXACT',
      harmless: true,
      concepts: ['TOTAL'],
      amount: moneyStr(rest.neg()),
      action: 'NONE',
    });
  }

  /** La misma plata anotada en otro renglón: la deuda no cambia. */
  private otherConcept() {
    const kinds: AllocationBucket[] = [
      'INTEREST',
      'LATE_INTEREST',
      'INSURANCE',
      'FEES',
    ];
    for (const there of kinds)
      for (const here of kinds) {
        const more = this.gapOf(there);
        const less = this.gapOf(here);
        if (!more || !less || !this.off(there) || !this.off(here)) continue;
        if (more.lte(0) || less.gte(0) || !close(more, less.neg())) continue;
        for (const [k, gap] of [
          [there, more],
          [here, less],
        ] as const) {
          this.parts[k] = this.parts[k].plus(gap);
          this.moved[k] = this.moved[k].plus(gap);
        }
        this.add({
          code: 'OTHER_CONCEPT',
          title: 'Está en otro concepto',
          text: `Son ${fmtMoney(more)} que FerFinance tiene en «${CONCEPT_ES[here]}» y el banco en «${CONCEPT_ES[there]}»: la deuda es la misma.${
            here === 'FEES' && there === 'INSURANCE'
              ? ' Pasa cuando un seguro se anota en «Otros cargos pendientes»: ahí se suma aparte de la cuota.'
              : ''
          }`,
          certainty: 'EXACT',
          harmless: false,
          concepts: [there, here],
          amount: moneyStr(more),
          action: 'CORRECT',
        });
      }
  }

  private principal() {
    const target = this.known.PRINCIPAL;
    const total = this.input.total;
    if (target) {
      if (close(target, this.parts.PRINCIPAL, this.roundingLimit('PRINCIPAL')))
        return;
    } else if (
      !total ||
      this.totalExplained ||
      close(total, sumParts({ ...this.parts, ...this.known }), totalRounding())
    )
      return;
    const fits: Fits = (p, tolerance = reconcileTolerance()) =>
      target
        ? close(target, p.PRINCIPAL, tolerance)
        : close(total!, sumParts({ ...p, ...this.known }), tolerance);
    const gap = target
      ? target.minus(this.parts.PRINCIPAL)
      : total!.minus(sumParts({ ...this.parts, ...this.known }));
    const concepts: ReconcileConcept[] = target ? ['PRINCIPAL'] : ['TOTAL'];
    // Sin el capital del extracto solo cuadra el total: la causa es probable, no segura.
    const sure = (h: Hypothesis | null): Hypothesis | null =>
      h && !target && h.cause.certainty === 'EXACT'
        ? { ...h, cause: { ...h.cause, certainty: 'LIKELY' } }
        : h;
    const found =
      (gap.gt(0)
        ? this.paymentNotInBank(fits, gap)
        : this.paymentMissing(fits, gap)) ??
      this.whenPaid(fits) ??
      this.extraOtherDay(fits, gap) ??
      this.otherDayCountSinceStart(fits, gap) ??
      this.overdueApart(fits);
    const hypothesis = sure(found);
    if (hypothesis) this.adopt(hypothesis, concepts);
    if (hypothesis && !target) this.totalExplained = true;
  }

  /**
   * ¿Vale la pena rehacer el crédito para probar esa causa? Rehacerlo es lento y casi todas se descartan antes: lo que
   * movería el capital (o la deuda) tiene que parecerse a la diferencia.
   */
  private plausible(gap: Dec, change: Dec, margin: Dec): boolean {
    return gap
      .minus(change)
      .abs()
      .lte(margin.plus(totalRounding()).plus(pesosTolerance(20)));
  }

  private rebuilt(payments: RecordedPayment[]): {
    state: LoanState;
    parts: BucketAmounts;
  } | null {
    const { history, date } = this.input;
    return attempt(() => {
      const state = stateAt({ ...history, payments }, date);
      return { state, parts: this.partsOf(state) };
    });
  }

  /** Entre cuánto y cuánto subiría el capital (o la deuda, si es lo único que se sabe) sin esos pagos. */
  private changeWithout(out: RecordedPayment[]): { low: Dec; high: Dec } {
    const { history, date } = this.input;
    const rate = attempt(() => prepareLoan(calcLoanOf(history.loan)))?.rate;
    const extraRows = this.state.schedule.rows.filter(
      (r) => r.kind === 'EXTRA',
    );
    let low = ZERO;
    let high = ZERO;
    for (const p of out) {
      const covered = sumDec(
        p.covers.map((c) => cents(c.parts.PRINCIPAL ?? 0)),
      );
      low = low.plus(covered);
      high = high.plus(this.known.PRINCIPAL ? covered : cents(p.amount));
      if (!p.extra) continue;
      const { date: when, amount } = p.extra;
      const row = extraRows.find(
        (r) => r.date === when && cents(r.payment).eq(cents(amount)),
      );
      low = low.plus(row ? dec(row.principal) : cents(amount));
      // Sin él, otro abono pagaría esos intereses y las cuotas de después bajarían menos el capital.
      const grown = rate
        ? ONE.plus(rate.ea).pow(
            new D(Math.max(0, daysBetween(when, date)) + 31).div(365),
          )
        : ONE;
      high = high.plus(cents(amount).times(grown));
    }
    const margin = totalRounding().plus(pesosTolerance(20));
    return { low: low.minus(margin), high: high.times('1.05').plus(margin) };
  }

  /** El banco tiene más capital: ¿todavía no aplicó un pago, o está anotado dos veces? */
  private paymentNotInBank(fits: Fits, gap: Dec): Hypothesis | null {
    const mine = [...this.state.payments].sort((a, b) =>
      a.date < b.date ? 1 : a.date > b.date ? -1 : 0,
    );
    const tries: RecordedPayment[][] = [
      ...mine.slice(0, 6).map((p) => [p]),
      ...[2, 3, 4].filter((n) => n <= mine.length).map((n) => mine.slice(0, n)),
    ];
    for (const out of tries) {
      const ids = new Set(out.map((p) => p.id));
      const change = this.changeWithout(out);
      if (gap.lt(change.low) || gap.gt(change.high)) continue;
      const r = this.rebuilt(
        this.input.history.payments.filter((p) => !ids.has(p.id)),
      );
      if (!r || !fits(r.parts, this.roundingLimit('PRINCIPAL'))) continue;
      const [p] = out;
      const twin = mine.some(
        (o) =>
          !ids.has(o.id) && o.date === p.date && dec(o.amount).eq(p.amount),
      );
      const gives = this.gives(r.parts);
      if (out.length === 1 && twin)
        return {
          ...r,
          cause: {
            code: 'PAYMENT_REPEATED',
            title: 'Puede haber un pago repetido',
            text: `Hay dos pagos de ${fmtMoney(p.amount)} del ${longDateEs(p.date)}. Con uno solo ${gives}: revisa si lo anotaste dos veces.`,
            certainty: 'EXACT',
            harmless: false,
            action: 'REVIEW_PAYMENTS',
          },
        };
      return {
        ...r,
        cause: {
          code: 'PAYMENT_NOT_IN_BANK',
          title:
            out.length === 1
              ? 'El banco no ha aplicado un pago'
              : `El banco no ha aplicado tus últimos ${out.length} pagos`,
          text: `Sin ${
            out.length === 1
              ? `tu pago del ${longDateEs(p.date)} por ${fmtMoney(p.amount)}`
              : `tus últimos ${out.length} pagos (${fmtMoney(sumDec(out.map((o) => dec(o.amount))))} en total)`
          } ${gives}. Puede que el banco lo haya aplicado después de la fecha del extracto: compáralo con el próximo antes de corregir.`,
          certainty: 'EXACT',
          harmless: false,
          action: 'WAIT',
        },
      };
    }
    return null;
  }

  /** «el capital daría $X: lo mismo que el banco» (o el total, si es lo único que dice el extracto). */
  private gives(parts: BucketAmounts): string {
    return this.known.PRINCIPAL
      ? `el capital da ${fmtMoney(parts.PRINCIPAL)}, igual que en el banco`
      : `la deuda da ${fmtMoney(sumParts({ ...parts, ...this.known }))}, igual que en el banco`;
  }

  /** El banco tiene menos capital: ¿falta anotar el pago de una o varias cuotas? */
  private paymentMissing(fits: Fits, gap: Dec): Hypothesis | null {
    const { date, history } = this.input;
    const open = this.state.open;
    const before = history.payments.filter((p) => p.date <= date);
    for (let n = 1; n <= Math.min(4, open.length); n++) {
      const covered = open.slice(0, n);
      const amount = sumDec(covered.map(owedTotal));
      const principal = sumDec(covered.map((o) => owed(o, 'PRINCIPAL')));
      const costs = this.known.PRINCIPAL ? ZERO : amount.minus(principal);
      if (!this.plausible(gap, principal.neg(), costs)) continue;
      const r = this.rebuilt([
        ...before,
        {
          id: '?',
          date,
          amount,
          toLoan: amount,
          covers: covered.map((o) => ({ dueDate: o.dueDate, parts: o.owed })),
        },
      ]);
      if (!r || !fits(r.parts, this.roundingLimit('PRINCIPAL'))) continue;
      const last = covered[covered.length - 1];
      const bank = this.input.nextDueDate;
      if (n === 1 && last.partial && !(bank && sameDue(bank, last.dueDate)))
        return { ...r, cause: this.restNotOwed(last, amount, r.parts) };
      return {
        ...r,
        cause: {
          code: 'PAYMENT_MISSING',
          title: 'Parece que falta registrar un pago',
          text:
            n === 1
              ? `Con la cuota del ${longDateEs(last.dueDate)} pagada (${fmtMoney(amount)}), ${this.gives(r.parts)}. Si ya la pagaste, regístrala: con eso cuadra sin corregir nada.`
              : `Con las ${n} cuotas hasta el ${longDateEs(last.dueDate)} pagadas (${fmtMoney(amount)}), ${this.gives(r.parts)}. Si ya las pagaste, regístralas: con eso cuadra sin corregir nada.`,
          certainty: 'EXACT',
          harmless: false,
          action: 'REGISTER_PAYMENT',
        },
      };
    }
    return this.paymentMissingEarly(fits);
  }

  /** Una cuota pagada en parte que para el banco está completa: su valor era menor. */
  private restNotOwed(
    o: OpenInstallment,
    left: Dec,
    parts: BucketAmounts,
  ): Omit<ReconcileCause, 'concepts' | 'amount'> {
    const { loan } = this.input.history;
    const noted =
      o.dueDate === loan.firstDueDate &&
      close(left, cents(loan.accrued?.other ?? 0));
    return {
      code: 'REST_NOT_OWED',
      title: `El banco ya da por pagada la cuota del ${longDateEs(o.dueDate)}`,
      text: `En FerFinance le faltan ${fmtMoney(left)}. Sin ese resto, ${this.gives(parts)}. ${
        noted
          ? 'Es lo que anotaste en «Otros cargos pendientes»: si era el seguro que ya viene en la cuota, quedó sumado dos veces. '
          : ''
      }Si después pagaste ese resto, regístralo; si no, la corrección da la cuota por pagada, como el banco.`,
      certainty: 'EXACT',
      harmless: false,
      action: 'CORRECT',
    };
  }

  /** Una cuota pagada antes de vencer, que el banco ya aplicó: se busca el día en que cuadra. */
  private paymentMissingEarly(fits: Fits): Hypothesis | null {
    const next = this.state.open[0];
    const a = attempt(() => accrualDetail(this.state));
    if (!next || !a || a.to !== this.input.date || !a.prep.rate) return null;
    if (next.dueDate <= this.input.date || next.partial) return null;
    const toLoan = owed(next, 'INTEREST').plus(owed(next, 'PRINCIPAL'));
    for (let day = a.from; day <= a.to; day = addDaysKey(day, 1)) {
      const due = a.carry.plus(interestOver(a.prep, a.base, a.from, day));
      const principal = a.base.minus(toLoan.minus(due));
      if (principal.lte(0)) return null;
      const interest = interestOver(a.prep, principal, day, a.to);
      const parts: BucketAmounts = {
        ...this.parts,
        PRINCIPAL: principal,
        INTEREST: interest,
      };
      if (!fits(parts)) continue;
      return {
        parts,
        cause: {
          code: 'PAYMENT_MISSING',
          title: 'Parece que falta registrar un pago',
          text: `Si pagaste la cuota del ${longDateEs(next.dueDate)} (${fmtMoney(owedTotal(next))}) el ${longDateEs(day)}, ${this.gives(parts)}. Si fue así, regístrala con ese día.`,
          certainty: 'EXACT',
          harmless: false,
          action: 'REGISTER_PAYMENT',
        },
      };
    }
    return null;
  }

  /** ¿El banco aplica los pagos el día en que se hacen? */
  private whenPaid(fits: Fits): Hypothesis | null {
    const r = attempt(() => appliedWhenPaid(this.input.history, this.state));
    if (!r) return null;
    const parts: BucketAmounts = {
      ...this.parts,
      PRINCIPAL: r.principal,
      INTEREST: r.interest,
    };
    const limit = dec(1 + Math.ceil(this.state.payments.length / 2));
    if (!fits(parts, limit)) return null;
    const interest = this.known.INTEREST;
    const both = interest && close(interest, r.interest, limit);
    return {
      parts,
      cause: {
        code: 'APPLIED_WHEN_PAID',
        title: 'El banco aplica el pago el día que lo haces',
        text: `FerFinance pone cada pago en la fecha de su cuota; el banco lo aplica el día en que pagas. Contado así, ${this.gives(parts)}${both ? `, y los intereses también (${fmtMoney(r.interest)})` : ''}. La corrección deja el saldo del banco.`,
        certainty: 'EXACT',
        harmless: false,
        action: 'CORRECT',
      },
    };
  }

  /** ¿El banco aplicó el último abono unos días antes o después? */
  private extraOtherDay(fits: Fits, gap: Dec): Hypothesis | null {
    const { history, date } = this.input;
    const last = [...this.state.payments]
      .reverse()
      .find((p) => p.extra && !p.paysOff);
    const prep = attempt(() => prepareLoan(calcLoanOf(history.loan)));
    if (!last?.extra || !prep?.rate) return null;
    // Más de una semana de intereses no se explica con la fecha de un abono.
    const week = this.parts.PRINCIPAL.plus(cents(last.extra.amount))
      .times(prep.rate.daily365)
      .times(8);
    if (gap.abs().gt(week)) return null;
    // Un día más tarde son más intereses y menos capital: la diferencia ya dice cuántos días son, más o menos.
    const about = gap.div(week.div(8)).toDecimalPlaces(0).toNumber();
    const days = [about, about + 1, about - 1].filter(
      (n) => n !== 0 && Math.abs(n) <= 5,
    );
    for (const n of days) {
      const when = addDaysKey(last.extra.date, n);
      if (when > date || when < prep.start) continue;
      const r = this.rebuilt(
        history.payments.map((p) =>
          p.id === last.id && p.extra
            ? { ...p, extra: { ...p.extra, date: when } }
            : p,
        ),
      );
      if (!r || !fits(r.parts)) continue;
      return {
        ...r,
        cause: {
          code: 'EXTRA_DATE',
          title: 'El banco aplicó tu abono otro día',
          text: `Si el banco aplicó tu abono del ${longDateEs(last.extra.date)} el ${longDateEs(when)}, ${this.gives(r.parts)}. Revisa la fecha en el extracto.`,
          certainty: 'EXACT',
          harmless: false,
          action: 'CORRECT',
        },
      };
    }
    return null;
  }

  /** Contar los días de otra forma desde que empezó cambia un poco el capital de cada cuota. */
  private otherDayCountSinceStart(fits: Fits, gap: Dec): Hypothesis | null {
    const { history, date } = this.input;
    if (history.loan.system === 'MANUAL' || !this.state.complete.size)
      return null;
    // Entre una forma y otra los intereses cambian poco: nunca más de una décima parte.
    const charged = sumDec(
      this.state.schedule.rows
        .filter((r) => r.date <= date)
        .map((r) => dec(r.interest)),
    ).plus(this.parts.INTEREST);
    if (gap.abs().gt(charged.div(10).plus(20))) return null;
    const mine = history.loan.dayCount ?? 'MONTHLY_UNIFORM';
    for (const dayCount of DAY_COUNT_ORDER) {
      if (dayCount === mine) continue;
      const r = attempt(() => {
        const state = stateAt(
          { ...history, loan: { ...history.loan, dayCount } },
          date,
          this.state.complete,
        );
        return { state, parts: this.partsOf(state) };
      });
      if (!r || !fits(r.parts)) continue;
      const interest = this.known.INTEREST;
      if (interest && !close(interest, r.parts.INTEREST)) continue;
      return {
        ...r,
        cause: this.dayCountCause([dayCount], this.gives(r.parts)),
      };
    }
    return null;
  }

  /** `options`: las formas de contar que dan lo mismo ese día; se propone la primera, la más usual. */
  private dayCountCause(
    options: DayCount[],
    gives: string,
  ): Hypothesis['cause'] {
    const mine = this.input.history.loan.dayCount ?? 'MONTHLY_UNIFORM';
    return {
      code: 'DAY_COUNT',
      title: 'El banco cuenta los días de otra forma',
      text: `FerFinance cuenta los días ${DAY_COUNT_ES[mine]}. Contados ${options.map((o) => DAY_COUNT_ES[o]).join(' o ')}, ${gives}. Todas las formas son válidas; si quieres que FerFinance cuente como el banco, puedes cambiarlo en la corrección.`,
      certainty: 'EXACT',
      harmless: true,
      action: 'CORRECT',
      dayCount: options[0],
    };
  }

  /** El extracto puede traer aparte el capital de las cuotas vencidas. */
  private overdueApart(fits: Fits): Hypothesis | null {
    const overdue = this.state.open.filter((o) => o.dueDate < this.input.date);
    const principal = sumDec(overdue.map((o) => owed(o, 'PRINCIPAL')));
    if (principal.lte(0)) return null;
    const parts = {
      ...this.parts,
      PRINCIPAL: this.parts.PRINCIPAL.minus(principal),
    };
    if (!fits(parts)) return null;
    return {
      parts,
      cause: {
        code: 'OVERDUE_APART',
        title: 'El banco pone aparte lo vencido',
        text: `El capital del extracto no suma los ${fmtMoney(principal)} de ${overdue.length === 1 ? 'la cuota vencida' : `las ${overdue.length} cuotas vencidas`}: el banco los muestra aparte.`,
        certainty: 'EXACT',
        harmless: true,
        action: 'NONE',
      },
    };
  }

  private interest() {
    const direct = this.known.INTEREST;
    const total = this.input.total;
    let target = direct;
    if (!target && total && !this.totalExplained) {
      // Solo se sabe el total: lo que falta podrían ser los intereses.
      const others = sumParts({ ...this.parts, ...this.known, INTEREST: ZERO });
      target = total.minus(others);
    }
    if (
      !target ||
      target.isNegative() ||
      close(target, this.parts.INTEREST, this.roundingLimit('INTEREST'))
    )
      return;
    const concepts: ReconcileConcept[] = direct ? ['INTEREST'] : ['TOTAL'];
    const certainty: CauseCertainty = direct ? 'EXACT' : 'LIKELY';
    const put = (cause: Omit<ReconcileCause, 'concepts' | 'amount'>) => {
      const amount = target.minus(this.parts.INTEREST);
      this.parts = { ...this.parts, INTEREST: target };
      if (!direct) this.totalExplained = true;
      this.add({ ...cause, concepts, amount: moneyStr(amount) });
    };
    const says = `los intereses dan ${fmtMoney(target)}, igual que en el banco`;

    const a = this.withoutState
      ? null
      : attempt(() => accrualDetail(this.state));
    if (!a) return;
    if (!a.prep.rate) {
      if (direct)
        put({
          code: 'NO_RATE',
          title: 'En FerFinance está sin intereses',
          text: `El banco cobra ${fmtMoney(target)} de intereses y en FerFinance este crédito está anotado sin intereses. Escribe la tasa del extracto en «Cambiar condiciones».`,
          certainty: 'CHECK',
          harmless: false,
          action: 'CHANGE_TERMS',
        });
      return;
    }

    if (direct && target.lte(reconcileTolerance())) {
      put({
        code: 'INTEREST_NOT_SHOWN',
        title: 'El extracto no trae los intereses que van corriendo',
        text: `FerFinance suma ${fmtMoney(this.parts.INTEREST)} de intereses desde el ${longDateEs(a.from)}. El banco los cobra en la próxima cuota y no los pone en el extracto.`,
        certainty: 'EXACT',
        harmless: true,
        action: 'NONE',
      });
      return;
    }
    const next = this.state.open.find((o) => o.dueDate > this.input.date);
    const whole = next ? owed(next, 'INTEREST') : ZERO;
    if (
      direct &&
      next &&
      whole.gt(0) &&
      (close(target, whole) || close(target, a.fixed.plus(whole)))
    ) {
      put({
        code: 'INTEREST_WHOLE_INSTALLMENT',
        title: 'El extracto trae los intereses de toda la cuota',
        text: `Los ${fmtMoney(target)} son los intereses completos de la cuota del ${longDateEs(next.dueDate)}. FerFinance cuenta solo los causados hasta el ${longDateEs(this.input.date)}: ${fmtMoney(this.parts.INTEREST)}.`,
        certainty,
        harmless: true,
        action: 'NONE',
      });
      return;
    }

    // Con el capital del banco si es distinto: los intereses corren sobre él.
    const principalGap = this.gapOf('PRINCIPAL') ?? ZERO;
    const base = principalGap.abs().gt(reconcileTolerance())
      ? a.base.plus(principalGap)
      : a.base;
    if (base.lte(0)) return;
    const b: AccrualDetail = { ...a, base };
    if (!base.eq(a.base) && close(target, interestWith(b))) {
      put({
        code: 'INTEREST_FROM_PRINCIPAL',
        title: 'Los intereses cambian por el capital',
        text: `Calculados sobre el capital del banco, ${says}. La diferencia sale del capital, no de la tasa ni de los días.`,
        certainty,
        harmless: true,
        action: 'NONE',
      });
      return;
    }
    // Un pago adelantado: los días no se pueden contar hasta la fecha del extracto.
    if (a.to === this.input.date) {
      const options = this.dayCountsFor(b, target);
      if (options.length) {
        put({ ...this.dayCountCause(options, says), certainty });
        return;
      }
      const simple = this.proportional(b, target);
      if (simple) {
        put({
          code: 'SIMPLE_INTEREST',
          title: 'El banco cobra los días en proporción',
          text: `Con la tasa del mes repartida por los días que van (interés simple)${simple.extraDay ? ` y contando un día ${simple.extraDay > 0 ? 'más' : 'menos'}` : ''}, ${says}. FerFinance la cuenta compuesta, que da un poco menos a mitad de mes. No es un error: al completar el mes las dos dan lo mismo.`,
          certainty,
          harmless: true,
          action: 'NONE',
        });
        return;
      }
      const days = this.daysFor(b, target);
      if (days !== null) {
        const mine = daysBetween(a.from, a.to);
        const one = Math.abs(days - mine) === 1;
        put({
          code: 'INTEREST_DAYS',
          title: `El banco cuenta ${plural(Math.abs(days - mine), 'día', 'días')} ${days > mine ? 'más' : 'menos'}`,
          text: `FerFinance cuenta ${plural(mine, 'día', 'días')} de intereses, del ${longDateEs(a.from)} al ${longDateEs(a.to)}. Con ${plural(days, 'día', 'días')} ${says}. ${
            one
              ? 'Es usual: muchos bancos cuentan también el primer o el último día.'
              : 'Revisa la fecha de corte del extracto y el día en que el banco aplicó tu último pago.'
          }`,
          certainty,
          harmless: one,
          action: one ? 'NONE' : 'CORRECT',
        });
        return;
      }
    }
    // Sin el renglón de intereses del extracto no se sabe si la diferencia es de intereses: no se despeja una tasa.
    if (direct) this.otherRate(b, target, put);
  }

  /** ¿Con qué otras formas de contar los días da lo del banco? */
  private dayCountsFor(a: AccrualDetail, target: Dec): DayCount[] {
    if (this.input.history.loan.system === 'MANUAL') return [];
    return DAY_COUNT_ORDER.filter(
      (dayCount) =>
        dayCount !== a.prep.dayCount &&
        close(target, interestWith({ ...a, prep: { ...a.prep, dayCount } })),
    );
  }

  /** ¿El banco reparte la tasa del mes por días, sin componer? A veces cuenta también el primer día. */
  private proportional(
    a: AccrualDetail,
    target: Dec,
  ): { extraDay: number } | null {
    const real = daysBetween(a.from, a.to);
    const thirty = days30E360(a.from, a.to);
    const periods = Math.floor(gridPositionOf(a.prep, a.from).toNumber());
    const length = daysBetween(
      gridDateOf(a.prep, periods),
      gridDateOf(a.prep, periods + 1),
    );
    const em = a.prep.rate!.em;
    const base = a.fixed.plus(a.carry);
    for (const extraDay of [0, 1, -1]) {
      if (real + extraDay < 1) continue;
      const factors = [
        em.times(thirty + extraDay).div(30),
        em.times(real + extraDay).div(30),
        a.prep.i.times(real + extraDay).div(length),
      ];
      if (factors.some((f) => close(target, base.plus(cents(a.base.times(f))))))
        return { extraDay };
    }
    return null;
  }

  /** ¿Con cuántos días de intereses da lo del banco? Solo si un día se distingue del redondeo. */
  private daysFor(a: AccrualDetail, target: Dec): number | null {
    const mine = daysBetween(a.from, a.to);
    const at = (n: number) => interestWith(a, { to: addDaysKey(a.from, n) });
    if (
      at(mine + 1)
        .minus(at(mine))
        .lt(minDayInterest())
    )
      return null;
    for (let shift = 1; shift <= MAX_DAYS_SHIFT; shift++)
      for (const n of [mine + shift, mine - shift])
        if (n >= 0 && close(target, at(n))) return n;
    return null;
  }

  /** La tasa que sale de los intereses del banco. Nunca se cambia sola: hay que confirmarla en el extracto. */
  private otherRate(
    a: AccrualDetail,
    target: Dec,
    put: (cause: Omit<ReconcileCause, 'concepts' | 'amount'>) => void,
  ) {
    const running = target.minus(a.fixed).minus(a.carry);
    const years = yearsBetween(a.prep, a.from, a.to);
    if (running.lte(0) || years.lte(0) || a.base.lte(0)) return;
    const mine = a.prep.rate!.ea;
    const ea = ONE.plus(running.div(a.base)).pow(ONE.div(years)).minus(ONE);
    // Muy lejos de la tasa anotada: es otra cosa (días, un cargo dentro de los intereses…).
    if (ea.gt(mine.times(2)) || ea.lt(mine.div(2)) || ea.gt(ONE)) return;
    const near = ea.minus(mine).abs().lt('0.001');
    put(
      near
        ? {
            code: 'RATE',
            title: 'Es la misma tasa con más decimales',
            text: `Con los intereses del banco la tasa sería ${fmtEA(ea, 3)} y en FerFinance está en ${fmtEA(mine, 3)} Es la misma tasa, que el banco guarda con más decimales.`,
            certainty: 'LIKELY',
            harmless: true,
            action: 'NONE',
          }
        : {
            code: 'RATE',
            title: 'La tasa puede ser otra',
            text: `Con los intereses del banco la tasa sería de unos ${fmtEA(ea)} y en FerFinance está en ${fmtEA(mine)} Mira la tasa del extracto: si es distinta, cámbiala en «Cambiar condiciones».`,
            certainty: 'CHECK',
            harmless: false,
            action: 'CHANGE_TERMS',
          },
    );
  }

  /** Seguros u otros cargos. */
  private charge(kind: 'INSURANCE' | 'FEES') {
    if (!this.off(kind)) return;
    const target = this.known[kind]!;
    const mine = this.parts[kind];
    const gap = target.minus(mine);
    if (gap.abs().lte(this.roundingLimit(kind))) return;
    const insurance = kind === 'INSURANCE';
    const put = (cause: Omit<ReconcileCause, 'concepts' | 'amount'>) => {
      this.parts = { ...this.parts, [kind]: target };
      this.add({ ...cause, concepts: [kind], amount: moneyStr(gap) });
    };
    const next = this.state.open.find((o) => o.dueDate > this.input.date);
    const coming = next ? owed(next, kind) : ZERO;
    if (gap.gt(0) && next && coming.gt(0)) {
      const grid = gridOf(this.state.loan);
      const periods = Math.ceil(gridPositionOf(grid, next.dueDate).toNumber());
      const start = gridDateOf(grid, periods - 1);
      const real = new D(daysBetween(start, this.input.date));
      const values: [Dec, string][] = [
        [coming, 'completo'],
        [
          cents(coming.times(real).div(daysBetween(start, next.dueDate))),
          'por los días que van',
        ],
        [cents(coming.times(real).div(30)), 'por los días que van'],
      ];
      const hit = values.find(
        ([v]) => v.gt(0) && (close(target, mine.plus(v)) || close(target, v)),
      );
      if (hit) {
        put({
          code: 'CHARGE_RUNNING',
          title: insurance
            ? 'Es el seguro del periodo que va corriendo'
            : 'Es el cargo del periodo que va corriendo',
          text: `Es ${insurance ? 'el seguro' : 'el cargo'} de la cuota del ${longDateEs(next.dueDate)}, ${hit[1]}. FerFinance lo cuenta en esa cuota y no en lo que debes ese día: no se paga dos veces.`,
          certainty: 'EXACT',
          harmless: true,
          action: 'NONE',
        });
        return;
      }
    }
    if (gap.gt(0)) {
      const has = (this.input.history.loan.charges ?? []).some(
        (c) => isInsurance(c.type) === insurance,
      );
      put(
        has
          ? {
              code: 'CHARGE_VALUE',
              title: insurance
                ? 'El seguro vale distinto'
                : 'Los cargos valen distinto',
              text: `El banco cobra ${fmtMoney(target)} de ${CONCEPT_ES[kind]} y FerFinance tiene ${fmtMoney(mine)}${coming.gt(0) ? ` (y ${fmtMoney(coming)} en la próxima cuota)` : ''}. Revisa en el extracto qué incluye ese valor.`,
              certainty: 'CHECK',
              harmless: false,
              action: 'CORRECT',
            }
          : {
              code: 'CHARGE_MISSING',
              title: insurance
                ? 'Este crédito no tiene seguros en FerFinance'
                : 'Hay cargos que no están en FerFinance',
              text: `El banco cobra ${fmtMoney(target)} de ${CONCEPT_ES[kind]} y en FerFinance este crédito no ${insurance ? 'tiene seguros anotados' : 'los tiene anotados'}. Si los cobra en todas las cuotas, agrégalos en «Cambiar condiciones» para que la cuota y el total salgan bien.`,
              certainty: 'CHECK',
              harmless: false,
              action: 'CHANGE_TERMS',
            },
      );
      return;
    }
    if (target.lte(reconcileTolerance()) && insurance)
      put({
        code: 'CHARGE_NOT_SHOWN',
        title: 'El extracto no trae el seguro que va corriendo',
        text: `FerFinance suma ${fmtMoney(mine)} de seguros ya causados. El banco los cobra en la próxima cuota y no los pone en el extracto.`,
        certainty: 'LIKELY',
        harmless: true,
        action: 'NONE',
      });
    else
      put({
        code: 'CHARGE_VALUE',
        title: insurance
          ? 'El seguro vale distinto'
          : 'FerFinance tiene más cargos que el banco',
        text: `FerFinance tiene ${fmtMoney(mine)} de ${CONCEPT_ES[kind]} y el banco ${target.isZero() ? 'ninguno' : fmtMoney(target)}. Si ya los pagaste o no existen, la corrección deja lo del extracto.`,
        certainty: 'CHECK',
        harmless: false,
        action: 'CORRECT',
      });
  }

  private lateInterest() {
    if (!this.off('LATE_INTEREST')) return;
    const target = this.known.LATE_INTEREST!;
    const mine = this.parts.LATE_INTEREST;
    const gap = target.minus(mine);
    const overdue = this.state.open.filter((o) => o.dueDate < this.input.date);
    this.parts = { ...this.parts, LATE_INTEREST: target };
    this.add(
      gap.gt(0)
        ? {
            code: 'LATE_NOT_RECORDED',
            title: 'El banco cobra intereses de mora',
            text: `El banco cobra ${fmtMoney(target)} de mora${overdue.length ? `, por la cuota que venció el ${longDateEs(overdue[0].dueDate)}` : ''}. FerFinance no calcula la mora: solo tiene la que tú anotas${mine.gt(0) ? ` (${fmtMoney(mine)})` : ''}. La corrección la agrega.`,
            certainty: 'LIKELY',
            harmless: false,
            concepts: ['LATE_INTEREST'],
            amount: moneyStr(gap),
            action: 'CORRECT',
          }
        : {
            code: 'LATE_LOWER',
            title: 'El banco cobra menos mora',
            text: `FerFinance tiene ${fmtMoney(mine)} de mora y el banco ${target.isZero() ? 'ninguna' : fmtMoney(target)}. Quizá ya la pagaste o no te la cobraron: la corrección deja la del extracto.`,
            certainty: 'CHECK',
            harmless: false,
            concepts: ['LATE_INTEREST'],
            amount: moneyStr(gap),
            action: 'CORRECT',
          },
    );
  }

  /** La próxima cuota si se cumple la causa que cambió el estado (con el pago que falta, por ejemplo). */
  private nextThen(): OpenInstallment | null {
    if (!this.stateCause) return null;
    return this.state.open.find((o) => o.dueDate >= this.input.date) ?? null;
  }

  /** La cuota de FerFinance que el banco tiene como la próxima, si es una más adelante. */
  private laterInBank(next: OpenInstallment): OpenInstallment | null {
    const bank = this.input.nextDueDate;
    if (!bank) return null;
    return (
      this.input.state.open.find(
        (o) => o.dueDate > next.dueDate && sameDue(o.dueDate, bank),
      ) ?? null
    );
  }

  private nextPayment() {
    const target = this.input.nextPayment;
    if (!target) return;
    const { date } = this.input;
    const open = this.input.state.open;
    const next = open.find((o) => o.dueDate >= date);
    const concepts: ReconcileConcept[] = ['NEXT_PAYMENT'];
    if (!next) {
      if (target.gt(reconcileTolerance()))
        this.add({
          code: 'NEXT_NONE',
          title: 'En FerFinance no quedan cuotas por venir',
          text: `El banco espera una cuota de ${fmtMoney(target)} y en FerFinance no queda ninguna después del ${longDateEs(date)}.`,
          certainty: 'CHECK',
          harmless: false,
          concepts,
          amount: moneyStr(target),
          action: 'CHECK_STATEMENT',
        });
      return;
    }
    const mine = owedTotal(next);
    const gap = target.minus(mine);
    if (close(target, mine)) return;
    const then = this.nextThen();
    if (then && close(target, owedTotal(then))) {
      this.stateCause!.concepts.push('NEXT_PAYMENT');
      return;
    }
    const later = this.laterInBank(next);
    if (later && close(target, owedTotal(later))) {
      this.nextIsLater = true;
      return;
    }
    const add = (cause: Omit<ReconcileCause, 'concepts' | 'amount'>) =>
      this.add({ ...cause, concepts, amount: moneyStr(gap) });

    if (next.partial && close(target, cents(next.amount))) {
      add({
        code: 'NEXT_FULL_INSTALLMENT',
        title: 'El banco muestra la cuota completa',
        text: `La cuota del ${longDateEs(next.dueDate)} es de ${fmtMoney(next.amount)} y ya pagaste ${fmtMoney(cents(next.amount).minus(mine))}: en FerFinance falta ${fmtMoney(mine)}.`,
        certainty: 'EXACT',
        harmless: true,
        action: 'NONE',
      });
      return;
    }
    const overdue = open.filter((o) => o.dueDate < date);
    const late = this.known.LATE_INTEREST ?? ZERO;
    const past = sumDec(overdue.map(owedTotal));
    if (
      past.gt(0) &&
      (close(target, mine.plus(past)) ||
        close(target, mine.plus(past).plus(late)))
    ) {
      add({
        code: 'NEXT_WITH_OVERDUE',
        title: 'El banco suma lo vencido',
        text: `El banco pide la próxima cuota (${fmtMoney(mine)}) y lo vencido (${fmtMoney(past)}) en un solo pago. FerFinance los muestra por separado.`,
        certainty: 'EXACT',
        harmless: true,
        action: 'NONE',
      });
      return;
    }
    // Una primera cuota más alta que las demás porque trae cargos que las otras no: el banco cobra la de siempre.
    const after = open.find((o) => o.dueDate > next.dueDate);
    const likeTheRest =
      !!after && !next.partial && close(target, owedTotal(after));
    const extra = after ? owed(next, 'FEES').minus(owed(after, 'FEES')) : ZERO;
    const onlyThisOne = () =>
      add({
        code: 'NEXT_FIRST_DIFFERENT',
        title: 'Solo cambia la próxima cuota',
        text: `Las cuotas siguientes sí dan ${fmtMoney(target)}. La del ${longDateEs(next.dueDate)} da ${fmtMoney(mine)}${
          extra.gt(reconcileTolerance())
            ? ` porque suma ${fmtMoney(extra)} de cargos que las demás no tienen. Si ese valor es el seguro que ya viene en la cuota, la corrección lo pone donde va`
            : ' por los días o los intereses que ya venían causados'
        }.`,
        certainty: 'EXACT',
        harmless: false,
        action: 'CORRECT',
      });
    if (likeTheRest && extra.gt(reconcileTolerance())) return onlyThisOne();
    const insurance = owed(next, 'INSURANCE');
    const fees = owed(next, 'FEES');
    const without = [insurance, fees, insurance.plus(fees)].find(
      (v) => v.gt(0) && close(target, mine.minus(v)),
    );
    if (without) {
      add({
        code: 'NEXT_WITHOUT_CHARGES',
        title: 'El banco muestra la cuota sin seguros ni cargos',
        text: `La cuota del ${longDateEs(next.dueDate)} es de ${fmtMoney(mine)} con ${fmtMoney(without)} de seguros y cargos. El extracto muestra solo el resto.`,
        certainty: 'EXACT',
        harmless: true,
        action: 'NONE',
      });
      return;
    }
    if (gap.abs().lt(pesosTolerance(100))) {
      // Muchos bancos redondean la cuota a la decena, a la cincuentena o a la centena.
      const step = [1, 10, 50, 100].find(
        (m) =>
          target.mod(pesosTolerance(m)).isZero() &&
          gap.abs().lt(pesosTolerance(m)),
      );
      if (step || gap.abs().lte(pesosTolerance(5))) {
        this.small.push({ concept: 'NEXT_PAYMENT', gap });
        return;
      }
    }
    if (likeTheRest) return onlyThisOne();
    add({
      code: 'NEXT_VALUE',
      title: 'La próxima cuota es distinta',
      text: `El banco cobra ${fmtMoney(gap.abs())} ${gap.gt(0) ? 'más' : 'menos'} en la próxima cuota. Puede ser un seguro o un cargo que no está en FerFinance, o que la cuota cambió: mira el detalle en el extracto.`,
      certainty: 'CHECK',
      harmless: false,
      action: 'CORRECT',
    });
  }

  private nextDueDate() {
    const target = this.input.nextDueDate;
    if (!target) return;
    const { date } = this.input;
    const open = this.input.state.open;
    const next = open.find((o) => o.dueDate >= date);
    if (!next || next.dueDate === target) return;
    const mine = next.dueDate;
    if (this.nextThen()?.dueDate === target) {
      this.stateCause!.concepts.push('NEXT_DUE_DATE');
      return;
    }
    const add = (cause: Omit<ReconcileCause, 'concepts' | 'amount'>) =>
      this.add({ ...cause, concepts: ['NEXT_DUE_DATE'], amount: null });
    const weekday = new Date(`${mine}T12:00:00Z`).getUTCDay();
    if (sameDue(mine, target) && (weekday <= 1 || weekday === 6)) {
      add({
        code: 'DUE_WEEKEND',
        title: 'El banco corrió la fecha',
        text: `El ${longDateEs(mine)} cae ${weekday === 6 ? 'sábado' : weekday === 0 ? 'domingo' : 'lunes, que puede ser festivo'}: el banco pone el ${longDateEs(target)}.`,
        certainty: 'LIKELY',
        harmless: true,
        action: 'NONE',
      });
      return;
    }
    if (this.laterInBank(next)) {
      const concepts: ReconcileConcept[] = this.nextIsLater
        ? ['NEXT_PAYMENT', 'NEXT_DUE_DATE']
        : ['NEXT_DUE_DATE'];
      const known = this.causes.find(
        (c) => c.code === 'PAYMENT_MISSING' || c.code === 'REST_NOT_OWED',
      );
      if (known) known.concepts.push(...concepts);
      else
        this.add({
          code: 'DUE_ALREADY_PAID',
          title: `El banco ya da por pagada la cuota del ${longDateEs(mine)}`,
          text: `La próxima cuota del banco es la del ${longDateEs(target)}. ${next.partial ? `En FerFinance a la del ${longDateEs(mine)} le faltan ${fmtMoney(owedTotal(next))}: la corrección la da por pagada, como el banco.` : `Si ya pagaste la del ${longDateEs(mine)}, regístrala.`}`,
          certainty: 'LIKELY',
          harmless: false,
          concepts,
          amount: null,
          action: next.partial ? 'CORRECT' : 'REGISTER_PAYMENT',
        });
      return;
    }
    const earlier = [...this.input.state.complete].some(
      (k) => k < mine && sameDue(k, target),
    );
    const overdue = open.some(
      (o) => o.dueDate < mine && sameDue(o.dueDate, target),
    );
    if (earlier || overdue) {
      const known = this.causes.find((c) => c.code === 'PAYMENT_NOT_IN_BANK');
      if (known) known.concepts.push('NEXT_DUE_DATE');
      else
        add({
          code: 'DUE_STILL_PENDING',
          title: `El banco todavía espera la cuota del ${longDateEs(target)}`,
          text: overdue
            ? 'Esa cuota también está vencida en FerFinance: el banco la pide primero.'
            : 'En FerFinance esa cuota ya está pagada. Si el pago es reciente, espera el próximo extracto; si no, pregúntale al banco.',
          certainty: 'LIKELY',
          harmless: overdue,
          action: overdue ? 'NONE' : 'WAIT',
        });
      return;
    }
    add({
      code: 'DUE_OTHER_DAY',
      title: 'El banco cobra otro día',
      text: `En FerFinance la próxima cuota vence el ${longDateEs(mine)} y en el banco el ${longDateEs(target)}. La corrección usa la fecha del banco.`,
      certainty: 'CHECK',
      harmless: false,
      action: 'CORRECT',
    });
  }

  /** Lo que quedó sin causa: el redondeo, el capital que no cuadra y lo que no se pudo explicar. */
  private leftovers() {
    for (const k of ALLOCATION_BUCKETS) {
      if (!this.off(k)) continue;
      const gap = this.gapOf(k)!;
      if (gap.abs().lte(this.roundingLimit(k))) {
        this.small.push({ concept: k, gap });
        this.parts = { ...this.parts, [k]: this.known[k]! };
      }
    }
    if (this.off('PRINCIPAL')) this.principalUnexplained();
    const unknown = ALLOCATION_BUCKETS.filter((k) => this.off(k));
    if (unknown.length) {
      this.add({
        code: 'UNKNOWN',
        title: 'No encontré la causa exacta',
        text: `Probé los pagos, los días, la tasa y los seguros, y ninguno da exactamente ${unknown.length === 1 ? `lo del banco en ${CONCEPT_ES[unknown[0]]}` : 'lo del banco'}. Compara los movimientos del extracto con los pagos que tienes registrados.`,
        certainty: 'CHECK',
        harmless: false,
        concepts: [...unknown],
        amount: moneyStr(sumDec(unknown.map((k) => this.gapOf(k)!))),
        action: 'CHECK_STATEMENT',
      });
      for (const k of unknown)
        this.parts = { ...this.parts, [k]: this.known[k]! };
    }
    this.totalLeft();
    if (this.small.length)
      this.add({
        code: 'ROUNDING',
        title: 'Es redondeo',
        text: `${this.small.length === 1 ? 'Es una diferencia' : 'Son diferencias'} de pocos ${activeCurrency() === 'COP' ? 'pesos' : 'centavos'} (${fmtMoney(this.small.reduce((m, s) => (s.gap.abs().gt(m) ? s.gap.abs() : m), ZERO))}${this.small.length === 1 ? '' : ' la mayor'}): el banco redondea y FerFinance cuenta centavos. No hace falta corregir.`,
        certainty: 'LIKELY',
        harmless: true,
        concepts: this.small.map((s) => s.concept),
        amount: moneyStr(sumDec(this.small.map((s) => s.gap))),
        action: 'NONE',
      });
  }

  private principalUnexplained() {
    const gap = this.gapOf('PRINCIPAL')!;
    this.parts = { ...this.parts, PRINCIPAL: this.known.PRINCIPAL! };
    this.add(
      gap.lt(0)
        ? {
            code: 'PRINCIPAL_LOWER',
            title: 'El banco tiene menos capital',
            text: `Son ${fmtMoney(gap.abs())} menos y no es el valor de una cuota. Si hiciste un abono o un pago que no está en FerFinance, regístralo; si no, el capital se anotó de más al crear el crédito y la corrección lo arregla.`,
            certainty: 'CHECK',
            harmless: false,
            concepts: ['PRINCIPAL'],
            amount: moneyStr(gap),
            action: 'CORRECT',
          }
        : {
            code: 'PRINCIPAL_HIGHER',
            title: 'El banco tiene más capital',
            text: `Son ${fmtMoney(gap)} más y no es el valor de un pago tuyo. Puede que parte de un pago se fuera a intereses, seguros o mora, o que el capital se anotara de menos al crear el crédito. La corrección deja el del banco.`,
            certainty: 'CHECK',
            harmless: false,
            concepts: ['PRINCIPAL'],
            amount: moneyStr(gap),
            action: 'CORRECT',
          },
    );
  }

  /** El total: ¿queda explicado con las causas de cada concepto? */
  private totalLeft() {
    const { total, known, ours } = this.input;
    if (!total || this.totalExplained || close(total, sumParts(ours))) return;
    const explained = sumParts({ ...this.parts, ...known });
    const rest = total.minus(explained);
    if (rest.abs().lte(reconcileTolerance())) {
      for (const c of this.causes)
        if (
          c.amount !== null &&
          c.code !== 'OTHER_CONCEPT' &&
          c.concepts.some((k) =>
            (ALLOCATION_BUCKETS as readonly string[]).includes(k),
          )
        )
          c.concepts.push('TOTAL');
      if (!this.causes.some((c) => c.concepts.includes('TOTAL')))
        this.small.push({
          concept: 'TOTAL',
          gap: total.minus(sumParts(ours)),
        });
      return;
    }
    const typed = sumDec(Object.values(known));
    if (
      ALLOCATION_BUCKETS.every((k) => known[k] !== undefined) ||
      typed.gt(total.plus(reconcileTolerance()))
    ) {
      this.add({
        code: 'STATEMENT_SUM',
        title: 'El extracto no suma',
        text: `Lo que escribiste suma ${fmtMoney(typed)} y el saldo total dice ${fmtMoney(total)}. Revisa si falta un concepto o si un valor quedó mal copiado.`,
        certainty: 'CHECK',
        harmless: false,
        concepts: ['TOTAL'],
        amount: moneyStr(rest),
        action: 'CHECK_STATEMENT',
      });
      return;
    }
    if (rest.abs().lte(totalRounding())) {
      this.small.push({ concept: 'TOTAL', gap: rest });
      return;
    }
    const next = this.state.open.find((o) => o.dueDate > this.input.date);
    const running = (['INSURANCE', 'FEES'] as const).find(
      (k) =>
        next &&
        known[k] === undefined &&
        owed(next, k).gt(0) &&
        close(rest, owed(next, k)),
    );
    if (next && running) {
      this.add({
        code: 'CHARGE_RUNNING',
        title:
          running === 'INSURANCE'
            ? 'Es el seguro del periodo que va corriendo'
            : 'Es el cargo del periodo que va corriendo',
        text: `Lo que falta para el saldo total es ${running === 'INSURANCE' ? 'el seguro' : 'el cargo'} de la cuota del ${longDateEs(next.dueDate)} (${fmtMoney(rest)}). FerFinance lo cuenta en esa cuota y no en lo que debes ese día: no se paga dos veces.`,
        certainty: 'LIKELY',
        harmless: true,
        concepts: ['TOTAL'],
        amount: moneyStr(rest),
        action: 'NONE',
      });
      return;
    }
    this.add({
      code: 'UNKNOWN',
      title: 'Falta saber en qué está la diferencia',
      text: `Al total le ${rest.gt(0) ? 'sobran' : 'faltan'} ${fmtMoney(rest.abs())}. Escribe también el capital, los intereses y los seguros del extracto para saber de dónde sale.`,
      certainty: 'CHECK',
      harmless: false,
      concepts: ['TOTAL'],
      amount: moneyStr(rest),
      action: 'CHECK_STATEMENT',
    });
  }
}

/** Las causas probables de las diferencias, de la más segura a la menos. Vacío si no encontró diferencias. */
export function explainDifferences(input: CauseInput): ReconcileCause[] {
  return new CauseFinder(input).run();
}
