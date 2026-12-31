import { BadRequestException } from '@nestjs/common';
import type { RateDto } from './dto/credit-finance.dto';
import {
  currentCycles,
  dec,
  EngineError,
  fmtMoney,
  info,
  normalizeRate,
  purchaseSchedule,
  purchaseStateAt,
  rateOut,
  rateStr,
  warning,
  type CardPurchasePlan,
  type CardPurchaseRow,
  type CardPurchaseSpec,
  type DateKey,
  type EngineMessage,
} from './engine';
import { runEngine } from './fernance-credit-finance.utils';
import { roundMoney } from './fernance.utils';

/**
 * Tarjetas de crédito, la parte que no toca la base: la tasa, las cuotas de cada compra, el estado de un extracto y
 * lo que viene. Una sola fuente de la deuda: el saldo de la cuenta de la tarjeta. Las compras detalladas explican
 * ese saldo; lo que no explican sale como «sin detallar».
 */

type DecimalLike = { toString(): string } | null | undefined;
const numOrNull = (v: DecimalLike) =>
  v === null || v === undefined ? null : Number(v.toString());
const str = (v: DecimalLike) =>
  v === null || v === undefined ? null : v.toString();

/** Una tasa de tarjeta: E.A., E.M. o nominal mes vencido, siempre vencida. Lo que se guarda. */
export function cardRateData(rate: RateDto | null | undefined) {
  if (!rate) return null;
  if (
    rate.kind === 'NOMINAL' &&
    rate.compoundingPerYear &&
    rate.compoundingPerYear !== 12
  )
    throw new BadRequestException(
      'En tarjetas, la tasa nominal es mes vencido (N.M.V.).',
    );
  if (rate.timing === 'ANTICIPADA')
    throw new BadRequestException('En tarjetas, la tasa es vencida.');
  const r = runEngine(() =>
    normalizeRate({
      percent: rate.percent,
      kind: rate.kind,
      compoundingPerYear: rate.kind === 'NOMINAL' ? 12 : null,
      timing: 'VENCIDA',
    }),
  );
  if (r.em.gt('0.2'))
    throw new BadRequestException(
      'La tasa mensual de una tarjeta debe estar entre 0 % y 20 %.',
    );
  return {
    rateInput: rate.percent,
    rateKind: rate.kind,
    eaRate: rateStr(r.ea),
    monthlyRate: rateStr(r.em),
  };
}

/** La tasa para mostrar: como se escribió y sus equivalencias. */
export function cardRateView(
  input: DecimalLike,
  kind: string | null | undefined,
  source?: string | null,
) {
  if (input === null || input === undefined || !kind) return null;
  const rate = normalizeRate({
    percent: input.toString(),
    kind: kind as 'EA' | 'EM' | 'NOMINAL',
    compoundingPerYear: kind === 'NOMINAL' ? 12 : null,
    timing: 'VENCIDA',
  });
  const out = rateOut(rate);
  return {
    percent: Number(input.toString()),
    kind,
    ea: out.ea,
    em: out.em,
    labels: { ea: out.labels.ea, em: out.labels.em },
    /** CONTRACT (del extracto o el contrato) o USER_ESTIMATE (supuesta: lo que se calcule con ella es estimado). */
    source: source ?? null,
  };
}

/** Lo que hace falta de la tarjeta para calcular las cuotas de sus compras. */
export interface CardDays {
  statementDay: number | null;
  dueDay: number | null;
}

/** Lo que hace falta de una compra (las filas de la base sirven tal cual). */
export interface PurchaseLike {
  id: string;
  kind: string;
  description: string;
  date: Date | DateKey;
  amount: DecimalLike;
  originalAmount?: DecimalLike;
  originalCurrency?: string | null;
  installments: number;
  system: string;
  hasInterest: boolean;
  rateInput?: DecimalLike;
  rateKind?: string | null;
  monthlyRate?: DecimalLike;
  rateSource?: string | null;
  paidInstallmentsDeclared?: number | null;
  balanceDate?: Date | DateKey | null;
  balanceDeclared?: DecimalLike;
  firstDueDate?: Date | DateKey | null;
  status: string;
  closedAt?: Date | null;
  redeferredIntoId?: string | null;
  ledger: string;
  transactionId?: string | null;
  previousMonthlyRate?: DecimalLike;
  previousSystem?: string | null;
  previousInstallments?: number | null;
  note?: string | null;
  createdAt?: Date;
}

