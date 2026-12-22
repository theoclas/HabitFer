import {
  allocate,
  DEFAULT_ALLOCATION_ORDER,
  validateOrder,
  type AllocationBucket,
} from './allocation';
import { annuityPayment, NEVER_AMORTIZES_TEXT } from './annuity';
import { ChargeSchedule, type ChargeLine, type ChargeSpec } from './charges';
import {
  days30E360,
  daysBetween,
  dueDateAt,
  gridPosition,
  isDateKey,
  longDateEs,
  type DateKey,
} from './dates';
import {
  cents,
  D,
  decOrNull,
  minDec,
  moneyStr,
  ONE,
  rateStr,
  sumDec,
  ZERO,
  type Dec,
  type DecLike,
} from './decimal';
import { EngineError, info, warning, type EngineMessage } from './errors';
import { fmtMoney } from './format';
import { xirr } from './implied-rate';
import {
  normalizeRate,
  PERIOD_MONTHS,
  periodicRate,
  rateOut,
  type Rate,
} from './rates';
import {
  AMORTIZATION_SYSTEMS,
  DAY_COUNTS,
  EXTRA_MODES,
  MAX_PERIODS,
  type AmortizationSystem,
  type DayCount,
  type ExtraMode,
  type LoanSpec,
  type ManualRowSpec,
  type RowKind,
  type ScheduleResult,
  type ScheduleRow,
} from './types';

/** Lo más grande que cabe en la base de datos (DECIMAL(14,2)). */
export const MAX_MONEY = new D('999999999999.99');

export interface PreparedLoan {
  system: AmortizationSystem;
  principal: Dec;
  rate: Rate | null;
  /** Tasa efectiva por periodo (0 si no hay intereses). */
  i: Dec;
  periodMonths: number;
  dayCount: DayCount;
  firstDue: DateKey;
  start: DateKey;
  startAssumed: boolean;
  periods: number | null;
  installment: Dec | null;
  original: Dec;
  charges: ChargeSpec[];
  accrued: { interest: Dec; late: Dec; other: Dec };
  custom: Map<DateKey, Dec>;
  customDefault: Dec;
  manualRows: ManualRowSpec[];
  extras: {
    date: DateKey;
    amount: Dec;
    mode: ExtraMode;
    settlesCharges: boolean;
  }[];
  order: AllocationBucket[];
}

function money(
  value: DecLike | null | undefined,
  field: string,
  label: string,
  { allowZero = false } = {},
): Dec {
  let v: Dec | null;
  try {
    v = decOrNull(value ?? null);
  } catch {
    throw new EngineError(
      'INVALID_INPUT',
      `${label} debe ser un número.`,
      field,
    );
  }
  if (v === null)
    throw new EngineError(
      'MISSING_DATA',
      `Falta ${label.toLowerCase()}.`,
      field,
    );
  if (!v.isFinite() || v.isNegative() || (!allowZero && v.isZero()))
    throw new EngineError(
      'INVALID_INPUT',
      `${label} debe ser ${allowZero ? 'cero o más' : 'mayor que cero'}.`,
      field,
    );
  if (v.gt(MAX_MONEY))
    throw new EngineError(
      'INVALID_INPUT',
      `${label} es demasiado grande.`,
      field,
    );
  return cents(v);
}

function optionalMoney(
  value: DecLike | null | undefined,
  field: string,
  label: string,
): Dec {
  if (value === null || value === undefined || value === '') return ZERO;
  return money(value, field, label, { allowZero: true });
}

