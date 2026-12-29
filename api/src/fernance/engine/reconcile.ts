import {
  ALLOCATION_BUCKETS,
  type AllocationBucket,
  type BucketAmounts,
} from './allocation';
import { daysBetween, isDateKey, longDateEs, type DateKey } from './dates';
import type { DebtPosition } from './debt-position';
import {
  cents,
  dec,
  decOrNull,
  moneyStr,
  sumDec,
  ZERO,
  type Dec,
  type DecLike,
} from './decimal';
import { EngineError, info, type EngineMessage } from './errors';
import { fmtMoney, plural } from './format';
import {
  positionOf,
  stateAt,
  type LoanHistory,
  type LoanState,
} from './loan-state';
import {
  explainDifferences,
  reconcileTolerance,
  type ReconcileAction,
  type ReconcileCause,
  type ReconcileConcept,
} from './reconcile-causes';
import { MAX_MONEY } from './schedule';
import type { DayCount } from './types';

/**
 * «Conciliar con el banco»: compara lo que dice un extracto con lo que FerFinance calcula para ese mismo día y explica
 * cada diferencia. No cambia nada: corregir es otro paso, y solo si la persona lo confirma.
 */

/** Lo que dice el extracto. Lo que no trae va vacío: no se inventa. */
export interface BankStatement {
  date: DateKey;
  principal?: DecLike | null;
  interest?: DecLike | null;
  lateInterest?: DecLike | null;
  insurance?: DecLike | null;
  fees?: DecLike | null;
  total?: DecLike | null;
  nextPayment?: DecLike | null;
  nextDueDate?: DateKey | null;
}

export interface ReconcileRow {
  concept: ReconcileConcept;
  /** Plata o, en la fecha de vencimiento, un día. */
  ours: string | null;
  bank: string | null;
  /** El extracto no lo dice: sale del saldo total. */
  derived: boolean;
  /** Banco − FerFinance (plata). */
  difference: string | null;
  /** Días entre las dos fechas de vencimiento. */
  days: number | null;
  /** null = el extracto no lo dice y no se comparó. */
  matches: boolean | null;
}

/** MATCH: cuadra. EXPECTED: hay diferencias, pero ninguna es un error. DIFFERENT: hay algo por revisar. */
export type ReconcileStatus = 'MATCH' | 'EXPECTED' | 'DIFFERENT';

export interface ReconcileResult {
  date: DateKey;
  rows: ReconcileRow[];
  status: ReconcileStatus;
  causes: ReconcileCause[];
  /** Lo que conviene hacer primero. */
  action: ReconcileAction;
  /** Con esta forma de contar los días da igual que el banco. */
  dayCount: DayCount | null;
  /** La deuda en FerFinance ese día. */
  position: DebtPosition;
  /** La próxima cuota en FerFinance: `left` es lo que falta de ella. */
  next: {
    dueDate: DateKey;
    amount: string;
    left: string;
    partial: boolean;
  } | null;
  overdue: { count: number; amount: string };
  messages: EngineMessage[];
}

export interface ReconcileInput {
  statement: BankStatement;
  history: LoanHistory;
  /** El crédito ese día con las cuotas guardadas. Si no se da, se vuelve a armar con la historia. */
  state?: LoanState;
}

/** Los conceptos del extracto, en el orden de la tabla. */
const STATEMENT_PARTS: readonly {
  bucket: AllocationBucket;
  field: 'principal' | 'interest' | 'lateInterest' | 'insurance' | 'fees';
  label: string;
}[] = [
  { bucket: 'PRINCIPAL', field: 'principal', label: 'El capital' },
  {
    bucket: 'INTEREST',
    field: 'interest',
    label: 'Los intereses corrientes',
  },
  {
    bucket: 'LATE_INTEREST',
    field: 'lateInterest',
    label: 'Los intereses de mora',
  },
  { bucket: 'INSURANCE', field: 'insurance', label: 'Los seguros' },
  { bucket: 'FEES', field: 'fees', label: 'Los otros cargos' },
];

