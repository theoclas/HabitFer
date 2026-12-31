import type { Prisma } from '@prisma/client';
import { toDateKey } from '../common/date.utils';
import {
  addDaysKey,
  addMonthsKey,
  dec,
  maxDec,
  payDayFor,
  sumDec,
  ZERO,
  type AlreadyPaid,
  type CardExtraEffect,
  type DateKey,
  type DebtSpec,
  type PlanStepSpec,
} from './engine';
import type { cardState, StatementWithStatus } from './fernance-cards.utils';

type StepRow = Prisma.FinancePaymentPlanStepGetPayload<object>;

const keyOrNull = (d: Date | null | undefined) => (d ? toDateKey(d) : null);
const dayOf = (key: DateKey) => Number(key.slice(8, 10));

/** Un paso guardado, como lo muestra la pantalla. */
export function stepOut(s: StepRow) {
  return {
    id: s.id,
    kind: s.kind,
    amount: s.amount === null ? null : Number(s.amount.toString()),
    startDate: keyOrNull(s.startDate),
    endDate: keyOrNull(s.endDate),
    repetitions: s.repetitions,
    dayOfMonth: s.dayOfMonth ?? null,
    afterCreditId: s.afterCreditId,
    afterCardAccountId: s.afterCardAccountId,
    label: s.label,
  };
}

/** Un paso, como lo entiende el motor. */
export function stepSpec(s: {
  kind: string;
  amount: number | null;
  startDate: string | null;
  endDate: string | null;
  repetitions: number | null;
  dayOfMonth: number | null;
  afterCreditId: string | null;
  afterCardAccountId: string | null;
  label: string | null;
}): PlanStepSpec {
  return {
    kind: s.kind as PlanStepSpec['kind'],
    amount: s.amount,
    startDate: s.startDate,
    endDate: s.endDate,
    repetitions: s.repetitions,
    dayOfMonth: s.dayOfMonth,
    afterDebt: s.afterCreditId
      ? `credit:${s.afterCreditId}`
      : s.afterCardAccountId
        ? `card:${s.afterCardAccountId}`
        : null,
    label: s.label,
  };
}

/** ¿El plan paga esa fecha límite un día propio? (un paso «cada mes» con su día) */
export function paysOnOwnDay(steps: PlanStepSpec[], due: DateKey): boolean {
  return steps.some((s) => {
    if (s.kind !== 'RECURRING' || !s.dayOfMonth || !s.startDate) return false;
    const on = payDayFor(due, s.dayOfMonth);
    const byCount = s.repetitions
      ? addDaysKey(addMonthsKey(s.startDate, s.repetitions), -1)
      : null;
    return (
      s.startDate <= on &&
      (!s.endDate || on <= s.endDate) &&
      (!byCount || on <= byCount)
    );
  });
}

/**
 * Lo que ya le pagaste al próximo pago de una tarjeta: lo que entró después de su corte, como en los extractos. Lo que
 * entró entre la fecha límite anterior y el corte va aparte, sin lo que todavía pedía el extracto anterior (un pago
 * tarde es de ese extracto, no del que viene).
 */
export function paidTowardNext(o: {
  due: DateKey;
  cutoff: DateKey;
  /** Los pagos a la tarjeta (sin devoluciones). */
  payments: { date: DateKey; amount: number }[];
  statements: StatementWithStatus[];
  today: DateKey;
}): AlreadyPaid {
  const between = (after: DateKey, until: DateKey) =>
    sumDec(
      o.payments
        .filter((p) => p.date > after && p.date <= until)
        .map((p) => dec(p.amount)),
    );
  const prevDue = addMonthsKey(o.due, -1);
  const until = o.today < o.due ? o.today : o.due;
  const prev = o.statements.find((s) => s.statementDate < o.cutoff);
  const owedThen =
    prev && prev.statementDate < prevDue
      ? maxDec(
          dec(prev.minimumDue ?? prev.totalDue).minus(
            between(prev.statementDate, prevDue),
          ),
          ZERO,
        )
      : ZERO;
  const gapEnd = o.cutoff < until ? o.cutoff : until;
  return {
    amount: between(o.cutoff, until).toString(),
    early:
      prevDue < gapEnd
        ? maxDec(between(prevDue, gapEnd).minus(owedThen), ZERO).toString()
        : '0',
    since: o.cutoff,
  };
}

/** Una tarjeta, como la proyecta el motor. null = no se sabe cuándo se paga (faltan los días de corte y de pago). */
export function cardDebtSpec(
  card: {
    id: string;
    name: string;
    currency: string;
    debt: number;
    next: ReturnType<typeof cardState>['next'];
    cycles: ReturnType<typeof cardState>['cycles'];
    dues: DebtSpec['dues'];
    alreadyPaid: AlreadyPaid | null;
    profile: {
      monthlyRate?: string | null;
      rateSource?: string;
      handlingFee?: number | null;
      dueDay?: number | null;
      plannedPayment?: number | null;
      extraEffect?: CardExtraEffect | null;
    } | null;
  },
  o: { steps: PlanStepSpec[]; toBase: string | null; today: DateKey },
): DebtSpec | null {
  const first =
    card.next?.date ??
    card.cycles?.next.due ??
    o.steps
      .map((s) => s.startDate)
      .filter((d): d is string => !!d)
      .sort()[0] ??
    null;
  if (!first) return null;
  const profile = card.profile;
  return {
    key: `card:${card.id}`,
    name: card.name,
    currency: card.currency,
    toBase: o.toBase,
    balance: card.debt,
    monthlyRate: profile?.monthlyRate ?? null,
    rateEstimated: profile?.rateSource === 'USER_ESTIMATE',
    monthlyFee: profile?.handlingFee ?? null,
    dues: card.dues,
    duesCloseDebt: false,
    firstPaymentDate: first,
    paymentDay: profile?.dueDay ?? dayOf(first),
    defaultPayment: profile?.plannedPayment ?? null,
    revolving: true,
    extraEffect: profile?.extraEffect ?? null,
    steps: o.steps,
    alreadyPaid: card.alreadyPaid,
    today: o.today,
  };
}