/** Valida y normaliza todo lo que entra. Lanza `EngineError` con un mensaje en español si algo no sirve. */
export function prepareLoan(spec: LoanSpec): PreparedLoan {
  if (!(AMORTIZATION_SYSTEMS as readonly string[]).includes(spec.system))
    throw new EngineError(
      'INVALID_INPUT',
      'El sistema de amortización no es válido.',
      'system',
    );
  const periodMonths = spec.periodMonths ?? 1;
  if (!(PERIOD_MONTHS as readonly number[]).includes(periodMonths))
    throw new EngineError(
      'INVALID_INPUT',
      'La periodicidad debe ser mensual, bimestral, trimestral, semestral o anual.',
      'periodMonths',
    );
  const dayCount = spec.dayCount ?? 'MONTHLY_UNIFORM';
  if (!(DAY_COUNTS as readonly string[]).includes(dayCount))
    throw new EngineError(
      'INVALID_INPUT',
      'La convención de días no es válida.',
      'dayCount',
    );
  if (!isDateKey(spec.firstDueDate))
    throw new EngineError(
      'INVALID_DATE',
      'La fecha de la primera cuota no es válida.',
      'firstDueDate',
    );
  const firstDue = spec.firstDueDate;
  const assumedStart = dueDateAt(firstDue, -1, periodMonths);
  let start = assumedStart;
  let startAssumed = true;
  if (spec.startDate) {
    if (!isDateKey(spec.startDate))
      throw new EngineError(
        'INVALID_DATE',
        'La fecha de inicio no es válida.',
        'startDate',
      );
    if (spec.startDate >= firstDue)
      throw new EngineError(
        'DATE_ORDER',
        'La fecha del desembolso o del saldo debe ser antes de la primera cuota.',
        'startDate',
      );
    start = spec.startDate;
    startAssumed = false;
  }
  const principal = money(spec.principal, 'principal', 'El capital');
  let periods: number | null = null;
  if (spec.periods !== null && spec.periods !== undefined) {
    if (!Number.isInteger(spec.periods) || spec.periods < 1)
      throw new EngineError(
        'INVALID_INPUT',
        'El número de cuotas debe ser un entero de 1 o más.',
        'periods',
      );
    if (spec.periods > MAX_PERIODS)
      throw new EngineError(
        'TOO_MANY_PERIODS',
        `El máximo es ${MAX_PERIODS} cuotas.`,
        'periods',
      );
    periods = spec.periods;
  }
  const installment =
    spec.installment === null ||
    spec.installment === undefined ||
    spec.installment === ''
      ? null
      : money(spec.installment, 'installment', 'La cuota');
  let rate: Rate | null = null;
  if (spec.rate && spec.system !== 'ZERO_INTEREST') {
    rate = normalizeRate(spec.rate);
    if (rate.ea.isZero()) rate = null;
  }
  const i = rate ? periodicRate(rate, periodMonths) : ZERO;
  const original = spec.originalPrincipal
    ? money(spec.originalPrincipal, 'originalPrincipal', 'El capital original')
    : principal;

  switch (spec.system) {
    case 'GERMAN':
    case 'AMERICAN':
      if (!periods)
        throw new EngineError(
          'MISSING_DATA',
          'Falta el número de cuotas.',
          'periods',
        );
      break;
    case 'FRENCH':
    case 'ZERO_INTEREST':
      if (!periods && !installment)
        throw new EngineError(
          'MISSING_DATA',
          'Falta el número de cuotas o el valor de la cuota.',
          'periods',
        );
      break;
    case 'CUSTOM':
      if (!spec.customPayments?.length && !spec.customDefault)
        throw new EngineError(
          'MISSING_DATA',
          'Escribe cuánto vas a pagar en cada fecha.',
          'customPayments',
        );
      break;
    case 'MANUAL':
      if (!spec.manualRows?.length)
        throw new EngineError(
          'MISSING_DATA',
          'Escribe las cuotas del cronograma del banco.',
          'manualRows',
        );
      if (spec.manualRows.length > MAX_PERIODS)
        throw new EngineError(
          'TOO_MANY_PERIODS',
          `El máximo es ${MAX_PERIODS} cuotas.`,
          'manualRows',
        );
      break;
  }

  const custom = new Map<DateKey, Dec>();
  for (const [k, c] of (spec.customPayments ?? []).entries()) {
    if (!isDateKey(c.dueDate))
      throw new EngineError(
        'INVALID_DATE',
        `La fecha del pago ${k + 1} no es válida.`,
        `customPayments.${k}.dueDate`,
      );
    custom.set(
      c.dueDate,
      money(c.amount, `customPayments.${k}.amount`, `El pago ${k + 1}`, {
        allowZero: true,
      }),
    );
  }
  if (custom.size) {
    const onGrid = new Set<DateKey>();
    for (let k = 0; k < MAX_PERIODS; k++) {
      const due = dueDateAt(firstDue, k, periodMonths);
      onGrid.add(due);
      if ([...custom.keys()].every((d) => d <= due)) break;
    }
    for (const d of custom.keys())
      if (!onGrid.has(d))
        throw new EngineError(
          'INVALID_DATE',
          `El pago del ${longDateEs(d)} no cae en una fecha de cuota.`,
          'customPayments',
        );
  }

  // Con intereses ya causados hace falta saber a qué día corresponde el saldo: sin esa fecha se cobraría
  // un periodo completo encima de lo causado (se contarían dos veces).
  const accruedInterest = decOrNull(spec.accrued?.interest ?? null);
  if (accruedInterest?.gt(0) && !spec.startDate)
    throw new EngineError(
      'MISSING_DATA',
      'Falta la fecha del saldo: el día en que viste el capital y los intereses causados.',
      'startDate',
    );

  const extras = (spec.extraPayments ?? [])
    .map((e, k) => {
      if (!isDateKey(e.date))
        throw new EngineError(
          'INVALID_DATE',
          'La fecha del abono no es válida.',
          `extraPayments.${k}.date`,
        );
      if (e.date < start)
        throw new EngineError(
          'DATE_ORDER',
          'El abono no puede ser antes del inicio del crédito.',
          `extraPayments.${k}.date`,
        );
      const mode = e.mode ?? 'REDUCE_TERM';
      if (!(EXTRA_MODES as readonly string[]).includes(mode))
        throw new EngineError(
          'INVALID_INPUT',
          'El tipo de abono no es válido.',
          `extraPayments.${k}.mode`,
        );
      return {
        date: e.date,
        amount: money(e.amount, `extraPayments.${k}.amount`, 'El abono'),
        mode,
        settlesCharges: !!e.settlesCharges,
      };
    })
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  return {
    system: spec.system,
    principal,
    rate,
    i,
    periodMonths,
    dayCount,
    firstDue,
    start,
    startAssumed,
    periods,
    installment,
    original,
    charges: spec.charges ?? [],
    accrued: {
      interest: optionalMoney(
        spec.accrued?.interest,
        'accrued.interest',
        'Los intereses causados',
      ),
      late: optionalMoney(
        spec.accrued?.late,
        'accrued.late',
        'Los intereses de mora',
      ),
      other: optionalMoney(
        spec.accrued?.other,
        'accrued.other',
        'Los otros cargos causados',
      ),
    },
    custom,
    customDefault: spec.customDefault
      ? money(spec.customDefault, 'customDefault', 'El pago de cada periodo', {
          allowZero: true,
        })
      : ZERO,
    manualRows: spec.manualRows ?? [],
    extras,
    order: spec.allocationOrder
      ? validateOrder(spec.allocationOrder)
      : [...DEFAULT_ALLOCATION_ORDER],
  };
}

