import {
  ALLOCATION_BUCKETS,
  type AllocationBucket,
  type BucketAmounts,
} from './allocation';
import { isInsurance, type ChargeSpec } from './charges';
import { dayOfKey, longDateEs, type DateKey } from './dates';
import {
  cents,
  dec,
  HUNDRED,
  maxDec,
  minDec,
  moneyStr,
  sumDec,
  ZERO,
  type Dec,
} from './decimal';
import { EngineError, info, warning, type EngineMessage } from './errors';
import { withContractPeriods } from './extra-payment';
import { fmtMoney, plural } from './format';
import {
  positionOf,
  stateAt,
  type LoanHistory,
  type LoanState,
} from './loan-state';
import type { OpenInstallment } from './payment-plan';
import {
  readStatement,
  reconcile,
  type BankStatement,
  type ReadStatement,
  type ReconcileResult,
} from './reconcile';
import {
  accrualDetail,
  appliedWhenPaid,
  reconcileTolerance,
  sameDue,
  type ReconcileCause,
  type ReconcileCauseCode,
  type ReconcileConcept,
} from './reconcile-causes';
import {
  buildSchedule,
  gridDateOf,
  gridOf,
  gridPositionOf,
  interestOver,
  prepareLoan,
  type Grid,
} from './schedule';
import type { DayCount, LoanSpec, ScheduleResult } from './types';

/**
 * La corrección de un crédito con los datos del extracto: unas condiciones nuevas que empiezan con el saldo del banco y
 * siguen con la misma cuota, tasa y fechas. Aquí solo se calculan, con su antes y después: guardarlas es otro paso y
 * solo si la persona lo confirma. Nunca toca pagos ni movimientos.
 *
 * Lo que sostiene: con los mismos números de FerFinance, la tabla corregida es la misma, centavo por centavo.
 */

/** La próxima cuota del banco es distinta: dejar la de FerFinance, cambiar solo esa o cambiar todas las que faltan. */
export const INSTALLMENT_CHOICES = ['KEEP', 'NEXT', 'ALL'] as const;
export type InstallmentChoice = (typeof INSTALLMENT_CHOICES)[number];

export interface CorrectionOptions {
  installment?: InstallmentChoice | null;
  /** Contar los días como el banco, si eso explica la diferencia (por defecto, sí). */
  bankDayCount?: boolean | null;
}

export interface CorrectionInput {
  statement: BankStatement;
  history: LoanHistory;
  /** El crédito ese día con las cuotas guardadas. Si no se da, se vuelve a armar con la historia. */
  state?: LoanState;
  options?: CorrectionOptions;
}

/** Cómo está un crédito ese día: lo que se debe y lo que viene. Plata en texto. */
export interface CorrectionView {
  principal: string;
  interest: string;
  lateInterest: string;
  insurance: string;
  fees: string;
  currentDebt: string;
  nextDueDate: DateKey | null;
  /** Lo que falta de la próxima cuota. */
  nextPayment: string | null;
  /** La cuota de siempre (la próxima puede traer algo de más). */
  installment: string | null;
  /** Cuotas por pagar, con las vencidas. */
  installments: number;
  overdue: number;
  endDate: DateKey | null;
  futureInterest: string;
  futureCharges: string;
  projectedTotal: string;
}

export interface CorrectionPlan {
  date: DateKey;
  /** Las condiciones corregidas. Los pagos de antes ya están en el saldo. */
  loan: LoanSpec;
  /** Desde qué día rigen: el del extracto o, si la cuota del periodo ya está pagada, el de esa cuota. */
  startsOn: DateKey;
  schedule: ScheduleResult;
  before: CorrectionView;
  after: CorrectionView;
  /** La comparación con el extracto después de corregir, con el porqué de lo que siga distinto. */
  check: Pick<ReconcileResult, 'rows' | 'status' | 'causes'>;
  /** Lo que la persona puede escoger. */
  choices: {
    installment: {
      bank: string;
      ours: string;
      selected: InstallmentChoice;
      options: InstallmentChoice[];
    } | null;
    dayCount: { bank: DayCount; ours: DayCount; selected: boolean } | null;
  };
  /** Cuotas sin pagar que el banco ya no espera: la corrección las quita. */
  dropped: { dueDate: DateKey; left: string; partial: boolean }[];
  messages: EngineMessage[];
}

/** Una cuota de antes que sigue sin pagar, con lo que le falta. */
interface Old {
  dueDate: DateKey;
  parts: BucketAmounts;
}

interface PendingCharge {
  spec: ChargeSpec;
  /** Lo causado que cobra la próxima cuota. */
  accrued: Dec;
}

/** En estas causas el extracto cuenta otra cosa y no hay nada que corregir: vale lo de FerFinance. */
const NOT_AN_ERROR: readonly ReconcileCauseCode[] = [
  'INTEREST_NOT_SHOWN',
  'INTEREST_WHOLE_INSTALLMENT',
  'SIMPLE_INTEREST',
  'INTEREST_DAYS',
  'RATE',
  'DAY_COUNT',
  'CHARGE_NOT_SHOWN',
];

/** La última cuota ajusta lo que sobre, como en el banco; si le queda más de media cuota extra, son más cuotas. */
const LAST_INSTALLMENT_MARGIN = '1.5';

const cannot = (text: string, field?: string) =>
  new EngineError('CANNOT_CORRECT', text, field);

const owed = (o: OpenInstallment, k: AllocationBucket): Dec =>
  cents(o.owed[k] ?? 0);

const leftOf = (o: OpenInstallment): Dec =>
  sumDec(ALLOCATION_BUCKETS.map((k) => owed(o, k)));

