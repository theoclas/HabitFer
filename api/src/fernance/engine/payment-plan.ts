import {
  allocate,
  ALLOCATION_BUCKETS,
  DEFAULT_ALLOCATION_ORDER,
  emptyBuckets,
  type AllocationBucket,
  type BucketAmounts,
} from './allocation';
import { isDateKey, longDateEs, type DateKey } from './dates';
import {
  cents,
  dec,
  minDec,
  moneyStr,
  sumDec,
  ZERO,
  type Dec,
  type DecLike,
} from './decimal';
import { EngineError, info, warning, type EngineMessage } from './errors';
import {
  lastExtraRowOn,
  MANUAL_AS_CUSTOM_TEXT,
  manualAsCustom,
  supportsReduceInstallment,
} from './extra-payment';
import { fmtMoney, inCurrency, pesosTolerance } from './format';
import { buildSchedule, MAX_MONEY } from './schedule';
import type {
  ExtraMode,
  ExtraPaymentSpec,
  LoanSpec,
  ScheduleResult,
} from './types';

/** Qué quiere pagar la persona: la cuota, un abono a capital o cancelar todo. */
export const PAYMENT_KINDS = ['INSTALLMENT', 'EXTRA', 'PAYOFF'] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];

/** Menos de un peso de diferencia con la cuota es redondeo del banco: no es abono ni queda debiendo. */
export const ROUNDING_TOLERANCE_PESOS = 1;

/** Una cuota sin pagar del todo, de las condiciones vigentes. */
export interface OpenInstallment {
  id: string;
  seq: number | null;
  dueDate: DateKey;
  /** Valor de la cuota. */
  amount: DecLike;
  /** Lo que falta de cada concepto: la cuota menos lo que ya cubrieron otros pagos. */
  owed: Partial<Record<AllocationBucket, DecLike>>;
  /** ¿Otro pago ya cubrió una parte? */
  partial: boolean;
}

export interface PaymentInput {
  kind: PaymentKind;
  /** Día en que salió la plata. */
  date: DateKey;
  amount: DecLike;
  /** Qué hace con las cuotas lo que vaya a capital. Por defecto, bajar el plazo. */
  strategy?: ExtraMode;
  /**
   * Solo al pagar la cuota: el banco cobró ese valor por ella. Lo de más son cargos (mora, seguros) y no un abono;
   * lo de menos son intereses o cargos que no cobró, y la cuota queda pagada. Con menos de $ 1 de diferencia se asume.
   */
  bankCharged?: boolean;
  /** Las cuotas sin pagar del todo, de las condiciones vigentes. */
  open: OpenInstallment[];
  /** El crédito como está, con sus abonos anteriores: con él se calcula el abono y la tabla nueva. */
  loan: LoanSpec;
  /**
   * La última cuota que ya se tiene por pagada en estas condiciones. Un abono no puede cambiar una cuota pagada: si el
   * pago es antes, lo que va a capital cuenta desde ese día (justo después de esa cuota).
   */
  notBefore?: DateKey | null;
  /**
   * Desde qué día rigen las condiciones: lo que va a capital no cuenta antes, porque lo de antes ya está incluido en
   * ellas. Pasa cuando cambian las condiciones después de pagar por adelantado la cuota del periodo: rigen desde que
   * vence esa cuota, y un pago de hoy cuenta desde ese día.
   */
  startsOn?: DateKey | null;
  order?: readonly AllocationBucket[];
}

/** WAIVED no es plata: es lo que el banco no cobró de una cuota (o de lo calculado para cancelar). */
export type AllocationPart = AllocationBucket | 'OTHER' | 'WAIVED';

export interface PlannedAllocation {
  /** null = el abono a capital (o lo que se pagó o no se cobró al cancelar). */
  installmentId: string | null;
  part: AllocationPart;
  amount: string;
}

/** Lo que el pago le hace a cada cuota que toca. */
export interface InstallmentEffect {
  id: string;
  seq: number | null;
  dueDate: DateKey;
  amount: string;
  owedBefore: string;
  paidNow: string;
  owedAfter: string;
  /** La deja pagada del todo. */
  completes: boolean;
  /** Lo que el banco no cobró de esta cuota. */
  waived: string;
  /** Lo que el banco cobró de más por esta cuota (mora, seguros o cargos). */
  charged: string;
}