/** Factor de intereses entre dos fechas: (1+i)^fracción − 1, según la convención de días. */
export function accrualFactor(
  prep: Pick<
    PreparedLoan,
    'i' | 'rate' | 'dayCount' | 'firstDue' | 'periodMonths'
  >,
  from: DateKey,
  to: DateKey,
  fullPeriod = false,
): Dec {
  if (prep.i.isZero() || !prep.rate || from >= to) return ZERO;
  switch (prep.dayCount) {
    case 'MONTHLY_UNIFORM': {
      if (fullPeriod) return prep.i;
      const f = gridPosition(to, prep.firstDue, prep.periodMonths).minus(
        gridPosition(from, prep.firstDue, prep.periodMonths),
      );
      if (f.eq(ONE)) return prep.i;
      return ONE.plus(prep.i).pow(f).minus(ONE);
    }
    case 'ACT_365':
      return ONE.plus(prep.rate.ea)
        .pow(new D(daysBetween(from, to)).div(365))
        .minus(ONE);
    case 'ACT_360':
      return ONE.plus(prep.rate.ea)
        .pow(new D(daysBetween(from, to)).div(360))
        .minus(ONE);
    case 'D30_360':
      return ONE.plus(prep.rate.ea)
        .pow(new D(days30E360(from, to)).div(360))
        .minus(ONE);
  }
}

interface Row {
  kind: RowKind;
  seq: number | null;
  date: DateKey;
  opening: Dec;
  interest: Dec;
  principal: Dec;
  insurance: Dec;
  fees: Dec;
  late: Dec;
  payment: Dec;
  closing: Dec;
  unpaidInterest: Dec;
  charges: ChargeLine[];
}

class Messages {
  readonly list: EngineMessage[] = [];
  private readonly seen = new Set<string>();
  add(m: EngineMessage) {
    const key = `${m.code}|${m.text}`;
    if (this.seen.has(key)) return;
    this.seen.add(key);
    this.list.push(m);
  }
}

/** Arma la tabla completa de un crédito. Nunca toca la base de datos. */
export function buildSchedule(spec: LoanSpec): ScheduleResult {
  return buildFromPrepared(prepareLoan(spec));
}

export function buildFromPrepared(prep: PreparedLoan): ScheduleResult {
  const msgs = new Messages();
  const assumptions: string[] = [];
  const rows =
    prep.system === 'MANUAL'
      ? buildManual(prep, msgs, assumptions)
      : buildRegular(prep, msgs, assumptions);
  return finish(prep, rows.rows, rows.level, rows.remaining, msgs, assumptions);
}

function commonAssumptions(prep: PreparedLoan, assumptions: string[]) {
  if (prep.rate && prep.startAssumed)
    assumptions.push(
      'La primera cuota cobra un periodo completo de intereses (no diste la fecha del desembolso o del saldo).',
    );
  if (prep.rate && prep.dayCount === 'MONTHLY_UNIFORM')
    assumptions.push(
      'Cada cuota cobra un periodo completo de intereses, sin contar los días del mes (periodos uniformes).',
    );
  if (prep.rate && prep.dayCount !== 'MONTHLY_UNIFORM')
    assumptions.push(
      `Los intereses se cuentan por días reales (${prep.dayCount === 'ACT_365' ? 'base 365' : prep.dayCount === 'ACT_360' ? 'base 360' : '30/360'}).`,
    );
  if (prep.accrued.interest.gt(0))
    assumptions.push(
      `Los intereses ya causados (${fmtMoney(prep.accrued.interest)}) hacen parte de la próxima cuota: no se suman otra vez.`,
    );
  if (prep.charges.some((c) => decOrNull(c.accrued ?? null)?.gt(0)))
    assumptions.push(
      'Los seguros y cargos ya causados hacen parte de la próxima cuota: no se cobran dos veces.',
    );
  if (prep.extras.length)
    assumptions.push(
      'Cada abono paga primero los intereses causados hasta ese día y lo demás va a capital.',
    );
  assumptions.push(
    'Los valores se redondean a centavos y la última cuota se ajusta para que el saldo cierre en cero.',
  );
}

