import {
  cents,
  dec,
  maxDec,
  minDec,
  ZERO,
  type Dec,
  type DecLike,
} from './engine';
import type { CashParts } from './fernance-balance.utils';

/**
 * El flujo de caja mes a mes del tablero de créditos: los meses que pasaron con lo que de verdad se movió (Balance), el
 * de hoy con lo real y lo que falta, y los que siguen con lo de Planear. Una sola fórmula para todos: dinero libre = lo
 * que entra − gastos personales − responsabilidades − cuotas − abonos − ahorro.
 */

export const CASH_KEYS = [
  'income',
  'extraIncome',
  'fromSavings',
  'personal',
  'responsibilities',
  'installments',
  'extraPayments',
  'savings',
] as const;

const money = (d: Dec) => Number(cents(d).toFixed(2));
const positive = (d: Dec) => maxDec(d, ZERO);

/** Lo que queda después de todo lo que sale. */
export const cashFree = (p: CashParts) =>
  money(
    dec(p.income)
      .plus(p.extraIncome)
      .plus(p.fromSavings)
      .minus(p.personal)
      .minus(p.responsibilities)
      .minus(p.installments)
      .minus(p.extraPayments)
      .minus(p.savings),
  );

const addParts = (a: CashParts, b: CashParts): CashParts =>
  Object.fromEntries(
    CASH_KEYS.map((k) => [k, money(dec(a[k]).plus(b[k]))]),
  ) as CashParts;

/** Un mes que viene, con lo de Planear (textos con decimales, en pesos). */
export type PlannedMonth = {
  month: string;
  income: DecLike;
  extraIncome: DecLike;
  fixed: DecLike;
  family: DecLike;
  variable: DecLike;
  savings: DecLike;
  /** Pagos planeados de las deudas, sin los abonos únicos. */
  planned: DecLike;
  /** De lo planeado, lo que pasa de las cuotas. */
  additional: DecLike;
  /** Abonos únicos del plan. */
  oneTime: DecLike;
  /**
   * De lo adicional y de los abonos únicos, lo que va a tarjetas: cuenta con las cuotas, como en los meses reales (de un
   * pago a una tarjeta no se sabe cuánto pasó del mínimo).
   */
  cardAdditional: DecLike;
  cardOneTime: DecLike;
};

export function plannedParts(m: PlannedMonth): CashParts {
  const planned = dec(m.planned);
  const extra = minDec(
    positive(dec(m.additional).minus(m.cardAdditional)),
    positive(planned),
  );
  const cardOnce = minDec(positive(dec(m.cardOneTime)), dec(m.oneTime));
  return {
    income: money(dec(m.income)),
    extraIncome: money(dec(m.extraIncome)),
    fromSavings: 0,
    personal: money(dec(m.variable)),
    responsibilities: money(dec(m.fixed).plus(m.family)),
    installments: money(planned.minus(extra).plus(cardOnce)),
    extraPayments: money(extra.plus(m.oneTime).minus(cardOnce)),
    savings: money(dec(m.savings)),
  };
}

/** Lo que falta del mes de hoy. */
export type RestOfMonth = {
  /** Lo que se espera de tus fijos de hoy al final del mes (Balance): ingresos y ahorro. */
  expected: CashParts;
  /** Responsabilidades sin pagar. */
  pendingFixed: DecLike;
  /** Lo estimado del día a día en los días que quedan. */
  variableLeft: DecLike;
  /** Lo que falta pagar de las deudas con tu plan, y de eso lo obligatorio (con lo vencido) y lo de las tarjetas. */
  debtLeft: DecLike;
  debtRequiredLeft: DecLike;
  /** Lo que falta de las deudas que ayudas a pagar. */
  helpingLeft: DecLike;
};

export function restParts(r: RestOfMonth): CashParts {
  const left = positive(dec(r.debtLeft));
  const required = minDec(positive(dec(r.debtRequiredLeft)), left);
  return {
    income: r.expected.income,
    extraIncome: r.expected.extraIncome,
    fromSavings: r.expected.fromSavings,
    personal: money(positive(dec(r.variableLeft))),
    responsibilities: money(dec(r.pendingFixed).plus(r.helpingLeft)),
    installments: money(required),
    extraPayments: money(left.minus(required)),
    savings: r.expected.savings,
  };
}

export type CashMonth = {
  month: string;
  kind: 'REAL' | 'CURRENT' | 'PROJECTED';
  /** Lo que ya se movió. */
  real: CashParts | null;
  /** Lo que se espera. */
  projected: CashParts | null;
  total: CashParts;
  /** Dinero libre (negativo = salió más de lo que entró). null: falta tu ingreso y no se puede saber. */
  free: number | null;
};

export function buildCashflow(i: {
  thisMonth: string;
  /** Los meses reales del Balance, en orden, con el de hoy. */
  real: (CashParts & { month: string; count: number })[];
  rest: RestOfMonth;
  /** Los meses que siguen. */
  next: PlannedMonth[];
}): CashMonth[] {
  // Sin nada anotado antes, esos meses no existen: empezar en cero no es un dato.
  const first = i.real.findIndex((m) => m.count > 0);
  const past = (first < 0 ? [] : i.real.slice(first)).filter(
    (m) => m.month < i.thisMonth,
  );
  const pick = (m: CashParts) =>
    Object.fromEntries(CASH_KEYS.map((k) => [k, m[k]])) as CashParts;
  const now = i.real.find((m) => m.month === i.thisMonth);
  const nowReal = now
    ? pick(now)
    : (Object.fromEntries(CASH_KEYS.map((k) => [k, 0])) as CashParts);
  const nowRest = restParts(i.rest);
  const nowTotal = addParts(nowReal, nowRest);
  return [
    ...past.map((m): CashMonth => {
      const real = pick(m);
      return {
        month: m.month,
        kind: 'REAL',
        real,
        projected: null,
        total: real,
        free: cashFree(real),
      };
    }),
    {
      month: i.thisMonth,
      kind: 'CURRENT',
      real: nowReal,
      projected: nowRest,
      total: nowTotal,
      free:
        nowTotal.income + nowTotal.extraIncome > 0 ? cashFree(nowTotal) : null,
    },
    ...i.next.map((m): CashMonth => {
      const projected = plannedParts(m);
      return {
        month: m.month,
        kind: 'PROJECTED',
        real: null,
        projected,
        total: projected,
        free: projected.income > 0 ? cashFree(projected) : null,
      };
    }),
  ];
}