const keyOf = (d: Date | DateKey | null | undefined): DateKey | null =>
  d === null || d === undefined
    ? null
    : typeof d === 'string'
      ? d
      : d.toISOString().slice(0, 10);

export function purchaseSpecOf(
  p: PurchaseLike,
  card: CardDays,
): CardPurchaseSpec {
  return {
    amount: str(p.amount) ?? '0',
    date: keyOf(p.date) as DateKey,
    installments: p.installments,
    system: p.system === 'FRENCH' ? 'FRENCH' : 'GERMAN',
    hasInterest: p.hasInterest,
    monthlyRate: str(p.monthlyRate),
    paidInstallmentsDeclared: p.paidInstallmentsDeclared ?? null,
    balanceDate: keyOf(p.balanceDate),
    balanceDeclared: str(p.balanceDeclared),
    statementDay: card.statementDay,
    dueDay: card.dueDay,
    firstDueDate: keyOf(p.firstDueDate),
  };
}

/** Las cuotas de una compra, o por qué no se pueden calcular (falta un dato). */
export function purchasePlanOf(
  p: PurchaseLike,
  card: CardDays,
): { plan: CardPurchasePlan | null; error: string | null } {
  try {
    return { plan: purchaseSchedule(purchaseSpecOf(p, card)), error: null };
  } catch (e) {
    if (e instanceof EngineError) return { plan: null, error: e.message };
    throw e;
  }
}

const rowOut = (r: CardPurchaseRow) => ({
  seq: r.seq,
  cutoff: r.cutoff,
  due: r.due,
  principal: Number(r.principal),
  interest: Number(r.interest),
  payment: Number(r.payment),
  closingBalance: Number(r.closingBalance),
});

export function serializePurchase(
  p: PurchaseLike,
  card: CardDays,
  today: DateKey,
) {
  const { plan, error } = purchasePlanOf(p, card);
  const state = plan ? purchaseStateAt(plan, today) : null;
  const active = p.status === 'ACTIVE';
  return {
    id: p.id,
    kind: p.kind,
    description: p.description,
    date: keyOf(p.date),
    amount: numOrNull(p.amount) ?? 0,
    originalAmount: numOrNull(p.originalAmount),
    originalCurrency: p.originalCurrency ?? null,
    installments: p.installments,
    system: p.system,
    hasInterest: p.hasInterest,
    rate: cardRateView(p.rateInput, p.rateKind, p.rateSource),
    monthlyRate: str(p.monthlyRate),
    rateSource: p.rateSource ?? 'NONE',
    paidInstallmentsDeclared: p.paidInstallmentsDeclared ?? null,
    balanceDate: keyOf(p.balanceDate),
    balanceDeclared: numOrNull(p.balanceDeclared),
    firstDueDate: keyOf(p.firstDueDate),
    status: p.status,
    closedAt: p.closedAt?.toISOString() ?? null,
    redeferredIntoId: p.redeferredIntoId ?? null,
    ledger: p.ledger,
    transactionId: p.transactionId ?? null,
    note: p.note ?? null,
    createdAt: p.createdAt?.toISOString() ?? null,
    previous:
      p.previousInstallments || p.previousMonthlyRate
        ? {
            installments: p.previousInstallments ?? null,
            system: p.previousSystem ?? null,
            monthlyRate: str(p.previousMonthlyRate),
          }
        : null,
    schedule: plan
      ? {
          rows: plan.rows.map(rowOut),
          startPrincipal: Number(plan.startPrincipal),
          firstSeq: plan.firstSeq,
          rateUnknown: plan.rateUnknown,
          totalInterest: Number(plan.totalInterest),
          messages: plan.messages,
          assumptions: plan.assumptions,
        }
      : null,
    /** Cómo va hoy: se da por pagada cada cuota cuya fecha límite ya pasó (la tarjeta al día). */
    state: state
      ? {
          paidCount: state.paidCount,
          billedCount: state.billedCount,
          outstanding: active ? Number(state.outstanding) : 0,
          next: active && state.next ? rowOut(state.next) : null,
          remaining: active ? state.remaining : 0,
          done: !active || state.done,
        }
      : null,
    /** Falta un dato para calcular las cuotas (los días de la tarjeta, o la primera fecha). */
    planError: error,
  };
}

export type SerializedPurchase = ReturnType<typeof serializePurchase>;