function buildRegular(
  prep: PreparedLoan,
  msgs: Messages,
  assumptions: string[],
): { rows: Row[]; level: Dec | null; remaining: Dec } {
  commonAssumptions(prep, assumptions);
  const charges = new ChargeSchedule(
    prep.charges,
    prep.original,
    prep.periodMonths,
  );
  const structure = charges.regularStructure();
  const sys = prep.system;
  const french = sys === 'FRENCH' || sys === 'ZERO_INTEREST';
  const i = sys === 'ZERO_INTEREST' ? ZERO : prep.i;
  const calc = { ...prep, i };

  let level: Dec | null = null;
  let userLevel = false;
  if (french) {
    if (prep.installment) {
      level = prep.installment;
      userLevel = true;
    } else {
      level = cents(annuityPayment(prep.principal, i, prep.periods!));
      if (i.gt(0))
        assumptions.push(
          'La cuota financiera sale de la fórmula del sistema francés (cuota fija).',
        );
    }
    if (userLevel && structure.ignored > 0)
      msgs.add(
        info(
          'IGNORED_CHARGES',
          'Algunos cargos incluidos no se cobran en todas las cuotas: en esas cuotas el abono a capital cambia.',
        ),
      );
  }
  let germanPart =
    sys === 'GERMAN' ? cents(prep.principal.div(prep.periods!)) : ZERO;
  const contractN = prep.periods;

  const rows: Row[] = [];
  let B = prep.principal;
  let carryInterest = prep.accrued.interest;
  let carryLate = prep.accrued.late;
  let carryOther = prep.accrued.other;
  // Lo causado de los cargos (seguros y otros) lo cobra la primera cuota: solo lo paga antes quien cancela el crédito.
  const accruedCharges = charges.accruedByBucket();
  let carryIns = accruedCharges.insurance;
  let carryChargeFees = accruedCharges.fees;
  let extraIdx = 0;
  let pendingRecalc = false;
  /** Rehace la cuota (francés) o el abono fijo a capital (alemán) para las cuotas que faltan. */
  const recalc = (remainingN: number) => {
    if (remainingN < 1 || B.lte(0)) return;
    if (french)
      level = userLevel
        ? cents(
            annuityPayment(B, i.plus(structure.pctBalanceIncluded), remainingN),
          ).plus(structure.fixedIncluded)
        : cents(annuityPayment(B, i, remainingN));
    else if (sys === 'GERMAN') germanPart = cents(B.div(remainingN));
  };
  let lastCustomDate: DateKey | null = null;
  for (const d of prep.custom.keys())
    if (!lastCustomDate || d > lastCustomDate) lastCustomDate = d;

  if (carryLate.gt(0))
    msgs.add(
      warning(
        'LATE_INTEREST',
        `Tienes ${fmtMoney(carryLate)} de intereses de mora: los sumé a la próxima cuota. Pagarlos cuanto antes evita que crezcan.`,
        'accrued.late',
      ),
    );
  if (prep.accrued.interest.gt(0) && i.gt(0)) {
    const fullPeriod = cents(prep.principal.times(i));
    if (prep.accrued.interest.gt(fullPeriod))
      msgs.add(
        warning(
          'ACCRUED_TOO_HIGH',
          `Los intereses causados (${fmtMoney(prep.accrued.interest)}) son más que un periodo completo de intereses sobre el capital (${fmtMoney(fullPeriod)}). Revisa el capital, la tasa o los intereses.`,
          'accrued.interest',
        ),
      );
  }

  const extraRow = (
    date: DateKey,
    opening: Dec,
    applied: Record<AllocationBucket, Dec>,
  ): Row => {
    const payment = sumDec(Object.values(applied));
    return {
      kind: 'EXTRA',
      seq: null,
      date,
      opening,
      interest: applied.INTEREST,
      principal: applied.PRINCIPAL,
      insurance: applied.INSURANCE,
      fees: applied.FEES,
      late: applied.LATE_INTEREST,
      payment,
      closing: B,
      unpaidInterest: ZERO,
      charges: [],
    };
  };

  let done = false;
  let seq = 0;
  for (let k = 1; !done; k++) {
    if (k > MAX_PERIODS) {
      msgs.add(
        warning(
          'TOO_MANY_PERIODS',
          `Con estos pagos la deuda no termina en ${MAX_PERIODS} cuotas (50 años). Sube el pago o revisa la tasa.`,
          'installment',
        ),
      );
      break;
    }
    const due = dueDateAt(prep.firstDue, k - 1, prep.periodMonths);
    const periodStart =
      k === 1 ? prep.start : dueDateAt(prep.firstDue, k - 2, prep.periodMonths);
    let lastDate = periodStart;
    let recalcNow = false;

    // Abonos dentro de este periodo (antes de la fecha de la cuota).
    while (extraIdx < prep.extras.length && prep.extras[extraIdx].date < due) {
      const e = prep.extras[extraIdx++];
      const acc = cents(B.times(accrualFactor(calc, lastDate, e.date)));
      carryInterest = carryInterest.plus(acc);
      lastDate = e.date;
      const before = B;
      const settle = e.settlesCharges && k === 1;
      const { applied, remaining } = allocate(
        e.amount,
        {
          LATE_INTEREST: carryLate,
          INTEREST: carryInterest,
          INSURANCE: settle ? carryIns : ZERO,
          FEES: settle ? carryOther.plus(carryChargeFees) : carryOther,
          PRINCIPAL: B,
        },
        prep.order,
      );
      carryLate = carryLate.minus(applied.LATE_INTEREST);
      carryInterest = carryInterest.minus(applied.INTEREST);
      const otherPaid = minDec(applied.FEES, carryOther);
      carryOther = carryOther.minus(otherPaid);
      if (settle) {
        carryIns = carryIns.minus(applied.INSURANCE);
        carryChargeFees = carryChargeFees.minus(applied.FEES.minus(otherPaid));
      }
      B = B.minus(applied.PRINCIPAL);
      rows.push(extraRow(e.date, before, applied));
      if (remaining.gt(0))
        msgs.add(
          warning(
            'EXTRA_EXCEEDS',
            `El abono es mayor que lo que debes: sobran ${fmtMoney(remaining)}.`,
            'extraPayments',
          ),
        );
      // Abono el mismo día en que empieza el periodo (el de la cuota anterior): la nueva cuota rige desde ya.
      // Abono a mitad de periodo: la cuota de este periodo queda igual (abona más a capital) y cambia desde la siguiente.
      if (e.mode === 'REDUCE_INSTALLMENT') {
        if (e.date === periodStart) recalcNow = true;
        else pendingRecalc = true;
      }
      if (
        B.isZero() &&
        carryInterest.isZero() &&
        carryLate.isZero() &&
        carryOther.isZero()
      ) {
        done = true;
        break;
      }
    }
    if (done) break;
    if (recalcNow && contractN !== null) recalc(contractN - k + 1);
    const opening = B;

    const full = lastDate === periodStart && (k > 1 || prep.startAssumed);
    const interest = carryInterest.plus(
      cents(B.times(accrualFactor(calc, lastDate, due, full))),
    );
    carryInterest = ZERO;
    const { lines, warnings } = charges.linesFor(k, due, B, k === 1);
    warnings.forEach((w) => msgs.add(w));
    const late = carryLate;
    const other = carryOther;
    carryLate = ZERO;
    carryOther = ZERO;
    const insurance = sumDec(
      lines.filter((l) => l.bucket === 'insurance').map((l) => l.amount),
    );
    const feesCharges = sumDec(
      lines.filter((l) => l.bucket === 'fees').map((l) => l.amount),
    );
    const fees = feesCharges.plus(other);
    const included = sumDec(
      lines.filter((l) => l.included).map((l) => l.amount),
    );
    const isLast = contractN !== null && k >= contractN;

    let principal = ZERO;
    let interestPaid = interest;
    let insurancePaid = insurance;
    let feesPaid = fees;
    let latePaid = late;
    let unpaid = ZERO;

    if (french) {
      const covered = interest.plus(userLevel ? included : ZERO);
      const available = level!.minus(covered);
      const firstSpecial =
        k === 1 &&
        (prep.accrued.interest.gt(0) ||
          (!prep.startAssumed &&
            gridPosition(prep.start, prep.firstDue, prep.periodMonths).lt(-1)));
      if (available.gt(0)) principal = available;
      else if (firstSpecial)
        msgs.add(
          warning(
            'FIRST_PERIOD_LONGER',
            'La primera cuota es más alta: cubre más días de intereses (o lo ya causado) que un periodo normal.',
            'startDate',
          ),
        );
      else if (available.lt(0) && !isLast) {
        // La cuota no alcanza para los intereses de este periodo (por ejemplo, un mes de 31 días con intereses
        // por días): lo que falta pasa a la siguiente cuota, sin capitalizarse.
        unpaid = minDec(available.neg(), interest);
        interestPaid = interest.minus(unpaid);
        carryInterest = unpaid;
        msgs.add(
          warning(
            'PAYMENT_BELOW_COSTS',
            'En algunas cuotas el valor no alcanza para todos los intereses del periodo: lo que falta pasa a la siguiente cuota.',
            'installment',
          ),
        );
      }
      if (isLast || principal.gte(B)) principal = B;
    } else if (sys === 'GERMAN') {
      principal = isLast ? B : minDec(germanPart, B);
    } else if (sys === 'AMERICAN') {
      principal = isLast ? B : ZERO;
    } else {
      // CUSTOM: el pago total se reparte en el orden de imputación; lo que no alcance pasa a la siguiente cuota.
      const amount = prep.custom.get(due) ?? prep.customDefault;
      const { applied, remaining } = allocate(
        amount,
        {
          LATE_INTEREST: late,
          INTEREST: interest,
          INSURANCE: insurance,
          FEES: fees,
          PRINCIPAL: B,
        },
        prep.order,
      );
      principal = applied.PRINCIPAL;
      interestPaid = applied.INTEREST;
      insurancePaid = applied.INSURANCE;
      feesPaid = applied.FEES;
      latePaid = applied.LATE_INTEREST;
      unpaid = interest.minus(interestPaid);
      carryInterest = unpaid;
      carryLate = late.minus(latePaid);
      carryOther = insurance.minus(insurancePaid).plus(fees.minus(feesPaid));
      if (
        amount.gt(0) &&
        amount.lt(interest.plus(insurance).plus(fees).plus(late))
      )
        msgs.add(
          warning(
            'PAYMENT_BELOW_COSTS',
            `El pago de ${fmtMoney(amount)} del ${longDateEs(due)} no alcanza para los intereses y cargos: lo que falta pasa a la siguiente cuota.`,
            'customPayments',
          ),
        );
      if (remaining.gt(0) && B.minus(principal).isZero())
        msgs.add(
          info(
            'EXTRA_EXCEEDS',
            `En la última cuota sobran ${fmtMoney(remaining)}: ya no debes nada.`,
          ),
        );
    }

    const payment = principal
      .plus(interestPaid)
      .plus(insurancePaid)
      .plus(feesPaid)
      .plus(latePaid);
    const closing = B.minus(principal);
    seq++;
    rows.push({
      kind: 'INSTALLMENT',
      seq,
      date: due,
      opening,
      interest: interestPaid,
      principal,
      insurance: insurancePaid,
      fees: feesPaid,
      late: latePaid,
      payment,
      closing,
      unpaidInterest: unpaid,
      charges: lines,
    });
    B = closing;
    // Auditoría: lo de «otros cargos pendientes» se cobra aparte en la primera cuota y la deja por encima de la cuota
    // que escribiste. Si el banco la cobra igual a las demás, ese valor va como causado en su seguro o cargo.
    if (
      french &&
      userLevel &&
      level &&
      seq === 1 &&
      other.gt(0) &&
      payment.gt(level)
    )
      msgs.add(
        warning(
          'FIRST_ABOVE_INSTALLMENT',
          `La primera cuota queda en ${fmtMoney(payment)}, más que la cuota que escribiste (${fmtMoney(level)}): le suma ${fmtMoney(other)} de «otros cargos pendientes», que se cobran aparte. Si el banco te cobra la primera cuota igual a las demás, anota ese valor como causado en el seguro o cargo que corresponda, incluido en la cuota.`,
          'accrued.other',
        ),
      );

    if (pendingRecalc) {
      if (contractN !== null) recalc(contractN - k);
      pendingRecalc = false;
    }

    const clear =
      B.isZero() &&
      carryInterest.isZero() &&
      carryLate.isZero() &&
      carryOther.isZero();
    if (clear) done = true;
    else if (contractN !== null && k >= contractN && sys !== 'CUSTOM')
      done = true;
    else if (
      sys === 'CUSTOM' &&
      prep.customDefault.isZero() &&
      (lastCustomDate === null || due >= lastCustomDate)
    )
      done = true;
    if (!done && french && userLevel && level && k === 1) {
      // Si la cuota que diste no cubre ni los intereses de un periodo normal, la deuda nunca baja.
      const nextInterest = cents(B.times(i));
      if (level.minus(userLevel ? included : ZERO).lte(nextInterest))
        throw new EngineError(
          'NEVER_AMORTIZES',
          NEVER_AMORTIZES_TEXT,
          'installment',
        );
    }
  }

  for (; extraIdx < prep.extras.length; extraIdx++)
    msgs.add(
      warning(
        'EXTRA_AFTER_END',
        `El abono del ${longDateEs(prep.extras[extraIdx].date)} es después de la última cuota: no lo tuve en cuenta.`,
        'extraPayments',
      ),
    );

  const remaining = B.plus(carryInterest).plus(carryLate).plus(carryOther);
  if (sys === 'CUSTOM' && remaining.gt(0) && rows.length < MAX_PERIODS)
    msgs.add(
      warning(
        'CUSTOM_SHORT',
        `Con estos pagos te quedan ${fmtMoney(remaining)} por pagar después del último.`,
        'customPayments',
      ),
    );
  return { rows, level: french ? level : null, remaining };
}