const sumOf = (list: Old[], k: AllocationBucket): Dec =>
  sumDec(list.map((o) => o.parts[k]));

const note = (text: string): EngineMessage => info('CORRECTION', text);
const alert = (text: string): EngineMessage => warning('CORRECTION', text);

/** Baja un concepto de las cuotas de antes, de la más nueva a la más vieja. Devuelve lo que no cupo. */
function lower(list: Old[], k: AllocationBucket, by: Dec): Dec {
  let left = by;
  for (const o of [...list].reverse()) {
    const take = minDec(o.parts[k], left);
    o.parts[k] = o.parts[k].minus(take);
    left = left.minus(take);
  }
  return left;
}

/** Lo que se debe y lo que viene en un estado del crédito. */
function viewOf(state: LoanState): CorrectionView {
  const p = positionOf(state);
  const old = state.loan.arrears?.length ?? 0;
  const usual = state.open.filter((o) => (o.seq ?? 0) > old);
  const typical = usual[1] ?? usual[0] ?? state.open[0];
  const next = state.open.find((o) => o.dueDate >= state.date) ?? null;
  return {
    principal: p.principal,
    interest: p.interest,
    lateInterest: p.lateInterest,
    insurance: p.insurance,
    fees: p.fees,
    currentDebt: p.currentDebt,
    nextDueDate: next?.dueDate ?? null,
    nextPayment: next ? moneyStr(leftOf(next)) : null,
    installment: typical ? moneyStr(cents(typical.amount)) : null,
    installments: state.open.length,
    overdue: state.open.filter((o) => o.dueDate < state.date).length,
    endDate: state.open[state.open.length - 1]?.dueDate ?? null,
    futureInterest: p.futureInterest,
    futureCharges: moneyStr(
      sumDec([
        dec(p.futureInsurance),
        dec(p.futureFees),
        dec(p.futureLateInterest),
      ]),
    ),
    projectedTotal: p.projectedTotal,
  };
}

/** Lo que cobra un cargo en una cuota normal, con ese capital. */
function regularOf(c: ChargeSpec, balance: Dec, original: Dec): Dec {
  if (c.calc === 'FIXED') return cents(c.value);
  return cents(
    dec(c.value)
      .div(HUNDRED)
      .times(c.calc === 'PCT_BALANCE' ? balance : original),
  );
}

class Corrector {
  private readonly loan: LoanSpec;
  private readonly grid: Grid;
  private readonly messages: EngineMessage[] = [];
  /** Cuotas de antes que siguen sin pagar. */
  private readonly old: Old[];
  /** Las que faltan, sin las de antes. */
  private readonly rest: OpenInstallment[];
  private readonly dropped: OpenInstallment[] = [];
  /** Hasta qué día están las cuotas de antes (el del extracto o el de una cuota ya empezada a pagar). */
  private readonly cut: DateKey;
  /** La cuota de FerFinance que corresponde a la próxima del banco. */
  private mine: OpenInstallment | null;
  /** Su lugar en las cuotas de antes: 0 = la primera de estas condiciones. */
  private readonly index: number;
  private readonly first: DateKey;
  private readonly next: Grid;

  constructor(
    private readonly s: ReadStatement,
    private readonly history: LoanHistory,
    private readonly state: LoanState,
    private readonly result: ReconcileResult,
    private readonly options: CorrectionOptions,
  ) {
    // Con el número de cuotas del contrato: así la última ajusta lo que quede, como en el banco.
    this.loan = withContractPeriods(history.loan);
    this.grid = gridOf(this.loan);
    const { date } = s;
    const open = [...state.open].sort((a, b) =>
      a.dueDate < b.dueDate ? -1 : 1,
    );
    // El resto de una cuota que para el banco ya está completa: sin él, el capital da lo mismo.
    const settled = this.has('REST_NOT_OWED') ? open[0] : null;
    if (settled) this.dropped.push(settled);
    const half =
      open.find((o) => o !== settled && o.partial && o.dueDate > date) ?? null;
    if (half && !s.nextDueDate)
      throw cannot(
        `La cuota del ${longDateEs(half.dueDate)} está pagada en parte. Escribe la fecha de la próxima cuota que dice el extracto: con ella se sabe si el banco ya la da por pagada.`,
        'nextDueDate',
      );
    this.cut = [date, half?.dueDate, settled?.dueDate].reduce<DateKey>(
      (a, d) => (d && d > a ? d : a),
      date,
    );
    const paidInBank =
      !!half &&
      s.nextDueDate! > half.dueDate &&
      !sameDue(s.nextDueDate!, half.dueDate);
    if (paidInBank)
      this.dropped.push(
        ...open.filter(
          (o) =>
            o.dueDate > date &&
            o.dueDate <= this.cut &&
            !this.dropped.includes(o),
        ),
      );
    this.old = open
      .filter((o) => o.dueDate <= this.cut && !this.dropped.includes(o))
      .map((o) => ({
        dueDate: o.dueDate,
        parts: {
          LATE_INTEREST: owed(o, 'LATE_INTEREST'),
          INTEREST: owed(o, 'INTEREST'),
          INSURANCE: owed(o, 'INSURANCE'),
          FEES: owed(o, 'FEES'),
          PRINCIPAL: owed(o, 'PRINCIPAL'),
        },
      }));
    this.rest = open.filter((o) => o.dueDate > this.cut);
    this.mine = this.rest[0] ?? null;
    this.first = this.firstDue();
    const from = this.mine?.dueDate ?? this.first;
    this.index = Math.max(
      0,
      gridPositionOf(this.grid, from).toDecimalPlaces(0).toNumber(),
    );
    // Si las cuotas vencen el 31 y la próxima cae en un mes corto, las demás siguen en el 31.
    const day = this.grid.dueDay ?? dayOfKey(this.grid.firstDue);
    const onGrid = this.first === gridDateOf(this.grid, this.index);
    this.next = {
      firstDue: this.first,
      periodMonths: this.grid.periodMonths,
      dueDay: onGrid && dayOfKey(this.first) !== day ? day : null,
    };
  }

