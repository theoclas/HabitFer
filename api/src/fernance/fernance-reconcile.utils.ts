import { createHash } from 'crypto';
import { InstallmentStatus, type Prisma } from '@prisma/client';
import { toDateKey } from '../common/date.utils';
import {
  ALLOCATION_BUCKETS,
  buildSchedule,
  dec,
  longDateEs,
  moneyStr,
  withContractPeriods,
  ZERO,
  type AllocationBucket,
  type BankStatement,
  type CorrectionPlan,
  type DateKey,
  type DecLike,
  type LoanHistory,
  type LoanState,
  type RecordedPayment,
  type ScheduleResult,
} from './engine';
import type { paymentContext } from './fernance-credit-finance.service';
import {
  termsToSpec,
  type ChargeData,
  type TermsData,
} from './fernance-credit-finance.utils';
import {
  activeExtras,
  byExtraOrder,
  isActivePayment,
  stateTokenOf,
} from './fernance-credit-payments.utils';
import type { CREDIT_INCLUDE } from './fernance-credits.service';
import type { BankStatementDto } from './dto/credit-reconcile.dto';
import { paidKeyOf } from './fernance.utils';

/**
 * «Conciliar con el banco», sin base de datos: el crédito guardado como lo necesita el motor para volver al día del
 * extracto, y las condiciones corregidas como se guardan.
 */

type CreditRow = Prisma.CreditGetPayload<{ include: typeof CREDIT_INCLUDE }>;
type PaymentRow = CreditRow['payments'][number];
export type LoanContext = ReturnType<typeof paymentContext>;

const isBucket = (part: string): part is AllocationBucket =>
  (ALLOCATION_BUCKETS as readonly string[]).includes(part);

function recordedPayment(
  p: PaymentRow,
  ctx: LoanContext,
  dueOf: Map<string, DateKey>,
): RecordedPayment {
  const covers = new Map<
    DateKey,
    { parts: Partial<Record<AllocationBucket, string>>; waived: string }
  >();
  let toLoan = ZERO;
  for (const a of p.allocations) {
    const amount = a.amount.toString();
    if (a.part === 'INTEREST' || a.part === 'PRINCIPAL')
      toLoan = toLoan.plus(amount);
    const due = a.installmentId ? dueOf.get(a.installmentId) : undefined;
    if (!due) continue;
    const c = covers.get(due) ?? { parts: {}, waived: '0' };
    if (isBucket(a.part))
      c.parts[a.part] = moneyStr(dec(c.parts[a.part] ?? 0).plus(amount));
    else if (a.part === 'WAIVED')
      c.waived = moneyStr(dec(c.waived).plus(amount));
    covers.set(due, c);
  }
  return {
    id: p.id,
    date: toDateKey(p.date),
    amount: p.amount.toString(),
    covers: [...covers].map(([dueDate, c]) => ({ dueDate, ...c })),
    extra:
      activeExtras([p], ctx.termsId, undefined, ctx.termsRow.otherAccrued)[0] ??
      null,
    toLoan: moneyStr(toLoan),
    paysOff: p.kind === 'PAYOFF',
  };
}

/** Las condiciones vigentes y todo lo que se pagó con ellas. */
export function loanHistoryOf(
  credit: CreditRow,
  ctx: LoanContext,
): LoanHistory {
  const own = credit.installments.filter((i) => i.termsId === ctx.termsId);
  const dueOf = new Map(own.map((i) => [i.id, toDateKey(i.dueDate)]));
  const first = [...dueOf.values()].sort()[0];
  const closed = [
    // Las que se marcaron pagadas sin un pago registrado.
    ...own
      .filter((i) => i.status === InstallmentStatus.PAID && !i.paidByPayments)
      .map((i) => ({
        dueDate: toDateKey(i.dueDate),
        on: paidKeyOf(i) ?? toDateKey(i.dueDate),
      })),
    // Las de la tabla anteriores a la primera guardada: se tomaron como pagadas al anotar el crédito.
    ...ctx.schedule.rows
      .filter((r) => r.kind === 'INSTALLMENT' && !!first && r.date < first)
      .map((r) => ({ dueDate: r.date, on: r.date })),
  ];
  return {
    loan: ctx.base,
    startsOn: ctx.effectiveFrom,
    knownFrom: ctx.paymentsFrom,
    payments: credit.payments
      .filter((p) => isActivePayment(p) && p.termsId === ctx.termsId)
      .sort(byExtraOrder)
      .map((p) => recordedPayment(p, ctx, dueOf)),
    closed,
  };
}

/**
 * El crédito ese día con sus cuotas guardadas (las mismas de la «Deuda actual»), si después no hubo pagos. Si los hubo,
 * `undefined`: el motor lo vuelve a armar como estaba.
 */