function buildManual(
  prep: PreparedLoan,
  msgs: Messages,
  assumptions: string[],
): { rows: Row[]; level: null; remaining: Dec } {
  const input = [...prep.manualRows].map((r, k) => {
    if (!isDateKey(r.dueDate))
      throw new EngineError(
        'INVALID_DATE',
        `La fecha de la cuota ${k + 1} no es válida.`,
        `manualRows.${k}.dueDate`,
      );
    return {
      date: r.dueDate,
      amount: money(
        r.amount,
        `manualRows.${k}.amount`,
        `El valor de la cuota ${k + 1}`,
        { allowZero: true },
      ),
      principal:
        r.principal === null || r.principal === undefined || r.principal === ''
          ? null
          : money(
              r.principal,
              `manualRows.${k}.principal`,
              `El capital de la cuota ${k + 1}`,
              { allowZero: true },
            ),
      interest:
        r.interest === null || r.interest === undefined || r.interest === ''
          ? null
          : money(
              r.interest,
              `manualRows.${k}.interest`,
              `Los intereses de la cuota ${k + 1}`,
              { allowZero: true },
            ),
      insurance: optionalMoney(
        r.insurance,
        `manualRows.${k}.insurance`,
        `El seguro de la cuota ${k + 1}`,
      ),
      fees: optionalMoney(
        r.fees,
        `manualRows.${k}.fees`,
        `Los cargos de la cuota ${k + 1}`,
      ),
    };
  });
  input.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const start = prep.startAssumed
    ? dueDateAt(input[0].date, -1, prep.periodMonths)
    : prep.start;
  if (input[0].date <= start)
    throw new EngineError(
      'DATE_ORDER',
      'Las cuotas deben ser después de la fecha de inicio.',
      'manualRows',
    );
  for (let k = 1; k < input.length; k++)
    if (input[k].date === input[k - 1].date)
      throw new EngineError(
        'INVALID_DATE',
        `Hay dos cuotas el ${longDateEs(input[k].date)}.`,
        'manualRows',
      );

  const allSplit = input.every((r) => r.principal !== null);
  let calc: Pick<
    PreparedLoan,
    'i' | 'rate' | 'dayCount' | 'firstDue' | 'periodMonths'
  > = {
    i: prep.i,
    rate: prep.rate,
    dayCount: prep.dayCount,
    firstDue: input[0].date,
    periodMonths: prep.periodMonths,
  };
  if (!allSplit && !prep.rate) {
    const flows = [
      { date: start, amount: prep.principal },
      ...input.map((r) => ({
        date: r.date,
        amount: r.amount.minus(r.insurance).minus(r.fees).neg(),
      })),
    ];
    const res = xirr(flows);
    const rate = normalizeRate({ percent: res.root.times(100), kind: 'EA' });
    calc = {
      ...calc,
      rate,
      i: periodicRate(rate, prep.periodMonths),
      dayCount: 'ACT_365',
    };
    prep.rate = rate;
    prep.i = calc.i;
    msgs.add(
      info(
        'IMPLIED_RATE',
        'Tasa implícita estimada a partir de los datos ingresados.',
        'rate',
      ),
    );
    assumptions.push(
      'Como no diste la tasa, la estimé con los pagos del cronograma y sus fechas (TIR, días reales base 365).',
    );
    if (prep.startAssumed)
      assumptions.push(
        'Supuse que el crédito empezó un periodo antes de la primera cuota.',
      );
    if (res.multipleRates)
      msgs.add(
        warning(
          'MULTIPLE_RATES',
          'Los pagos cambian de sentido más de una vez: podría haber más de una tasa posible.',
        ),
      );
  } else if (!allSplit) {
    commonAssumptions(prep, assumptions);
  } else {
    assumptions.push(
      'Usé el capital y los intereses de cada cuota tal como los escribiste.',
    );
  }

  const rows: Row[] = [];
  let B = prep.principal;
  let carry = ZERO;
  let lastDate = start;
  input.forEach((r, k) => {
    const opening = B;
    let principal: Dec;
    let interest: Dec;
    if (r.principal !== null) {
      principal = r.principal;
      interest =
        r.interest ??
        r.amount.minus(principal).minus(r.insurance).minus(r.fees);
      if (interest.isNegative()) interest = ZERO;
      const parts = principal.plus(interest).plus(r.insurance).plus(r.fees);
      if (parts.minus(r.amount).abs().gt('0.01'))
        msgs.add(
          warning(
            'MANUAL_PARTS_MISMATCH',
            `En la cuota ${k + 1} las partes suman ${fmtMoney(parts)} y el valor dice ${fmtMoney(r.amount)}: usé la suma de las partes.`,
            `manualRows.${k}`,
          ),
        );
    } else {
      interest = carry.plus(
        cents(B.times(accrualFactor(calc, lastDate, r.date))),
      );
      principal = r.amount.minus(interest).minus(r.insurance).minus(r.fees);
      carry = ZERO;
      if (principal.isNegative()) {
        carry = principal.neg();
        interest = interest.minus(carry);
        principal = ZERO;
        msgs.add(
          warning(
            'PAYMENT_BELOW_COSTS',
            `La cuota ${k + 1} no alcanza para los intereses del periodo: lo que falta pasa a la siguiente.`,
            `manualRows.${k}.amount`,
          ),
        );
      }
    }
    if (principal.gt(B)) principal = B;
    const payment = principal.plus(interest).plus(r.insurance).plus(r.fees);
    B = B.minus(principal);
    rows.push({
      kind: 'INSTALLMENT',
      seq: k + 1,
      date: r.date,
      opening,
      interest,
      principal,
      insurance: r.insurance,
      fees: r.fees,
      late: ZERO,
      payment,
      closing: B,
      unpaidInterest: carry,
      charges: [],
    });
    lastDate = r.date;
  });
  const remaining = B.plus(carry);
  if (remaining.abs().gt('0.01'))
    msgs.add(
      warning(
        'MANUAL_NOT_CLOSING',
        `El cronograma termina con ${fmtMoney(remaining)} por pagar: no llega a cero. Revisa el capital o las cuotas.`,
        'manualRows',
      ),
    );
  return { rows, level: null, remaining };
}