function amountOf(
  value: DecLike | null | undefined,
  field: string,
  label: string,
): Dec | null {
  let v: Dec | null;
  try {
    v = decOrNull(value);
  } catch {
    v = null;
    if (value !== null && value !== undefined)
      throw new EngineError(
        'INVALID_INPUT',
        `${label}: escribe un número.`,
        field,
      );
  }
  if (v === null) return null;
  if (!v.isFinite() || v.isNegative() || v.gt(MAX_MONEY))
    throw new EngineError(
      'INVALID_INPUT',
      `${label}: escribe un valor de cero o más.`,
      field,
    );
  return cents(v);
}

/** El extracto, ya revisado. Lo que no dice se saca del saldo total solo si hay una única forma de hacerlo. */
export interface ReadStatement {
  date: DateKey;
  known: Partial<BucketAmounts>;
  /** Lo que no decía el extracto y salió del saldo total. */
  derived: AllocationBucket[];
  total: Dec | null;
  nextPayment: Dec | null;
  nextDueDate: DateKey | null;
  messages: EngineMessage[];
}

export function readStatement(s: BankStatement): ReadStatement {
  if (!isDateKey(s.date))
    throw new EngineError(
      'INVALID_DATE',
      'La fecha del extracto no es válida.',
      'date',
    );
  const known: Partial<BucketAmounts> = {};
  for (const p of STATEMENT_PARTS) {
    const v = amountOf(s[p.field], p.field, p.label);
    if (v) known[p.bucket] = v;
  }
  const total = amountOf(s.total, 'total', 'El saldo total');
  if (!known.PRINCIPAL && !total)
    throw new EngineError(
      'MISSING_DATA',
      'Escribe el capital o el saldo total del extracto.',
      'principal',
    );
  const nextPayment = amountOf(
    s.nextPayment,
    'nextPayment',
    'La próxima cuota',
  );
  const nextDueDate = s.nextDueDate || null;
  if (nextDueDate && !isDateKey(nextDueDate))
    throw new EngineError(
      'INVALID_DATE',
      'La fecha de vencimiento no es válida.',
      'nextDueDate',
    );
  if (nextDueDate && nextDueDate < s.date)
    throw new EngineError(
      'DATE_ORDER',
      'La fecha de vencimiento de la próxima cuota va después de la fecha del extracto.',
      'nextDueDate',
    );

  const derived: AllocationBucket[] = [];
  const messages: EngineMessage[] = [];
  const blank = STATEMENT_PARTS.filter((p) => known[p.bucket] === undefined);
  const typed = Object.values(known);
  if (total && typed.length && blank.length) {
    const rest = total.minus(sumDec(typed));
    // Solo el capital, igual al total: el extracto no suma lo que va corriendo, no es que sea cero.
    const onlyPrincipal = typed.length === 1 && !!known.PRINCIPAL;
    if (rest.abs().lte(reconcileTolerance()) && !onlyPrincipal) {
      for (const p of blank) {
        known[p.bucket] = ZERO;
        derived.push(p.bucket);
      }
      messages.push(
        info(
          'DERIVED_VALUE',
          'Lo que escribiste ya suma el saldo total: tomé lo demás en cero.',
        ),
      );
    } else if (rest.gt(reconcileTolerance()) && blank.length === 1) {
      const [p] = blank;
      known[p.bucket] = rest;
      derived.push(p.bucket);
      messages.push(
        info(
          'DERIVED_VALUE',
          `${p.label}: tomé ${fmtMoney(rest)}, lo que falta para el saldo total.`,
        ),
      );
    }
  }
  return {
    date: s.date,
    known,
    derived,
    total,
    nextPayment,
    nextDueDate,
    messages,
  };
}

const ACTION_ORDER: readonly ReconcileAction[] = [
  'REGISTER_PAYMENT',
  'REVIEW_PAYMENTS',
  'WAIT',
  'CHANGE_TERMS',
  'CORRECT',
  'CHECK_STATEMENT',
];

/** Lo primero que conviene hacer: si el extracto no suma, revisarlo; si falta un pago, registrarlo. */
function mainAction(causes: ReconcileCause[]): ReconcileAction {
  if (causes.some((c) => c.code === 'STATEMENT_SUM')) return 'CHECK_STATEMENT';
  const pending = causes.filter((c) => !c.harmless);
  return (
    ACTION_ORDER.find((a) => pending.some((c) => c.action === a)) ?? 'NONE'
  );
}