  // ---------- Ayudas ----------

  private has(...codes: ReconcileCauseCode[]): boolean {
    return this.result.causes.some((c) => codes.includes(c.code));
  }

  private causeOf(concept: ReconcileConcept) {
    return this.result.causes.find((c) => c.concepts.includes(concept)) ?? null;
  }

  /** De lo que ya se debe hoy, lo que no es de las cuotas de antes ni de las que se quitan. */
  private ofNext(k: 'LATE_INTEREST' | 'FEES'): Dec {
    const p = this.result.position;
    const now = dec(k === 'FEES' ? p.fees : p.lateInterest);
    const gone = sumDec(this.dropped.map((o) => owed(o, k)));
    return maxDec(now.minus(sumOf(this.old, k)).minus(gone), ZERO);
  }

  /** Lo que dice el banco de un concepto, o null si no lo dice o si solo lo cuenta distinto (no es un error). */
  private said(k: AllocationBucket): Dec | null {
    const v = this.s.known[k];
    if (v === undefined) return null;
    const normal = this.result.causes.some(
      (c) =>
        c.harmless && c.concepts.includes(k) && NOT_AN_ERROR.includes(c.code),
    );
    return normal ? null : v;
  }

  // ---------- Fechas ----------

  /** La fecha de la próxima cuota: la del banco si cobra otro día; la de FerFinance si solo la corrió. */
  private firstDue(): DateKey {
    const bank = this.s.nextDueDate;
    if (!this.mine)
      return gridDateOf(
        this.grid,
        Math.floor(gridPositionOf(this.grid, this.cut).toNumber()) + 1,
      );
    const own = this.mine.dueDate;
    if (!bank) return own;
    // El banco espera una de las de antes: las que siguen quedan donde estaban.
    if (
      this.old.some((o) => o.dueDate >= this.s.date && sameDue(o.dueDate, bank))
    )
      return own;
    const same = this.rest.find((o) => sameDue(o.dueDate, bank));
    const cause = this.causeOf('NEXT_DUE_DATE');
    if (same && same !== this.mine) {
      this.dropped.push(...this.rest.splice(0, this.rest.indexOf(same)));
      this.mine = same;
      return same.dueDate;
    }
    if (same) return cause?.code === 'DUE_OTHER_DAY' ? bank : own;
    if (cause?.code === 'DUE_STILL_PENDING') {
      this.messages.push(
        note(
          `Dejé la próxima cuota el ${longDateEs(own)}: la del ${longDateEs(bank)} ya está pagada en FerFinance.`,
        ),
      );
      return own;
    }
    if (bank <= this.s.date)
      throw cannot(
        'El banco espera una cuota el mismo día del extracto. Para corregir, usa un extracto de otro día.',
        'nextDueDate',
      );
    if (this.loan.system === 'CUSTOM')
      throw cannot(
        `Este crédito tiene cuotas personalizadas con sus fechas y el banco cobra el ${longDateEs(bank)}: cámbialas en «Cambiar condiciones».`,
        'nextDueDate',
      );
    return bank;
  }

  // ---------- Saldo ----------

  /** Reparte el capital del banco: primero el de las cuotas de antes y lo demás para las que vienen. */
  private principal(): { total: Dec; left: Dec } {
    const bank = this.s.known.PRINCIPAL;
    if (!bank)
      throw cannot(
        'Para corregir hace falta el capital que dice el extracto.',
        'principal',
      );
    // El extracto muestra aparte el capital vencido: aquí se cuenta todo junto.
    const apart = this.has('OVERDUE_APART')
      ? sumOf(
          this.old.filter((o) => o.dueDate < this.s.date),
          'PRINCIPAL',
        )
      : ZERO;
    const total = bank.plus(apart);
    if (total.lte(0))
      throw cannot(
        'El banco dice que el capital es cero. Si ya terminaste de pagar, registra ese pago con «Cancelar todo».',
        'principal',
      );
    const before = sumOf(this.old, 'PRINCIPAL');
    if (before.gt(total)) lower(this.old, 'PRINCIPAL', before.minus(total));
    return { total, left: total.minus(sumOf(this.old, 'PRINCIPAL')) };
  }

