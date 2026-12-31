import {
  addMonthsKey,
  isDateKey,
  monthOf,
  monthsBetween,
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
import { EngineError } from './errors';
import { fmtEM, fmtMoney, fmtPercent, plural } from './format';
import type { DebtProjection } from './plan-projection';
import { dayInMonth } from './recurrence';
import { MAX_PERIODS } from './types';

/**
 * Estrategias para salir de deudas: todas las deudas juntas, mes a mes, encima de lo que ya pagas (tus planes). Cada
 * deuda paga lo de su plan; la plata adicional del mes va a la deuda que la estrategia pone primero y, si esa se
 * termina, a la siguiente. Lo que pide cada deuda siempre se cubre: lo adicional va después.
 *
 * Cuando una deuda termina antes de lo que dice su plan, lo que el plan le iba a pagar vuelve a la bolsa de las deudas
 * (el mismo presupuesto). Con «sumar lo que liberas» (la bola de nieve clásica), además, lo que le pagabas cada mes
 * sigue yendo a las demás hasta terminarlas todas.
 *
 * Mientras una deuda no recibe plata adicional, sus intereses son los de su proyección (los de su tabla); desde la
 * primera vez, saldo × tasa. Todo va en pesos: lo de otra moneda llega convertido.
 */

export const STRATEGY_METHODS = [
  'AVALANCHE',
  'SNOWBALL',
  'CASHFLOW',
  'CUSTOM',
  'COMBINED',
] as const;
export type StrategyMethod = (typeof STRATEGY_METHODS)[number];

export const STRATEGY_NAMES: Record<StrategyMethod, string> = {
  AVALANCHE: 'Avalancha',
  SNOWBALL: 'Bola de nieve',
  CASHFLOW: 'Liberar flujo de caja',
  CUSTOM: 'Personalizada',
  COMBINED: 'Combinada',
};

/** Pesos de la estrategia combinada, de 0 a 5. */
export interface StrategyWeights {
  /** Intereses que se ahorran (la tasa). */
  interest: number;
  /** Plata mensual que se libera por cada peso pagado. */
  liquidity: number;
  /** Deudas en otra moneda (riesgo cambiario). */
  currency: number;
  /** Quitarse deudas de la lista (las más pequeñas). */
  count: number;
  /** Terminar antes las que más se demoran. */
  endDate: number;
}

export const DEFAULT_WEIGHTS: StrategyWeights = {
  interest: 3,
  liquidity: 2,
  currency: 1,
  count: 1,
  endDate: 0,
};

/** Un pago de la proyección de hoy (con el plan de la deuda), en pesos. */
export interface StrategyRow {
  date: DateKey;
  interest: DecLike;
  charges: DecLike;
  required: DecLike;
  payment: DecLike;
}

export interface StrategyDebt {
  key: string;
  name: string;
  /** Lo que se debe hoy, en pesos. */
  balance: DecLike;
  /** Tasa mensual (fracción). null = no se sabe: no cuenta intereses. */
  monthlyRate: DecLike | null;
  /** En otra moneda. */
  foreign?: boolean;
  /** Una tarjeta (para «sin tarjetas el…»). */
  card?: boolean;
  /** Los pagos de su proyección de hoy, en orden. */
  rows: StrategyRow[];
  /** Lo que su plan le paga cada mes: lo que se libera al terminarla. */
  monthly: DecLike;
  /** Su proyección de hoy la termina en la última fila. */
  closes: boolean;
  /** De un solo pago (un préstamo de un amigo, una compra a una cuota): al terminarla no queda plata libre cada mes. */
  oneTime?: boolean;
  /**
   * De `monthly`, lo que un paso «al terminar esta…» de otro plan ya se lleva: esa otra deuda lo trae en sus pagos, así
   * que al sumar lo que liberas no se cuenta otra vez.
   */
  passedOn?: DecLike;
  /** Lo que ya le abonaste a su próxima cuota (la primera desde hoy): lo que pide al mes es la cuota completa. */
  nextPaid?: DecLike;
}

export interface SimOptions {
  /** Hoy: la plata adicional empieza este mes. */
  start: DateKey;
  /** A qué deuda va primero la plata adicional (las que falten van al final, en el orden en que llegaron). */
  order: string[];
  /** Plata adicional cada mes, en pesos. */
  extraMonthly?: DecLike | null;
  /** Al terminar una deuda, lo que le pagabas cada mes sigue yendo a las demás. */
  rollover?: boolean;
  /** Plata de una vez para las deudas (la prima). */
  lumpSums?: { date: DateKey; amount: DecLike }[];
}

export interface SimDebt {
  key: string;
  name: string;
  card: boolean;
  payoffDate: DateKey | null;
  totalInterest: string;
  totalCharges: string;
  totalPaid: string;
  /** La plata adicional que recibió. */
  extraPaid: string;
  /** Lo que se le paga cada mes hoy (lo obligatorio). */
  obligation: string;
  /** Lo que queda libre cada mes al terminarla, lo mismo que dice «Tu camino»: 0 si era de un solo pago. */
  freed: string;
}

export interface SimResult {
  debts: SimDebt[];
  /** El día del último pago, si todas terminan. */
  debtFreeDate: DateKey | null;
  totalInterest: string;
  totalCharges: string;
  totalPaid: string;
  /** Plata adicional que no hizo falta (todas terminaron antes). */
  unused: string;
  /** Lo que se debe al final de cada mes. */
  balances: { month: string; balance: string }[];
  /** Lo de cada mes, con todas las deudas juntas (los mismos meses de `balances`). */
  months: SimMonth[];
  /** Las deudas en el orden en que terminan. */
  timeline: { key: string; name: string; payoffDate: DateKey }[];
}

/** Un mes de la simulación: lo que se pagó (intereses + cargos + capital) y, de eso, lo que pasa de lo obligatorio. */
export interface SimMonth {
  month: string;
  interest: string;
  charges: string;
  paid: string;
  voluntary: string;
}

const HALF_CENT = dec('0.005');
/** Meses de más para terminar las deudas que la proyección de hoy no cierra. */
const MAX_MONTHS = MAX_PERIODS + 24;

interface State {
  d: StrategyDebt;
  rate: Dec;
  balance: Dec;
  idx: number;
  extraStarted: boolean;
  closed: boolean;
  stuck: boolean;
  /** Desde qué fila de su proyección lo que le iba a pagar el plan queda libre. */
  freePtr: number;
  payoffDate: DateKey | null;
  interest: Dec;
  charges: Dec;
  paid: Dec;
  extra: Dec;
  lastRequired: Dec;
  lastDate: DateKey | null;
  contMonth: string | null;
  growing: number;
  obligation: Dec;
  day: number;
}

function checkDebts(debts: StrategyDebt[]) {
  const keys = new Set<string>();
  for (const d of debts) {
    if (keys.has(d.key))
      throw new EngineError(
        'INVALID_INPUT',
        'Hay dos deudas con la misma clave.',
        'debts',
      );
    keys.add(d.key);
    if (dec(d.balance).lt(0))
      throw new EngineError(
        'INVALID_INPUT',
        'Lo que se debe no puede ser negativo.',
        'balance',
      );
    const r = decOrNull(d.monthlyRate);
    if (r !== null && (r.lt(0) || r.gt('0.25')))
      throw new EngineError(
        'RATE_OUT_OF_RANGE',
        'La tasa mensual debe estar entre 0 % y 25 %.',
        'monthlyRate',
      );
    for (const row of d.rows)
      if (!isDateKey(row.date))
        throw new EngineError(
          'INVALID_DATE',
          'Una fecha de pago no es válida.',
          'rows',
        );
  }
}

/**
 * Una deuda de la proyección de hoy (con su plan) para las estrategias, en pesos. `fx`: pesos por cada unidad de su
 * moneda (1 si ya está en pesos).
 */
export function strategyDebtFrom(
  p: DebtProjection,
  o: {
    monthlyRate: DecLike | null;
    fx?: DecLike | null;
    foreign?: boolean;
    card?: boolean;
    /** Lo que ya le abonaste a su próxima cuota, en su moneda. */
    nextPaid?: DecLike | null;
  },
): StrategyDebt {
  const fx = decOrNull(o.fx ?? null) ?? dec(1);
  const cop = (v: DecLike) => moneyStr(cents(dec(v).times(fx)));
  const last = p.rows.at(-1);
  return {
    key: p.key,
    name: p.name,
    balance: cop(p.rows[0]?.opening ?? 0),
    monthlyRate: o.monthlyRate,
    foreign: Boolean(o.foreign),
    card: Boolean(o.card),
    rows: p.rows.map((r) => ({
      date: r.date,
      interest: cop(r.interest),
      charges: cop(r.charges),
      required: cop(r.required),
      payment: cop(r.payment),
    })),
    monthly: cop(p.freed?.monthly ?? last?.payment ?? 0),
    closes: p.payoffDate !== null,
    oneTime: p.freed?.kind === 'ONE_TIME',
    nextPaid: cop(o.nextPaid ?? 0),
    passedOn: cop(p.freed?.redirectedMonthly ?? 0),
  };
}

/**
 * Lo que una deuda pide cada mes hoy: su próximo pago obligatorio (o lo que se le paga, si no pide nada). Si a esa cuota
 * ya le abonaste una parte, cuenta completa, como la «Cuota» de Créditos: lo que falta de ella no es lo que pagas al
 * mes. Un pago único pide lo que falta.
 */
export function debtObligation(d: StrategyDebt, start: DateKey): Dec {
  const row = d.rows.find((r) => r.date >= start) ?? d.rows[0];
  if (!row) return ZERO;
  const req = cents(row.required);
  if (!req.gt(0)) {
    // Una tarjeta que ya pagaste este mes: lo de siempre es su siguiente pago.
    if (cents(row.payment).lte(0) && dec(d.nextPaid ?? 0).gt(0))
      return cents(
        d.rows.find((r) => r.date > row.date && cents(r.payment).gt(0))
          ?.payment ?? 0,
      );
    return cents(row.payment);
  }
  const paid = row.date >= start && !d.oneTime ? cents(d.nextPaid ?? 0) : ZERO;
  return req.plus(paid);
}

/** Cuántos pagos le quedan desde hoy según su proyección. */
function remainingRows(d: StrategyDebt, start: DateKey) {
  return d.rows.filter((r) => r.date >= start).length;
}

/** Simula todas las deudas juntas con un orden y una plata adicional. Nunca mueve plata: solo proyecta. */
export function simulateDebts(debts: StrategyDebt[], o: SimOptions): SimResult {
  checkDebts(debts);
  if (!isDateKey(o.start))
    throw new EngineError(
      'INVALID_DATE',
      'La fecha de inicio no es válida.',
      'start',
    );
  const extra = cents(o.extraMonthly ?? 0);
  if (extra.lt(0))
    throw new EngineError(
      'INVALID_INPUT',
      'La plata adicional no puede ser negativa.',
      'extraMonthly',
    );
  const lumps = (o.lumpSums ?? []).map((l, i) => {
    if (!isDateKey(l.date) || dec(l.amount).lte(0))
      throw new EngineError(
        'INVALID_INPUT',
        'Un abono de una vez necesita fecha y valor.',
        `lumpSums.${i}`,
      );
    return {
      month: monthOf(l.date < o.start ? o.start : l.date),
      amount: cents(l.amount),
    };
  });
  const startMonth = monthOf(o.start);

  const states: State[] = debts
    .filter((d) => d.rows.length > 0 && cents(d.balance).gt(HALF_CENT))
    .map((d) => ({
      d,
      rate: decOrNull(d.monthlyRate) ?? ZERO,
      balance: cents(d.balance),
      idx: 0,
      extraStarted: false,
      closed: false,
      stuck: false,
      freePtr: 0,
      payoffDate: null,
      interest: ZERO,
      charges: ZERO,
      paid: ZERO,
      extra: ZERO,
      lastRequired: ZERO,
      lastDate: null,
      contMonth: null,
      growing: 0,
      obligation: debtObligation(d, o.start),
      day: Number(d.rows[0].date.slice(8, 10)),
    }));
  const byKey = new Map(states.map((s) => [s.d.key, s]));
  const priority = [
    ...o.order.filter((k) => byKey.has(k)),
    ...states.map((s) => s.d.key).filter((k) => !o.order.includes(k)),
  ].filter((k, i, all) => all.indexOf(k) === i);

  const firstMonth = states.reduce(
    (min, s) =>
      monthOf(s.d.rows[0].date) < min ? monthOf(s.d.rows[0].date) : min,
    startMonth,
  );
  const balances: { month: string; balance: string }[] = [];
  const months: SimMonth[] = [];
  let carry = ZERO;

  for (let n = 0; n < MAX_MONTHS; n++) {
    if (states.every((s) => s.closed || s.stuck)) break;
    const month = addMonthsKey(`${firstMonth}-01`, n).slice(0, 7);
    let pool = carry;
    let monthInterest = ZERO;
    let monthCharges = ZERO;
    let monthPaid = ZERO;
    let monthVoluntary = ZERO;
    if (month >= startMonth) pool = pool.plus(extra);
    for (const l of lumps) if (l.month === month) pool = pool.plus(l.amount);

    // Lo que liberaron las deudas ya terminadas este mes.
    for (const s of states) {
      if (!s.closed) continue;
      const rows = s.d.rows;
      let had = false;
      while (
        s.freePtr < rows.length &&
        monthOf(rows[s.freePtr].date) <= month
      ) {
        if (monthOf(rows[s.freePtr].date) === month) {
          pool = pool.plus(cents(rows[s.freePtr].payment));
          had = true;
        }
        s.freePtr++;
      }
      const lastMonth = monthOf(rows[rows.length - 1].date);
      if (o.rollover && !had && month > lastMonth)
        pool = pool.plus(
          maxDec(cents(dec(s.d.monthly).minus(s.d.passedOn ?? 0)), ZERO),
        );
    }

    for (const key of priority) {
      const s = byKey.get(key) as State;
      let first = true;
      while (!s.closed && !s.stuck) {
        const row = nextRow(s, month);
        if (!row) break;
        const opening = s.balance;
        const interest =
          s.extraStarted || row.continuation
            ? cents(opening.times(s.rate))
            : cents(row.interest);
        const charges = cents(row.charges);
        const owed = opening.plus(interest).plus(charges);
        const payoffRow =
          !row.continuation && s.d.closes && s.idx === s.d.rows.length - 1;
        const base = payoffRow ? owed : minDec(cents(row.payment), owed);
        let give = ZERO;
        if (first) {
          give = minDec(pool, maxDec(owed.minus(base), ZERO));
          pool = pool.minus(give);
        }
        first = false;
        const payment = base.plus(give);
        const closing = cents(owed.minus(payment));
        s.interest = s.interest.plus(interest);
        s.charges = s.charges.plus(charges);
        s.paid = s.paid.plus(payment);
        s.extra = s.extra.plus(give);
        monthInterest = monthInterest.plus(interest);
        monthCharges = monthCharges.plus(charges);
        monthPaid = monthPaid.plus(payment);
        monthVoluntary = monthVoluntary.plus(
          maxDec(payment.minus(cents(row.required)), ZERO),
        );
        if (give.gt(0)) s.extraStarted = true;
        s.lastRequired = cents(row.required);
        s.lastDate = row.date;
        if (row.continuation) {
          s.contMonth = month;
          // Doce meses seguidos sin bajar (sin pago o con pagos que no cubren los intereses): no termina.
          s.growing = closing.gte(opening) ? s.growing + 1 : 0;
          if (s.growing >= 12) s.stuck = true;
        } else s.idx++;
        s.balance = maxDec(closing, ZERO);
        if (closing.lte(HALF_CENT)) {
          s.closed = true;
          s.payoffDate = row.date;
          s.freePtr = s.idx;
          // Si le quedaba otro pago este mismo mes, esa plata ya queda libre.
          const rows = s.d.rows;
          while (
            s.freePtr < rows.length &&
            monthOf(rows[s.freePtr].date) === month
          ) {
            pool = pool.plus(cents(rows[s.freePtr].payment));
            s.freePtr++;
          }
        }
      }
    }
    carry = pool;
    months.push({
      month,
      interest: moneyStr(monthInterest),
      charges: moneyStr(monthCharges),
      paid: moneyStr(monthPaid),
      voluntary: moneyStr(monthVoluntary),
    });
    balances.push({
      month,
      balance: moneyStr(
        states.reduce((sum, s) => sum.plus(s.closed ? ZERO : s.balance), ZERO),
      ),
    });
  }

  const allDone = states.every((s) => s.closed);
  const debtFreeDate =
    allDone && states.length
      ? (states
          .map((s) => s.payoffDate as DateKey)
          .sort()
          .at(-1) ?? null)
      : null;
  const out: SimDebt[] = states.map((s) => ({
    key: s.d.key,
    name: s.d.name,
    card: Boolean(s.d.card),
    payoffDate: s.payoffDate,
    totalInterest: moneyStr(s.interest),
    totalCharges: moneyStr(s.charges),
    totalPaid: moneyStr(s.paid),
    extraPaid: moneyStr(s.extra),
    obligation: moneyStr(s.obligation),
    freed: moneyStr(s.d.oneTime ? ZERO : cents(s.d.monthly)),
  }));
  const sum = (f: (s: State) => Dec) =>
    moneyStr(states.reduce((a, s) => a.plus(f(s)), ZERO));
  return {
    debts: out,
    debtFreeDate,
    totalInterest: sum((s) => s.interest),
    totalCharges: sum((s) => s.charges),
    totalPaid: sum((s) => s.paid),
    unused: moneyStr(allDone ? carry : ZERO),
    balances,
    months,
    timeline: states
      .filter((s) => s.payoffDate)
      .map((s) => ({
        key: s.d.key,
        name: s.d.name,
        payoffDate: s.payoffDate as DateKey,
      }))
      .sort((a, b) => a.payoffDate.localeCompare(b.payoffDate)),
  };
}

/** El siguiente pago de una deuda en este mes: una fila de su proyección o, si ya se acabaron, uno mensual de más. */
function nextRow(
  s: State,
  month: string,
): (StrategyRow & { continuation: boolean }) | null {
  const rows = s.d.rows;
  if (s.idx < rows.length) {
    const row = rows[s.idx];
    return monthOf(row.date) === month ? { ...row, continuation: false } : null;
  }
  // Su proyección no la termina: se sigue pagando lo de cada mes hasta cerrarla (o hasta ver que no baja).
  const last = rows[rows.length - 1].date;
  if (month <= monthOf(last) || s.contMonth === month) return null;
  const monthly = cents(s.d.monthly);
  const payment = monthly.gt(0) ? monthly : s.lastRequired;
  return {
    date: dayInMonth(
      Number(month.slice(0, 4)),
      Number(month.slice(5, 7)),
      s.day,
    ),
    interest: ZERO,
    charges: ZERO,
    required: s.lastRequired,
    payment,
    continuation: true,
  };
}

const rateOf = (d: StrategyDebt) => decOrNull(d.monthlyRate);

function byAvalanche(a: StrategyDebt, b: StrategyDebt) {
  const ra = rateOf(a);
  const rb = rateOf(b);
  if (ra === null && rb !== null) return 1;
  if (rb === null && ra !== null) return -1;
  if (ra !== null && rb !== null && !ra.eq(rb)) return rb.comparedTo(ra);
  return dec(a.balance).comparedTo(dec(b.balance));
}

export interface StrategyOrder {
  order: string[];
  /** El porqué, con números. */
  explanation: string[];
  /** Puntaje de cada deuda (liberar flujo y combinada), de 0 a 100. */
  scores?: Record<string, string>;
}

/** El orden de una estrategia y su porqué. El orden se fija al empezar. */
export function strategyOrder(
  debts: StrategyDebt[],
  method: StrategyMethod,
  opts: {
    start: DateKey;
    customOrder?: string[] | null;
    weights?: StrategyWeights | null;
  },
): StrategyOrder {
  const list = debts.filter(
    (d) => d.rows.length > 0 && dec(d.balance).gt(HALF_CENT),
  );
  const avalanche = [...list].sort(byAvalanche);
  if (!list.length) return { order: [], explanation: [] };
  const names = (ds: StrategyDebt[]) => ds.map((d) => `«${d.name}»`).join(', ');

  if (method === 'AVALANCHE') {
    const known = avalanche.filter((d) => rateOf(d) !== null);
    const unknown = avalanche.filter((d) => rateOf(d) === null);
    const explanation: string[] = [];
    if (known.length) {
      const top = known[0];
      const r = rateOf(top) as Dec;
      explanation.push(
        `Primero «${top.name}»: es la más cara (${fmtEM(r)}). Cada $ 100.000 que le abonas dejan de cobrar unos ${fmtMoney(cents(r.times(100000)))} de intereses al mes, más que en cualquier otra.`,
      );
      if (known[1])
        explanation.push(
          `Después «${known[1].name}» (${fmtEM(rateOf(known[1]) as Dec)})${known[2] ? ' y así hasta la más barata' : ''}.`,
        );
    }
    if (unknown.length)
      explanation.push(`Sin tasa conocida van al final: ${names(unknown)}.`);
    return { order: avalanche.map((d) => d.key), explanation };
  }

  if (method === 'SNOWBALL') {
    const sorted = [...list].sort((a, b) => {
      const c = dec(a.balance).comparedTo(dec(b.balance));
      return c !== 0 ? c : byAvalanche(a, b);
    });
    const top = sorted[0];
    const explanation = [
      `Primero «${top.name}»: es la más pequeña, ${fmtMoney(cents(top.balance))}. Terminarla te quita un pago de ${fmtMoney(debtObligation(top, opts.start))} al mes y una deuda de la lista.`,
    ];
    const pricier = list.filter((d) => {
      const r = rateOf(d);
      const rt = rateOf(top);
      return r !== null && (rt === null || r.gt(rt));
    });
    if (pricier.length)
      explanation.push(
        `Puede costar más intereses que la avalancha (${names(pricier.slice(0, 2))} ${pricier.length === 1 ? 'es más cara' : 'son más caras'}), pero ves deudas terminadas antes.`,
      );
    return { order: sorted.map((d) => d.key), explanation };
  }

  if (method === 'CASHFLOW') {
    const score = new Map<string, Dec>();
    for (const d of list) {
      // Pago ÷ saldo, por (pagos que le quedan ÷ 6) si le quedan menos de 6. Con 8 decimales, para que los empates
      // sean empates.
      const ob = debtObligation(d, opts.start);
      const left = Math.min(remainingRows(d, opts.start), 6);
      score.set(
        d.key,
        ob.times(left).div(cents(d.balance).times(6)).toDecimalPlaces(8),
      );
    }
    const sorted = [...list].sort((a, b) => {
      const c = (score.get(b.key) as Dec).comparedTo(score.get(a.key) as Dec);
      return c !== 0 ? c : dec(a.balance).comparedTo(dec(b.balance));
    });
    const top = sorted[0];
    const ob = debtObligation(top, opts.start);
    const ratio = ob.div(cents(top.balance));
    const explanation = [
      `Primero «${top.name}»: su pago de ${fmtMoney(ob)} al mes es el ${fmtPercent(ratio, 1)} de lo que debe (${fmtMoney(cents(top.balance))}). Por cada $ 1.000.000 que le pagas liberas unos ${fmtMoney(cents(ratio.times(1000000)))} al mes: la mejor relación.`,
    ];
    const soon = list.filter((d) => remainingRows(d, opts.start) < 6);
    for (const d of soon.slice(0, 2))
      explanation.push(
        `«${d.name}» termina sola en ${plural(remainingRows(d, opts.start), 'pago', 'pagos')}: pesa menos, porque igual se libera pronto.`,
      );
    const scores = Object.fromEntries(
      [...score.entries()].map(([k, v]) => [
        k,
        v.times(100).toDecimalPlaces(2).toFixed(2),
      ]),
    );
    return { order: sorted.map((d) => d.key), explanation, scores };
  }

  if (method === 'CUSTOM') {
    const custom = (opts.customOrder ?? []).filter(
      (k, i, all) => list.some((d) => d.key === k) && all.indexOf(k) === i,
    );
    const rest = avalanche.map((d) => d.key).filter((k) => !custom.includes(k));
    const order = [...custom, ...rest];
    const byKey = new Map(list.map((d) => [d.key, d]));
    return {
      order,
      explanation: [
        custom.length
          ? `El orden que elegiste: ${order.map((k, i) => `${i + 1}. «${(byKey.get(k) as StrategyDebt).name}»`).join(', ')}.`
          : 'Todavía no elegiste un orden: se usa el de la avalancha. Mueve las deudas para armar el tuyo.',
      ],
    };
  }

  // Combinada: cada criterio de 0 a 1 y el promedio con tus pesos.
  const w = opts.weights ?? DEFAULT_WEIGHTS;
  const total = w.interest + w.liquidity + w.currency + w.count + w.endDate;
  const maxRate = list.reduce((m, d) => maxDec(m, rateOf(d) ?? ZERO), ZERO);
  const flow = new Map(
    list.map((d) => [
      d.key,
      debtObligation(d, opts.start).div(cents(d.balance)),
    ]),
  );
  const maxFlow = [...flow.values()].reduce((m, v) => maxDec(m, v), ZERO);
  const maxBalance = list.reduce((m, d) => maxDec(m, cents(d.balance)), ZERO);
  const maxLeft = list.reduce(
    (m, d) => Math.max(m, remainingRows(d, opts.start)),
    0,
  );
  const score = new Map<string, Dec>();
  for (const d of list) {
    const c = {
      interest: maxRate.gt(0) ? (rateOf(d) ?? ZERO).div(maxRate) : ZERO,
      liquidity: maxFlow.gt(0) ? (flow.get(d.key) as Dec).div(maxFlow) : ZERO,
      currency: d.foreign ? dec(1) : ZERO,
      count: maxBalance.gt(0)
        ? dec(1).minus(cents(d.balance).div(maxBalance))
        : ZERO,
      endDate:
        maxLeft > 0 ? dec(remainingRows(d, opts.start)).div(maxLeft) : ZERO,
    };
    const s =
      total > 0
        ? c.interest
            .times(w.interest)
            .plus(c.liquidity.times(w.liquidity))
            .plus(c.currency.times(w.currency))
            .plus(c.count.times(w.count))
            .plus(c.endDate.times(w.endDate))
            .div(total)
        : ZERO;
    score.set(d.key, s);
  }
  const sorted = [...list].sort((a, b) => {
    const c = (score.get(b.key) as Dec).comparedTo(score.get(a.key) as Dec);
    return c !== 0 ? c : byAvalanche(a, b);
  });
  const top = sorted[0];
  const pct = (v: Dec) => v.times(100).toDecimalPlaces(0).toFixed(0);
  return {
    order: sorted.map((d) => d.key),
    explanation: [
      `Cada deuda saca un puntaje de 0 a 100 con tus pesos: intereses ${w.interest}, liquidez ${w.liquidity}, otra moneda ${w.currency}, deudas eliminadas ${w.count} y fecha final ${w.endDate}.`,
      `Primero «${top.name}», con ${pct(score.get(top.key) as Dec)} puntos.`,
    ],
    scores: Object.fromEntries(
      [...score.entries()].map(([k, v]) => [
        k,
        v.times(100).toDecimalPlaces(2).toFixed(2),
      ]),
    ),
  };
}

export interface StrategySummary {
  method: StrategyMethod | 'CURRENT';
  name: string;
  order: { key: string; name: string }[];
  totalInterest: string;
  totalPaid: string;
  debtFreeDate: DateKey | null;
  /** Intereses que se ahorran frente a tu plan de hoy. */
  interestSaved: string;
  /** Meses antes que tu plan de hoy (negativo = después). */
  monthsEarlier: number | null;
  /** La plata que queda libre cada mes en 6 y en 12 meses por las deudas que ya terminaron (un pago único no suma). */
  freed6: string;
  freed12: string;
  timeline: { key: string; name: string; payoffDate: DateKey }[];
  explanation: string[];
  scores?: Record<string, string>;
  unused: string;
}

/** La plata que queda libre cada mes por las deudas que ya terminaron en `months` meses (un pago único no suma). */
export function freedBy(r: SimResult, start: DateKey, months: number): Dec {
  const until = addMonthsKey(start, months);
  return r.debts
    .filter((d) => d.payoffDate && d.payoffDate <= until)
    .reduce((s, d) => s.plus(d.freed), ZERO);
}

function summarize(
  r: SimResult,
  base: SimResult,
  method: StrategyMethod | 'CURRENT',
  name: string,
  start: DateKey,
  explanation: string[],
  debts: StrategyDebt[],
  order: string[],
  scores?: Record<string, string>,
): StrategySummary {
  const names = new Map(debts.map((d) => [d.key, d.name]));
  return {
    method,
    name,
    order: order.map((k) => ({ key: k, name: names.get(k) ?? k })),
    totalInterest: r.totalInterest,
    totalPaid: r.totalPaid,
    debtFreeDate: r.debtFreeDate,
    interestSaved: moneyStr(dec(base.totalInterest).minus(r.totalInterest)),
    monthsEarlier:
      r.debtFreeDate && base.debtFreeDate
        ? monthsBetween(r.debtFreeDate, base.debtFreeDate)
        : null,
    freed6: moneyStr(freedBy(r, start, 6)),
    freed12: moneyStr(freedBy(r, start, 12)),
    timeline: r.timeline,
    explanation,
    ...(scores ? { scores } : {}),
    unused: r.unused,
  };
}

export interface StrategyComparison {
  /** Tu plan de hoy, sin plata adicional. */
  current: StrategySummary;
  strategies: StrategySummary[];
  /** La de menos intereses (empate: la que termina antes). */
  recommended: StrategyMethod | null;
  notes: string[];
}

/** Las cinco estrategias con el mismo presupuesto (tus planes más la plata adicional), frente a tu plan de hoy. */
export function compareStrategies(
  debts: StrategyDebt[],
  o: {
    start: DateKey;
    extraMonthly?: DecLike | null;
    rollover?: boolean;
    customOrder?: string[] | null;
    weights?: StrategyWeights | null;
    /** Plata de una vez (la prima): la misma para todas las estrategias. */
    lumpSums?: SimOptions['lumpSums'];
  },
): StrategyComparison {
  const avalanche = strategyOrder(debts, 'AVALANCHE', { start: o.start });
  const base = simulateDebts(debts, {
    start: o.start,
    order: avalanche.order,
    extraMonthly: 0,
    rollover: false,
  });
  const current = summarize(
    base,
    base,
    'CURRENT',
    'Tu plan de hoy',
    o.start,
    ['Lo que ya pagas a cada deuda (con sus planes), sin plata adicional.'],
    debts,
    avalanche.order,
  );
  const strategies = STRATEGY_METHODS.map((method) => {
    const ord =
      method === 'AVALANCHE'
        ? avalanche
        : strategyOrder(debts, method, {
            start: o.start,
            customOrder: o.customOrder,
            weights: o.weights,
          });
    const r = simulateDebts(debts, {
      start: o.start,
      order: ord.order,
      extraMonthly: o.extraMonthly,
      rollover: o.rollover,
      lumpSums: o.lumpSums,
    });
    return summarize(
      r,
      base,
      method,
      STRATEGY_NAMES[method],
      o.start,
      ord.explanation,
      debts,
      ord.order,
      ord.scores,
    );
  });
  const ranked = strategies
    .filter((s) => s.debtFreeDate)
    .sort((a, b) => {
      const d = dec(a.totalInterest).minus(b.totalInterest);
      if (d.abs().gt(1)) return d.isNegative() ? -1 : 1;
      return (a.debtFreeDate as string).localeCompare(b.debtFreeDate as string);
    });
  const recommended = (ranked[0]?.method as StrategyMethod | undefined) ?? null;
  const notes = [
    'Antes de repartir la plata adicional se cubre lo que pide cada deuda (su cuota o su pago mínimo).',
    'La plata adicional debe salir de lo que te sobra cada mes, nunca de la de tus gastos esenciales.',
  ];
  if (o.rollover)
    notes.push(
      'Con «sumar lo que liberas», al terminar una deuda lo que le pagabas sigue yendo a las demás hasta terminarlas todas.',
    );
  if (debts.some((d) => rateOf(d) === null))
    notes.push(
      'Las deudas sin tasa conocida no cuentan intereses: lo que ahorras en ellas puede ser más.',
    );
  return { current, strategies, recommended, notes };
}

export interface PathPoint {
  extra: string;
  debtFreeDate: DateKey | null;
  monthsEarlier: number | null;
  totalInterest: string;
  interestSaved: string;
  /** El último pago de tus tarjetas (si todas terminan). */
  cardsFreeDate: DateKey | null;
  /** La primera deuda que termina y lo que queda libre cada mes (lo de «Tu camino»; 0 si era de un solo pago). */
  firstFreed: {
    key: string;
    name: string;
    date: DateKey;
    monthly: string;
    /** Era de un solo pago: «pago único», sin plata libre al mes. */
    oneTime: boolean;
  } | null;
}

const STEP_CHOICES = [
  10000, 20000, 25000, 50000, 100000, 200000, 250000, 500000,
];

/** Los valores del deslizador: unos 20 pasos redondos hasta lo que pagas al mes (entre $ 300.000 y $ 3.000.000). */
export function sliderSteps(monthly: DecLike): Dec[] {
  const target = minDec(maxDec(cents(monthly), dec(300000)), dec(3000000));
  const step = dec(STEP_CHOICES.find((s) => target.div(s).lte(20)) ?? 500000);
  const max = target.div(step).ceil().times(step);
  const out: Dec[] = [];
  for (let v = ZERO; v.lte(max); v = v.plus(step)) out.push(v);
  return out;
}

/** «¿Qué pasa si pagas más?»: cada valor del deslizador con la avalancha encima de tus planes. */
export function payMorePath(
  debts: StrategyDebt[],
  o: { start: DateKey; steps: DecLike[] },
): { order: string[]; points: PathPoint[] } {
  const { order } = strategyOrder(debts, 'AVALANCHE', { start: o.start });
  const cardKeys = new Set(debts.filter((d) => d.card).map((d) => d.key));
  const run = (extra: DecLike) =>
    simulateDebts(debts, { start: o.start, order, extraMonthly: extra });
  const base = run(0);
  const point = (extra: DecLike, r: SimResult): PathPoint => {
    const cards = r.debts.filter((d) => cardKeys.has(d.key));
    const cardsFreeDate =
      cards.length && cards.every((d) => d.payoffDate)
        ? (cards
            .map((d) => d.payoffDate as string)
            .sort()
            .at(-1) ?? null)
        : null;
    const first = r.timeline[0];
    const firstDebt = first ? r.debts.find((d) => d.key === first.key) : null;
    const firstSpec = first ? debts.find((d) => d.key === first.key) : null;
    return {
      extra: moneyStr(cents(extra)),
      debtFreeDate: r.debtFreeDate,
      monthsEarlier:
        r.debtFreeDate && base.debtFreeDate
          ? monthsBetween(r.debtFreeDate, base.debtFreeDate)
          : null,
      totalInterest: r.totalInterest,
      interestSaved: moneyStr(dec(base.totalInterest).minus(r.totalInterest)),
      cardsFreeDate,
      firstFreed:
        first && firstDebt
          ? {
              key: first.key,
              name: first.name,
              date: first.payoffDate,
              monthly: firstDebt.freed,
              oneTime: Boolean(firstSpec?.oneTime),
            }
          : null,
    };
  };
  return {
    order,
    points: o.steps.map((s) =>
      dec(s).isZero() ? point(0, base) : point(s, run(s)),
    ),
  };
}