function finish(
  prep: PreparedLoan,
  rows: Row[],
  level: Dec | null,
  remaining: Dec,
  msgs: Messages,
  assumptions: string[],
): ScheduleResult {
  let cumP = ZERO;
  let cumI = ZERO;
  let cumPaid = ZERO;
  const out: ScheduleRow[] = rows.map((r) => {
    cumP = cumP.plus(r.principal);
    cumI = cumI.plus(r.interest);
    cumPaid = cumPaid.plus(r.payment);
    return {
      kind: r.kind,
      seq: r.seq,
      date: r.date,
      openingBalance: moneyStr(r.opening),
      interest: moneyStr(r.interest),
      principal: moneyStr(r.principal),
      insurance: moneyStr(r.insurance),
      fees: moneyStr(r.fees),
      lateInterest: moneyStr(r.late),
      payment: moneyStr(r.payment),
      closingBalance: moneyStr(r.closing),
      unpaidInterest: moneyStr(r.unpaidInterest),
      cumulativePrincipal: moneyStr(cumP),
      cumulativeInterest: moneyStr(cumI),
      cumulativePaid: moneyStr(cumPaid),
      charges: r.charges.map((c) => ({
        name: c.name,
        amount: moneyStr(c.amount),
        included: c.included,
        bucket: c.bucket,
      })),
    };
  });
  const inst = rows.filter((r) => r.kind === 'INSTALLMENT');
  const extras = rows.filter((r) => r.kind === 'EXTRA');
  const sum = (sel: (r: Row) => Dec, list = rows) => sumDec(list.map(sel));
  const totalInterest = sum((r) => r.interest);
  const totalInsurance = sum((r) => r.insurance);
  const totalFees = sum((r) => r.fees);
  const totalLate = sum((r) => r.late);
  const payments = inst.map((r) => r.payment);
  const maxPayment = payments.reduce((m, p) => (p.gt(m) ? p : m), ZERO);
  if (prep.rate && prep.rate.ea.gt(1))
    msgs.add(
      warning(
        'HIGH_RATE',
        'Esta tasa es muy alta (más de 100 % E.A.). Revisa los datos y compárala con la tasa de usura vigente que publica la Superintendencia Financiera.',
        'rate',
      ),
    );
  return {
    rows: out,
    summary: {
      principal: moneyStr(prep.principal),
      periods: inst.length,
      firstDueDate: inst[0]?.date ?? null,
      endDate: rows.length ? rows[rows.length - 1].date : null,
      levelInstallment: level ? moneyStr(level) : null,
      typicalPayment: moneyStr((inst[1] ?? inst[0])?.payment ?? ZERO),
      firstPayment: moneyStr(inst[0]?.payment ?? ZERO),
      lastPayment: moneyStr(inst[inst.length - 1]?.payment ?? ZERO),
      maxPayment: moneyStr(maxPayment),
      totalPrincipal: moneyStr(sum((r) => r.principal)),
      totalInterest: moneyStr(totalInterest),
      totalInsurance: moneyStr(totalInsurance),
      totalFees: moneyStr(totalFees),
      totalLateInterest: moneyStr(totalLate),
      totalExtra: moneyStr(sum((r) => r.payment, extras)),
      totalPaid: moneyStr(sum((r) => r.payment)),
      totalCost: moneyStr(
        totalInterest.plus(totalInsurance).plus(totalFees).plus(totalLate),
      ),
      paidOff: remaining.abs().lte('0.01'),
      remainingBalance: moneyStr(remaining.gt(0) ? remaining : ZERO),
    },
    rate: prep.rate ? rateOut(prep.rate, prep.periodMonths) : null,
    periodicRate: rateStr(prep.i),
    messages: msgs.list,
    assumptions,
  };
}