  /** Desde qué día empieza el saldo, los intereses que ya van causados y desde cuándo corren. */
  private interest(
    left: Dec,
    dayCount: DayCount,
  ): { start: DateKey; since: DateKey | null; accrued: Dec } {
    const { date } = this.s;
    const detail = accrualDetail(this.state);
    const paid = this.has('APPLIED_WHEN_PAID')
      ? appliedWhenPaid(this.history, this.state)
      : null;
    const before = sumOf(this.old, 'INTEREST');
    const bank = this.said('INTEREST');
    if (bank && bank.lt(before))
      lower(this.old, 'INTEREST', before.minus(bank));
    const more = bank ? maxDec(bank.minus(before), ZERO) : null;

    // Con una cuota ya empezada a pagar, los intereses hasta ese día van en ella.
    const last = this.old[this.old.length - 1];
    if (last && last.dueDate > date) {
      if (more) last.parts.INTEREST = last.parts.INTEREST.plus(more);
      return { start: last.dueDate, since: null, accrued: ZERO };
    }
    const own = !detail
      ? ZERO
      : paid
        ? maxDec(paid.interest.minus(before), ZERO)
        : detail.carry.plus(
            interestOver(
              { ...detail.prep, dayCount },
              left,
              detail.from,
              detail.to,
            ),
          );
    // La cuota del periodo ya está pagada con sus intereses: los que siguen corren desde su fecha, salvo que el banco
    // aplique el pago el día en que se hace.
    if (detail && detail.to > date && !paid) {
      if (!more || more.lte(reconcileTolerance()))
        return { start: detail.to, since: null, accrued: own };
      const pays = this.state.payments.map((p) => p.date).sort();
      return {
        start: date,
        since: pays[pays.length - 1] ?? null,
        accrued: more,
      };
    }
    // Si el saldo ya se había anotado a mitad de este periodo, corren desde antes de esa fecha.
    const running =
      detail && detail.from === detail.prep.start && detail.prep.accruedSince
        ? detail.prep.accruedSince
        : (detail?.from ?? null);
    const since = paid ? paid.since : running;
    return {
      start: date,
      since: since && since < date ? since : null,
      accrued: more ?? own,
    };
  }

  /** La mora: la de una cuota vencida va con ella. */
  private late(): Dec {
    const mine = this.ofNext('LATE_INTEREST');
    const bank = this.said('LATE_INTEREST');
    if (!bank) return mine;
    const gap = bank.minus(mine).minus(sumOf(this.old, 'LATE_INTEREST'));
    if (gap.gt(0)) {
      const [oldest] = this.old;
      if (!oldest) return mine.plus(gap);
      oldest.parts.LATE_INTEREST = oldest.parts.LATE_INTEREST.plus(gap);
      return mine;
    }
    const take = minDec(mine, gap.neg());
    lower(this.old, 'LATE_INTEREST', gap.neg().minus(take));
    return mine.minus(take);
  }

  // ---------- Seguros y cargos ----------

  /** Un cargo anual o de una sola vez sigue cayendo en la misma cuota aunque la tabla empiece de nuevo. */
  private moved(c: ChargeSpec): ChargeSpec | null {
    if (c.frequency === 'EVERY_PERIOD') return c;
    let k = c.startDate
      ? Math.max(
          0,
          Math.ceil(gridPositionOf(this.grid, c.startDate).toNumber()),
        )
      : 0;
    if (c.endDate && gridDateOf(this.grid, k) > c.endDate) return c;
    if (c.frequency === 'ONCE') {
      if (k < this.index) return null;
    } else {
      const every = Math.max(1, Math.round(12 / this.grid.periodMonths));
      while (k < this.index) k += every;
    }
    const when = gridDateOf(this.next, k - this.index);
    return c.endDate && when > c.endDate ? null : { ...c, startDate: when };
  }

  private charges(left: Dec): {
    list: PendingCharge[];
    other: Dec;
    original: Dec;
  } {
    const original = cents(this.loan.originalPrincipal ?? this.loan.principal);
    // Lo causado lo cobra la primera cuota de las condiciones: si ya pasó, no queda nada causado.
    const firstOpen = this.mine?.dueDate === this.loan.firstDueDate;
    const list: PendingCharge[] = [];
    for (const c of this.loan.charges ?? []) {
      const spec = this.moved(c);
      if (spec)
        list.push({
          spec,
          accrued: firstOpen ? cents(c.accrued ?? 0) : ZERO,
        });
    }
    const of = (insurance: boolean) =>
      list.filter((c) => isInsurance(c.spec.type) === insurance);
    const pending = (insurance: boolean) =>
      sumDec(of(insurance).map((c) => c.accrued));
    let other = maxDec(this.ofNext('FEES').minus(pending(false)), ZERO);
    const fees = this.said('FEES');
    const insurance = this.said('INSURANCE');
    let feesGap = fees
      ? fees.minus(sumOf(this.old, 'FEES')).minus(pending(false)).minus(other)
      : ZERO;
    let insuranceGap = insurance
      ? insurance.minus(sumOf(this.old, 'INSURANCE')).minus(pending(true))
      : ZERO;
    // El seguro anotado en «otros cargos pendientes»: el extracto no lo separa, pero cobra la cuota de siempre.
    const usual = sumDec(
      of(true)
        .filter((c) => c.spec.included && c.spec.frequency === 'EVERY_PERIOD')
        .map((c) => regularOf(c.spec, left, original).minus(c.accrued)),
    );
    if (
      this.has('NEXT_FIRST_DIFFERENT') &&
      !fees &&
      !insurance &&
      other.gt(0) &&
      other.minus(usual).abs().lte(reconcileTolerance())
    ) {
      feesGap = other.neg();
      insuranceGap = other;
    }

    if (feesGap.lt(0)) {
      const take = minDec(other, feesGap.neg());
      other = other.minus(take);
      const rest = this.lowerAccrued(of(false), feesGap.neg().minus(take));
      lower(this.old, 'FEES', rest);
    } else if (feesGap.gt(0))
      other = other.plus(this.raiseAccrued(of(false), feesGap, left, original));

    if (insuranceGap.lt(0))
      lower(
        this.old,
        'INSURANCE',
        this.lowerAccrued(of(true), insuranceGap.neg()),
      );
    else if (insuranceGap.gt(0)) {
      const rest = this.raiseAccrued(of(true), insuranceGap, left, original);
      const [main] = this.activeOf(of(true));
      if (main) {
        main.accrued = main.accrued.plus(rest);
        if (feesGap.lt(0))
          this.messages.push(
            note(
              `Los ${fmtMoney(insuranceGap)} del seguro pasan de «otros cargos pendientes» a «${main.spec.name}»${main.spec.included ? ': ya vienen en la cuota y no se suman aparte' : ''}.`,
            ),
          );
      } else {
        list.push({
          spec: {
            name: 'Seguros del extracto',
            type: 'LIFE_INSURANCE',
            calc: 'FIXED',
            value: moneyStr(rest),
            frequency: 'ONCE',
            startDate: this.first,
            included: false,
          },
          accrued: rest,
        });
        this.messages.push(
          alert(
            `Sumé los ${fmtMoney(rest)} de seguros del extracto a la próxima cuota, una sola vez. Si el banco los cobra en todas, agrégalos después en «Cambiar condiciones».`,
          ),
        );
      }
    }
    return { list, other, original };
  }

