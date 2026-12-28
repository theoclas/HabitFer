import { isDateKey, type DateKey } from './dates';
import {
  cents,
  dec,
  moneyStr,
  sumDec,
  ZERO,
  type Dec,
  type DecLike,
} from './decimal';
import { EngineError, type EngineMessage } from './errors';
import { MAX_MONEY, buildSchedule, gridDateOf, gridOf } from './schedule';
import type { LoanSpec, ScheduleResult, ScheduleRow } from './types';

/** La última fila de abono de ese día (la del abono nuevo, que va después de los que ya había ese día). */
export function lastExtraRowOn(
  schedule: ScheduleResult,
  date: DateKey,
): ScheduleRow | undefined {
  for (let k = schedule.rows.length - 1; k >= 0; k--) {
    const r = schedule.rows[k];
    if (r.kind === 'EXTRA' && r.date === date) return r;
  }
  return undefined;
}

/** ¿Un abono puede bajar la cuota (y no solo el plazo)? Cuota fija o capital fijo, con número de cuotas. */
export function supportsReduceInstallment(loan: LoanSpec): boolean {
  return (
    (loan.system === 'FRENCH' ||
      loan.system === 'ZERO_INTEREST' ||
      loan.system === 'GERMAN') &&
    !!loan.periods
  );
}

/**
 * Un crédito de cuota fija guardado con su cuota (sin el número de cuotas) no sabe cuántas cuotas le quedan, y eso
 * hace falta para bajar la cuota con un abono. Se cuentan en su tabla y solo se usan si la tabla con ese número sale
 * idéntica, centavo por centavo: así las cuotas ya guardadas siguen valiendo.
 */
export function withContractPeriods(loan: LoanSpec): LoanSpec {
  if (
    loan.periods ||
    (loan.system !== 'FRENCH' && loan.system !== 'ZERO_INTEREST') ||
    loan.installment === null ||
    loan.installment === undefined
  )
    return loan;
  const plain: LoanSpec = { ...loan, extraPayments: [] };
  const base = buildSchedule(plain);
  const n =
    base.rows.filter((r) => r.kind === 'INSTALLMENT').length -
    (loan.arrears?.length ?? 0);
  if (n < 1) return loan;
  let fixed: ScheduleResult;
  try {
    fixed = buildSchedule({ ...plain, periods: n });
  } catch {
    return loan;
  }
  const same =
    fixed.rows.length === base.rows.length &&
    fixed.rows.every((r, k) => {
      const b = base.rows[k];
      return (
        r.kind === b.kind &&
        r.date === b.date &&
        r.payment === b.payment &&
        r.principal === b.principal &&
        r.interest === b.interest &&
        r.insurance === b.insurance &&
        r.fees === b.fees &&
        r.lateInterest === b.lateInterest &&
        r.closingBalance === b.closingBalance
      );
    });
  return same ? { ...loan, periods: n } : loan;
}

/** Lo que se le dice a la persona cuando un cronograma del banco se calcula como pagos fijos. */
export const MANUAL_AS_CUSTOM_TEXT =
  'Para calcularlo, tomé las cuotas del cronograma del banco como pagos fijos en sus fechas.';

/**
 * Un cronograma del banco no sabe de abonos: para calcular uno (o lo necesario para cancelar), sus cuotas se toman
 * como pagos fijos en sus fechas, con la tasa dada o la implícita. Los abonos que ya había se conservan.
 */
export function manualAsCustom(loan: LoanSpec): LoanSpec {
  const existing = loan.extraPayments ?? [];
  const base = buildSchedule({ ...loan, extraPayments: [] });
  const probe =
    base.rate || !loan.manualRows
      ? base
      : buildSchedule({
          ...loan,
          extraPayments: [],
          manualRows: loan.manualRows.map((r) => ({
            dueDate: r.dueDate,
            amount: r.amount,
            insurance: r.insurance,
            fees: r.fees,
          })),
        });
  return {
    ...loan,
    system: 'CUSTOM',
    manualRows: undefined,
    rate: probe.rate
      ? { percent: dec(probe.rate.ea).times(100), kind: 'EA' }
      : null,
    dayCount: probe.rate && !loan.rate ? 'ACT_365' : loan.dayCount,
    customPayments: base.rows
      .filter((r) => r.kind === 'INSTALLMENT')
      .map((r) => ({ dueDate: r.date, amount: r.payment })),
    firstDueDate: base.rows[0]?.date ?? loan.firstDueDate,
    extraPayments: existing,
  };
}

export interface ScenarioMetrics {
  /** Capital que queda justo después del abono (o el de ese día, sin abono). */
  principalOutstanding: string;
  /** La próxima cuota normal después del abono. */
  nextInstallment: string;
  futureInterest: string;
  futureCharges: string;
  remainingInstallments: number;
  endDate: DateKey | null;
  /** Lo que falta pagar en cuotas desde ese día (sin contar el abono). */
  futureTotal: string;
}