export type StatementStatus =
  'NOTHING_DUE' | 'PAID' | 'MINIMUM_PAID' | 'PENDING' | 'OVERDUE';

/**
 * El estado de un extracto según lo que le entró a la tarjeta después del corte. Si ya se cubrió el mínimo, nunca
 * sale como vencido aunque falte el resto.
 */
export function statementStatus(
  s: { totalDue: number; minimumDue: number | null; dueDate: DateKey },
  paid: number,
  today: DateKey,
  currency = 'COP',
): StatementStatus {
  const tol = currency === 'COP' ? 1 : 0.01;
  if (s.totalDue <= 0) return 'NOTHING_DUE';
  if (paid >= s.totalDue - tol) return 'PAID';
  if (s.minimumDue !== null && paid >= s.minimumDue - tol)
    return 'MINIMUM_PAID';
  if (s.dueDate < today) return 'OVERDUE';
  return 'PENDING';
}

export interface StatementLike {
  id: string;
  statementDate: DateKey;
  dueDate: DateKey;
  totalDue: number;
  minimumDue: number | null;
  interestCharged: number | null;
  feesCharged: number | null;
  note: string | null;
}

/** Los extractos (del más nuevo al más viejo) con lo pagado a cada uno: lo que entró entre su corte y el siguiente. */
export function statementsWithStatus(
  statements: StatementLike[],
  inflows: { date: DateKey; amount: number }[],
  today: DateKey,
  currency = 'COP',
) {
  const sorted = [...statements].sort((a, b) =>
    b.statementDate.localeCompare(a.statementDate),
  );
  return sorted.map((s, i) => {
    const newer = i > 0 ? sorted[i - 1].statementDate : null;
    const paid = roundMoney(
      inflows
        .filter((f) => f.date > s.statementDate && (!newer || f.date <= newer))
        .reduce((sum, f) => sum + f.amount, 0),
    );
    const status = statementStatus(s, paid, today, currency);
    return {
      ...s,
      paid,
      remaining: roundMoney(Math.max(0, s.totalDue - paid)),
      remainingMinimum:
        s.minimumDue === null
          ? null
          : roundMoney(Math.max(0, s.minimumDue - paid)),
      status,
    };
  });
}

export type StatementWithStatus = ReturnType<
  typeof statementsWithStatus
>[number];

export interface CardProfileLike {
  detailMode: string;
  detailSince: DateKey | null;
  creditLimit: number | null;
  availableReported: number | null;
  availableReportedAt: DateKey | null;
  statementDay: number | null;
  dueDay: number | null;
  monthlyRate: string | null;
  rateSource: string;
  handlingFee: number | null;
  plannedPayment: number | null;
  payFromAccountId: string | null;
}

/** Lo que traerá el extracto de un ciclo, compra por compra (tarjeta detallada): siempre es estimado. */
export function cycleEstimate(
  purchases: SerializedPurchase[],
  due: DateKey,
  handlingFee: number | null,
) {
  const lines: {
    purchaseId: string;
    description: string;
    seq: number;
    installments: number;
    payment: number;
    interest: number;
  }[] = [];
  let total = 0;
  for (const p of purchases) {
    if (p.status !== 'ACTIVE' || !p.schedule) continue;
    const row = p.schedule.rows.find((r) => r.due === due);
    if (!row) continue;
    total += row.payment;
    lines.push({
      purchaseId: p.id,
      description: p.description,
      seq: row.seq,
      installments: p.installments,
      payment: row.payment,
      interest: row.interest,
    });
  }
  const fee = handlingFee ?? 0;
  return {
    due,
    purchases: roundMoney(total),
    handlingFee: fee,
    total: roundMoney(total + fee),
    lines,
  };
}

export type NextPayment = {
  date: DateKey;
  /** STATEMENT (lo dice el extracto), ESTIMATE (cuotas de tus compras: estimado) o PLANNED (lo que piensas pagar). */
  source: 'STATEMENT' | 'ESTIMATE' | 'PLANNED';
  total: number | null;
  minimum: number | null;
  planned: number | null;
  estimated: boolean;
  cutoff: DateKey | null;
  statementId: string | null;
  overdue: boolean;
  /** Tu plan dice que lo pagas antes de la fecha límite: qué día sale la plata (null = en la fecha límite). */
  payOn?: DateKey | null;
  /** Lo que ya le pagaste a este pago (ya no está en `planned`). */
  paid?: number;
};