  /** Los cargos que cobra la próxima cuota: primero los de todas las cuotas. */
  private activeOf(list: PendingCharge[]): PendingCharge[] {
    const rank = (c: PendingCharge) =>
      c.spec.frequency === 'EVERY_PERIOD' ? 0 : 1;
    return list
      .filter(
        ({ spec }) =>
          (!spec.startDate || spec.startDate <= this.first) &&
          (!spec.endDate || spec.endDate >= this.first),
      )
      .sort((a, b) => rank(a) - rank(b));
  }

  /** Anota lo causado en sus cargos, sin pasar del valor de un periodo. Devuelve lo que no cupo. */
  private raiseAccrued(
    list: PendingCharge[],
    by: Dec,
    left: Dec,
    original: Dec,
  ): Dec {
    let rest = by;
    for (const c of this.activeOf(list)) {
      const room = regularOf(c.spec, left, original).minus(c.accrued);
      const put = minDec(maxDec(room, ZERO), rest);
      c.accrued = c.accrued.plus(put);
      rest = rest.minus(put);
    }
    return rest;
  }

  private lowerAccrued(list: PendingCharge[], by: Dec): Dec {
    let rest = by;
    for (const c of [...list].reverse()) {
      const take = minDec(c.accrued, rest);
      c.accrued = c.accrued.minus(take);
      rest = rest.minus(take);
    }
    return rest;
  }

  // ---------- Cuota ----------

  /** La cuota fija (o el abono fijo a capital) que rige y la de la próxima cuota, si es distinta. */
  private levels(): { level: Dec | null; first: Dec | null } {
    const pick = (r: ScheduleResult) => {
      const v = r.summary.levelInstallment ?? r.summary.principalPart;
      return v === null ? null : dec(v);
    };
    const level = pick(this.state.schedule);
    if (!level) return { level, first: null };
    const from =
      this.index === 0
        ? prepareLoan(this.loan).start
        : gridDateOf(this.grid, this.index - 1);
    const lowers = (this.state.loan.extraPayments ?? []).filter(
      (e) => e.mode === 'REDUCE_INSTALLMENT' && e.date >= from,
    );
    if (
      this.index === 0 &&
      this.loan.firstInstallment !== null &&
      this.loan.firstInstallment !== undefined &&
      !lowers.some((e) => e.date === from)
    )
      return { level, first: cents(this.loan.firstInstallment) };
    // Un abono a mitad del periodo baja la cuota desde la siguiente: la próxima sigue con el valor de antes.
    const midway = lowers.filter((e) => e.date > from);
    if (!midway.length) return { level, first: null };
    const first = pick(
      buildSchedule({
        ...this.state.loan,
        extraPayments: this.state.loan.extraPayments!.filter(
          (e) => !midway.includes(e),
        ),
      }),
    );
    return { level, first: first && !first.eq(level) ? first : null };
  }

  /**
   * Si la cuota salía de la fórmula, los seguros van encima: para dejarla fija se le suman los que cobra igual en
   * todas las cuotas y los demás quedan aparte. La tabla es la misma.
   */
  private asTyped(list: PendingCharge[], left: Dec, original: Dec): Dec {
    let included = ZERO;
    for (const c of list) {
      if (!c.spec.included) continue;
      const regular = regularOf(c.spec, left, original);
      const always =
        c.spec.frequency === 'EVERY_PERIOD' &&
        !c.spec.startDate &&
        !c.spec.endDate &&
        c.spec.calc !== 'PCT_BALANCE' &&
        c.accrued.lte(regular);
      if (always) included = included.plus(regular);
      else c.spec = { ...c.spec, included: false };
    }
    return included;
  }

  /** Con cuántas cuotas: las del contrato, salvo que la última quede mucho más alta que las demás. */
  private withPeriods(spec: LoanSpec): LoanSpec {
    if (spec.system === 'CUSTOM') return { ...spec, periods: null };
    const contract = this.loan.periods
      ? Math.max(1, this.loan.periods - this.index)
      : null;
    if (!contract) return { ...spec, periods: null };
    const kept: LoanSpec = { ...spec, periods: contract };
    if (spec.system === 'AMERICAN') return kept;
    const s = buildSchedule(kept);
    const usual = maxDec(
      dec(this.state.schedule.summary.lastPayment),
      dec(s.summary.typicalPayment),
    );
    if (dec(s.summary.lastPayment).lte(usual.times(LAST_INSTALLMENT_MARGIN)))
      return kept;
    if (spec.system !== 'GERMAN') return { ...spec, periods: null };
    const left = dec(spec.principal).minus(
      sumDec((spec.arrears ?? []).map((a) => cents(a.principal))),
    );
    return {
      ...spec,
      periods: left
        .div(cents(spec.principalPart ?? 1))
        .ceil()
        .toNumber(),
    };
  }