/** Compara un extracto con lo que FerFinance calcula para ese día. No guarda ni cambia nada. */
export function reconcile(input: ReconcileInput): ReconcileResult {
  const s = readStatement(input.statement);
  const { startsOn, knownFrom } = input.history;
  const from = knownFrom && knownFrom < startsOn ? knownFrom : startsOn;
  if (s.date < from)
    throw new EngineError(
      'DATE_ORDER',
      `FerFinance tiene los datos de este crédito desde el ${longDateEs(from)}: usa un extracto de ese día o posterior.`,
      'date',
    );
  const state = input.state ?? stateAt(input.history, s.date);
  const position = positionOf(state);
  const ours: BucketAmounts = {
    PRINCIPAL: dec(position.principal),
    INTEREST: dec(position.interest),
    LATE_INTEREST: dec(position.lateInterest),
    INSURANCE: dec(position.insurance),
    FEES: dec(position.fees),
  };
  const left = (i: LoanState['open'][number]): Dec =>
    sumDec(ALLOCATION_BUCKETS.map((k) => cents(i.owed[k] ?? 0)));
  const next = state.open.find((i) => i.dueDate >= s.date) ?? null;
  const overdue = state.open.filter((i) => i.dueDate < s.date);

  const money = (
    concept: ReconcileConcept,
    mine: Dec | null,
    bank: Dec | null | undefined,
    derived = false,
  ): ReconcileRow => {
    const gap = bank ? bank.minus(mine ?? ZERO) : null;
    return {
      concept,
      ours: mine ? moneyStr(mine) : null,
      bank: bank ? moneyStr(bank) : null,
      derived,
      difference: gap ? moneyStr(gap) : null,
      days: null,
      matches: gap ? gap.abs().lte(reconcileTolerance()) : null,
    };
  };
  const rows: ReconcileRow[] = [
    ...STATEMENT_PARTS.map((p) =>
      money(
        p.bucket,
        ours[p.bucket],
        s.known[p.bucket],
        s.derived.includes(p.bucket),
      ),
    ),
    money('TOTAL', dec(position.currentDebt), s.total),
    money('NEXT_PAYMENT', next ? left(next) : null, s.nextPayment),
    {
      concept: 'NEXT_DUE_DATE',
      ours: next?.dueDate ?? null,
      bank: s.nextDueDate,
      derived: false,
      difference: null,
      days:
        next && s.nextDueDate ? daysBetween(next.dueDate, s.nextDueDate) : null,
      matches: s.nextDueDate ? next?.dueDate === s.nextDueDate : null,
    },
  ];

  const different = rows.filter((r) => r.matches === false);
  const causes = explainDifferences({
    date: s.date,
    history: input.history,
    state,
    ours,
    known: s.known,
    total: s.total,
    nextPayment: s.nextPayment,
    nextDueDate: s.nextDueDate,
  });
  const expected =
    causes.every((c) => c.harmless) &&
    different.every((r) => causes.some((c) => c.concepts.includes(r.concept)));

  const later = input.history.payments.filter((p) => p.date > s.date).length;
  const messages = [
    ...s.messages,
    ...(later
      ? [
          info(
            'LATER_PAYMENTS',
            `No conté ${plural(later, 'pago que hiciste', 'pagos que hiciste')} después del ${longDateEs(s.date)}: el extracto es de antes.`,
          ),
        ]
      : []),
    // El seguro que va corriendo se explica en las causas, si el banco lo trae.
    ...position.messages.filter((m) => m.code !== 'INSURANCE_IN_PROGRESS'),
  ];
  return {
    date: s.date,
    rows,
    status: !different.length ? 'MATCH' : expected ? 'EXPECTED' : 'DIFFERENT',
    causes,
    action: mainAction(causes),
    dayCount: causes.find((c) => c.dayCount)?.dayCount ?? null,
    position,
    next: next
      ? {
          dueDate: next.dueDate,
          amount: moneyStr(cents(next.amount)),
          left: moneyStr(left(next)),
          partial: next.partial,
        }
      : null,
    overdue: {
      count: overdue.length,
      amount: moneyStr(sumDec(overdue.map(left))),
    },
    messages,
  };
}