export interface ExtraScenario extends ScenarioMetrics {
  /** Intereses (y seguros) que te ahorras frente a no abonar. */
  interestSaved: string;
  /** Cuotas que dejas de pagar. */
  installmentsSaved: number;
  /** Cuánto baja la cuota cada mes. */
  monthlyRelief: string;
  /** Desde cuándo quedas sin esta cuota. */
  freeFrom: DateKey | null;
  balances: { date: DateKey; balance: string }[];
}

export interface ExtraComparison {
  date: DateKey;
  amount: string;
  /** Lo que se necesita ese día para cancelar todo. */
  payoffAmount: string;
  coversPayoff: boolean;
  before: ScenarioMetrics & { balances: { date: DateKey; balance: string }[] };
  reduceTerm: ExtraScenario | null;
  reduceInstallment: ExtraScenario | null;
  payoff: { amount: string; interestSaved: string; installmentsSaved: number };
  messages: EngineMessage[];
  assumptions: string[];
}

type Balances = { date: DateKey; balance: string }[];

/**
 * Lo que queda desde la fecha del abono. La cuota que vence ese mismo día se toma como pagada antes del abono,
 * así que «lo que falta» son las cuotas con fecha posterior. `nextIndex` elige la primera cuota que ya refleja
 * el abono: si el abono cae a mitad de periodo, la cuota de ese periodo todavía es la del plan anterior.
 */
function metrics(
  s: ScheduleResult,
  date: DateKey,
  nextIndex: number,
): ScenarioMetrics & { balances: Balances; costs: Dec } {
  const inst = s.rows.filter((r) => r.kind === 'INSTALLMENT');
  const fut = inst.filter((r) => r.date > date);
  const paid = inst.filter((r) => r.date <= date);
  const extraRow = lastExtraRowOn(s, date);
  const extraInterest = extraRow ? dec(extraRow.interest) : ZERO;
  const extraCharges = extraRow
    ? dec(extraRow.insurance).plus(extraRow.fees).plus(extraRow.lateInterest)
    : ZERO;
  const interest = sumDec(fut.map((r) => dec(r.interest))).plus(extraInterest);
  const charges = sumDec(
    fut.map((r) => dec(r.insurance).plus(r.fees).plus(r.lateInterest)),
  ).plus(extraCharges);
  const principal = extraRow
    ? dec(extraRow.closingBalance)
    : paid.length
      ? dec(paid[paid.length - 1].closingBalance)
      : dec(inst[0]?.openingBalance ?? '0');
  const next = fut[Math.min(nextIndex, fut.length - 1)];
  return {
    principalOutstanding: moneyStr(principal),
    nextInstallment: moneyStr(next ? dec(next.payment) : ZERO),
    futureInterest: moneyStr(interest),
    futureCharges: moneyStr(charges),
    remainingInstallments: fut.length,
    endDate: fut.length ? fut[fut.length - 1].date : extraRow ? date : null,
    futureTotal: moneyStr(sumDec(fut.map((r) => dec(r.payment)))),
    balances: fut.map((r) => ({ date: r.date, balance: r.closingBalance })),
    costs: interest.plus(charges),
  };
}

/**
 * Compara qué pasa con un abono extraordinario: sin abono, reduciendo el plazo, reduciendo la cuota y
 * cancelando todo. `loan` es el crédito como está hoy (desde su saldo actual, con los abonos que ya se hicieron):
 * el abono nuevo se suma a esos. No guarda nada.
 */