  // ---------- Todo junto ----------

  /** Las condiciones corregidas y lo que se puede escoger. */
  build(): Pick<CorrectionPlan, 'loan' | 'startsOn' | 'choices'> {
    const { date } = this.s;
    const { total, left } = this.principal();
    const ours = this.loan.dayCount ?? 'MONTHLY_UNIFORM';
    const bankDays = this.result.dayCount;
    const useBankDays = !!bankDays && this.options.bankDayCount !== false;
    const dayCount = useBankDays ? bankDays : ours;
    const { start, since, accrued } = this.interest(left, dayCount);
    const late = this.late();
    const { list, other, original } = this.charges(left);
    const { level, first } = this.levels();
    const french =
      this.loan.system === 'FRENCH' || this.loan.system === 'ZERO_INTEREST';
    const typed =
      this.loan.installment !== null &&
      this.loan.installment !== undefined &&
      this.loan.installment !== '';
    const onTop = french && !typed ? this.asTyped(list, left, original) : ZERO;

    let costs = { interest: accrued, late, other };
    // Si solo quedan cuotas de antes, lo que falte se cobra con la última: no hay otra cuota donde ponerlo.
    if (left.isZero() && !this.rest.length && this.old.length) {
      const last = this.old[this.old.length - 1];
      const charge = (insurance: boolean) =>
        sumDec(
          list
            .filter((c) => isInsurance(c.spec.type) === insurance)
            .map((c) => c.accrued),
        );
      last.parts.INTEREST = last.parts.INTEREST.plus(accrued);
      last.parts.LATE_INTEREST = last.parts.LATE_INTEREST.plus(late);
      last.parts.INSURANCE = last.parts.INSURANCE.plus(charge(true));
      last.parts.FEES = last.parts.FEES.plus(charge(false)).plus(other);
      for (const c of list) c.accrued = ZERO;
      costs = { interest: ZERO, late: ZERO, other: ZERO };
    }

    const hasRate = !!this.loan.rate && this.loan.system !== 'ZERO_INTEREST';
    const base: LoanSpec = {
      system: this.loan.system,
      principal: moneyStr(total),
      rate: this.loan.rate ?? null,
      periodMonths: this.grid.periodMonths,
      dayCount,
      startDate: start,
      firstDueDate: this.first,
      dueDay: this.next.dueDay,
      originalPrincipal: moneyStr(original),
      charges: list.map(({ spec, accrued: a }) => ({
        ...spec,
        accrued: a.gt(0) ? moneyStr(a) : null,
      })),
      accrued: {
        interest: moneyStr(costs.interest),
        since: hasRate && costs.interest.gt(0) ? since : null,
        late: moneyStr(costs.late),
        other: moneyStr(costs.other),
      },
      arrears: this.old
        .filter((o) => sumDec(ALLOCATION_BUCKETS.map((k) => o.parts[k])).gt(0))
        .map((o) => ({
          dueDate: o.dueDate,
          principal: moneyStr(o.parts.PRINCIPAL),
          interest: moneyStr(o.parts.INTEREST),
          insurance: moneyStr(o.parts.INSURANCE),
          fees: moneyStr(o.parts.FEES),
          late: moneyStr(o.parts.LATE_INTEREST),
        })),
      installment: french && level ? moneyStr(level.plus(onTop)) : null,
      principalPart:
        this.loan.system === 'GERMAN' && level ? moneyStr(level) : null,
      firstInstallment: first ? moneyStr(first.plus(onTop)) : null,
      customPayments:
        this.loan.system === 'CUSTOM'
          ? this.rest.length
            ? (this.loan.customPayments ?? []).filter(
                (c) => c.dueDate >= this.first,
              )
            : [{ dueDate: this.first, amount: '0' }]
          : undefined,
      customDefault: this.loan.customDefault ?? null,
      allocationOrder: this.loan.allocationOrder,
    };
    const kept = this.withPeriods(base);
    const { loan, choice } = this.withBankInstallment(kept, base, date);
    return {
      loan,
      startsOn: start,
      choices: {
        installment: choice,
        dayCount: bankDays
          ? { bank: bankDays, ours, selected: useBankDays }
          : null,
      },
    };
  }