export function storedStateOf(
  ctx: LoanContext,
  history: LoanHistory,
  date: DateKey,
): LoanState | undefined {
  if (
    history.payments.some((p) => p.date > date) ||
    history.closed.some((c) => c.on > date)
  )
    return undefined;
  const open = new Set(ctx.open.map((o) => o.dueDate));
  return {
    date,
    loan: ctx.spec,
    schedule: ctx.schedule,
    open: ctx.open,
    complete: new Set(
      ctx.schedule.rows
        .filter((r) => r.kind === 'INSTALLMENT' && !open.has(r.date))
        .map((r) => r.date),
    ),
    notBefore: ctx.notBefore,
    startsOn: ctx.effectiveFrom,
    payments: history.payments,
  };
}

/** Lo escrito en la pantalla → el extracto del motor. Lo que no se escribió no se inventa. */
export function statementOf(dto: BankStatementDto): BankStatement {
  return {
    date: dto.date,
    principal: dto.principal ?? null,
    interest: dto.interest ?? null,
    lateInterest: dto.lateInterest ?? null,
    insurance: dto.insurance ?? null,
    fees: dto.fees ?? null,
    total: dto.total ?? null,
    nextPayment: dto.nextPayment ?? null,
    nextDueDate: dto.nextDueDate || null,
  };
}

const text = (v: DecLike | null | undefined): string | null =>
  v === null || v === undefined ? null : moneyStr(v);

/**
 * Las condiciones corregidas como se guardan. La tasa, el sistema y todo lo que el extracto no toca siguen igual.
 * `originalPrincipal`: lo que te prestaron, si el crédito lo dice (entonces no hace falta guardarlo aquí).
 */
export function correctedTerms(
  plan: CorrectionPlan,
  from: TermsData,
  bankTotal: DecLike | null | undefined,
): { terms: TermsData; charges: ChargeData[] } {
  const { loan } = plan;
  return {
    terms: {
      ...from,
      dayCount: loan.dayCount ?? from.dayCount,
      startDate: loan.startDate ?? plan.startsOn,
      principal: moneyStr(loan.principal),
      accruedInterest: moneyStr(loan.accrued?.interest ?? 0),
      lateInterest: moneyStr(loan.accrued?.late ?? 0),
      otherAccrued: moneyStr(loan.accrued?.other ?? 0),
      accruedSince: loan.accrued?.since ?? null,
      declaredDebt: text(bankTotal),
      periods: loan.periods ?? null,
      installment: text(loan.installment),
      principalPart: text(loan.principalPart),
      firstInstallment: text(loan.firstInstallment),
      referencePrincipal: text(loan.originalPrincipal),
      firstDueDate: loan.firstDueDate,
      dueDay: loan.dueDay ?? null,
      customPlan:
        loan.system === 'CUSTOM'
          ? {
              payments: (loan.customPayments ?? []).map((p) => ({
                dueDate: p.dueDate,
                amount: moneyStr(p.amount),
              })),
              default: text(loan.customDefault),
            }
          : null,
      manualRows: null,
      arrears: loan.arrears?.length
        ? loan.arrears.map((a) => ({
            dueDate: a.dueDate,
            principal: moneyStr(a.principal),
            interest: moneyStr(a.interest ?? 0),
            insurance: moneyStr(a.insurance ?? 0),
            fees: moneyStr(a.fees ?? 0),
            late: moneyStr(a.late ?? 0),
          }))
        : null,
      balanceDate: plan.date,
      note: `Corregido con el extracto del ${longDateEs(plan.date)}.`,
    },
    charges: (loan.charges ?? []).map((c) => ({
      name: c.name,
      type: c.type,
      calc: c.calc,
      value: dec(c.value).toFixed(),
      frequency: c.frequency,
      startDate: c.startDate ?? null,
      endDate: c.endDate ?? null,
      included: c.included,
      accrued: text(c.accrued),
    })),
  };
}

/** La tabla que saldría de lo guardado: tiene que ser la misma que se mostró. */
export function scheduleFromSaved(
  terms: TermsData,
  charges: ChargeData[],
  originalPrincipal: string | null,
): ScheduleResult {
  return buildSchedule(
    withContractPeriods(termsToSpec(terms, charges, originalPrincipal)),
  );
}

/**
 * Huella de una corrección: el crédito como estaba y las condiciones que saldrían. Al aplicarla se vuelve a calcular y
 * tiene que dar la misma: se guarda lo que se vio, o nada.
 */
export function correctionTokenOf(
  credit: CreditRow,
  plan: CorrectionPlan,
): string {
  return createHash('sha1')
    .update(JSON.stringify([stateTokenOf(credit), plan.date, plan.loan]))
    .digest('hex')
    .slice(0, 24);
}