export function compareExtraPayment(
  loan: LoanSpec,
  date: DateKey,
  amountLike: DecLike,
): ExtraComparison {
  if (!isDateKey(date))
    throw new EngineError(
      'INVALID_DATE',
      'La fecha del abono no es válida.',
      'date',
    );
  const amount = cents(amountLike);
  if (amount.lte(0))
    throw new EngineError(
      'INVALID_INPUT',
      'El abono debe ser mayor que cero.',
      'amount',
    );

  const existing = loan.extraPayments ?? [];
  let spec: LoanSpec = { ...loan, extraPayments: existing };
  const extraAssumptions: string[] = [];
  if (loan.system === 'MANUAL') {
    // El cronograma del banco se simula como pagos fijos en sus fechas, con la tasa dada o la implícita.
    spec = manualAsCustom(loan);
    extraAssumptions.push(
      'Para simular, tomé las cuotas del cronograma del banco como pagos fijos en sus fechas.',
    );
  }
  const before = buildSchedule(spec);
  if (before.rows.some((r) => r.kind === 'INSTALLMENT' && r.date === date))
    extraAssumptions.push(
      'Ese día también vence una cuota: el abono se aplica después de pagarla.',
    );
  const last = before.rows[before.rows.length - 1];
  if (!last || date >= last.date)
    throw new EngineError(
      'EXTRA_AFTER_END',
      'La fecha del abono es después de la última cuota.',
      'date',
    );

  const payoffRun = buildSchedule({
    ...spec,
    extraPayments: [
      ...existing,
      { date, amount: MAX_MONEY, mode: 'REDUCE_TERM', settlesCharges: true },
    ],
  });
  const payoffRow = lastExtraRowOn(payoffRun, date);
  const payoffAmount = payoffRow ? dec(payoffRow.payment) : ZERO;
  const coversPayoff = amount.gte(payoffAmount);

  // Si el abono cae el día de una cuota o el día en que arranca el crédito, la cuota siguiente ya refleja el abono.
  const onDueDate = before.rows.some(
    (r) => r.kind === 'INSTALLMENT' && r.date === date,
  );
  const loanStart = spec.startDate ?? gridDateOf(gridOf(spec), -1);
  const nextIndex = onDueDate || date === loanStart ? 0 : 1;
  const mBefore = metrics(before, date, nextIndex);
  const scenario = (
    mode: 'REDUCE_TERM' | 'REDUCE_INSTALLMENT',
  ): ExtraScenario => {
    const s = buildSchedule({
      ...spec,
      extraPayments: [
        ...existing,
        {
          date,
          amount: coversPayoff ? payoffAmount : amount,
          mode,
          settlesCharges: coversPayoff,
        },
      ],
    });
    const m = metrics(s, date, nextIndex);
    const saved = mBefore.costs.minus(m.costs);
    const relief = dec(mBefore.nextInstallment).minus(m.nextInstallment);
    const installmentsSaved =
      mBefore.remainingInstallments - m.remainingInstallments;
    const futBefore = before.rows.filter(
      (r) => r.kind === 'INSTALLMENT' && r.date > date,
    );
    const freeFrom =
      installmentsSaved > 0
        ? (futBefore[m.remainingInstallments]?.date ?? null)
        : null;
    return {
      principalOutstanding: m.principalOutstanding,
      nextInstallment: m.nextInstallment,
      futureInterest: m.futureInterest,
      futureCharges: m.futureCharges,
      remainingInstallments: m.remainingInstallments,
      endDate: m.endDate,
      futureTotal: m.futureTotal,
      interestSaved: moneyStr(saved.gt(0) ? saved : ZERO),
      installmentsSaved,
      monthlyRelief: moneyStr(relief.gt(0) ? relief : ZERO),
      freeFrom,
      balances: m.balances,
    };
  };

  const canReduceInstallment = supportsReduceInstallment(spec);
  const reduceTerm = coversPayoff ? null : scenario('REDUCE_TERM');
  const reduceInstallment =
    coversPayoff || !canReduceInstallment
      ? null
      : scenario('REDUCE_INSTALLMENT');
  const payoffScenario = scenario('REDUCE_TERM');

  const assumptions = [
    'Es una simulación: no cambia tu crédito ni tus cuentas.',
    'El abono paga primero los intereses causados hasta ese día; lo demás va a capital.',
    'Para cancelar todo no incluí seguros del periodo en curso que el banco pueda cobrar aparte.',
    ...extraAssumptions,
    ...before.assumptions.filter((a) => !a.startsWith('Cada abono')),
  ];
  // Al pasar un cronograma del banco a pagos fijos pueden sobrar unos centavos: eso no es un aviso para la persona.
  const messages = before.messages.filter(
    (m) => !(loan.system === 'MANUAL' && m.code === 'CUSTOM_SHORT'),
  );
  if (!canReduceInstallment && !coversPayoff)
    assumptions.push(
      spec.system === 'AMERICAN'
        ? 'En el sistema americano el abono baja los intereses de cada cuota y el pago final.'
        : 'Con pagos personalizados el abono solo puede bajar el plazo.',
    );
  return {
    date,
    amount: moneyStr(amount),
    payoffAmount: moneyStr(payoffAmount),
    coversPayoff,
    before: {
      principalOutstanding: mBefore.principalOutstanding,
      nextInstallment: mBefore.nextInstallment,
      futureInterest: mBefore.futureInterest,
      futureCharges: mBefore.futureCharges,
      remainingInstallments: mBefore.remainingInstallments,
      endDate: mBefore.endDate,
      futureTotal: mBefore.futureTotal,
      balances: mBefore.balances,
    },
    reduceTerm,
    reduceInstallment,
    payoff: {
      amount: moneyStr(payoffAmount),
      interestSaved: payoffScenario.interestSaved,
      installmentsSaved: payoffScenario.installmentsSaved,
    },
    messages,
    assumptions,
  };
}