export interface PlannedExtra {
  /** Lo que entra a la tabla como abono (después de cubrir las cuotas). */
  amount: string;
  /** Desde qué día cuenta en la tabla: el del pago o, si una cuota de ese periodo ya está pagada, el de esa cuota. */
  date: DateKey;
  mode: ExtraMode;
  interest: string;
  lateInterest: string;
  insurance: string;
  fees: string;
  principal: string;
}

export interface PaymentPlan {
  kind: PaymentKind;
  date: DateKey;
  amount: string;
  /** Cómo se reparte la plata (más lo que no se cobró, si hay). La plata suma exactamente el pago. */
  allocations: PlannedAllocation[];
  installments: InstallmentEffect[];
  /** Lo que se debía de las cuotas que cubre este pago. */
  due: string;
  /** Lo que se necesitaba: lo de las cuotas y, al cancelar, lo calculado para dejar el crédito en cero. */
  needed: string;
  extra: PlannedExtra | null;
  /** Lo calculado ese día para cancelar todo (después de las cuotas que cubre el pago), si se calculó. */
  payoffAmount: string | null;
  /** El pago deja el crédito en cero. */
  paysOff: boolean;
  /** Pagado de más al cancelar, por encima de lo calculado (cargos del banco u otros). */
  excess: string;
  /** Lo que el banco no cobró, en total. */
  waived: string;
  /** Lo que el banco cobró de más por las cuotas, en total. */
  charged: string;
  /** La tabla con el abono, o null si el pago no cambia la tabla. */
  schedule: ScheduleResult | null;
  messages: EngineMessage[];
  assumptions: string[];
}

const byDue = (a: OpenInstallment, b: OpenInstallment) =>
  a.dueDate < b.dueDate
    ? -1
    : a.dueDate > b.dueDate
      ? 1
      : (a.seq ?? 0) - (b.seq ?? 0);

function owedOf(i: OpenInstallment): BucketAmounts {
  const b = emptyBuckets();
  for (const k of ALLOCATION_BUCKETS) {
    const v = i.owed[k];
    b[k] = v === undefined || v === null ? ZERO : cents(v);
  }
  return b;
}

const total = (b: BucketAmounts): Dec =>
  sumDec(ALLOCATION_BUCKETS.map((k) => b[k]));

/**
 * Reparte plata entre los conceptos dejando el capital completo: lo que falte sale de los intereses y cargos.
 * Devuelve null si no alcanza ni para el capital.
 */
function costsAbsorb(
  money: Dec,
  owed: BucketAmounts,
  order: readonly AllocationBucket[],
): { applied: BucketAmounts; short: Dec } | null {
  if (money.lt(owed.PRINCIPAL)) return null;
  const applied = emptyBuckets();
  applied.PRINCIPAL = owed.PRINCIPAL;
  let left = money.minus(owed.PRINCIPAL);
  for (const part of order) {
    if (part === 'PRINCIPAL') continue;
    const take = minDec(left, owed[part]);
    applied[part] = take;
    left = left.minus(take);
  }
  return { applied, short: total(owed).minus(total(applied)) };
}

function pushApplied(
  out: PlannedAllocation[],
  installmentId: string | null,
  applied: BucketAmounts,
  order: readonly AllocationBucket[],
) {
  for (const part of order)
    if (applied[part].gt(0))
      out.push({ installmentId, part, amount: moneyStr(applied[part]) });
}

/**
 * Reparte un pago de verdad. Primero lo que ya se debe, de la cuota más vieja a la más nueva y, dentro de cada una,
 * mora, intereses, seguros, cargos y capital (en Colombia el pago va primero a intereses). Si es la cuota, también
 * cubre la de este periodo aunque venza después. Lo que sobra es un abono a capital: paga los intereses causados
 * hasta ese día y lo demás baja el capital, con la misma regla de la tabla. Nunca acepta más de lo que se debe,
 * salvo al cancelar (lo de más queda anotado aparte). No guarda nada.
 */
export function planPayment(input: PaymentInput): PaymentPlan {
  return inCurrency(input.loan.currency, () => planOf(input));
}