  /** La próxima cuota del banco es distinta y no es algo normal: cambiar solo esa, todas o ninguna. */
  private withBankInstallment(
    kept: LoanSpec,
    base: LoanSpec,
    date: DateKey,
  ): {
    loan: LoanSpec;
    choice: CorrectionPlan['choices']['installment'];
  } {
    const bank = this.s.nextPayment;
    const none = { loan: kept, choice: null };
    if (!bank || bank.lte(0)) return none;
    const state = stateAt(historyOf(kept, date), date);
    const next = state.open.find((o) => o.dueDate >= date);
    if (!next) return none;
    const ours = leftOf(next);
    const gap = bank.minus(ours);
    const cause = this.causeOf('NEXT_PAYMENT');
    if (gap.abs().lte(reconcileTolerance()) || cause?.harmless) return none;

    const old = (kept.arrears ?? []).findIndex(
      (a) => a.dueDate === next.dueDate,
    );
    const loans: Partial<Record<InstallmentChoice, LoanSpec>> = {};
    /** Se ofrece solo si con eso la próxima cuota de verdad da lo del banco (y la deuda baja). */
    const offer = (k: InstallmentChoice, build: () => LoanSpec) => {
      try {
        const spec = build();
        const got = stateAt(historyOf(spec, date), date).open.find(
          (o) => o.dueDate >= date,
        );
        if (got && leftOf(got).minus(bank).abs().lte(reconcileTolerance()))
          loans[k] = spec;
      } catch (e) {
        if (!(e instanceof EngineError)) throw e;
      }
    };
    if (old >= 0) {
      const part = owed(next, 'PRINCIPAL').plus(gap);
      if (part.gte(0))
        offer('NEXT', () =>
          this.withPeriods({
            ...base,
            arrears: base.arrears!.map((a, k) =>
              k === old ? { ...a, principal: moneyStr(part) } : a,
            ),
          }),
        );
    } else if (kept.system === 'CUSTOM') {
      offer('NEXT', () => ({
        ...kept,
        customPayments: [
          ...(kept.customPayments ?? []).filter(
            (c) => c.dueDate !== next.dueDate,
          ),
          { dueDate: next.dueDate, amount: moneyStr(bank) },
        ],
      }));
    } else if (kept.system !== 'AMERICAN') {
      // La cuota fija (o el abono a capital) que hace que la próxima dé lo del banco.
      const rules = dec(
        kept.firstInstallment ?? kept.installment ?? kept.principalPart ?? 0,
      ).plus(gap);
      if (rules.gt(0) && owed(next, 'PRINCIPAL').plus(gap).gte(0)) {
        offer('NEXT', () =>
          this.withPeriods({ ...base, firstInstallment: moneyStr(rules) }),
        );
        offer('ALL', () =>
          this.withPeriods({
            ...base,
            firstInstallment: null,
            ...(kept.system === 'GERMAN'
              ? { principalPart: moneyStr(rules) }
              : { installment: moneyStr(rules) }),
          }),
        );
      }
    }
    const options: InstallmentChoice[] = [
      'KEEP',
      ...(['NEXT', 'ALL'] as const).filter((k) => loans[k]),
    ];
    if (options.length === 1) {
      this.messages.push(
        alert(
          `La próxima cuota del banco es de ${fmtMoney(bank)} y aquí sigue en ${fmtMoney(ours)}: revisa en el extracto qué más cobra.`,
        ),
      );
      return none;
    }
    const wanted = this.options.installment;
    const selected =
      wanted && options.includes(wanted) ? wanted : (options[1] ?? 'KEEP');
    return {
      loan: loans[selected] ?? kept,
      choice: {
        bank: moneyStr(bank),
        ours: moneyStr(ours),
        selected,
        options,
      },
    };
  }

  /** Lo que la persona tiene que saber de la corrección, con sus palabras. */
  notes(before: CorrectionView, after: CorrectionView): EngineMessage[] {
    const out = [...this.messages];
    for (const o of this.dropped)
      out.push(
        o.partial
          ? note(
              `La cuota del ${longDateEs(o.dueDate)} queda como la tiene el banco: pagada. Los ${fmtMoney(leftOf(o))} que le faltaban ya no se cobran aparte.`,
            )
          : alert(
              `El banco ya no espera la cuota del ${longDateEs(o.dueDate)} y en FerFinance no está pagada: la corrección la quita. Si la pagaste, es mejor registrar ese pago.`,
            ),
      );
    if (this.old.length) {
      const overdue = this.old.filter((o) => o.dueDate < this.s.date).length;
      out.push(
        note(
          overdue
            ? `${overdue === 1 ? 'La cuota vencida sigue' : `Las ${overdue} cuotas vencidas siguen`} por pagar, con lo que ${overdue === 1 ? 'le' : 'les'} falta.`
            : `La cuota del ${longDateEs(this.old[0].dueDate)} sigue por pagar, con lo que le falta.`,
        ),
      );
    }
    if (this.has('RATE', 'NO_RATE') && this.result.action === 'CHANGE_TERMS')
      out.push(
        alert(
          'La corrección pone el saldo del banco, pero no cambia la tasa: si la del extracto es otra, cámbiala en «Cambiar condiciones».',
        ),
      );
    const fewer =
      before.installments - this.dropped.length - after.installments;
    if (fewer && after.endDate)
      out.push(
        note(
          `Con el saldo del banco ${Math.abs(fewer) === 1 ? 'queda' : 'quedan'} ${plural(Math.abs(fewer), 'cuota', 'cuotas')} ${fewer > 0 ? 'menos' : 'más'}: terminas el ${longDateEs(after.endDate)}.`,
        ),
      );
    return out;
  }

  get removed(): CorrectionPlan['dropped'] {
    return this.dropped.map((o) => ({
      dueDate: o.dueDate,
      left: moneyStr(leftOf(o)),
      partial: o.partial,
    }));
  }
}

/** Unas condiciones recién corregidas: sin pagos todavía. */
export function historyOf(loan: LoanSpec, date: DateKey): LoanHistory {
  return {
    loan,
    startsOn: loan.startDate ?? date,
    knownFrom: date,
    payments: [],
    closed: [],
  };
}

/** Lo que sigue distinto después de corregir y por qué: lo que ya se sabía que es normal sigue siéndolo. */
function checkOf(
  before: ReconcileResult,
  after: ReconcileResult,
): CorrectionPlan['check'] {
  const different = after.rows.filter((r) => r.matches === false);
  const causes: ReconcileCause[] = [];
  let normal = true;
  for (const { concept } of different) {
    const of = (r: ReconcileResult, harmless: boolean) =>
      r.causes.find(
        (c) => c.concepts.includes(concept) && c.harmless === harmless,
      );
    const known = of(before, true) ?? of(after, true);
    const cause = known ?? of(after, false);
    if (!known) normal = false;
    if (cause && !causes.includes(cause)) causes.push(cause);
  }
  return {
    rows: after.rows,
    status: !different.length ? 'MATCH' : normal ? 'EXPECTED' : 'DIFFERENT',
    causes,
  };
}