/**
 * El estado de una tarjeta hoy: deuda, cupo, ciclos, el último extracto, lo detallado y lo que sigue por pagar. La
 * deuda es el saldo de la cuenta (negativo = debes). Nada se inventa: el mínimo solo sale del extracto, salvo en una
 * tarjeta detallada, donde se estima con las cuotas de las compras y se marca como estimado.
 */
export function cardState(input: {
  balance: number;
  currency: string;
  profile: CardProfileLike | null;
  statements: StatementWithStatus[];
  purchases: SerializedPurchase[];
  today: DateKey;
}) {
  const { balance, currency, profile, statements, purchases, today } = input;
  const debt = roundMoney(Math.max(0, -balance));
  const inFavor = roundMoney(Math.max(0, balance));
  const messages: EngineMessage[] = [];
  const assumptions: string[] = [];
  const cycles =
    profile?.statementDay && profile.dueDay
      ? runEngine(() =>
          currentCycles(
            today,
            profile.statementDay as number,
            profile.dueDay as number,
          ),
        )
      : null;
  const detailed = profile?.detailMode === 'DETAILED';

  const limit = profile?.creditLimit ?? null;
  const availableEstimated = limit !== null ? roundMoney(limit - debt) : null;
  const utilization = limit ? Math.round((debt / limit) * 10000) / 10000 : null;

  const active = purchases.filter((p) => p.status === 'ACTIVE');
  const outstanding = roundMoney(
    active.reduce((s, p) => s + (p.state?.outstanding ?? 0), 0),
  );
  const undetailed = detailed ? roundMoney(debt - outstanding) : null;
  const tol = currency === 'COP' ? 1 : 0.01;
  if (detailed && undetailed !== null && undetailed < -tol)
    messages.push(
      warning(
        'INCONSISTENT',
        `Las compras detalladas suman ${fmtMoney(outstanding, currency)} y la tarjeta debe ${fmtMoney(debt, currency)}: revisa si alguna ya se pagó o si falta anotar un gasto.`,
      ),
    );
  if (!cycles)
    messages.push(
      info(
        'MISSING_DATA',
        'Escribe el día de corte y el día de pago para ver los ciclos y las fechas de cada cuota.',
        'statementDay',
      ),
    );

  // Lo que sigue por pagar.
  let next: NextPayment | null = null;
  const latest = statements[0] ?? null;
  const latestOpen =
    latest &&
    (latest.status === 'PENDING' ||
      latest.status === 'OVERDUE' ||
      latest.status === 'MINIMUM_PAID')
      ? latest
      : null;
  let estimate: ReturnType<typeof cycleEstimate> | null = null;
  if (latestOpen) {
    next = {
      date: latestOpen.dueDate,
      source: 'STATEMENT',
      total: latestOpen.remaining,
      minimum: latestOpen.remainingMinimum,
      planned: profile?.plannedPayment ?? null,
      estimated: false,
      cutoff: latestOpen.statementDate,
      statementId: latestOpen.id,
      overdue: latestOpen.status === 'OVERDUE',
    };
  } else if (cycles && debt > 0) {
    // El ciclo que ya cortó (si no tiene extracto anotado y aún no vence) o el que viene.
    const lastHasStatement = statements.some(
      (s) => s.statementDate === cycles.last.cutoff,
    );
    const cycle =
      !lastHasStatement && cycles.last.due >= today ? cycles.last : cycles.next;
    if (detailed) {
      estimate = cycleEstimate(
        purchases,
        cycle.due,
        profile?.handlingFee ?? null,
      );
      assumptions.push(
        'El valor del extracto es estimado: las cuotas de tus compras detalladas más la cuota de manejo. No incluye intereses de lo que no difieres ni compras nuevas.',
      );
      if (undetailed !== null && undetailed > tol)
        assumptions.push(
          `Lo que no está detallado (${fmtMoney(undetailed, currency)}) no entra en el estimado.`,
        );
    }
    next = {
      date: cycle.due,
      source: detailed ? 'ESTIMATE' : 'PLANNED',
      total: estimate ? estimate.total : null,
      minimum: estimate ? estimate.total : null,
      // Nadie paga más de lo que debe: si queda menos que lo planeado, se paga lo que queda.
      planned: profile?.plannedPayment
        ? Math.min(profile.plannedPayment, debt)
        : (profile?.plannedPayment ?? null),
      estimated: detailed,
      cutoff: cycle.cutoff,
      statementId: null,
      overdue: false,
    };
    if (!detailed && next.planned === null) next = null;
  }

  if (profile?.rateSource === 'USER_ESTIMATE')
    assumptions.push(
      'La tasa de la tarjeta es una que supusiste: lo que se calcule con ella es estimado.',
    );

  return {
    debt,
    inFavor,
    cycles,
    limit,
    availableEstimated,
    availableReported: profile?.availableReported ?? null,
    availableReportedAt: profile?.availableReportedAt ?? null,
    utilization,
    detailed,
    purchases: {
      active: active.filter((p) => !p.state?.done).length,
      outstanding,
      undetailed,
    },
    latestStatement: latest,
    next,
    estimate,
    messages,
    assumptions,
  };
}