function planOf(input: PaymentInput): PaymentPlan {
  if (!isDateKey(input.date))
    throw new EngineError(
      'INVALID_DATE',
      'La fecha del pago no es válida.',
      'date',
    );
  const amount = cents(input.amount);
  if (amount.lte(0))
    throw new EngineError(
      'INVALID_INPUT',
      'El pago debe ser mayor que cero.',
      'amount',
    );
  const order = input.order ?? DEFAULT_ALLOCATION_ORDER;
  const { kind, date } = input;
  const manual = input.loan.system === 'MANUAL';
  const tolerance = pesosTolerance(ROUNDING_TOLERANCE_PESOS);
  const open = [...input.open]
    .filter((i) => total(owedOf(i)).gt(0))
    .sort(byDue);
  if (!open.length)
    throw new EngineError(
      'NOTHING_OWED',
      'Este crédito no tiene cuotas por pagar.',
      'amount',
    );
  const messages: EngineMessage[] = [];
  const assumptions: string[] = [];

  const existing: ExtraPaymentSpec[] = input.loan.extraPayments ?? [];
  const latest = (a: DateKey, b: DateKey | null | undefined) =>
    b && b > a ? b : a;

  let targets: OpenInstallment[];
  if (kind === 'INSTALLMENT') {
    // La cuota = lo vencido más la cuota de este periodo: la que vence ese día o, si ninguna, la próxima.
    const overdue = open.filter((i) => i.dueDate < date);
    const current = open.find((i) => i.dueDate >= date);
    targets = current ? [...overdue, current] : overdue;
  } else {
    // Un abono primero termina lo vencido y lo que ya se empezó a pagar.
    targets = open.filter((i) => i.dueDate <= date || i.partial);
    if (kind === 'PAYOFF') {
      // Cancelar es pagar todo: también lo que queda antes del día desde el que cuenta (una cuota ya pagada más
      // adelante o un abono anterior).
      let cutoff: DateKey = latest(
        latest(date, input.notBefore),
        input.startsOn,
      );
      for (const e of existing) cutoff = latest(cutoff, e.date);
      for (const t of targets) cutoff = latest(cutoff, t.dueDate);
      targets = open.filter((i) => i.dueDate <= cutoff || i.partial);
    }
  }
  const due = sumDec(targets.map((t) => total(owedOf(t))));

  const allocations: PlannedAllocation[] = [];
  const installments: InstallmentEffect[] = [];
  let left = amount;
  for (const t of targets) {
    if (left.lte(0)) break;
    const owed = owedOf(t);
    const owedTotal = total(owed);
    const { applied, remaining } = allocate(left, owed, order);
    const paidNow = left.minus(remaining);
    left = remaining;
    pushApplied(allocations, t.id, applied, order);
    const owedAfter = owedTotal.minus(paidNow);
    installments.push({
      id: t.id,
      seq: t.seq,
      dueDate: t.dueDate,
      amount: moneyStr(cents(t.amount)),
      owedBefore: moneyStr(owedTotal),
      paidNow: moneyStr(paidNow),
      owedAfter: moneyStr(owedAfter),
      completes: owedAfter.lte(0),
      waived: '0.00',
      charged: '0.00',
    });
  }

  let waived = ZERO;
  let charged = ZERO;
  const bankCharged = kind === 'INSTALLMENT' && !!input.bankCharged;
  const reachedAll = installments.length === targets.length;
  const lastEffect = installments[installments.length - 1];
  const lastTarget = targets[targets.length - 1];

  // El banco cobró un poco menos por la cuota (o es redondeo): la cuota queda pagada y la diferencia no se cobró.
  if (
    kind === 'INSTALLMENT' &&
    reachedAll &&
    lastEffect &&
    !lastEffect.completes
  ) {
    const short = dec(lastEffect.owedAfter);
    if (bankCharged || short.lt(tolerance)) {
      const owed = owedOf(lastTarget);
      const fit = costsAbsorb(dec(lastEffect.paidNow), owed, order);
      if (!fit)
        throw new EngineError(
          'PARTIAL_PAYMENT',
          `Con ese valor no alcanza para el capital de la cuota del ${longDateEs(lastTarget.dueDate)} (${fmtMoney(owed.PRINCIPAL)}): si el banco te cobró eso, revisa las condiciones del crédito.`,
          'amount',
        );
      for (let k = allocations.length - 1; k >= 0; k--)
        if (allocations[k].installmentId === lastTarget.id)
          allocations.splice(k, 1);
      pushApplied(allocations, lastTarget.id, fit.applied, order);
      allocations.push({
        installmentId: lastTarget.id,
        part: 'WAIVED',
        amount: moneyStr(fit.short),
      });
      waived = fit.short;
      lastEffect.owedAfter = '0.00';
      lastEffect.completes = true;
      lastEffect.waived = moneyStr(fit.short);
      messages.push(
        info(
          'PARTIAL_PAYMENT',
          bankCharged
            ? `El banco cobró ${fmtMoney(fit.short)} menos que la cuota calculada: la cuota queda pagada y esa diferencia se anota como intereses o cargos que no cobró.`
            : `Diferencia de ${fmtMoney(fit.short)} con la cuota: se toma como redondeo del banco y la cuota queda pagada.`,
        ),
      );
    }
  }

  // El banco cobró más por la cuota (mora, seguros, cargos) o es redondeo: no es un abono.
  if (
    kind === 'INSTALLMENT' &&
    left.gt(0) &&
    lastEffect &&
    (bankCharged || left.lt(tolerance))
  ) {
    allocations.push({
      installmentId: lastEffect.id,
      part: 'OTHER',
      amount: moneyStr(left),
    });
    charged = left;
    lastEffect.charged = moneyStr(left);
    messages.push(
      info(
        'DERIVED_VALUE',
        bankCharged
          ? `Pagas ${fmtMoney(left)} más que la cuota calculada: queda anotado como mora, seguros o cargos del banco, no como abono.`
          : `Diferencia de ${fmtMoney(left)} con la cuota: se toma como redondeo del banco, no como abono.`,
      ),
    );
    left = ZERO;
  }

  const overdueCovered = installments.filter(
    (e) => e.dueDate < date && dec(e.paidNow).gt(0),
  ).length;
  if (overdueCovered && kind !== 'INSTALLMENT')
    messages.push(
      info(
        'OVERDUE_FIRST',
        `Primero se ${overdueCovered === 1 ? 'paga la cuota vencida' : `pagan las ${overdueCovered} cuotas vencidas`}: el banco cobra primero lo que ya se debe.`,
      ),
    );
  const unfinished = installments.find((e) => !e.completes);
  if (unfinished && kind === 'INSTALLMENT') {
    // Auditoría: un pago menor que la cuota lo dice claro, con lo que queda pendiente (y si ni siquiera baja el capital).
    const target = targets.find((t) => t.id === unfinished.id);
    const principalNow = sumDec(
      allocations
        .filter(
          (a) => a.installmentId === unfinished.id && a.part === 'PRINCIPAL',
        )
        .map((a) => dec(a.amount)),
    );
    const noPrincipal =
      !!target && owedOf(target).PRINCIPAL.gt(0) && principalNow.isZero();
    messages.push(
      warning(
        'PAYMENT_BELOW_INSTALLMENT',
        `Pagas ${fmtMoney(amount)} y ${targets.length > 1 ? `las ${targets.length} cuotas piden` : 'la cuota pide'} ${fmtMoney(due)}: quedan ${fmtMoney(unfinished.owedAfter)} por pagar de la cuota del ${longDateEs(unfinished.dueDate)}.${noPrincipal ? ' Con este pago el capital no baja: solo alcanza para intereses, seguros o cargos.' : ''}`,
        'amount',
      ),
    );
  } else if (unfinished && kind !== 'PAYOFF')
    messages.push(
      info(
        'PARTIAL_PAYMENT',
        `Quedan ${fmtMoney(unfinished.owedAfter)} por pagar de la cuota del ${longDateEs(unfinished.dueDate)}.`,
      ),
    );

  // Lo que sobre va a capital desde el último de estos días: el del pago, la última cuota que cubre, la última
  // cuota ya pagada, el día en que empiezan las condiciones y el último abono (un abono no puede cambiar una cuota
  // pagada, lo que ya incluyen las condiciones ni un abono anterior).
  let extraDate: DateKey = date;
  for (const t of targets) extraDate = latest(extraDate, t.dueDate);
  extraDate = latest(extraDate, input.notBefore);
  extraDate = latest(extraDate, input.startsOn);
  for (const e of existing) extraDate = latest(extraDate, e.date);
  /** Por qué lo que va a capital cuenta desde un día posterior al del pago (lo que lo corrió hasta ahí). */
  const whyLater = (when: DateKey): string => {
    const d = longDateEs(when);
    if (targets.some((t) => t.dueDate === when))
      return `Lo que pasa de la cuota se abona a capital el ${d}, justo después de pagarla.`;
    if (input.notBefore === when)
      return `Lo que va a capital cuenta desde el ${d}: la cuota de ese día ya está pagada con sus intereses, así que el abono baja las cuotas siguientes.`;
    if (existing.some((e) => e.date === when))
      return `Lo que va a capital cuenta desde el ${d}, el día de tu último abono: un pago no puede ir antes de un abono ya registrado.`;
    return `Lo que va a capital cuenta desde el ${d}, cuando empiezan las condiciones vigentes: lo de antes ya está incluido en ellas.`;
  };

  // Un cronograma del banco no sabe de abonos: para cancelar se calcula como pagos fijos en sus fechas.
  const calcLoan =
    manual && kind === 'PAYOFF' ? manualAsCustom(input.loan) : input.loan;
  let payoff: { amount: Dec; costs: Dec; run: ScheduleResult } | null = null;
  const payoffAt = () => {
    if (payoff) return payoff;
    const run = buildSchedule({
      ...calcLoan,
      extraPayments: [
        ...existing,
        {
          date: extraDate,
          amount: MAX_MONEY,
          mode: 'REDUCE_TERM',
          settlesCharges: true,
        },
      ],
    });
    const row = lastExtraRowOn(run, extraDate);
    payoff = row
      ? {
          amount: dec(row.payment),
          costs: dec(row.interest)
            .plus(row.lateInterest)
            .plus(row.insurance)
            .plus(row.fees),
          run,
        }
      : { amount: ZERO, costs: ZERO, run };
    return payoff;
  };

  if (kind === 'PAYOFF') {
    const p = payoffAt();
    const allCovered = reachedAll && installments.every((e) => e.completes);
    const need = due.plus(p.amount);
    // Lo calculado puede no coincidir al centavo con lo del banco (días, redondeos): si lo que falta cabe en los
    // intereses y cargos del periodo, se toma como que el banco cobró menos; el capital sí tiene que estar completo.
    if (!allCovered || left.lt(p.amount.minus(p.costs)))
      throw new EngineError(
        'PAYOFF_SHORT',
        `Para cancelar todo necesitas unos ${fmtMoney(need)}: te faltan ${fmtMoney(need.minus(amount))}.`,
        'amount',
      );
  }

  let extra: PlannedExtra | null = null;
  let schedule: ScheduleResult | null = null;
  let paysOff = false;
  let excess = ZERO;
  let payoffAmount: Dec | null = null;

  if (left.gt(0) || kind === 'PAYOFF') {
    if (manual && kind !== 'PAYOFF')
      throw new EngineError(
        'EXTRA_NOT_SUPPORTED',
        `Este crédito usa el cronograma del banco y pagas ${fmtMoney(left)} más que la cuota. Si fue un abono, el banco te da un cronograma nuevo: registra la cuota y escríbelo en «Cambiar condiciones». Si el banco te cobró ese valor por la cuota, márcalo así.`,
        'amount',
      );
    const p = payoffAt();
    payoffAmount = p.amount;
    if (left.gt(p.amount)) {
      if (kind !== 'PAYOFF') {
        if (p.amount.lte(0))
          throw new EngineError(
            'PAYMENT_EXCEEDS_DEBT',
            `Es más de lo que debes: con ${fmtMoney(amount.minus(left))} quedas al día y no quedan más cuotas.`,
            'amount',
          );
        throw new EngineError(
          'PAYMENT_EXCEEDS_DEBT',
          `Es más de lo que debes: con ${fmtMoney(amount.minus(left).plus(p.amount))} cancelas todo el crédito. Si el banco te cobró más al cancelarlo, elige «Cancelar el crédito».`,
          'amount',
        );
      }
      excess = left.minus(p.amount);
      paysOff = true;
    } else if (left.eq(p.amount) || kind === 'PAYOFF') {
      paysOff = true;
    }
    const extraAmount = paysOff ? minDec(left, p.amount) : left;
    if (extraAmount.gt(0)) {
      let mode: ExtraMode = input.strategy ?? 'REDUCE_TERM';
      if (paysOff) mode = 'REDUCE_TERM';
      else if (
        mode === 'REDUCE_INSTALLMENT' &&
        !supportsReduceInstallment(input.loan)
      )
        throw new EngineError(
          'EXTRA_NOT_SUPPORTED',
          input.loan.system === 'AMERICAN'
            ? 'En el sistema americano el abono baja los intereses y el pago final: elige «Reducir el plazo».'
            : 'Con este tipo de crédito el abono solo puede bajar el plazo.',
          'strategy',
        );
      // Al cancelar, la tabla cierra con lo calculado (aunque el banco haya cobrado un poco menos o más).
      schedule = paysOff
        ? p.run
        : buildSchedule({
            ...calcLoan,
            extraPayments: [
              ...existing,
              {
                date: extraDate,
                amount: extraAmount,
                mode,
                settlesCharges: false,
              },
            ],
          });
      const row = lastExtraRowOn(schedule, extraDate);
      if (!row)
        throw new EngineError(
          'EXTRA_AFTER_END',
          'La fecha del abono es después de la última cuota.',
          'date',
        );
      if (!paysOff && !dec(row.payment).eq(extraAmount))
        throw new EngineError(
          'INCONSISTENT',
          'No pude repartir el abono completo: revisa el valor o la fecha.',
          'amount',
        );
      const rowParts: BucketAmounts = {
        LATE_INTEREST: dec(row.lateInterest),
        INTEREST: dec(row.interest),
        INSURANCE: dec(row.insurance),
        FEES: dec(row.fees),
        PRINCIPAL: dec(row.principal),
      };
      let parts = rowParts;
      if (paysOff && extraAmount.lt(row.payment)) {
        // El banco cobró menos de lo calculado para cancelar: el capital completo y menos intereses o cargos.
        const fit = costsAbsorb(extraAmount, rowParts, order);
        if (!fit)
          throw new EngineError(
            'PAYOFF_SHORT',
            `Para cancelar todo necesitas unos ${fmtMoney(due.plus(row.payment))}: te faltan ${fmtMoney(dec(row.payment).minus(extraAmount))}.`,
            'amount',
          );
        parts = fit.applied;
        waived = waived.plus(fit.short);
        allocations.push({
          installmentId: null,
          part: 'WAIVED',
          amount: moneyStr(fit.short),
        });
        messages.push(
          info(
            'PAYOFF_SHORT',
            `El banco te cobró ${fmtMoney(fit.short)} menos de lo que calculé para cancelar: lo anoté como intereses o cargos que no cobró.`,
          ),
        );
      }
      pushApplied(allocations, null, parts, order);
      extra = {
        amount: moneyStr(extraAmount),
        date: extraDate,
        mode,
        interest: moneyStr(parts.INTEREST),
        lateInterest: moneyStr(parts.LATE_INTEREST),
        insurance: moneyStr(parts.INSURANCE),
        fees: moneyStr(parts.FEES),
        principal: moneyStr(parts.PRINCIPAL),
      };
      if (paysOff) {
        // Lo causado de los seguros ya va en lo calculado; el del periodo que va corriendo solo lo sabe el banco.
        const nextOpen = open.find(
          (i) => i.dueDate > extraDate && !targets.includes(i),
        );
        const nextInsurance = nextOpen ? owedOf(nextOpen).INSURANCE : ZERO;
        if (nextInsurance.gt(0) && parts.INSURANCE.isZero())
          messages.push(
            info(
              'INSURANCE_IN_PROGRESS',
              `El banco puede cobrar el seguro del periodo que va corriendo (la próxima cuota trae ${fmtMoney(nextInsurance)}): pregúntale el valor exacto antes de pagar.`,
            ),
          );
      }
      if (extraDate > date) assumptions.push(whyLater(extraDate));
      if (parts.INTEREST.gt(0))
        assumptions.push(
          'El abono paga primero los intereses causados hasta ese día; lo demás baja el capital.',
        );
      if (manual) assumptions.push(MANUAL_AS_CUSTOM_TEXT);
    }
    if (excess.gt(0)) {
      allocations.push({
        installmentId: null,
        part: 'OTHER',
        amount: moneyStr(excess),
      });
      messages.push(
        info(
          'PAYMENT_EXCEEDS_DEBT',
          `Pagas ${fmtMoney(excess)} más de lo que calculé para cancelar: queda anotado aparte como cargos del banco u otros.`,
        ),
      );
    }
  }

  const money = sumDec(
    allocations.filter((a) => a.part !== 'WAIVED').map((a) => dec(a.amount)),
  );
  if (!money.eq(amount))
    throw new EngineError(
      'INCONSISTENT',
      `El reparto (${fmtMoney(money)}) no suma el pago (${fmtMoney(amount)}).`,
      'amount',
    );
  return {
    kind,
    date,
    amount: moneyStr(amount),
    allocations,
    installments,
    due: moneyStr(due),
    needed: moneyStr(
      kind === 'PAYOFF' && payoffAmount !== null ? due.plus(payoffAmount) : due,
    ),
    extra,
    payoffAmount: payoffAmount === null ? null : moneyStr(payoffAmount),
    paysOff,
    excess: moneyStr(excess),
    waived: moneyStr(waived),
    charged: moneyStr(charged),
    schedule,
    messages,
    assumptions,
  };
}