/** Lanza `CANNOT_CORRECT` si no se puede corregir con este extracto (o si no hace falta). */
function assertCorrectable(
  s: ReadStatement,
  history: LoanHistory,
  state: LoanState,
  result: ReconcileResult,
) {
  const has = (...codes: ReconcileCauseCode[]) =>
    result.causes.some((c) => codes.includes(c.code));
  if (!state.open.length)
    throw cannot(
      'En FerFinance este crédito ya está pagado: no queda saldo que corregir. Si el banco todavía cobra algo, reversa el último pago y regístralo con el valor completo.',
    );
  if (history.loan.system === 'MANUAL')
    throw cannot(
      'Este crédito usa el cronograma del banco, cuota por cuota. Para corregirlo, escribe el cronograma nuevo en «Cambiar condiciones».',
    );
  if (result.status === 'MATCH')
    throw cannot('Todo cuadra con el banco: no hay nada que corregir.');
  const later = [
    ...history.payments.map((p) => p.date),
    ...history.closed.map((c) => c.on),
  ].filter((d) => d > s.date);
  if (later.length)
    throw cannot(
      `Hay ${plural(later.length, 'pago', 'pagos')} después del ${longDateEs(s.date)} que ese extracto no tiene. Para corregir, usa uno más reciente.`,
      'date',
    );
  if (has('STATEMENT_SUM'))
    throw cannot(
      'Lo que escribiste no suma el saldo total del extracto. Revisa los valores antes de corregir.',
      'total',
    );
  const wait = result.causes.find(
    (c) =>
      !c.harmless &&
      c.certainty === 'EXACT' &&
      (c.action === 'REGISTER_PAYMENT' ||
        c.action === 'REVIEW_PAYMENTS' ||
        c.action === 'WAIT'),
  );
  if (wait)
    throw cannot(
      wait.action === 'REGISTER_PAYMENT'
        ? 'Primero registra el pago que falta: con él cuadra y no hay que corregir nada.'
        : wait.action === 'WAIT'
          ? 'El banco todavía no aplica un pago que ya registraste. Espera el próximo extracto: corregir ahora borraría ese pago del saldo.'
          : 'Primero revisa tus pagos: parece que hay uno repetido. Si lo reversas, cuadra y no hay que corregir nada.',
    );
  if (!s.known.PRINCIPAL)
    throw cannot(
      'Para corregir hace falta el capital que dice el extracto.',
      'principal',
    );
  // Solo si lo que falta es del total. Un concepto sin explicación no estorba: el valor del banco ya está escrito.
  if (
    result.causes.some(
      (c) => c.code === 'UNKNOWN' && c.concepts.every((k) => k === 'TOTAL'),
    )
  )
    throw cannot(
      'Falta saber en qué está la diferencia del saldo total: escribe también los intereses, los seguros y los otros cargos del extracto.',
      'total',
    );
  if (result.status === 'EXPECTED' && !result.dayCount)
    throw cannot(
      'Estas diferencias son normales: el banco cuenta distinto, pero la deuda es la misma. No hace falta corregir.',
    );
}

/**
 * Las condiciones corregidas con un extracto, sin revisar si hacía falta. Solo para el motor y sus pruebas: la
 * aplicación usa `planCorrection`.
 */
export function correctLoan(
  input: CorrectionInput,
  compared?: ReconcileResult,
): CorrectionPlan {
  const s = readStatement(input.statement);
  const state = input.state ?? stateAt(input.history, s.date);
  const result = compared ?? reconcile({ ...input, state });
  try {
    const corrector = new Corrector(
      s,
      input.history,
      state,
      result,
      input.options ?? {},
    );
    const { loan, startsOn, choices } = corrector.build();
    const history = historyOf(loan, s.date);
    const after = stateAt(history, s.date);
    const views = { before: viewOf(state), after: viewOf(after) };
    return {
      date: s.date,
      loan,
      startsOn,
      schedule: after.schedule,
      ...views,
      check: checkOf(
        result,
        reconcile({ statement: input.statement, history, state: after }),
      ),
      choices,
      dropped: corrector.removed,
      messages: corrector.notes(views.before, views.after),
    };
  } catch (e) {
    if (e instanceof EngineError && e.code !== 'CANNOT_CORRECT')
      throw cannot(
        `Con los datos del extracto no se puede armar la tabla: ${e.message}`,
        e.field,
      );
    throw e;
  }
}

/**
 * El antes y el después de corregir un crédito con el extracto. Lanza `CANNOT_CORRECT`, con lo que hay que hacer, si no
 * hace falta o si falta un dato. `compared`: la comparación de ese mismo extracto, si ya se hizo.
 */
export function planCorrection(
  input: CorrectionInput,
  compared?: ReconcileResult,
): CorrectionPlan {
  const s = readStatement(input.statement);
  const state = input.state ?? stateAt(input.history, s.date);
  const result = compared ?? reconcile({ ...input, state });
  assertCorrectable(s, input.history, state, result);
  return correctLoan({ ...input, state }, result);
}

/**
 * Por qué no se puede corregir con este extracto, sin armar la corrección. null = se puede pedir (al armarla todavía
 * puede faltar un dato).
 */
export function whyNotCorrect(
  input: CorrectionInput,
  compared: ReconcileResult,
): EngineError | null {
  const s = readStatement(input.statement);
  const state = input.state ?? stateAt(input.history, s.date);
  try {
    assertCorrectable(s, input.history, state, compared);
    return null;
  } catch (e) {
    if (e instanceof EngineError) return e;
    throw e;
  }
}