/**
 * El cupo de una tarjeta que se usa en varias monedas: uno solo, en la moneda de la tarjeta. Lo que se debe en las otras
 * se pasa con la tasa de referencia más reciente, así que es un estimado. Si falta una tasa, no se dice cuánto queda.
 */
export function sharedLimit(
  card: { currency: string; debt: number; limit: number | null },
  parts: { currency: string; debt: number }[],
  rateOf: (currency: string) => { rate: string; date: DateKey } | null,
) {
  const perUnit = (currency: string) =>
    currency === 'COP' ? { rate: '1', date: null } : rateOf(currency);
  const own = perUnit(card.currency);
  const missingRates: string[] = [];
  const rates: { currency: string; rate: string; date: DateKey }[] = [];
  let used = dec(card.debt);
  for (const p of parts) {
    const other = perUnit(p.currency);
    if (!own || !other) {
      const missing = own ? p.currency : card.currency;
      if (p.debt > 0 && !missingRates.includes(missing))
        missingRates.push(missing);
      continue;
    }
    if (other.date)
      rates.push({
        currency: p.currency,
        rate: other.rate,
        date: other.date,
      });
    used = used.plus(dec(p.debt).times(other.rate).div(own.rate));
  }
  const total = missingRates.length ? null : roundMoney(used.toNumber());
  const known = card.limit !== null && total !== null;
  return {
    /** Lo que se debe en todas las monedas, en la de la tarjeta (null = falta una tasa). */
    used: total,
    available: known
      ? roundMoney(
          dec(card.limit as number)
            .minus(total as number)
            .toNumber(),
        )
      : null,
    utilization:
      known && card.limit
        ? Math.round(((total as number) / card.limit) * 10000) / 10000
        : null,
    /** Con deuda en otra moneda, el valor en pesos depende de la tasa del día. */
    estimated: parts.some((p) => p.debt > 0),
    rates,
    missingRates,
  };
}

/** Lo que pide la tarjeta en sus próximas fechas límite (para proyectar un plan): estimado o del extracto. */
export function cardDues(input: {
  state: ReturnType<typeof cardState>;
  purchases: SerializedPurchase[];
  profile: CardProfileLike | null;
  today: DateKey;
  months?: number;
}): { date: DateKey; amount: number; interest: number; charges: number }[] {
  const { state, purchases, profile, today } = input;
  const out: {
    date: DateKey;
    amount: number;
    interest: number;
    charges: number;
  }[] = [];
  const fee = profile?.handlingFee ?? 0;
  if (state.next?.source === 'STATEMENT' && state.next.minimum !== null)
    out.push({
      date: state.next.date,
      amount: state.next.minimum,
      interest: 0,
      charges: 0,
    });
  if (!state.detailed) return out;
  // Las fechas límite de las cuotas de las compras, después de lo que ya pidió el extracto.
  const after = out[0]?.date ?? null;
  const dates = new Set<DateKey>();
  for (const p of purchases)
    if (p.status === 'ACTIVE' && p.schedule)
      for (const r of p.schedule.rows)
        if (r.due >= today && (!after || r.due > after)) dates.add(r.due);
  for (const due of [...dates].sort().slice(0, input.months ?? 120)) {
    let amount = 0;
    let interest = 0;
    for (const p of purchases) {
      if (p.status !== 'ACTIVE' || !p.schedule) continue;
      const row = p.schedule.rows.find((r) => r.due === due);
      if (row) {
        amount += row.payment;
        interest += row.interest;
      }
    }
    out.push({
      date: due,
      amount: roundMoney(amount + fee),
      interest: roundMoney(interest),
      charges: fee,
    });
  }
  return out;
}
